import { expect, it } from 'vitest'
import { eventDuration, failureReason, filters, outcomeLabel, type Run } from './activity'

const sent = {
  purpose: 'dispatch',
  result: 'SENT',
  policy: 'v3',
  receipt_status: null,
  elapsed_ms: 540,
  model_ms: null,
  total_ms: 24600,
  reply_reviews: [],
} as unknown as Run

it('keeps acceptance, delivery and late failure distinct in the list and filter', () => {
  expect(outcomeLabel(sent)).toBe('Accepted by provider')
  expect(outcomeLabel({ ...sent, receipt_status: 'DELIVERED' })).toBe('Delivered')
  const failed = { ...sent, receipt_status: 'FAILED' }
  expect(outcomeLabel(failed)).toBe('Delivery failed')
  expect(filters.Failures(failed)).toBe(true)
  expect(filters.Failures(sent)).toBe(false)
  expect(failureReason({ ...sent, result: 'UNKNOWN' })).toBe('Delivery unknown')
})

it('uses the same end-to-end wait in the row and slow filter, never the shorter send time', () => {
  expect(eventDuration(sent)).toEqual({ ms: 24600, label: 'total' })
  expect(filters.Slow(sent)).toBe(true)
  expect(filters.Slow({ ...sent, total_ms: 20000 })).toBe(false)
  expect(filters.Slow({ ...sent, result: 'FAILED' })).toBe(false)
  expect(eventDuration({ ...sent, total_ms: null })).toEqual({ ms: 540, label: 'dispatch' })
  expect(eventDuration({ ...sent, purpose: 'auto', model_ms: 912 })).toEqual({ ms: 912, label: 'model' })
  expect(eventDuration({ ...sent, purpose: 'decision' })).toBeNull()
})

it('counts failed attempts separately from retries that returned an answer', () => {
  const attempt = { ...sent, purpose: 'auto', result: 'http_429' }
  expect(failureReason(attempt)).toBe('Rate limited')
  expect(filters.Failures({ ...attempt, result: 'rejected: Not JSON' })).toBe(true)
  expect(filters.Failures({ ...attempt, purpose: 'voice', result: 'unclear' })).toBe(true)
  for (const policy of ['v3-fallback', 'v4-retry']) {
    const retry = { ...attempt, policy, result: 'returned' }
    expect(filters.Retries(retry)).toBe(true)
    expect(filters.Failures(retry)).toBe(false)
  }
})

it('ignores handoff notes and superseded corrections', () => {
  const review = { id: 1, category: 'Tone' as const, correction: 'Shorter', example_question: null }
  expect(filters.Corrections({ ...sent, reply_reviews: [review] })).toBe(true)
  expect(
    filters.Corrections({
      ...sent,
      reply_reviews: [
        review,
        { ...review, id: 3, category: 'Handoff' },
        { ...review, id: 2, category: 'Correct' },
      ],
    })
  ).toBe(false)
})
