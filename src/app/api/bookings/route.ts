import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { bookingFilters } from '@/lib/academy/booking-filters'
import { isUuid } from '@/lib/api/v1/pagination'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

export async function GET(request: Request) {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const params = new URL(request.url).searchParams
    const page = Number(params.get('page') ?? 0)
    const bookingId = params.get('booking')
    const filters = bookingFilters(params)
    if (!filters || !Number.isSafeInteger(page) || page < 0 || page > 10_000 || (bookingId && !isUuid(bookingId))) {
      return NextResponse.json({ error: 'Invalid booking filter' }, { status: 400 })
    }
    let bookingQuery = supabase.from('trial_bookings')
      .select('id, reference, status, revision, source, session_id, created_at, students(name, age, parent_name, contact_phone), class_sessions!inner(start_at, venues(name), class_types(name))', { count: 'exact' })
      .eq('account_id', accountId).order('created_at', { ascending: false }).order('id')
    if (bookingId) bookingQuery = bookingQuery.eq('id', bookingId)
    else {
      if (filters.status) bookingQuery = bookingQuery.eq('status', filters.status)
      if (filters.date) bookingQuery = bookingQuery.eq('class_sessions.local_date', filters.date)
      if (filters.venue) bookingQuery = bookingQuery.eq('class_sessions.venue_id', filters.venue)
      if (filters.reference) bookingQuery = bookingQuery.ilike('reference', `%${filters.reference}%`)
    }
    const [bookings, notifications] = await Promise.all([
      bookingId ? bookingQuery.limit(1) : bookingQuery.range(page * 50, page * 50 + 49),
      supabase.from('coach_notifications').select('id, event, status, attempts, body, created_at, coaches(name)')
        .order('created_at', { ascending: false }).limit(50),
    ])
    const failed = bookings.error ?? notifications.error
    if (failed) return databaseError(failed)
    // Reminder state lives in app_private; the RPC is scoped to this account.
    const reminders = await supabaseAdmin().rpc('trial_reminder_statuses', {
      p_account_id: accountId, p_booking_ids: (bookings.data ?? []).map(b => b.id),
    })
    if (reminders.error) return databaseError(reminders.error)
    const reminderOf = new Map((reminders.data as { booking_id: string; status: string }[]).map(r => [r.booking_id, r.status]))
    return NextResponse.json({
      bookings: (bookings.data ?? []).map(b => ({ ...b, reminder: reminderOf.get(b.id) ?? null })),
      total: bookings.count, notifications: notifications.data,
    })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    if (!isUuid(body?.studentId) || !isUuid(body?.sessionId)) {
      return NextResponse.json({ error: 'Choose a student and a session' }, { status: 400 })
    }
    const { data, error } = await supabaseAdmin().rpc('admin_create_booking', {
      p_account_id: accountId, p_actor_id: userId, p_student_id: body.studentId,
      p_session_id: body.sessionId, p_reason: String(body.reason ?? '').slice(0, 500) || null,
    })
    return error ? databaseError(error) : NextResponse.json({ id: data }, { status: 201 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
