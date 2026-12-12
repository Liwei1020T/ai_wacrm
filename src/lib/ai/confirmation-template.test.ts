import { describe, expect, it } from 'vitest'
import { DEFAULT_REMINDERS, DEFAULT_TEMPLATES, REMINDER_PLACEHOLDERS, renderTemplate, templateError } from './confirmation-template'

describe('confirmation template', () => {
  it('accepts the defaults and rejects unknown fields, empty and oversized text', () => {
    for (const t of Object.values(DEFAULT_TEMPLATES)) expect(templateError(t)).toBeNull()
    for (const t of Object.values(DEFAULT_REMINDERS)) expect(templateError(t, REMINDER_PLACEHOLDERS)).toBeNull()
    expect(templateError('Hi {studnet}')).toBe('Unknown field {studnet}')
    expect(templateError('  ')).toBe('Template is empty')
    expect(templateError('x'.repeat(3001))).toMatch('longer')
  })
  it('fills fields and drops lines whose field is empty', () => {
    const text = renderTemplate('Hi {student}\nCoach: {coach}\n\n\nBye', { student: 'Ali', coach: '' })
    expect(text).toBe('Hi Ali\n\nBye')
  })
  it('leaves out the address and map lines until the venue has them', () => {
    const t = DEFAULT_TEMPLATES.en
    expect(renderTemplate(t, { venue: 'Hall' })).not.toMatch(/Address|Map/)
    expect(renderTemplate(t, { venue: 'Hall', address: '1 Jalan A', maps: 'https://maps.example/x' }))
      .toContain('🏠 Address: 1 Jalan A\n🧭 Map: https://maps.example/x')
  })
})
