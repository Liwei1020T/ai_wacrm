import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadTrialStats } from './trials'

describe('loadTrialStats', () => {
  it('preserves the exact total from SQL when only eight upcoming items are returned', async () => {
    const data = { booked: 1200, upcoming: Array.from({ length: 8 }), upcomingTotal: 12 }
    const rpc = vi.fn().mockResolvedValue({ data, error: null })
    const db = { rpc } as unknown as SupabaseClient
    await expect(loadTrialStats(db, 7)).resolves.toBe(data)
    expect(rpc).toHaveBeenCalledWith('dashboard_trial_stats', { p_days: 7 })
  })
})
