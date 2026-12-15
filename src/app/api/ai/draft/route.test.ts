import { beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ calls: [] as [string, ...unknown[]][] }))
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
    }),
  }),
}))

import { POST } from './route'

beforeEach(() => { state.calls = [] })

it('issues a versioned job without blocking or deleting the pending draft', async () => {
  const response = await POST(new Request('http://x/api/ai/draft', {
    method: 'POST', body: JSON.stringify({ conversation_id: 'chat', async: true }),
  }))
  expect(response.status).toBe(202)
  expect(await response.json()).toEqual({ job: 'job' })
  expect(state.calls).toEqual([['insert', expect.objectContaining({ created_by: 'u', draft_version: '[null,null]' })]])
})
