import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildConversationContext } from './context'
import { pendingPictures } from './pending-media'
import { processNextConversation, modelBusiness } from './conversation-worker'
import { planTurn } from './agent-turn'
import { ModelHttpError, RejectedOutput } from './reply-model'

vi.mock('./context.ts', () => ({ buildConversationContext: vi.fn() }))
vi.mock('./pending-media.ts', () => ({ pendingPictures: vi.fn() }))

const lease = { conversation_id: 'thread', lease_token: 'lease', message_revision: 3 }
const args = { p_conversation_id: 'thread', p_lease_token: 'lease', p_message_revision: 3 }
const context = { accountId: 'acc', today: '2026-12-09', phone: null, memory: null, students: [], bookings: [], draft: null, sessions: [], pricing: [] }
const answers: Record<string, unknown> = {}
const rpc = vi.fn((name: string, _args?: unknown) => {
  const answer = answers[name] as { data?: unknown; error?: unknown }
  return name === 'claim_agent_work' ? { maybeSingle: async () => answer } : Promise.resolve(answer)
})
const db = { rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null }) }) }) }) } as unknown as SupabaseClient
const output = { reply: ' Hi ', intent: 'ENQUIRY', language: 'en', action: { type: 'NONE' } }
const called = () => rpc.mock.calls.map(([name]) => name)

beforeEach(() => {
  rpc.mockClear()
  Object.assign(answers, {
    claim_agent_work: { data: lease },
    get_agent_context: { data: context },
    match_ai_knowledge_fts: { data: [{ content: 'published fact' }] },
    apply_agent_turn: { data: true },
    fail_conversation_work: { data: true },
  })
  vi.mocked(buildConversationContext).mockResolvedValue([{ role: 'user', content: 'Hello' }])
  vi.mocked(pendingPictures).mockResolvedValue([])
})

