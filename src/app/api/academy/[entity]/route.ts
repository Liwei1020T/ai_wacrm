import { NextResponse } from 'next/server'
import { bookingFilters } from '@/lib/academy/booking-filters'
import { ENTITIES, isEntity, parseRow } from '@/lib/academy/entities'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { contactSearchPattern, phoneSearchTerms } from '@/lib/contacts/search-filter'
import { supabaseAdmin } from '@/lib/flows/admin-client'

type Params = { params: Promise<{ entity: string }> }
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })
const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 })

export async function GET(request: Request, { params }: Params) {
  try {
    const { supabase } = await getCurrentAccount()
    const { entity } = await params
    if (!isEntity(entity)) return notFound()
    const search = new URL(request.url).searchParams
    const page = Math.max(0, Number(search.get('page')) || 0)
    const filters = bookingFilters(search)
    const q = (search.get('q') ?? '').trim()
    const ids = search.get('ids')?.split(',').filter(Boolean) ?? []
    if (!filters || q.length > 100 || ids.length > 200 || !ids.every(isUuid)) return badRequest('Invalid filter')
    let query = supabase.from(entity).select('*', { count: 'exact' })
    // Labels for rows another table points at, past sessions included.
    if (ids.length) query = query.in('id', ids)
    else if (entity === 'class_sessions') {
      query = query.gte('end_at', new Date().toISOString())
      if (filters.date) query = query.eq('local_date', filters.date)
      if (filters.venue) query = query.eq('venue_id', filters.venue)
      if (filters.classType) query = query.eq('class_type_id', filters.classType)
    } else if (entity === 'students' && q) {
      const pattern = contactSearchPattern(q)
      if (!pattern) return NextResponse.json({ rows: [], total: 0 })
      query = query.or([`name.ilike.*${pattern}*`, `parent_name.ilike.*${pattern}*`,
        ...phoneSearchTerms(q).map(term => `contact_phone.ilike.*${term}*`)].join(','))
    }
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
    // A price shared by several venues changes in one statement, so they cannot end up different.
    if (method === 'PATCH' && entity === 'pricing_plans' && Array.isArray(body.ids)) {
      const ids = body.ids as unknown[]
      const parsed = parseRow(entity, { amount: body.amount }, true)
      if (!ids.length || ids.length > 200 || !ids.every(id => typeof id === 'string' && isUuid(id)) || 'error' in parsed || parsed.row.amount == null) return badRequest('Invalid price change')
      const { data, error } = await db.from(entity).update(parsed.row).in('id', ids).eq('account_id', accountId).select('id')
      return error ? databaseError(error) : NextResponse.json({ updated: data.length })
    }
    if (method !== 'POST' && !isUuid(body.id)) return badRequest('Invalid id')
    if (method === 'DELETE') {
      if (!ENTITIES[entity].deletable) return badRequest('Deactivate this record instead')
      const { error } = await db.from(entity).delete().eq('id', body.id).eq('account_id', accountId)
      return error ? databaseError(error) : NextResponse.json({ ok: true })
    }

    const parsed = parseRow(entity, body, method === 'PATCH')
    if ('error' in parsed) return badRequest(parsed.error)
    // An area's code is made from its name unless someone typed one.
    if (entity === 'areas' && !parsed.row.code) {
      if (method === 'PATCH') delete parsed.row.code
      else parsed.row.code = String(parsed.row.name).toUpperCase().replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_|_$/g, '') || parsed.row.name
    }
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
