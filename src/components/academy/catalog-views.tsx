'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useCan } from '@/hooks/use-can'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { clock, groupPrices, weekOf, type PriceLine, type PriceRow, type ScheduleRow } from '@/lib/academy/views'
import { cn } from '@/lib/utils'
import { ActionButton } from './action-button'
import { api, FIELD_CLASS, RINGGIT } from './api'
import { EntityPanel } from './entity-panel'

type Named = { id: string; name: string }

async function all<T>(entity: string): Promise<T[] | null> {
  const rows: T[] = []
  for (let page = 0; ; page++) {
    const data = await api<{ rows: T[]; total: number }>(`/api/academy/${entity}?page=${page}`)
    if (!data) return null
    rows.push(...data.rows)
    if (!data.rows.length || rows.length >= data.total) return rows
  }
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).format(new Date())
const names = (rows: Named[]) => new Map(rows.map(r => [r.id, r.name]))

/** One page, two views: the overview by default, the editable table one click away. */
function Switch({ label, overview, table, children }: { label: string; overview: string; table: string; children: React.ReactNode }) {
  const [rows, setRows] = useState(false)
  return (
    <div className="space-y-3">
      <div role="group" aria-label={`${label} view`} className="flex gap-1">
        {[false, true].map(value => (
          <Button key={String(value)} size="sm" variant={rows === value ? 'secondary' : 'ghost'} aria-pressed={rows === value} onClick={() => setRows(value)}>
            {value ? table : overview}
          </Button>
        ))}
      </div>
      {rows ? <EntityPanel entity={label === 'Pricing' ? 'pricing_plans' : 'schedules'} /> : children}
    </div>
  )
}

export function PricingTab() {
  return <Switch label="Pricing" overview="By price group" table="All rows"><PriceGroups /></Switch>
}

export function ScheduleTab() {
  return <Switch label="Schedules" overview="Week" table="All rows"><WeekTimetable /></Switch>
}

