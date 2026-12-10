import type { SupabaseClient } from '@supabase/supabase-js'

const DAY_MS = 86_400_000
const UPCOMING_DAYS = 7

export interface UpcomingTrial {
  id: string
  startAt: string
  student: string
  age: number | null
  className: string | null
  venue: string | null
}

export interface TrialStats {
  booked: number
  bookedPrevious: number
  noShow: number
  finished: number
  upcoming: UpcomingTrial[]
  needCoach: number
  openActions: number
}

interface SessionRow {
  id: string
  status: string
  students: { name: string; age: number } | null
  class_sessions: { start_at: string; venues: { name: string } | null; class_types: { name: string } | null } | null
}

/** Pure part of the loader, so the counting rules are testable without a database. */
export function summarizeTrials(
  now: number,
  days: number,
  created: { created_at: string }[],
  sessions: SessionRow[],
  actions: { kind: string }[],
): TrialStats {
  const since = now - days * DAY_MS
  const createdAt = created.map((r) => Date.parse(r.created_at))
  const finished = sessions.filter(
    (r) => (r.status === 'COMPLETED' || r.status === 'NO_SHOW') && Date.parse(r.class_sessions!.start_at) >= since,
  )
  return {
    booked: createdAt.filter((t) => t >= since).length,
    bookedPrevious: createdAt.filter((t) => t < since && t >= since - days * DAY_MS).length,
    noShow: finished.filter((r) => r.status === 'NO_SHOW').length,
    finished: finished.length,
    upcoming: sessions
      .filter((r) => r.status === 'CONFIRMED' && Date.parse(r.class_sessions!.start_at) > now)
      .sort((a, b) => Date.parse(a.class_sessions!.start_at) - Date.parse(b.class_sessions!.start_at))
      .map((r) => ({
        id: r.id,
        startAt: r.class_sessions!.start_at,
        student: r.students?.name ?? '—',
        age: r.students?.age ?? null,
        className: r.class_sessions!.class_types?.name ?? null,
        venue: r.class_sessions!.venues?.name ?? null,
      })),
    needCoach: actions.filter((a) => a.kind === 'COACH_UNASSIGNED').length,
    openActions: actions.length,
  }
}

export async function loadTrialStats(db: SupabaseClient, days: number, now = Date.now()): Promise<TrialStats> {
  const iso = (ms: number) => new Date(ms).toISOString()
  // shortcut: one page of 1000 rows per query, enough for one academy; paginate if bookings outgrow it.
  const [created, sessions, actions] = await Promise.all([
    db.from('trial_bookings').select('created_at').gte('created_at', iso(now - 2 * days * DAY_MS)).limit(1000),
    db.from('trial_bookings')
      .select('id, status, students(name, age), class_sessions!inner(start_at, venues(name), class_types(name))')
      .gte('class_sessions.start_at', iso(now - days * DAY_MS))
      .lte('class_sessions.start_at', iso(now + UPCOMING_DAYS * DAY_MS))
      .limit(1000),
    db.from('action_items').select('kind').is('resolved_at', null).limit(1000),
  ])
  const failed = created.error ?? sessions.error ?? actions.error
  if (failed) throw failed
  return summarizeTrials(now, days, created.data ?? [], (sessions.data ?? []) as unknown as SessionRow[], actions.data ?? [])
}
