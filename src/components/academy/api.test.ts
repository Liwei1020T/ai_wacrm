import { describe, expect, it } from 'vitest'
import { malaysiaDay, malaysiaHourMinute, RINGGIT } from './api'

describe('Kuala Lumpur dates and money', () => {
  it('uses Kuala Lumpur time, not the computer time zone', () => {
    // 16:30 UTC is 00:30 the next day in Kuala Lumpur (UTC+8).
    expect(malaysiaDay('2026-12-14T16:30:00Z')).toBe('2026-12-15')
    expect(malaysiaHourMinute('2026-12-14T16:30:00Z')).toBe('00:30')
  })
  it('formats ringgit with two decimals', () => {
    expect(RINGGIT.format(40).replace(/\s/g, ' ')).toBe('RM 40.00')
  })
})