function PriceGroups() {
  const canEdit = useCan('edit-settings')
  const [data, setData] = useState<{ prices: PriceRow[]; venues: Map<string, string>; classes: Map<string, string> } | null>(null)
  const [editing, setEditing] = useState<{ key: string; value: string } | null>(null)
  const load = useCallback(async () => {
    const [prices, venues, classes] = await Promise.all([all<PriceRow>('pricing_plans'), all<Named>('venues'), all<Named>('class_types')])
    if (prices && venues && classes) setData({ prices, venues: names(venues), classes: names(classes) })
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useTableRefresh(['pricing_plans'], load)

  if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>
  const groups = groupPrices(data.prices, today())
  if (!groups.length) return <p className="text-sm text-muted-foreground">No current prices. Add them under All rows.</p>

  const save = async (line: PriceLine) => {
    const amount = Number(editing?.value)
    if (!editing?.value.trim() || !Number.isFinite(amount) || amount < 0) return void toast.error('Enter an amount')
    if (line.ids.length > 1 && !window.confirm(`Change this price to ${RINGGIT.format(amount)} in ${line.ids.length} places? The AI quotes it from the next message.`)) return
    if (await api('/api/academy/pricing_plans', 'PATCH', { ids: line.ids, amount })) {
      toast.success('Price saved')
      setEditing(null)
      await load()
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Venues that charge the same are shown together: changing a price here changes it for all of them.</p>
      {groups.map((group, index) => {
        const where = group.venueIds.map(id => id ? data.venues.get(id) ?? 'Unknown venue' : 'Not tied to a venue').sort()
        const classes = [...new Set(group.lines.map(l => l.classId))].sort((a, b) => (data.classes.get(a) ?? '').localeCompare(data.classes.get(b) ?? ''))
        return (
          <section key={index} aria-label={`Price group ${index + 1}`} className="space-y-3 rounded-lg border border-border p-4">
            <div>
              <h3 className="text-sm font-medium">{where.length === 1 ? where[0] : `${where.length} venues`}</h3>
              {where.length > 1 && <p className="text-sm text-muted-foreground">{where.join(' · ')}</p>}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {classes.map(classId => (
                <div key={classId}>
                  <h4 className="text-xs font-medium text-muted-foreground">{data.classes.get(classId) ?? 'Unknown class'}</h4>
                  <ul className="divide-y divide-border">
                    {group.lines.filter(l => l.classId === classId).sort((a, b) => a.cycle.localeCompare(b.cycle)).map(line => (
                      <li key={line.key} className="flex min-h-9 items-center justify-between gap-3 py-1 text-sm">
                        <span className="min-w-0">{line.cycle}{line.from > today() && <span className="text-muted-foreground"> (from {line.from})</span>}</span>
                        {editing?.key === `${index}:${line.key}` ? (
                          <form className="flex shrink-0 items-center gap-1" onSubmit={e => { e.preventDefault(); void save(line) }}>
                            <input autoFocus type="number" min={0} step="0.01" aria-label={`Amount for ${line.cycle}`} className={cn(FIELD_CLASS, 'w-24')}
                              value={editing.value} onChange={e => setEditing({ key: editing.key, value: e.target.value })}
                              onKeyDown={e => { if (e.key === 'Escape') setEditing(null) }} />
                            <ActionButton type="submit" size="sm">Save</ActionButton>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                          </form>
                        ) : canEdit ? (
                          <button type="button" aria-label={`Change ${RINGGIT.format(line.amount)} for ${line.cycle}`} onClick={() => setEditing({ key: `${index}:${line.key}`, value: String(line.amount) })}
                            className="shrink-0 rounded-md px-2 py-1 tabular-nums underline decoration-dotted underline-offset-4 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            {RINGGIT.format(line.amount)}
                          </button>
                        ) : <span className="shrink-0 tabular-nums">{RINGGIT.format(line.amount)}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

type Coach = Named & { active: boolean }
type Assignment = { id: string; coach_id: string; schedule_id: string | null }

function WeekTimetable() {
  const canEdit = useCan('edit-settings')
  const [data, setData] = useState<{ rows: ScheduleRow[]; venues: Named[]; classes: Map<string, string>; coaches: Coach[]; assignments: Assignment[] } | null>(null)
  const [chosen, setChosen] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const load = useCallback(async () => {
    const [rows, venues, classes, coaches, assignments] = await Promise.all([
      all<ScheduleRow>('schedules'), all<Named>('venues'), all<Named>('class_types'), all<Coach>('coaches'), all<Assignment>('coach_assignments'),
    ])
    if (rows && venues && classes && coaches && assignments) setData({ rows, venues, classes: names(classes), coaches, assignments })
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useTableRefresh(['schedules', 'coaches', 'coach_assignments'], load)

  if (!data) return <p role="status" className="text-sm text-muted-foreground">Loading…</p>
  const venues = data.venues.filter(v => data.rows.some(r => r.venue_id === v.id && r.active))
  if (!venues.length) return <p className="text-sm text-muted-foreground">No classes yet. Add them under All rows.</p>
  const venue = venues.find(v => v.id === chosen) ?? venues[0]
  const week = weekOf(data.rows, venue.id, today())
  const coachNames = names(data.coaches)
  const coachesOf = (scheduleId: string) => data.assignments.filter(a => a.schedule_id === scheduleId)
  const uncovered = week.flat().filter(r => !coachesOf(r.id).length).length
  const open = week.flat().find(r => r.id === openId)
  const taken = new Set(open ? coachesOf(open.id).map(a => a.coach_id) : [])
  const choices = (current?: string) => data.coaches.filter(c => c.id === current || (c.active && !taken.has(c.id)))
    .map(c => <option key={c.id} value={c.id}>{c.name}</option>)
  const change = async (method: 'POST' | 'PATCH' | 'DELETE', body: object) => {
    if (await api('/api/academy/coach_assignments', method, body)) { toast.success('Saved'); await load() }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <select aria-label="Venue" className={cn(FIELD_CLASS, 'w-auto max-w-full')} value={venue.id} onChange={e => setChosen(e.target.value)}>
          {venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
        <span role="status" className="text-sm text-muted-foreground tabular-nums">
          {week.flat().length} {week.flat().length === 1 ? 'class' : 'classes'} a week{uncovered > 0 && ` · ${uncovered} without a coach`}
        </span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-7">
        {week.map((classes, day) => (
          <section key={DAYS[day]} aria-label={DAYS[day]} className={cn('rounded-lg border border-border p-2', !classes.length && 'hidden sm:block')}>
            <h3 className="pb-1 text-xs font-medium text-muted-foreground">{DAYS[day]}</h3>
            {classes.length ? (
              <ul className="space-y-1">
                {classes.map(row => (
                  <li key={row.id}>
                    <button type="button" disabled={!canEdit} onClick={() => setOpenId(row.id)}
                      className="w-full rounded-md bg-muted px-2 py-1.5 text-left text-xs enabled:hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      <span className="block font-medium tabular-nums">{clock(row.start_time)}–{clock(row.end_time)}</span>
                      <span className="block">{data.classes.get(row.class_type_id) ?? 'Unknown class'}</span>
                      {coachesOf(row.id).length
                        ? <span className="block text-muted-foreground">{coachesOf(row.id).map(a => coachNames.get(a.coach_id) ?? 'Unknown coach').join(', ')}</span>
                        : <span className="block text-amber-700 dark:text-amber-300">No coach</span>}
                      {!row.trial_available && <span className="block text-muted-foreground">No trials</span>}
                      {canEdit && <span className="sr-only">Change coaches</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : <p className="text-xs text-muted-foreground">—</p>}
          </section>
        ))}
      </div>
      <p className="text-sm">
        <Link href="/academy?tab=coach_assignments" className="text-muted-foreground underline">All coach assignments, including one-off classes</Link>
      </p>

      <Dialog open={open !== undefined} onOpenChange={isOpen => !isOpen && setOpenId(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Coaches</DialogTitle></DialogHeader>
          {open && (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">
                {DAYS[(Number(open.weekday) + 6) % 7]} {clock(open.start_time)}–{clock(open.end_time)} · {data.classes.get(open.class_type_id)} · {venue.name}
              </p>
              {coachesOf(open.id).map(a => (
                <div key={a.id} className="flex items-center gap-2">
                  <select aria-label="Coach" className={FIELD_CLASS} value={a.coach_id} onChange={e => void change('PATCH', { id: a.id, coach_id: e.target.value })}>
                    {choices(a.coach_id)}
                  </select>
                  <ActionButton variant="ghost" size="sm" onClick={() => change('DELETE', { id: a.id })}>Remove</ActionButton>
                </div>
              ))}
              <select aria-label="Add a coach" className={FIELD_CLASS} value=""
                onChange={e => e.target.value && void change('POST', { coach_id: e.target.value, schedule_id: open.id, notify: true, priority: 1 })}>
                <option value="">Add a coach…</option>
                {choices()}
              </select>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
