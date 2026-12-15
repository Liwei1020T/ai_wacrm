'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button, buttonVariants } from '@/components/ui/button'
import { ActionButton, usePending } from './action-button'
import { isTrialTaskOutcome, TRIAL_TASK_OUTCOMES } from '@/lib/academy/trial-task-outcomes'
import { api, FIELD_CLASS, malaysiaTime, PANEL_CLASS } from './api'
import { scrollFade } from '@/lib/scroll-fade'

const FILTERS = {
  all: 'All open',
  attendance: 'Awaiting result',
  coach: 'Needs coach',
  reminder: 'Manual reminder',
  delivery: 'Delivery issues',
  history: 'History',
} as const
type Category = keyof typeof FILTERS

interface Task {
  id: string
  category: Exclude<Category, 'all' | 'history'> | 'other'
  kind: string
  detail: string
  happened_at: string
  booking_id: string | null
  reference: string | null
  student: string | null
  conversation_id: string | null
  resolved_at: string | null
  resolved_by: string | null
  action_id: string | null
  outcome: string | null
  note: string | null
}

const LABELS: Record<string, string> = {
  ATTENDANCE_PENDING: 'Record attendance',
  COACH_NOTICE_SETUP: 'Coach notification not configured · contact the coach manually',
  COACH_UNASSIGNED: 'Assign a coach',
  TRIAL_REMINDER_MANUAL: 'Remind by hand',
  NOTIFICATION_UNKNOWN: 'Coach delivery unknown',
  NOTIFICATION_FAILED: 'Coach notification failed',
  REPLY_UNKNOWN: 'Customer delivery unknown',
  REPLY_FAILED: 'Customer message failed',
  SESSION_CHANGED: 'Session changed',
  BOOKING_FAILED: 'Booking failed',
  RESULT_PENDING: 'Previous trial needs a result',
  HANDOFF: 'Customer needs staff',
  COMPLETE: 'Completed',
  NO_SHOW: 'No show',
}

