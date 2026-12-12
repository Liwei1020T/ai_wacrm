import { createHmac, timingSafeEqual } from 'node:crypto'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { wahaChatAllowed } from '@/lib/whatsapp/waha-guard'
import { normalizeWahaEvent } from '@/lib/whatsapp/waha-events'
import { mirrorWahaMedia } from '@/lib/whatsapp/waha-media'
import { readCappedBody } from '@/lib/whatsapp/webhook-body'

export async function POST(request: Request) {
  const { WAHA_WEBHOOK_SECRET, WAHA_WEBHOOK_SESSION } = process.env
  if (!WAHA_WEBHOOK_SECRET || !WAHA_WEBHOOK_SESSION) return new Response(null, { status: 404 })

  const signature = request.headers.get('X-Webhook-Hmac')
  if (request.headers.get('X-Webhook-Hmac-Algorithm') !== 'sha512'
    || !signature || !/^[0-9a-f]{128}$/i.test(signature)) {
    return new Response(null, { status: 401 })
  }
  const body = await readCappedBody(request)
  if (body === null) return new Response(null, { status: 413 })
  const expected = createHmac('sha512', WAHA_WEBHOOK_SECRET).update(body).digest()
  if (!timingSafeEqual(Buffer.from(signature, 'hex'), expected)) {
    return new Response(null, { status: 401 })
  }

  let payload: unknown
  try {
    payload = JSON.parse(body)
  } catch {
    return new Response(null, { status: 400 })
  }
  if (!payload || typeof payload !== 'object' || !('session' in payload)
    || payload.session !== WAHA_WEBHOOK_SESSION) return new Response(null, { status: 403 })

  const event = normalizeWahaEvent(payload, WAHA_WEBHOOK_SESSION)
  // Personal chats on this account never enter the CRM.
  if (!event || !wahaChatAllowed(event.chatId)) return new Response(null, { status: 204 })
  try {
    const record = event.kind === 'inbound' && event.media ? { ...event, ...await copyMedia(event) } : event
    const { data, error } = await supabaseAdmin().rpc('record_waha_webhook_event', { p_event: record })
    if (error) throw error
    return new Response(null, { status: data === true ? 204 : 403 })
  } catch {
    console.error('[waha-webhook] could not persist event')
    return new Response(null, { status: 503 })
  }
}

type InboundWithMedia = Extract<NonNullable<ReturnType<typeof normalizeWahaEvent>>, { kind: 'inbound' }>

/** Attachment fields for the message row, or nothing when the copy is not possible. */
async function copyMedia(event: InboundWithMedia) {
  const { WAHA_API_URL, WAHA_API_KEY } = process.env
  if (!event.media || !WAHA_API_URL || !WAHA_API_KEY) return {}
  const admin = supabaseAdmin()
  const { data: accountId, error } = await admin.rpc('waha_session_account', { p_session: event.session })
  if (error || typeof accountId !== 'string') return {}
  const copied = await mirrorWahaMedia({
    storage: admin.storage, accountId, session: event.session, providerMessageId: event.providerMessageId,
    timestamp: event.timestamp, media: event.media, baseUrl: WAHA_API_URL, apiKey: WAHA_API_KEY,
  })
  return copied ?? {}
}
