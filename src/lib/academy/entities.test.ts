import { describe, expect, it } from 'vitest'
import { parseRow, toMalaysiaInput, toMalaysiaInstant } from './entities'

describe('academy row validation', () => {
  it('drops unknown columns such as account_id', () => {
    expect(parseRow('areas', { code: 'PG', name: ' Penang ', account_id: 'other', id: 'x' }, false))
      .toEqual({ row: { code: 'PG', name: 'Penang' } })
  })
  it('requires fields on create and rejects bad values', () => {
    expect(parseRow('areas', { code: 'PG' }, false)).toHaveProperty('error')
    expect(parseRow('coaches', { phone: '' }, true)).toHaveProperty('error')
    expect(parseRow('class_types', { min_age: 'six' }, true)).toHaveProperty('error')
    expect(parseRow('class_sessions', { status: 'DELETED' }, true)).toHaveProperty('error')
  })
  it('reads session times as Malaysia time', () => {
    expect(toMalaysiaInstant('2026-12-12T13:00')).toBe('2026-12-12T13:00:00+08:00')
    expect(toMalaysiaInput('2026-12-12T05:00:00Z')).toBe('2026-12-12T13:00')
  })
})
