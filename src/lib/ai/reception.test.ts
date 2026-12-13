import { expect, it } from 'vitest'
import { currentQuestion, familyFacts, selectionHints } from './reception'
import { latency, screening } from './review'
import { planTurn, type AgentContext } from './agent-turn'

const slot = {
  id: 'a',
  startAt: '2026-12-19T06:00:00Z',
  endAt: '2026-12-19T08:00:00Z',
  class: 'Basic',
  venue: 'Hall',
  area: 'Butterworth',
  minAge: 6,
  maxAge: 12,
}
const data = {
  today: '2026-12-13',
  sessions: [{ ...slot, maxAge: 7 }, slot, { ...slot, area: 'Bukit Mertajam' }],
}
it.each([
  '下个星期六下午北海，7岁和11岁',
  'next Saturday afternoon Butterworth 11 years old',
  'Sabtu depan petang Butterworth 11 tahun',
])('matches %s', (q) => {
  expect(selectionHints(q, data)).toMatchObject({ candidateDates: ['2026-12-19'], matches: ['s2'] })
})
it('retains session indexes, respects exclusions and calendar boundaries', () => {
  expect(selectionHints('BM weekend 9 years old', data)?.matches).toEqual(['s3'])
  expect(selectionHints('不要北海', data)?.matches).toEqual([])
  expect(selectionHints('明天', { ...data, today: '2026-12-31' })?.candidateDates).toEqual(['2027-01-01'])
  expect(selectionHints('下下周日', data)?.candidateDates).toEqual(['2026-12-27'])
})
it('uses only the uninterrupted customer batch', () => {
  expect(
    currentQuestion([
      { role: 'user', content: 'old' },
      { role: 'assistant', content: 'ok' },
      { role: 'user', content: 'BM' },
      { role: 'user', content: 'weekend' },
    ])
  ).toBe('BM\nweekend')
})
it('corrects by child and field with provenance', () => {
  const facts = familyFacts([
    { at: 'a', words: '哥哥12岁，妹妹8岁星期六' },
    { at: 'b', words: '妹妹其实已经9岁了，哥哥换成星期日' },
  ])
  expect(facts).toMatchObject({
    哥哥: { age: { value: '12' }, time: { value: '星期日' } },
    妹妹: { age: { value: '9', at: 'b' }, time: { value: '星期六', at: 'a' } },
  })
  expect(familyFacts([{ at: 'a', words: '哥哥妹妹8岁，妹妹不是9岁，adik 7 tahun?' }])).toEqual({})
})
it('does not send a staff brief to the customer', () => {
  const turn = planTurn(
    {
      intent: 'HANDOFF',
      language: 'ms',
      action: { type: 'REQUEST_HANDOFF', reason: 'HUMAN_REQUEST', brief: 'Private' },
    },
    {} as AgentContext
  )
  expect(turn).toMatchObject({ reply: '', staffBrief: 'Private', handoff: 'HUMAN_REQUEST' })
})
it('reports nearest-rank latency and ignores missing samples', () => {
  expect(latency([])).toBeNull()
  expect(latency([21000, 1000, 2000, -1])).toEqual({ count: 3, mean: 8000, p50: 2000, p95: 21000, slow: 1 })
})

it('invalidates withdrawn preferences without discarding the age', () => {
  expect(
    familyFacts([
      { at: 'a', words: '我家妹妹9岁星期六' },
      { at: 'b', words: '妹妹星期六不行' },
    ])
  ).toEqual({ 妹妹: { age: { value: '9', at: 'a' } } })
  expect(selectionHints('after 5pm', data)?.matches).toEqual([])
  expect(selectionHints('5点以后', data)?.clarify).toBe(true)
})
it('separates automatic flags from factual grading', () => {
  expect(screening(['Repeated reply', 'Long reply'])).toBe(80)
  expect(screening(['Check internal wording'])).toBe(0)
})
it.each(['CANCEL', 'RESCHEDULE'])('renders verified empty status for %s without a booking', (intent) => {
  for (const action of [{ type: 'NONE' }, { type: 'PROPOSE_BOOKING', sessionId: 's1' }]) {
    const turn = planTurn(
      { intent, language: 'en', reply: 'Your trial is confirmed', action },
      { bookings: [] } as unknown as AgentContext
    )
    expect(turn.reply).toBe('No upcoming trial is confirmed for this number.')
    expect(turn.draft).toBeUndefined()
  }
})
