import { NextResponse } from 'next/server'
import { ENTITIES, isEntity, parseRow } from '@/lib/academy/entities'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Params = { params: Promise<{ entity: string }> }
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })
const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 })

export async function GET(request: Request, { params }: Params) {
  try {
    const { supabase } = await getCurrentAccount()
    const { entity } = await params
    if (!isEntity(entity)) return notFound()
    const page = Math.max(0, Number(new URL(request.url).searchParams.get('page')) || 0)
    let query = supabase.from(entity).select('*', { count: 'exact' })
    if (entity === 'class_sessions') query = query.gte('end_at', new Date().toISOString())
    // RLS limits rows to the caller's account.
    const { data, error, count } = await query.order(ENTITIES[entity].order).order('id')
      .range(page * 200, page * 200 + 199)
    if (error) return databaseError(error)
    return NextResponse.json({ rows: data, total: count })
  } catch (error) {
    return toErrorResponse(error)
  }
}

async function write(request: Request, { params }: Params, method: 'POST' | 'PATCH' | 'DELETE') {
  try {
    const { accountId, limited } = await requireAdminWrite()
    if (limited) return limited
    const { entity } = await params
    if (!isEntity(entity)) return notFound()
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') return badRequest('Invalid JSON')
    const db = supabaseAdmin()

    if (method === 'POST' && entity === 'class_sessions' && body.generate === true) {
      const { data, error } = await db.rpc('generate_class_sessions', { p_account_id: accountId })
      return error ? databaseError(error) : NextResponse.json({ created: data })
    }
    if (method !== 'POST' && !isUuid(body.id)) return badRequest('Invalid id')
    if (method === 'DELETE') {
      if (!ENTITIES[entity].deletable) return badRequest('Deactivate this record instead')
      const { error } = await db.from(entity).delete().eq('id', body.id).eq('account_id', accountId)
      return error ? databaseError(error) : NextResponse.json({ ok: true })
    }

    const parsed = parseRow(entity, body, method === 'PATCH')
    if ('error' in parsed) return badRequest(parsed.error)
    // account_id always comes from the session; composite foreign keys reject foreign references.
    const result = method === 'POST'
      ? await db.from(entity).insert({ ...parsed.row, account_id: accountId }).select().single()
      : await db.from(entity).update(parsed.row).eq('id', body.id).eq('account_id', accountId).select().maybeSingle()
    if (result.error) return databaseError(result.error)
    if (!result.data) return notFound()
    return NextResponse.json({ row: result.data }, { status: method === 'POST' ? 201 : 200 })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export const POST = (request: Request, context: Params) => write(request, context, 'POST')
export const PATCH = (request: Request, context: Params) => write(request, context, 'PATCH')
export const DELETE = (request: Request, context: Params) => write(request, context, 'DELETE')
