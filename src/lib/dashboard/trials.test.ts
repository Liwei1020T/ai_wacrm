import { describe, expect, it } from 'vitest'
import { summarizeTrials } from './trials'

const now = Date.parse('2026-12-10T04:00:00Z')
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString()
const row = (id: string, status: string, hours: number) => ({
  id, status, students: { name: id, age: 9 },
  class_sessions: { start_at: at(hours), venues: { name: 'Arena' }, class_types: { name: 'Small Group' } },
})

describe('summarizeTrials', () => {
  it('counts bookings, no-shows, upcoming trials and open actions', () => {
    const stats = summarizeTrials(
      now, 7,
      [{ created_at: at(-1) }, { created_at: at(-24 * 6) }, { created_at: at(-24 * 8) }, { created_at: at(-24 * 20) }],
      [row('late', 'CONFIRMED', 48), row('soon', 'CONFIRMED', 2), row('past', 'NO_SHOW', -24), row('done', 'COMPLETED', -5),
        row('cancelled', 'CANCELLED', 3), row('old', 'NO_SHOW', -24 * 9)],
      [{ kind: 'COACH_UNASSIGNED' }, { kind: 'REPLY_FAILED' }],
    )
    expect(stats).toMatchObject({ booked: 2, bookedPrevious: 1, noShow: 1, finished: 2, needCoach: 1, openActions: 2 })
    expect(stats.upcoming.map((t) => t.id)).toEqual(['soon', 'late'])
  })
})
