'use client'

import { useCallback, useEffect, useState } from 'react'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCan } from '@/hooks/use-can'
import { toast } from 'sonner'
import { ActionButton, usePending } from './action-button'
import { api, FIELD_CLASS, malaysiaTime } from './api'

interface Session { id: string; start_at: string; status: string; trial_available: boolean }
interface Booking {
  id: string; reference: string; status: string; revision: number; source: string; session_id: string
  /** Day-before reminder: QUEUED, SENT, FAILED, SKIPPED or MANUAL; null until the day before. */
  reminder: string | null
  students: { name: string; age: number; parent_name: string | null; contact_phone: string } | null
  class_sessions: { start_at: string; venues: { name: string } | null; class_types: { name: string } | null } | null
}
interface Data {
  bookings: Booking[]; total: number
  actions: { id: string; kind: string; detail: string; created_at: string }[]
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
  <Badge variant="outline" className={TONE[value]}>{value.replace('_', ' ').toLowerCase()}</Badge>

const LIVE_TABLES = ['trial_bookings', 'action_items', 'coach_notifications', 'class_sessions', 'students'] as const

export function TrialsView() {
  const canEdit = useCan('edit-settings')
  const [data, setData] = useState<Data | null>(null)
  const [failed, setFailed] = useState(false)
  const [sessions, setSessions] = useState<Session[]>([])
  const [students, setStudents] = useState<{ id: string; name: string; age: number }[]>([])
  const [now] = useState(() => Date.now())
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState('')
  const [create, setCreate] = useState({ studentId: '', sessionId: '', reason: '' })
  const [change, setChange] = useState<{ booking: Booking; action: string; sessionId: string; reason: string } | null>(null)
  const [creating, runCreate] = usePending()
  const [changing, runChange] = usePending()

  const load = useCallback(async () => {
    const [main, s, st] = await Promise.all([
      api<Data>(`/api/bookings?page=${page}`),
      api<{ rows: Session[] }>('/api/academy/class_sessions'),
      api<{ rows: { id: string; name: string; age: number }[] }>('/api/academy/students'),
    ])
    setFailed(!main)
    if (main) setData(main)
    setSessions(s?.rows.filter(row => row.status === 'SCHEDULED' && row.trial_available && Date.parse(row.start_at) > Date.now()) ?? [])
    setStudents(st?.rows ?? [])
  }, [page])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useTableRefresh(LIVE_TABLES, load)

  if (!data) {
    return failed ? <p role="alert" className="text-sm text-destructive">Could not load. <button className="underline" onClick={() => void load()}>Retry</button></p>
      : <div role="status" aria-label="Loading" className="space-y-2">{[0, 1, 2].map(i => <div key={i} className="h-16 rounded-lg bg-muted motion-safe:animate-pulse" />)}</div>
  }
  const startOf = (b: Booking) => Date.parse(b.class_sessions?.start_at ?? '')
  const upcoming = data.bookings.filter(b => b.status === 'CONFIRMED' && startOf(b) > now).length
  const awaiting = data.bookings.filter(b => b.status === 'CONFIRMED' && startOf(b) <= now).length
  const visible = data.bookings.filter(b => !status || b.status === status)
  const sessionOptions = sessions.map(s => <option key={s.id} value={s.id}>{malaysiaTime(s.start_at)}</option>)

  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[['Upcoming trials', upcoming], ['Awaiting result', awaiting], ['Action required', data.actions.length],
          ['Failed sends', data.notifications.filter(n => n.status === 'FAILED' || n.status === 'UNKNOWN').length]].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border p-3">
            <dt className={muted}>{label}</dt>
            <dd className={`text-2xl font-semibold tabular-nums ${label !== 'Upcoming trials' && Number(value) > 0 ? 'text-destructive' : ''}`}>{value}</dd>
          </div>
        ))}
      </dl>

      {data.actions.length > 0 && (
        <section aria-labelledby="actions" className="space-y-2">
          <h2 id="actions" className="font-semibold">Action required</h2>
          {data.actions.map(a => (
            <div key={a.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-2 text-sm">
              <Badge variant="outline">{a.kind}</Badge><span>{a.detail}</span><span className={muted}>{malaysiaTime(a.created_at)}</span>
              <div className="flex-1" />
              {canEdit && <ActionButton size="sm" variant="ghost" onClick={async () => {
                if (await api('/api/academy/actions', 'PATCH', { resolveId: a.id })) await load()
              }}>Mark done</ActionButton>}
            </div>
          ))}
        </section>
      )}

      {canEdit && (
        <form aria-label="New booking" className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-4" onSubmit={async e => {
          e.preventDefault()
          void runCreate(async () => {
            if (!await api('/api/bookings', 'POST', create)) return
            toast.success('Trial booked')
            setCreate({ studentId: '', sessionId: '', reason: '' })
            await load()
          })
        }}>
          <label className="text-sm">Student
            <select required className={FIELD_CLASS} value={create.studentId} onChange={e => setCreate({ ...create, studentId: e.target.value })}>
              <option value="">—</option>
              {students.map(s => <option key={s.id} value={s.id}>{s.name} ({s.age})</option>)}
            </select>
          </label>
          <label className="text-sm">Session
            <select required className={FIELD_CLASS} value={create.sessionId} onChange={e => setCreate({ ...create, sessionId: e.target.value })}>
              <option value="">—</option>{sessionOptions}
            </select>
          </label>
          <label className="text-sm">Reason / note<input className={FIELD_CLASS} value={create.reason} onChange={e => setCreate({ ...create, reason: e.target.value })} /></label>
          <div className="flex items-end"><ActionButton type="submit" pending={creating}>Book trial</ActionButton></div>
        </form>
      )}

      <section aria-labelledby="bookings" className="space-y-2">
        <div className="flex items-center gap-2">
          <h2 id="bookings" className="font-semibold">Bookings</h2>
          <div className="w-40"><select aria-label="Filter by status" className={FIELD_CLASS} value={status} onChange={e => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {['CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'].map(s => <option key={s}>{s}</option>)}
          </select></div>
        </div>
        {visible.length === 0 ? <p className={muted}>No bookings.</p> : (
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
                    <TableCell>{b.students?.parent_name} {b.students?.contact_phone}</TableCell>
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
                        <Button size="sm" variant="ghost" onClick={() => setChange({ booking: b, action: 'CANCEL', sessionId: '', reason: '' })}>Update</Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        {data.total > 50 && (
          <div className="flex items-center gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>Page {page + 1} of {Math.ceil(data.total / 50)}</span>
            <Button size="sm" variant="outline" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
        {change && (
          <form aria-label="Update booking" className="grid gap-2 rounded-lg border border-primary p-3 sm:grid-cols-4" onSubmit={async e => {
            e.preventDefault()
            void runChange(async () => {
              const done = await api(`/api/bookings/${change.booking.id}`, 'PATCH', {
                action: change.action, sessionId: change.sessionId, reason: change.reason, expectedRevision: change.booking.revision,
              })
              if (done) { toast.success(`${change.booking.reference} updated`); setChange(null) }
              await load()
            })
          }}>
            <label className="text-sm">{change.booking.reference}
              <select className={FIELD_CLASS} value={change.action} onChange={e => setChange({ ...change, action: e.target.value })}>
                <option value="RESCHEDULE">Reschedule</option><option value="CANCEL">Cancel</option>
                <option value="COMPLETE">Completed</option><option value="NO_SHOW">No show</option>
              </select>
            </label>
            {change.action === 'RESCHEDULE' ? (
              <label className="text-sm">New session
                <select required className={FIELD_CLASS} value={change.sessionId} onChange={e => setChange({ ...change, sessionId: e.target.value })}>
                  <option value="">—</option>{sessionOptions}
                </select>
              </label>
            ) : <span />}
            <label className="text-sm">Reason<input required className={FIELD_CLASS} value={change.reason} onChange={e => setChange({ ...change, reason: e.target.value })} /></label>
            <div className="flex items-end gap-2"><ActionButton type="submit" pending={changing}>Apply</ActionButton><Button type="button" variant="outline" onClick={() => setChange(null)}>Close</Button></div>
          </form>
        )}
      </section>

      <section aria-labelledby="notices" className="space-y-2">
        <h2 id="notices" className="font-semibold">Coach notifications</h2>
        {data.notifications.length === 0 ? <p className={muted}>No notifications yet.</p> : data.notifications.map(n => (
          <details key={n.id} className="rounded-lg border border-border p-2 text-sm">
            <summary className="cursor-pointer"><Status value={n.status} /> {n.event} · {n.coaches?.name ?? 'Coach group'} · {malaysiaTime(n.created_at)}</summary>
            <pre className="mt-2 text-xs whitespace-pre-wrap">{n.body}</pre>
            {canEdit && (n.status === 'FAILED' || n.status === 'UNKNOWN') && (
              <ActionButton size="sm" variant="outline" onClick={async () => {
                // UNKNOWN may already have been delivered: check the coach's chat first.
                if (n.status === 'UNKNOWN' && !window.confirm('Check the coach did not already receive this. Send again?')) return
                if (await api('/api/academy/actions', 'PATCH', { retryNotificationId: n.id })) await load()
              }}>Retry</ActionButton>
            )}
          </details>
        ))}
      </section>
    </div>
  )
}
