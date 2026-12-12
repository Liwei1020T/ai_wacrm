import type { SupabaseClient } from '@supabase/supabase-js'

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
  upcomingTotal: number
  needCoach: number
  openActions: number
}

export async function loadTrialStats(db: SupabaseClient, days: number): Promise<TrialStats> {
  const { data, error } = await db.rpc('dashboard_trial_stats', { p_days: days })
  if (error) throw error
  return data as TrialStats
}
