'use client'

import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCan } from '@/hooks/use-can'
import { toast } from 'sonner'
import { BOOKING_STATUSES } from '@/lib/academy/booking-filters'
import { BookingPicker, type BookingCatalog } from './booking-picker'
import { TrialWorkbench } from './trial-workbench'
import { ActionButton, usePending } from './action-button'
import { api, FIELD_CLASS, malaysiaTime, PANEL_CLASS, PANEL_HEADER_CLASS, statusText } from './api'
import { LoadError } from './notice'

interface Booking {
  id: string; reference: string; status: string; revision: number; source: string; session_id: string
  /** Day-before reminder: QUEUED, SENT, FAILED, SKIPPED or MANUAL; null until the day before. */
  reminder: string | null
  students: { name: string; age: number; parent_name: string | null; contact_phone: string } | null
  class_sessions: { start_at: string; venues: { name: string } | null; class_types: { name: string } | null } | null
}
interface Data {
  bookings: Booking[]; total: number
  notifications: { id: string; event: string; status: string; body: string; created_at: string; coaches: { name: string } | null }[]
}

const muted = 'text-sm text-muted-foreground'
const TONE: Record<string, string> = {
  CONFIRMED: 'border-primary/40 bg-primary-soft text-foreground',
  SENT: 'border-primary/40 bg-primary-soft text-foreground',
  CANCELLED: 'text-muted-foreground', SKIPPED: 'text-muted-foreground',
  NO_SHOW: 'border-destructive/50 text-destructive', MANUAL: 'border-destructive/50 text-destructive', FAILED: 'border-destructive/50 text-destructive',
  UNKNOWN: 'border-destructive/50 text-destructive',
}
const REMINDER_LABEL: Record<string, string> = {
  QUEUED: 'reminder queued', SENT: 'reminded', FAILED: 'reminder failed', SKIPPED: 'reminder skipped', MANUAL: 'remind by hand',
}
const Status = ({ value }: { value: string }) =>
  <Badge variant="outline" className={TONE[value]}>{statusText(value)}</Badge>

const LIVE_TABLES = ['trial_bookings', 'action_items', 'coach_notifications', 'class_sessions', 'students'] as const

