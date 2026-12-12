import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  conversation: null as { contact_id: string } | null,
  rows: [] as unknown[],
}))

vi.mock('@/lib/auth/account', () => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: state.conversation }) }
  return {
    requireRole: async () => ({ accountId: 'account', supabase: { from: () => query } }),
    toErrorResponse: () => new Response(null, { status: 500 }),
  }
})
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ rpc: async () => ({ data: state.rows, error: null }) }),
}))

import { GET } from './route'

const get = (id = '00000000-0000-4000-8000-000000000001') =>
  GET(new Request('http://test'), { params: Promise.resolve({ id }) })

describe('conversation channel', () => {
  beforeEach(() => {
    state.conversation = { contact_id: 'contact' }
    state.rows = []
  })

  it('is WAHA when the contact has a WAHA mapping, even a disabled one', async () => {
    state.rows = [{ session_name: 's', chat_id: 'c', enabled: false }]
    expect(await (await get()).json()).toEqual({ waha: true })
  })

  it('is not WAHA without a mapping', async () => {
    expect(await (await get()).json()).toEqual({ waha: false })
  })

  it('404s a chat outside the account', async () => {
    state.conversation = null
    expect((await get()).status).toBe(404)
  })
})
