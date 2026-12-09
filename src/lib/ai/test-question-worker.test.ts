import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { answerNextTestQuestion } from './test-question-worker'

const context = { accountId: 'acc', today: '2026-12-10', phone: null, memory: null, students: [], bookings: [], draft: null,
  sessions: [{ id: 's1', coach: { name: 'Coach Mei', phone: '+60100000003' } }], pricing: [] }
const answers: Record<string, { data?: unknown; error?: unknown }> = {}
const rpc = vi.fn((name: string, _args?: unknown) =>
  name === 'claim_ai_test_question' ? { maybeSingle: async () => answers[name] } : Promise.resolve(answers[name]))
const db = { rpc } as unknown as SupabaseClient
const finish = () => rpc.mock.calls.find(([name]) => name === 'finish_ai_test_question')?.[1]

beforeEach(() => {
  rpc.mockClear()
  Object.assign(answers, {
    claim_ai_test_question: { data: { id: 'q1', account_id: 'acc', question: 'What should we bring?' } },
    get_agent_test_context: { data: context },
    match_ai_knowledge_fts: { data: [{ content: 'Bring a racket.', title: 'What to bring', rank: 0.4 }] },
    finish_ai_test_question: { data: true },
  })
})

describe('test question worker', () => {
  it('is idle without a question', async () => {
    answers.claim_ai_test_question = { data: null }
    await expect(answerNextTestQuestion(db, vi.fn())).resolves.toBe('idle')
  })

  it('answers with the knowledge found and hides coach phones and the account id', async () => {
    const generate = vi.fn(async () => ({ reply: 'Bring a racket.', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } }))
    await expect(answerNextTestQuestion(db, generate)).resolves.toBe('answered')
    const [input] = generate.mock.calls[0] as unknown as [{ business: Record<string, unknown> }]
    expect(input.business.knowledge).toEqual(['Bring a racket.'])
    expect(input.business).not.toHaveProperty('accountId')
    expect(JSON.stringify(input)).not.toContain('+60100000003')
    expect(finish()).toEqual({ p_id: 'q1', p_reply: 'Bring a racket.', p_handoff: null, p_sources: [{ title: 'What to bring', rank: 0.4 }] })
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

  it('marks the question failed when both attempts fail', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const generate = vi.fn(async () => { throw new Error('timeout') })
    await answerNextTestQuestion(db, generate)
    expect(generate).toHaveBeenCalledTimes(2)
    expect(finish()).toMatchObject({ p_reply: null, p_handoff: null })
  })
})
