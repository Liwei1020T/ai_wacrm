import { NextResponse } from 'next/server'
import { bookingFilters } from '@/lib/academy/booking-filters'
import { databaseError } from '@/lib/academy/http'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { contactSearchPattern, phoneSearchTerms } from '@/lib/contacts/search-filter'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const params = new URL(request.url).searchParams
    const kind = params.get('kind')
    const page = Number(params.get('page') ?? 0)
    const filters = bookingFilters(params)
    const search = (params.get('q') ?? '').trim()
    if (!filters || search.length > 100 || !Number.isSafeInteger(page) || page < 0 || page > 10_000
      || !['catalog', 'students', 'sessions'].includes(kind ?? '')) {
      return NextResponse.json({ error: 'Invalid option filter' }, { status: 400 })
    }
    if (kind === 'catalog') {
      const [venues, classes] = await Promise.all([
        supabase.from('venues').select('id, name').eq('account_id', accountId).order('name').order('id'),
        supabase.from('class_types').select('id, name').eq('account_id', accountId).order('name').order('id'),
      ])
      const error = venues.error ?? classes.error
      return error ? databaseError(error) : NextResponse.json({ venues: venues.data, classes: classes.data })
    }

    let query
    if (kind === 'students') {
      query = supabase.from('students').select('id, name, age, parent_name, contact_phone')
        .eq('account_id', accountId).order('name').order('id')
      const pattern = contactSearchPattern(search)
      if (search && !pattern) return NextResponse.json({ rows: [], more: false })
      if (pattern) query = query.or([
        `name.ilike.*${pattern}*`, `parent_name.ilike.*${pattern}*`,
        ...phoneSearchTerms(search).map(term => `contact_phone.ilike.*${term}*`),
      ].join(','))
    } else {
      query = supabase.from('class_sessions').select('id, start_at, end_at, venues(name), class_types(name)')
        .eq('account_id', accountId).eq('status', 'SCHEDULED')
        .gt('start_at', new Date().toISOString()).order('start_at').order('id')
      // Coach assignments may name any session; bookings only trial ones.
      if (params.get('scope') !== 'all') query = query.eq('trial_available', true)
      if (filters.date) query = query.eq('local_date', filters.date)
      if (filters.venue) query = query.eq('venue_id', filters.venue)
      if (filters.classType) query = query.eq('class_type_id', filters.classType)
    }
    const { data, error } = await query.range(page * 40, page * 40 + 40)
    return error ? databaseError(error) : NextResponse.json({ rows: data.slice(0, 40), more: data.length > 40 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