describe('conversation worker', () => {
  it('stages a validated turn under the claimed lease and hides the account id', async () => {
    const generate = vi.fn(async () => output)
    await expect(processNextConversation(db, generate)).resolves.toBe('staged')
    const [input] = generate.mock.calls[0] as unknown as [{ business: Record<string, unknown> }]
    expect(input.business.knowledge).toEqual([])
    expect(input.business).not.toHaveProperty('accountId')
    expect(rpc).toHaveBeenLastCalledWith('apply_agent_turn', {
      ...args, p_turn: { reply: 'Hi', language: 'en', interest: null },
    })
  })

  it('shows typing while the answer is worked out, and keeps it up only when a reply is staged', async () => {
    const stop = vi.fn()
    const showTyping = vi.fn(async () => stop)
    await processNextConversation(db, vi.fn(async () => output), undefined, undefined, showTyping)
    expect(showTyping).toHaveBeenCalledExactlyOnceWith('thread')
    expect(stop).toHaveBeenCalledExactlyOnceWith(true)

    stop.mockClear()
    answers.apply_agent_turn = { data: false }
    await expect(processNextConversation(db, vi.fn(async () => output), undefined, undefined, showTyping)).resolves.toBe('stale')
    expect(stop).toHaveBeenCalledExactlyOnceWith(false)

    stop.mockClear()
    await expect(processNextConversation(db, vi.fn(async () => { throw new Error('model down') }), undefined, undefined, showTyping)).resolves.toBe('failed')
    expect(stop).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('does not show typing for a confirmation the database decides', async () => {
    answers.claim_agent_work = { data: { ...lease, confirmation: 'COMMITTED' } }
    const showTyping = vi.fn()
    await expect(processNextConversation(db, vi.fn(), undefined, undefined, showTyping)).resolves.toBe('committed')
    expect(showTyping).not.toHaveBeenCalled()
  })

  it('shows the model the coach name but not the phone', async () => {
    vi.mocked(buildConversationContext).mockResolvedValue([{ role: 'user', content: 'What time?' }])
    answers.get_agent_context = { data: { ...context, sessions: [{ id: 's1', startAt: '2099-01-03T01:00:00Z', endAt: '2099-01-03T03:00:00Z', coach: { name: 'Coach Mei', phone: '+60100000003' } }] } }
    const generate = vi.fn(async () => output)
    await processNextConversation(db, generate)
    expect(JSON.stringify(generate.mock.calls[0])).not.toContain('+60100000003')
    expect(JSON.stringify(generate.mock.calls[0])).toContain('Coach Mei')
    // Times are offered as weekday + am/pm; the raw timestamp never reaches the model.
    const [session] = (generate.mock.calls[0] as unknown as [{ business: { sessions: object[] } }])[0].business.sessions
    expect(session).toMatchObject({ weekday: 'Saturday', time: '9am-11am', dates: { '2099-01-03': 's1' } })
    expect(session).not.toHaveProperty('startAt')
  })

  it('hands a voice message or file to a person without calling the model', async () => {
    vi.mocked(pendingPictures).mockResolvedValue(null)
    const generate = vi.fn()
    await expect(processNextConversation(db, generate)).resolves.toBe('handoff')
    expect(generate).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenLastCalledWith('apply_agent_turn', {
      ...args, p_turn: { reply: '', language: 'en', interest: null, handoff: 'UNSUPPORTED_MEDIA' },
    })
  })

  it('shows the model the pictures the customer sent', async () => {
    vi.mocked(pendingPictures).mockResolvedValue(['data:image/png;base64,AAAA'])
    const generate = vi.fn(async () => output)
    await processNextConversation(db, generate)
    expect((generate.mock.calls[0] as unknown as [{ images: string[] }])[0].images).toEqual(['data:image/png;base64,AAAA'])
  })

  it('commits a confirmation without calling the model', async () => {
    answers.claim_agent_work = { data: { ...lease, confirmation: 'COMMITTED' } }
    const generate = vi.fn()
    await expect(processNextConversation(db, generate)).resolves.toBe('committed')
    expect(generate).not.toHaveBeenCalled()
  })

  it('stops after a refused confirmation without calling the model', async () => {
    answers.claim_agent_work = { data: { ...lease, confirmation: 'REJECTED:SESSION_UNAVAILABLE' } }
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

  it.each([
    ['zh', new RejectedOutput('Not JSON'), 'AI_INVALID_OUTPUT', 2],
    ['ms', new ModelHttpError(402), 'AI_UNAVAILABLE', 1],
  ] as const)('keeps the %s language on a direct model handoff', async (language, error, handoff, attempts) => {
    answers.get_agent_context = { data: { ...context, memory: { language, interest: null } } }
    const generate = vi.fn().mockRejectedValue(error)
    await expect(processNextConversation(db, generate)).resolves.toBe('handoff')
    expect(generate).toHaveBeenCalledTimes(attempts)
    expect(rpc).toHaveBeenLastCalledWith('apply_agent_turn', {
      ...args, p_turn: { reply: '', language, interest: null, handoff },
    })
    expect(called()).not.toContain('fail_conversation_work')
  })

  it('does not retry an ambiguous write in the same turn', async () => {
    const error = new Error('connection ended')
    answers.apply_agent_turn = { error }
    await expect(processNextConversation(db, async () => output)).rejects.toBe(error)
    expect(called().filter(name => name === 'apply_agent_turn')).toHaveLength(1)
    expect(called()).not.toContain('fail_conversation_work')
  })
})

it('merges sessions per venue, weekday and time, and planTurn resolves the short ref', () => {
  const at = (id: string, day: string) => ({ id, startAt: `${day}T01:00:00Z`, endAt: `${day}T03:00:00Z`, class: 'Basic', minAge: null, maxAge: null, venue: 'Hall A', area: 'BM', coach: null })
  const full = { ...context, sessions: [at('uuid-a', '2099-01-03'), at('uuid-b', '2099-01-10')],
    draft: { action: 'CREATE', status: 'COLLECTING', fields: { sessionId: 'uuid-b' } } }
  const seen = modelBusiness(full, [])
  // Empty fields are left out: a missing age range or coach reads the same to the model and costs nothing.
  expect(seen.sessions).toEqual([{ class: 'Basic', venue: 'Hall A', weekday: 'Saturday', time: '9am-11am',
    dates: { '2099-01-03': 's1', '2099-01-10': 's2' } }])
  expect(seen.venues).toEqual([{ venue: 'Hall A', area: 'BM' }])
  expect(seen.draft?.fields.sessionId).toBe('s2')
  const turn = planTurn({ reply: 'ok', intent: 'TRIAL', language: 'en', action: { type: 'PROPOSE_BOOKING', studentName: 'A', studentAge: 20, sessionId: 's2' } },
    { ...full, phone: '+60123456789' })
  expect(turn.draft?.fields.sessionId).toBe('uuid-b')
})

it('sends each price list once, with the venues that charge it', () => {
  const price = (venue: string | null, amount: number) => ({ class: 'Basic', venue, amount, currency: 'MYR', cycle: 'single class' })
  const seen = modelBusiness({ ...context, pricing: [price('Hall B', 40), price('Hall A', 40), price('Hall C', 60), price(null, 40)] }, [])
  // RM is left out; the rules tell the model to write RM.
  const one = (amount: number) => [{ class: 'Basic', amount, cycle: 'single class' }]
  expect(seen.pricing).toEqual(expect.arrayContaining([
    { venues: ['Hall A', 'Hall B'], prices: one(40) }, { venues: ['Hall C'], prices: one(60) }, { venues: null, prices: one(40) },
  ]))
  expect(seen.pricing).toHaveLength(3)
})

it('handles an ordinal selection after a price answer without a second model call', async () => {
  const slot = { id: 'slot', startAt: '2099-01-03T01:00:00Z', endAt: '2099-01-03T03:00:00Z', class: 'Basic', venue: 'Test' }
  answers.get_agent_context = { data: { ...context, sessions: [slot], memory: { language: 'zh' } } }
  answers.agent_offers = { data: [{ ...slot, id: 'other' }, slot] }
  vi.mocked(buildConversationContext).mockResolvedValue([
    { role: 'assistant', content: '1. ... 2. ...' }, { role: 'user', content: '费用呢？' },
    { role: 'assistant', content: '收费' }, { role: 'user', content: '第二个' },
  ])
  const generate = vi.fn()
  await expect(processNextConversation(db, generate)).resolves.toBe('staged')
  expect(generate).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenLastCalledWith('apply_agent_turn', expect.objectContaining({
    p_turn: expect.objectContaining({ draft: expect.objectContaining({
      ready: false, fields: expect.objectContaining({ sessionId: 'slot' }),
    }) }),
  }))
})