export function TrialsView({ bookingId, openResult, task }: { bookingId?: string; openResult: boolean; task?: string }) {
  const canEdit = useCan('edit-settings')
  const [result, setResult] = useState<{ key: string; data: Data } | null>(null)
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null)
  const [catalog, setCatalog] = useState<BookingCatalog>({ venues: [], classes: [] })
  const [filters, setFilters] = useState({ status: '', date: '', venue: '', reference: '' })
  const [reference, setReference] = useState('')
  const requestId = useRef(0)
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [create, setCreate] = useState({ studentId: '', sessionId: '', reason: '' })
  const [change, setChange] = useState<{ booking: Booking; action: string; sessionId: string; reason: string } | null>(null)
  const requestedResult = useRef(openResult)
  const [creating, runCreate] = usePending()
  const [changing, runChange] = usePending()

  const key = new URLSearchParams(bookingId ? { booking: bookingId } : { page: String(page), ...filters }).toString()
  const load = useCallback(async () => {
    const id = ++requestId.current
    let reason = ''
    const main = await api<Data>(`/api/bookings?${key}`, 'GET', undefined, m => { reason = m })
    if (id !== requestId.current) return
    setFailed(main ? null : { key, message: reason })
    if (main) setResult({ key, data: main })
  }, [key])
  // Opening a result link: once the booking and the admin role are both known, open its result form.
  // Kept out of load() so the role arriving after the list does not fetch the list again.
  useEffect(() => {
    const booking = result?.data.bookings[0]
    if (!canEdit || !requestedResult.current || booking?.status !== 'CONFIRMED'
      || Date.parse(booking.class_sessions?.start_at ?? '') > Date.now()) return
    requestedResult.current = false
    void Promise.resolve().then(() => setChange({ booking, action: 'COMPLETE', sessionId: '', reason: '' }))
  }, [canEdit, result])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useEffect(() => {
    let active = true
    void api<BookingCatalog>('/api/bookings/options?kind=catalog').then(data => { if (active && data) setCatalog(data) })
    return () => { active = false }
  }, [])
  useTableRefresh(LIVE_TABLES, load)

  const data = result?.data
  const current = result?.key === key ? data : undefined
  if (!data) {
    return failed?.key === key ? <LoadError message={failed.message} onRetry={() => void load()} />
      : <div role="status" aria-label="Loading" className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-lg bg-muted motion-safe:animate-pulse" />)}</div>
  }
  const startOf = (b: Booking) => Date.parse(b.class_sessions?.start_at ?? '')
  const visible = current?.bookings ?? []
  const updateFilters = (patch: Partial<typeof filters>) => {
    setPage(0)
    setFilters(current => ({ ...current, ...patch }))
  }

  return (
    <div className="space-y-6">
      <TrialWorkbench canEdit={canEdit} refreshed={data} initial={task} />
      {!canEdit && <p className={muted}>Booking and changing trials needs an admin. Ask one to book or update a trial.</p>}

      {canEdit && (
        <section aria-labelledby="new-booking" className={PANEL_CLASS}>
        <header className={PANEL_HEADER_CLASS}><h2 id="new-booking" className="font-semibold">Book a trial</h2>
          <Button type="button" className="ml-auto sm:hidden" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? 'Collapse' : 'New booking'}</Button>
        </header>
        <form aria-label="New booking" className={`grid gap-x-2 gap-y-4 p-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] ${expanded ? '' : 'max-sm:hidden'}`} onSubmit={async e => {
          e.preventDefault()
          void runCreate(async () => {
            if (!await api('/api/bookings', 'POST', create)) return
            toast.success('Trial booked')
            setCreate({ studentId: '', sessionId: '', reason: '' })
            await load()
          })
        }}>
          <BookingPicker kind="students" label="Student" catalog={catalog} value={create.studentId}
            onChange={studentId => setCreate({ studentId, sessionId: '', reason: '' })} />
          <BookingPicker key={create.studentId} kind="sessions" label="Session" catalog={catalog} value={create.sessionId}
            onChange={sessionId => setCreate({ ...create, sessionId })} />
          <label className="text-sm">Reason / note<input className={FIELD_CLASS} value={create.reason} onChange={e => setCreate({ ...create, reason: e.target.value })} /></label>
          <div className="flex items-end md:justify-end"><ActionButton type="submit" pending={creating} disabled={!create.studentId || !create.sessionId}>Book trial</ActionButton></div>
        </form>
        </section>
      )}

      <section aria-labelledby="bookings" className={PANEL_CLASS}>
        <header className={PANEL_HEADER_CLASS}>
          <h2 id="bookings" className="scroll-mt-4 font-semibold">Bookings</h2>
          {current && <span role="status" className="text-sm text-muted-foreground tabular-nums">{current.total} {current.total === 1 ? 'booking' : 'bookings'}</span>}
          {!bookingId && <Button variant="outline" size="sm" onClick={() => {
            setReference('')
            updateFilters({ date: new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date()), status: 'CONFIRMED', venue: '', reference: '' })
          }}>Today’s trials</Button>}
          {bookingId && <Link href="/trials#bookings" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Show all</Link>}
        </header>
        <div className="space-y-3 p-4">
        {!bookingId && <form aria-label="Filter bookings" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.5fr)]" onSubmit={e => {
          e.preventDefault()
          updateFilters({ reference })
        }}>
          <select aria-label="Filter by status" className={FIELD_CLASS} value={filters.status} onChange={e => updateFilters({ status: e.target.value })}>
            <option value="">All statuses</option>
            {BOOKING_STATUSES.map(status => <option key={status} value={status}>{statusText(status)}</option>)}
          </select>
          <input aria-label="Filter by session date" type="date" className={FIELD_CLASS} value={filters.date} onChange={e => updateFilters({ date: e.target.value })} />
          <select aria-label="Filter by venue" className={FIELD_CLASS} value={filters.venue} onChange={e => updateFilters({ venue: e.target.value })}>
            <option value="">All venues</option>
            {catalog.venues.map(venue => <option key={venue.id} value={venue.id}>{venue.name}</option>)}
          </select>
          <div className="flex gap-1">
            <input aria-label="Filter by booking reference" placeholder="Booking reference" className={FIELD_CLASS} value={reference}
              onChange={e => setReference(e.target.value)} maxLength={40} pattern={'[A-Za-z0-9\\-]*'} />
            <Button type="submit" variant="outline" size="lg">Find</Button>
            {filters.reference && <Button type="button" variant="ghost" size="lg" onClick={() => { setReference(''); updateFilters({ reference: '' }) }}>Clear</Button>}
          </div>
        </form>}
        {failed?.key === key && <LoadError message={failed.message} onRetry={() => void load()} />}
        {!current ? (failed?.key !== key && (
          <div role="status" aria-label="Loading bookings" className="space-y-2 rounded-lg border border-border p-3">
            {[0, 1, 2, 3].map(i => <div key={i} className="h-5 rounded bg-muted motion-safe:animate-pulse" />)}
          </div>
        )) : visible.length === 0 ? (
          <div className="space-y-1 rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {Object.values(filters).some(Boolean) ? <p>No bookings match these filters.</p>
              : <><p>No bookings yet.</p><p>Book a trial above, or from the family panel in a chat.</p></>}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader><TableRow>
                {['Reference', 'Student', 'Contact', 'Class', 'When', 'Status', ''].map(h => <TableHead key={h}>{h || <span className="sr-only">Actions</span>}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {visible.map(b => (
                  <TableRow key={b.id}>
                    <TableCell className="whitespace-nowrap font-mono text-xs">{b.reference}</TableCell>
                    <TableCell>{b.students?.name} ({b.students?.age})</TableCell>
                    <TableCell>{b.students?.parent_name}{' '}
                      {b.students?.contact_phone && <a className="whitespace-nowrap underline-offset-2 hover:underline" href={'tel:' + b.students.contact_phone}>{b.students.contact_phone}</a>}
                    </TableCell>
                    <TableCell>{b.class_sessions?.class_types?.name} · {b.class_sessions?.venues?.name}</TableCell>
                    <TableCell className="whitespace-nowrap">{b.class_sessions && malaysiaTime(b.class_sessions.start_at)}</TableCell>
                    <TableCell>
                      <span className="flex flex-wrap gap-1">
                        <Status value={b.status} />
                        {b.reminder && b.status === 'CONFIRMED' && (
                          <Badge variant="outline" className={TONE[b.reminder]} title="Day-before reminder">
                            {REMINDER_LABEL[b.reminder] ?? b.reminder.toLowerCase()}
                          </Badge>
                        )}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      {canEdit && b.status === 'CONFIRMED' && (
                        <Button size="sm" variant="ghost" onClick={() => setChange({ booking: b, action: startOf(b) <= Date.now() ? 'COMPLETE' : 'RESCHEDULE', sessionId: '', reason: '' })}>Update</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {current && (page > 0 || current.total > 50) && (
          <div className="flex items-center gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>Page {page + 1} of {Math.max(1, Math.ceil(current.total / 50))}</span>
            <Button size="sm" variant="outline" disabled={(page + 1) * 50 >= current.total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
        {change && (
          <form aria-label="Update booking" className="grid gap-2 rounded-lg border border-primary p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]" onSubmit={async e => {
            e.preventDefault()
            // Cancel and no-show notify people and cannot be undone here.
            const verb = change.action === 'CANCEL' ? 'Cancel' : change.action === 'NO_SHOW' ? 'Mark as no show' : null
            if (verb && !window.confirm(`${verb} ${change.booking.reference}? This cannot be undone.`)) return
            void runChange(async () => {
              const done = await api(`/api/bookings/${change.booking.id}`, 'PATCH', {
                action: change.action, sessionId: change.sessionId, reason: change.reason, expectedRevision: change.booking.revision,
              })
              if (done) { toast.success(`${change.booking.reference} updated`); setChange(null) }
              await load()
            })
          }}>
            <label className="text-sm">{change.booking.reference}
              <select className={FIELD_CLASS} value={change.action} onChange={e => setChange({ ...change, action: e.target.value, sessionId: '' })}>
                <option value="RESCHEDULE">Reschedule</option><option value="CANCEL">Cancel</option>
                <option value="COMPLETE">Completed</option><option value="NO_SHOW">No show</option>
              </select>
            </label>
            {change.action === 'RESCHEDULE' ? (
              <BookingPicker key={change.booking.id} kind="sessions" label="New session" catalog={catalog} value={change.sessionId}
                onChange={sessionId => setChange({ ...change, sessionId })} />
            ) : <span />}
            <label className="text-sm">Reason<input required className={FIELD_CLASS} value={change.reason} onChange={e => setChange({ ...change, reason: e.target.value })} /></label>
            <div className="flex items-end gap-2 md:justify-end"><ActionButton type="submit" pending={changing}>Apply</ActionButton><Button type="button" variant="outline" onClick={() => setChange(null)}>Close</Button></div>
          </form>
        )}
        </div>
      </section>

      <section aria-labelledby="notices" className={PANEL_CLASS}>
        <header className={PANEL_HEADER_CLASS}><h2 id="notices" className="font-semibold">Coach notifications</h2></header>
        <div className="space-y-2 p-4">
        {data.notifications.length === 0 ? <p className={muted}>No notifications yet.</p> : data.notifications.map(n => (
          <details key={n.id} className="rounded-lg border border-border p-2 text-sm">
            <summary className="cursor-pointer"><Status value={n.status} /> {statusText(n.event)} · {n.coaches?.name ?? 'Coach group'} · {malaysiaTime(n.created_at)}</summary>
            <pre className="mt-2 text-xs whitespace-pre-wrap">{n.body}</pre>
            {canEdit && (n.status === 'FAILED' || n.status === 'UNKNOWN') && (
              <ActionButton size="sm" variant="outline" onClick={async () => {
                // UNKNOWN may already have been delivered: check the coach's chat first.
                // FAILED can also have reached the coach before the error, so both ask first.
                if (!window.confirm(n.status === 'UNKNOWN' ? 'Check the coach did not already receive this. Send again?'
                  : 'Send this notice to the coach again?')) return
                if (await api('/api/academy/actions', 'PATCH', { retryNotificationId: n.id })) await load()
              }}>Retry</ActionButton>
            )}
          </details>
        ))}
        </div>
      </section>
    </div>
  )
}
