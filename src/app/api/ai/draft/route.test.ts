import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ answer: {} as Record<string, unknown>, calls: [] as [string, ...unknown[]][] }))
vi.mock('@/lib/auth/account', () => ({
  requireRole: async () => ({
    accountId: 'acc', userId: 'u',
    supabase: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'chat' }, error: null }) }) }) }) },
  }),
  toErrorResponse: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: () => ({ success: true }), rateLimitResponse: vi.fn(), RATE_LIMITS: {} }))
vi.mock('@/lib/ai/context', () => ({ buildConversationContext: async () => [{ role: 'user', content: 'Hi' }] }))
vi.mock('@/lib/ai/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => ({
      insert: (row: unknown) => { state.calls.push(['insert', row]); return { select: () => ({ single: async () => ({ data: { id: 'job' }, error: null }) }) } },
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.answer }) }) }),
      delete: () => ({ eq: async (...args: unknown[]) => { state.calls.push(['delete', ...args]); return {} } }),
    }),
  }),
}))

import { POST } from './route'

beforeEach(() => { vi.useFakeTimers(); state.calls = [] })
afterEach(() => { vi.useRealTimers() })

async function draft() {
  const response = POST(new Request('http://x/api/ai/draft', { method: 'POST', body: JSON.stringify({ conversation_id: 'chat' }) }))
  await vi.advanceTimersByTimeAsync(60_000)
  return response
}

it.each([
  [{ status: 'DONE', reply: 'Hello!', handoff: null }, 200, { draft: 'Hello!' }],
  [{ status: 'DONE', reply: null, handoff: 'COMPLAINT' }, 422, { code: 'handoff' }],
  [{ status: 'FAILED', reply: null, handoff: null }, 502, { code: 'draft_failed' }],
  [{ status: 'PENDING', reply: null, handoff: null }, 504, { code: 'draft_timeout' }],
])('queues a draft for the worker and clears it after: %o', async (answer, status, body) => {
  state.answer = answer
  const response = await draft()
  expect(response.status).toBe(status)
  expect(await response.json()).toMatchObject(body)
  expect(state.calls).toEqual([['insert', { account_id: 'acc', created_by: 'u', question: 'Inbox draft', conversation_id: 'chat' }], ['delete', 'id', 'job']])
})

it('issues a versioned job without blocking or deleting the pending draft', async () => {
  const response = await POST(new Request('http://x/api/ai/draft', {
    method: 'POST', body: JSON.stringify({ conversation_id: 'chat', async: true }),
  }))
  expect(response.status).toBe(202)
  expect(await response.json()).toEqual({ job: 'job' })
  expect(state.calls).toEqual([['insert', expect.objectContaining({ created_by: 'u', draft_version: '[null,null]' })]])
})
