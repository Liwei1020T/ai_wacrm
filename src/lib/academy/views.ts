// How the Pricing and Schedules pages group their rows. Pure, so it can be tested.

export type PriceRow = {
  id: string; class_type_id: string; venue_id: string | null; amount: number | string; billing_cycle: string
  effective_from: string; effective_to: string | null; active: boolean
}
export type PriceLine = { key: string; classId: string; cycle: string; amount: number; from: string; ids: string[] }
export type PriceGroup = { venueIds: (string | null)[]; lines: PriceLine[] }

const signature = (row: PriceRow) => [row.class_type_id, row.billing_cycle, Number(row.amount), row.effective_from, row.effective_to ?? ''].join('|')

/** Venues charging exactly the same current prices form one group; prices not tied to a venue stay on their own. */
export function groupPrices(rows: PriceRow[], today: string): PriceGroup[] {
  const venues = new Map<string | null, PriceRow[]>()
  for (const row of rows) {
    if (!row.active || (row.effective_to && row.effective_to < today)) continue
    venues.set(row.venue_id, [...venues.get(row.venue_id) ?? [], row])
  }
  const groups = new Map<string, { venueIds: (string | null)[]; rows: PriceRow[] }>()
  for (const [venueId, list] of venues) {
    const key = `${venueId === null}:${list.map(signature).sort().join(';')}`
    const group = groups.get(key) ?? { venueIds: [], rows: [] }
    group.venueIds.push(venueId)
    group.rows.push(...list)
    groups.set(key, group)
  }
  return [...groups.values()].map(group => {
    const lines = new Map<string, PriceLine>()
    for (const row of group.rows) {
      const key = signature(row)
      const line = lines.get(key) ?? { key, classId: row.class_type_id, cycle: row.billing_cycle, amount: Number(row.amount), from: row.effective_from, ids: [] }
      line.ids.push(row.id)
      lines.set(key, line)
    }
    return { venueIds: group.venueIds, lines: [...lines.values()] }
  }).sort((a, b) => b.venueIds.length - a.venueIds.length)
}

export type ScheduleRow = {
  id: string; venue_id: string; class_type_id: string; weekday: number | string; start_time: string; end_time: string
  trial_available: boolean; effective_to: string | null; active: boolean
}

/** One venue's running classes, Monday first, each day in time order. */
export function weekOf(rows: ScheduleRow[], venueId: string, today: string): ScheduleRow[][] {
  const running = rows.filter(r => r.venue_id === venueId && r.active && (!r.effective_to || r.effective_to >= today))
  // Stored weekdays count from Sunday = 0.
  return [1, 2, 3, 4, 5, 6, 0].map(day => running.filter(r => Number(r.weekday) === day).sort((a, b) => a.start_time.localeCompare(b.start_time)))
}

/** "09:00:00" → "9am", "13:30" → "1:30pm". */
export function clock(time: string) {
  const [h, m] = time.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h < 12 ? 'am' : 'pm'}`
}

type Record_ = Record<string, unknown>

/** What an admin has not filled in on a list, and what that costs. `hasCoachGroup`: notices then go to the group. */
export function missingInfo(entity: string, rows: Record_[], hasCoachGroup = false): { ids: string[]; message: string } | null {
  const active = rows.filter(r => r.active)
  const say = (list: Record_[], one: string, many: string, cost: string) =>
    list.length ? { ids: list.map(r => String(r.id)), message: `${list.length} of ${active.length} ${list.length === 1 ? one : many}${cost}` } : null
  if (entity === 'venues') return say(active.filter(r => !r.address && !r.maps_url), 'venues has', 'venues have',
    ' no address or map link, so the AI can only give parents the venue name.')
  if (entity === 'class_types') return say(active.filter(r => !r.description || (r.min_age == null && r.max_age == null)), 'classes has', 'classes have',
    ' no description or no age range, so the AI cannot suggest a class by age.')
  if (entity === 'coaches' && !hasCoachGroup) return say(active.filter(r => !r.notify_opt_in), 'coaches gets', 'coaches get',
    ' no trial notices. Tick “Agreed to notifications” for those who agreed, or set a coach group in AI settings.')
  return null
}

/** A knowledge document with a question nobody has answered yet. */
export const isBlankTemplate = (content: string) => /待填写|to fill in/i.test(content)
