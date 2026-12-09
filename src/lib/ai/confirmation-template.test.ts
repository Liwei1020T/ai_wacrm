import { describe, expect, it } from 'vitest'
import { DEFAULT_TEMPLATES, renderTemplate, templateError } from './confirmation-template'

describe('confirmation template', () => {
  it('accepts the defaults and rejects unknown fields, empty and oversized text', () => {
    for (const t of Object.values(DEFAULT_TEMPLATES)) expect(templateError(t)).toBeNull()
    expect(templateError('Hi {studnet}')).toBe('Unknown field {studnet}')
    expect(templateError('  ')).toBe('Template is empty')
    expect(templateError('x'.repeat(3001))).toMatch('longer')
  })
  it('fills fields and drops lines whose field is empty', () => {
    const text = renderTemplate('Hi {student}\nCoach: {coach}\n\n\nBye', { student: 'Ali', coach: '' })
    expect(text).toBe('Hi Ali\n\nBye')
  })
})
