import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/academy/http', () => ({
  requireAdminWrite: async () => ({ accountId: 'other', userId: 'u', limited: null }),
  databaseError: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/auth/account', () => ({ requireRole: async () => ({ accountId: 'other' }), toErrorResponse: () => new Response(null, { status: 500 }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))

import { GET, POST, PUT } from './route'

beforeEach(() => {
  vi.stubEnv('ARTSPORT_ACCOUNT_ID', 'artsport')
  vi.stubEnv('WAHA_WEBHOOK_SESSION', 'default')
})
afterEach(() => { vi.unstubAllEnvs(); rpc.mockReset() })

const body = (value: unknown) => new Request('http://x/api/connections/waha', { method: 'POST', body: JSON.stringify(value) })

it('keeps other accounts away from the WAHA server', async () => {
  expect((await PUT(body({ session: 'default', enabled: true, purpose: 'BOTH' }))).status).toBe(403)
  expect((await POST(body({ session: 'default', action: 'stop' }))).status).toBe(403)
  expect(await (await GET(new Request('http://x/api/connections/waha'))).json()).toEqual({ connections: [] })
  expect(rpc).not.toHaveBeenCalled()
})