export function TrialWorkbench({ canEdit, refreshed, initial }: { canEdit: boolean; refreshed: object | null; initial?: string }) {
  const [category, setCategory] = useState<Category>(initial && Object.hasOwn(FILTERS, initial) ? initial as Category : 'all')
  const [counts, setCounts] = useState<{ tasks: Task[]; more: boolean } | null>(null)
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<{ key: string; data: { tasks: Task[]; more: boolean } | null }>()
  const [revision, setRevision] = useState(0)
  const reload = () => setRevision(value => value + 1)
  const key = `${category}:${page}`

  useEffect(() => {
    let active = true
    void api<{ tasks: Task[]; more: boolean }>(`/api/bookings/tasks?category=${category}&page=${page}`)
      .then(data => {
        if (!active) return
        setResult({ key, data })
        if (category === 'all' && page === 0) setCounts(data) // the same request the counts use
      })
    return () => { active = false }
  }, [category, page, key, refreshed, revision])

  // Open-task counts per view, from the first page of "All open".
  // shortcut: past 25 open tasks the counts show "25+"; add a count query if the backlog grows that large.
  useEffect(() => {
    if (category === 'all' && page === 0) return // the list request above already gives them
    let active = true
    void api<{ tasks: Task[]; more: boolean }>('/api/bookings/tasks?category=all&page=0').then(data => { if (active) setCounts(data) })
    return () => { active = false }
  }, [category, page, refreshed, revision])
  const countOf = (filter: Category) => {
    if (!counts || filter === 'history') return null
    const n = filter === 'all' ? counts.tasks.length : counts.tasks.filter(t => t.category === filter).length
    return n === 0 ? null : counts.more ? `${n}+` : String(n)
  }
  const choose = (filter: Category) => {
    setCategory(filter)
    setPage(0)
    const url = new URL(window.location.href)
    if (filter === 'all') url.searchParams.delete('tasks'); else url.searchParams.set('tasks', filter)
    window.history.replaceState(null, '', url)
  }

  const current = result?.key === key ? result : undefined

  return (
    <section id="trial-workbench" aria-labelledby="trial-workbench-heading" className={PANEL_CLASS}>
      <header className="space-y-3 border-b border-border px-4 py-3">
        <h2 id="trial-workbench-heading" className="font-semibold">Trial workbench</h2>
        <div role="group" aria-label="Filter trial tasks" onScroll={scrollFade.onScroll}
          className={`-mx-1 flex gap-1.5 overflow-x-auto pl-1 pr-6 sm:flex-wrap sm:pr-1 sm:[mask-image:none] [&>*]:shrink-0 ${scrollFade.className}`}>
          {(Object.keys(FILTERS) as Category[]).map(filter => (
            <Button key={filter} type="button" size="sm" variant={filter === category ? 'secondary' : 'ghost'}
              aria-pressed={filter === category} onClick={() => choose(filter)}>
              {FILTERS[filter]}
              {countOf(filter) && <Badge variant="outline" className="ml-1.5 tabular-nums">{countOf(filter)}</Badge>}
            </Button>
          ))}
        </div>
      </header>
      <div className="px-4 py-3">
        {!current ? <p role="status" className="text-sm text-muted-foreground">Loading tasks…</p>
          : !current.data ? <p role="alert" className="text-sm text-destructive">
            Could not load tasks. <button className="underline" onClick={reload}>Retry</button>
          </p>
          : current.data.tasks.length === 0 ? <p className="py-2 text-sm text-muted-foreground">
            {category === 'history' ? 'No completed tasks yet.' : 'No open tasks in this view.'}
          </p>
          : <ul className="divide-y divide-border">
            {current.data.tasks.map(task => <TaskRow key={task.id} task={task} canEdit={canEdit}
              onSaved={reload} />)}
          </ul>}
        {(page > 0 || current?.data?.more) && (
          <div className="mt-3 flex items-center gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span>Page {page + 1}</span>
            <Button size="sm" variant="outline" disabled={!current?.data?.more} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </div>
    </section>
  )
}

function TaskRow({ task, canEdit, onSaved }: { task: Task; canEdit: boolean; onSaved: () => void }) {
  const [pending, run] = usePending()
  const [editing, setEditing] = useState(false)
  const [outcome, setOutcome] = useState('')
  const [note, setNote] = useState('')
  const showOutcome = task.category === 'reminder' || task.category === 'delivery'
  const save = async (id: string, details?: { outcome: string; note: string }) => {
    if (!await api('/api/academy/actions', 'PATCH', { resolveId: id, ...details })) return
    toast.success(details ? 'Outcome recorded' : 'Task marked done')
    setEditing(false)
    setOutcome('')
    setNote('')
    onSaved()
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{LABELS[task.kind] ?? task.kind.replaceAll('_', ' ')}</span>
          {task.reference && <Badge variant="outline">{task.reference}</Badge>}
          {task.student && <span>{task.student}</span>}
          {isTrialTaskOutcome(task.outcome) && <Badge variant="secondary">{TRIAL_TASK_OUTCOMES[task.outcome]}</Badge>}
        </div>
        {task.detail && !/^[0-9a-f-]{36}$/i.test(task.detail) && task.detail !== task.reference
          && <p className="break-words text-muted-foreground">{task.detail}</p>}
        {task.note && <p className="whitespace-pre-wrap break-words text-muted-foreground">{task.note}</p>}
        <p className="text-xs text-muted-foreground">
          {malaysiaTime(task.resolved_at ?? task.happened_at)}{task.resolved_by && ` · ${task.resolved_by}`}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {task.kind === 'COACH_NOTICE_SETUP' && !task.resolved_at && canEdit &&
          <Link href="/academy?tab=settings#coach-notices-title" className="underline">Notification settings</Link>}
        {task.kind === 'COACH_UNASSIGNED' && !task.resolved_at && (
          <Link href="/academy?tab=coach_assignments" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Coach assignments</Link>
        )}
        {task.kind === 'SESSION_CHANGED' && !task.resolved_at && (
          <Link href="/academy?tab=class_sessions" className={buttonVariants({ variant: 'outline', size: 'sm' })}>Open sessions</Link>
        )}
        {task.booking_id && <Link href={`/trials?booking=${task.booking_id}${task.kind === 'ATTENDANCE_PENDING' ? '&result=1' : ''}#bookings`}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}>
          {task.kind === 'ATTENDANCE_PENDING' ? 'Record result' : 'Open booking'}
        </Link>}
        {task.conversation_id && <Link href={`/inbox?c=${task.conversation_id}`}
          className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Open chat</Link>}
        {canEdit && !task.resolved_at && task.action_id && (
          showOutcome
            ? <Button size="sm" variant="outline" type="button" onClick={() => setEditing(true)} aria-expanded={editing}>Record outcome</Button>
            : <ActionButton size="sm" variant="ghost" pending={pending} onClick={() => void run(() => save(task.action_id!))}>Mark done</ActionButton>
        )}
      </div>
      {editing && canEdit && !task.resolved_at && task.action_id && (
        <form className="grid w-full gap-2 sm:grid-cols-[auto_1fr_auto]" onSubmit={e => {
          e.preventDefault()
          const id = task.action_id
          if (id && isTrialTaskOutcome(outcome)) void run(() => save(id, { outcome, note }))
        }}>
          <select aria-label="Outcome" required className={FIELD_CLASS} value={outcome} onChange={e => setOutcome(e.target.value)}>
            <option value="">Choose outcome</option>
            {Object.entries(TRIAL_TASK_OUTCOMES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <input aria-label="Outcome note" placeholder="Optional note" maxLength={500} className={FIELD_CLASS} value={note} onChange={e => setNote(e.target.value)} />
          <div className="flex gap-1">
            <ActionButton size="sm" type="submit" pending={pending}>Save outcome</ActionButton>
            <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      )}
    </li>
  )
}
