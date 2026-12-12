import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const SESSION = /^[A-Za-z0-9_-]{1,64}$/
// One WAHA server serves one business: only its account may see, bind or drive the webhook session.
const allowed = (accountId: string, session?: unknown) => process.env.ARTSPORT_ACCOUNT_ID === accountId
  && (session === undefined || session === (process.env.WAHA_WEBHOOK_SESSION || 'default'))
const forbidden = () => NextResponse.json({ error: 'WAHA is not available for this account' }, { status: 403 })

function waha(path: string, init: RequestInit = {}) {
  const { WAHA_API_URL, WAHA_API_KEY } = process.env
  if (!WAHA_API_URL || !WAHA_API_KEY) return null
  return fetch(new URL(path, WAHA_API_URL), {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
    headers: { 'X-Api-Key': WAHA_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
  })
}

/** Bindings plus live status; `?qr=<session>` returns the short-lived pairing image. */
export async function GET(request: Request) {
  try {
    const { accountId } = await requireRole('admin')
    if (!allowed(accountId)) return NextResponse.json({ connections: [] })
    const { data, error } = await supabaseAdmin().rpc('list_waha_connections', { p_account_id: accountId })
    if (error) return databaseError(error)
    const rows = data as { session_name: string; enabled: boolean; purpose: string; phone: string | null }[]

    const qr = new URL(request.url).searchParams.get('qr')
    if (qr !== null) {
      if (!rows.some(row => row.session_name === qr)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
      const response = await waha(`/api/${encodeURIComponent(qr)}/auth/qr?format=image`)?.catch(() => null)
      if (!response?.ok) return NextResponse.json({ error: 'QR code is not available' }, { status: 502 })
      const image = await response.json() as { mimetype: string; data: string }
      return NextResponse.json({ qr: `data:${image.mimetype};base64,${image.data}` }, { headers: { 'Cache-Control': 'no-store' } })
    }

    const connections = await Promise.all(rows.map(async row => {
      const response = await waha(`/api/sessions/${encodeURIComponent(row.session_name)}`)?.catch(() => null)
      if (!response?.ok) return { ...row, status: response ? 'NOT_CREATED' : 'UNREACHABLE', linked: null }
      const { status, me } = await response.json() as { status?: string; me?: { id?: string; pushName?: string } | null }
      // The number and name of the phone that scanned the code; admins only, like the rest of this route.
      const number = me?.id?.split('@')[0].split(':')[0]
      return { ...row, status: String(status), linked: number ? { number: `+${number}`, name: me?.pushName ?? null } : null }
    }))
    return NextResponse.json({ connections })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    if (!allowed(accountId, body?.session)) return forbidden()
    const phone = String(body?.phone ?? '').trim() || null
    if (!SESSION.test(body?.session ?? '') || typeof body.enabled !== 'boolean'
      || !['CUSTOMER_SUPPORT', 'COACH_NOTIFICATION', 'BOTH'].includes(body.purpose)) {
      return NextResponse.json({ error: 'Invalid connection' }, { status: 400 })
    }
    const { error } = await supabaseAdmin().rpc('save_waha_connection', {
      p_account_id: accountId, p_actor_id: userId, p_session: body.session,
      p_enabled: body.enabled, p_purpose: body.purpose, p_phone: phone,
    })
    return error ? databaseError(error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}

/** Create/start/stop/restart/log out a bound session. The webhook and HMAC key are set server-side. */
export async function POST(request: Request) {
  try {
    const { accountId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    if (!allowed(accountId, body?.session)) return forbidden()
    const { data, error } = await supabaseAdmin().rpc('list_waha_connections', { p_account_id: accountId })
    if (error) return databaseError(error)
    const session = (data as { session_name: string }[]).find(row => row.session_name === body?.session)?.session_name
    if (!session || !['start', 'stop', 'restart', 'logout'].includes(body.action)) {
      return NextResponse.json({ error: 'Invalid command' }, { status: 400 })
    }
    const { WAHA_WEBHOOK_URL, WAHA_WEBHOOK_SECRET } = process.env
    if (!process.env.WAHA_API_URL || !WAHA_WEBHOOK_URL || !WAHA_WEBHOOK_SECRET) {
      return NextResponse.json({ error: 'WAHA is not configured' }, { status: 503 })
    }
    const id = encodeURIComponent(session)
    if (body.action === 'start') {
      // 422 means the session already exists; start covers that case.
      const created = await waha('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({
          name: session,
          start: true,
          config: { webhooks: [{ url: WAHA_WEBHOOK_URL, events: ['message.any', 'message.ack'], hmac: { key: WAHA_WEBHOOK_SECRET } }] },
        }),
      })?.catch(() => null)
      if (created?.ok) return NextResponse.json({ ok: true })
      if (created?.status !== 422) return NextResponse.json({ error: 'WAHA rejected the request' }, { status: 502 })
    }
    const response = await waha(`/api/sessions/${id}/${body.action}`, { method: 'POST' })?.catch(() => null)
    return response?.ok ? NextResponse.json({ ok: true })
      : NextResponse.json({ error: 'WAHA rejected the request' }, { status: 502 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
