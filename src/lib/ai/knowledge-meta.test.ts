import { describe, expect, it } from 'vitest'
import { parseKnowledgeMeta } from './knowledge-meta'

describe('parseKnowledgeMeta', () => {
  it('keeps only the fields that were sent', () => {
    expect(parseKnowledgeMeta({ title: 'x' })).toEqual({ meta: {} })
    expect(parseKnowledgeMeta({ category: 'FAQ', language: null, enabled: false }))
      .toEqual({ meta: { category: 'FAQ', language: null, enabled: false } })
  })

  it('refuses unknown values', () => {
    expect(parseKnowledgeMeta({ category: 'PRICES' }).error).toBeTruthy()
    expect(parseKnowledgeMeta({ language: 'fr' }).error).toBeTruthy()
    expect(parseKnowledgeMeta({ enabled: 'yes' }).error).toBeTruthy()
  })
})
