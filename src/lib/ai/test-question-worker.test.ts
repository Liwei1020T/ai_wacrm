import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerNextTestQuestion } from './test-question-worker'
import { buildConversationContext } from './context'

vi.mock('./context.ts', () => ({ buildConversationContext: vi.fn() }))

const context = { accountId: 'acc', today: '2026-12-10', phone: null, memory: null, students: [], bookings: [], draft: null,
  sessions: [{ id: 's1', startAt: '2099-01-03T01:00:00Z', endAt: '2099-01-03T03:00:00Z', coach: { name: 'Coach Mei', phone: '+60100000003' } }], pricing: [] }
const answers: Record<string, { data?: unknown; error?: unknown }> = {}
const rpc = vi.fn((name: string, _args?: unknown) =>
  name === 'claim_ai_task' ? { maybeSingle: async () => answers[name] } : Promise.resolve(answers[name]))
const db = { rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) } as unknown as SupabaseClient
const finish = () => rpc.mock.calls.find(([name]) => name === 'finish_ai_test_question')?.[1]

beforeEach(() => {
  rpc.mockClear()
  Object.assign(answers, {
    claim_ai_task: { data: { id: 'q1', account_id: 'acc', question: 'What should we bring?' } },
    get_agent_test_context: { data: context },
    match_ai_knowledge_fts: { data: [{ content: 'Bring a racket.', title: 'What to bring', rank: 0.4 }] },
    finish_ai_test_question: { data: true },
  })
})

describe('test question worker', () => {
  it('is idle without a question', async () => {
    answers.claim_ai_task = { data: null }
    await expect(answerNextTestQuestion(db, vi.fn())).resolves.toBe('idle')
  })

  it('answers with the knowledge found and hides coach phones and the account id', async () => {
    const generate = vi.fn(async () => ({ reply: 'Bring a racket.', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } }))
    await expect(answerNextTestQuestion(db, generate)).resolves.toBe('answered')
    const [input] = generate.mock.calls[0] as unknown as [{ business: Record<string, unknown> }]
    expect(input.business.knowledge).toEqual(['Bring a racket.'])
    expect(input.business).not.toHaveProperty('accountId')
    expect(JSON.stringify(input)).not.toContain('+60100000003')
    expect(finish()).toEqual({ p_id: 'q1', p_reply: 'Bring a racket.', p_handoff: null, p_sources: [{ title: 'What to bring' }] })
  })

  it('records a handoff', async () => {
    const generate = vi.fn(async () => ({ reply: '', intent: 'HANDOFF', language: 'en', action: { type: 'REQUEST_HANDOFF', reason: 'COMPLAINT' } }))
    await answerNextTestQuestion(db, generate)
    expect(finish()).toMatchObject({ p_handoff: expect.any(String) })
  })

  it('retries a rejected model output once', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce({ unexpected: true })
      .mockResolvedValueOnce({ reply: 'Bring a racket.', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } })
    await answerNextTestQuestion(db, generate)
    expect(generate).toHaveBeenCalledTimes(2)
    expect(finish()).toMatchObject({ p_reply: 'Bring a racket.' })
  })

  it('marks the question failed when both answers are refused, and does not repeat a failed request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const refused = vi.fn(async () => ({ unexpected: true }))
    await answerNextTestQuestion(db, refused)
    expect(refused).toHaveBeenCalledTimes(2)
    expect(finish()).toMatchObject({ p_reply: null, p_handoff: null })
    const failing = vi.fn(async () => { throw new Error('timeout') })
    await answerNextTestQuestion(db, failing)
    expect(failing).toHaveBeenCalledTimes(1)
  })

  it('drafts an Inbox reply from that chat, telling the model a person will send it', async () => {
    answers.claim_ai_task = { data: { id: 'q2', account_id: 'acc', question: 'Inbox draft', conversation_id: 'chat' } }
    answers.get_agent_context = { data: context }
    vi.mocked(buildConversationContext).mockResolvedValue([{ role: 'user', content: 'What should we bring?' }, { role: 'assistant', content: 'One moment' }])
    const generate = vi.fn(async () => ({ reply: 'Bring a racket.', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } }))
    await answerNextTestQuestion(db, generate)
    expect(rpc).toHaveBeenCalledWith('get_agent_context', { p_conversation_id: 'chat' })
    const [input] = generate.mock.calls[0] as unknown as [{ messages: unknown[]; business: Record<string, unknown> }]
    expect(input.messages).toHaveLength(2)
    expect(input.business.staffIsReplying).toBe(true)
    expect(finish()).toMatchObject({ p_id: 'q2', p_reply: 'Bring a racket.' })
  })

  it('never reads a chat of another account', async () => {
    answers.claim_ai_task = { data: { id: 'q3', account_id: 'other', question: 'Inbox draft', conversation_id: 'chat' } }
    answers.get_agent_context = { data: context }
    const generate = vi.fn()
    await answerNextTestQuestion(db, generate)
    expect(generate).not.toHaveBeenCalled()
    expect(finish()).toMatchObject({ p_id: 'q3', p_reply: null, p_handoff: null })
  })

  it('rejects a transactional Inbox draft before counting success and asks for a staff reply once', async () => {
    answers.claim_ai_task = { data: { id: 'q4', account_id: 'acc', question: 'Inbox draft', conversation_id: 'chat' } }
    answers.get_agent_context = { data: context }
    vi.mocked(buildConversationContext).mockResolvedValue([{ role: 'user', content: 'Can we book?' }])
    const generate = vi.fn()
      .mockResolvedValueOnce({ reply: 'How old is the student?', intent: 'TRIAL', language: 'en', action: { type: 'PROPOSE_BOOKING' } })
      .mockResolvedValueOnce({ reply: 'What day works for you?', intent: 'TRIAL', language: 'en', action: { type: 'NONE' } })
    const insert = vi.fn().mockResolvedValue({})
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null }), insert }
    await answerNextTestQuestion({ rpc, from: () => query } as never, generate, async () => [])
    expect(insert.mock.calls.map(([attempt]) => attempt.result)).toEqual([
      'rejected: Draft cannot propose a transaction', 'returned',
    ])
    expect(finish()).toMatchObject({ p_reply: 'What day works for you?' })
    expect(rpc.mock.calls.some(([name]) => name === 'apply_agent_turn')).toBe(false)
  })
})

it('uses the prior messages for follow-up questions only', async () => {
  const previous = [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }]
  answers.claim_ai_task = { data: { id: 'test', account_id: 'acc', question: 'When?', test_history: previous } }
  await answerNextTestQuestion(db, async input => {
    expect(input.messages).toEqual([...previous, { role: 'user', content: 'When?' }])
    return { reply: 'Which area?', intent: 'ENQUIRY', action: { type: 'NONE' } }
  })
  expect(finish()).toMatchObject({ p_reply: 'Which area?' })
})

it('simulates a booking for a test only, without using a real student', async () => {
  answers.claim_ai_task = { data: { id: 'sim', account_id: 'acc', question: 'Please cancel', simulate_booking: true } }
  await answerNextTestQuestion(db, async input => {
    expect(input.business.bookings[0].student).toBe('Test Student')
    return { reply: 'Let me check', language: 'en', intent: 'CANCEL',
      action: { type: 'PROPOSE_CANCELLATION', bookingId: 'test-booking' } }
  })
  expect(finish()).toMatchObject({ p_reply: expect.stringContaining('CONFIRM CANCELLATION') })
  expect(rpc.mock.calls.some(([name]) => name === 'apply_agent_turn')).toBe(false)
})
