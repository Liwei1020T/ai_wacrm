import { describe, expect, it } from 'vitest'
import { clock, groupPrices, weekOf, type PriceRow, type ScheduleRow, isBlankTemplate, missingInfo } from './views'

const price = (id: string, venue: string | null, amount: number | string, extra: Partial<PriceRow> = {}): PriceRow =>
  ({ id, venue_id: venue, amount, class_type_id: 'kids', billing_cycle: 'month', effective_from: '2026-01-01', effective_to: null, active: true, ...extra })

describe('groupPrices', () => {
  it('puts venues with the same prices together and keeps their row ids', () => {
    const groups = groupPrices([
      price('1', 'a', 100), price('2', 'b', '100.00'), price('3', 'c', 120),
      price('4', 'a', 80, { billing_cycle: 'registration' }), price('5', 'b', 80, { billing_cycle: 'registration' }),
      price('6', null, 100),
    ], '2026-12-12')
    expect(groups[0].venueIds).toEqual(['a', 'b'])
    expect(groups[0].lines.map(l => [l.cycle, l.amount, l.ids])).toEqual([['month', 100, ['1', '2']], ['registration', 80, ['4', '5']]])
    // Same amount but not tied to a venue: its own group.
    expect(groups.map(g => g.venueIds)).toEqual([['a', 'b'], ['c'], [null]])
  })

  it('leaves out inactive and ended prices', () => {
    expect(groupPrices([price('1', 'a', 1, { active: false }), price('2', 'a', 2, { effective_to: '2026-01-02' })], '2026-12-12')).toEqual([])
  })
})

describe('weekOf', () => {
  const row = (id: string, weekday: number, start: string, extra: Partial<ScheduleRow> = {}): ScheduleRow =>
    ({ id, venue_id: 'a', class_type_id: 'kids', weekday, start_time: start, end_time: '23:00', trial_available: true, effective_to: null, active: true, ...extra })

  it('lists one venue Monday first, in time order, running classes only', () => {
    const week = weekOf([
      row('sun', 0, '09:00'), row('late', 1, '15:00'), row('early', 1, '09:00'),
      row('other', 1, '09:00', { venue_id: 'b' }), row('off', 2, '09:00', { active: false }),
    ], 'a', '2026-12-12')
    expect(week.map(day => day.map(r => r.id))).toEqual([['early', 'late'], [], [], [], [], [], ['sun']])
  })

  it('writes times the way staff say them', () => {
    expect([clock('09:00:00'), clock('12:00'), clock('13:30'), clock('00:00')]).toEqual(['9am', '12pm', '1:30pm', '12am'])
  })
})

describe('missing information', () => {
  it('counts only active rows that are not filled in', () => {
    const venues = [{ id: 'a', active: true }, { id: 'b', active: true, maps_url: 'https://maps' }, { id: 'c', active: false }]
    expect(missingInfo('venues', venues)).toMatchObject({ ids: ['a'], message: expect.stringContaining('1 of 2 venues has') })
    expect(missingInfo('class_types', [{ id: 'a', active: true, description: 'x', min_age: 7 }])).toBeNull()
    expect(missingInfo('areas', venues)).toBeNull()
  })
  it('stops asking for coach opt-ins once notices go to a group', () => {
    const coaches = [{ id: 'a', active: true, notify_opt_in: false }, { id: 'b', active: true, notify_opt_in: true }]
    expect(missingInfo('coaches', coaches)?.ids).toEqual(['a'])
    expect(missingInfo('coaches', coaches, true)).toBeNull()
  })
  it('spots an unanswered template', () => {
    expect(isBlankTemplate('答 / Answer: （待填写 / to fill in）')).toBe(true)
    expect(isBlankTemplate('We accept bank transfer.')).toBe(false)
  })
})
