import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConversationContext } from './context'
import { processNextConversation } from './conversation-worker'

vi.mock('./context.ts', () => ({ buildConversationContext: vi.fn() }))

const lease = { conversation_id: 'thread', lease_token: 'lease', message_revision: 3 }
const args = { p_conversation_id: 'thread', p_lease_token: 'lease', p_message_revision: 3 }
const context = { accountId: 'acc', today: '2026-12-09', phone: null, memory: null, students: [], bookings: [], draft: null, sessions: [], pricing: [] }
const answers: Record<string, unknown> = {}
const rpc = vi.fn((name: string, _args?: unknown) => {
  const answer = answers[name] as { data?: unknown; error?: unknown }
  return name === 'claim_conversation_work' ? { maybeSingle: async () => answer } : Promise.resolve(answer)
})
const db = { rpc } as unknown as SupabaseClient
const output = { reply: ' Hi ', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } }
const called = () => rpc.mock.calls.map(([name]) => name)

beforeEach(() => {
  rpc.mockClear()
  Object.assign(answers, {
    claim_conversation_work: { data: lease },
    try_confirm_draft: { data: 'NONE' },
    get_agent_context: { data: context },
    match_ai_knowledge_fts: { data: [{ content: 'published fact' }] },
    apply_agent_turn: { data: true },
    fail_conversation_work: { data: true },
  })
  vi.mocked(buildConversationContext).mockResolvedValue([{ role: 'user', content: 'Hello' }])
})

describe('conversation worker', () => {
  it('stages a validated turn under the claimed lease and hides the account id', async () => {
    const generate = vi.fn(async () => output)
    await expect(processNextConversation(db, generate)).resolves.toBe('staged')
    const [input] = generate.mock.calls[0] as unknown as [{ business: Record<string, unknown> }]
    expect(input.business.knowledge).toEqual(['published fact'])
    expect(input.business).not.toHaveProperty('accountId')
    expect(rpc).toHaveBeenLastCalledWith('apply_agent_turn', {
      ...args, p_turn: { reply: 'Hi', language: 'en', interest: null },
    })
  })

  it('shows the model the coach name but not the phone', async () => {
    answers.get_agent_context = { data: { ...context, sessions: [{ id: 's1', coach: { name: 'Coach Mei', phone: '+60100000003' } }] } }
    const generate = vi.fn(async () => output)
    await processNextConversation(db, generate)
    expect(JSON.stringify(generate.mock.calls[0])).not.toContain('+60100000003')
    expect(JSON.stringify(generate.mock.calls[0])).toContain('Coach Mei')
  })

  it('commits a confirmation without calling the model', async () => {
    answers.try_confirm_draft = { data: 'COMMITTED' }
    const generate = vi.fn()
    await expect(processNextConversation(db, generate)).resolves.toBe('committed')
    expect(generate).not.toHaveBeenCalled()
  })

  it('stops after a refused confirmation without calling the model', async () => {
    answers.try_confirm_draft = { data: 'REJECTED:SESSION_UNAVAILABLE' }
    const generate = vi.fn()
    await expect(processNextConversation(db, generate)).resolves.toBe('rejected')
    expect(generate).not.toHaveBeenCalled()
    expect(called()).not.toContain('apply_agent_turn')
  })

  it('records a model failure without applying a turn', async () => {
    const generate = vi.fn().mockRejectedValue(new Error('fixture failure'))
    await expect(processNextConversation(db, generate)).resolves.toBe('failed')
    expect(called()).not.toContain('apply_agent_turn')
    expect(called().at(-1)).toBe('fail_conversation_work')
  })

  it('does not retry an ambiguous write in the same turn', async () => {
    const error = new Error('connection ended')
    answers.apply_agent_turn = { error }
    await expect(processNextConversation(db, async () => output)).rejects.toBe(error)
    expect(called().filter(name => name === 'apply_agent_turn')).toHaveLength(1)
    expect(called()).not.toContain('fail_conversation_work')
  })
})
