import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
const account = vi.hoisted(() => ({ id: 'other' }))
vi.mock('@/lib/academy/http', () => ({
  requireAdminWrite: async () => ({ accountId: account.id, userId: 'u', limited: null }),
  databaseError: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/auth/account', () => ({ requireRole: async () => ({ accountId: account.id }), toErrorResponse: () => new Response(null, { status: 500 }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))

import { GET, POST, PUT } from './route'

beforeEach(() => {
  vi.stubEnv('ARTSPORT_ACCOUNT_ID', 'artsport')
  vi.stubEnv('WAHA_WEBHOOK_SESSION', 'default')
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); rpc.mockReset(); account.id = 'other' })

const body = (value: unknown) => new Request('http://x/api/connections/waha', { method: 'POST', body: JSON.stringify(value) })

it('keeps other accounts away from the WAHA server', async () => {
  expect((await PUT(body({ session: 'default', enabled: true, purpose: 'BOTH' }))).status).toBe(403)
  expect((await POST(body({ session: 'default', action: 'stop' }))).status).toBe(403)
  expect(await (await GET(new Request('http://x/api/connections/waha'))).json()).toEqual({ connections: [] })
  expect(rpc).not.toHaveBeenCalled()
})

function artsport(waha: (path: string) => Response) {
  account.id = 'artsport'
  for (const [name, value] of Object.entries({ WAHA_API_URL: 'http://waha:3000', WAHA_API_KEY: 'key', WAHA_WEBHOOK_URL: 'http://wacrm/hook', WAHA_WEBHOOK_SECRET: 'secret' })) vi.stubEnv(name, value)
  rpc.mockResolvedValue({ data: [{ session_name: 'default', enabled: true, purpose: 'BOTH', phone: null }], error: null })
  const request = vi.fn(async (url: URL) => waha(url.pathname))
  vi.stubGlobal('fetch', request)
  return () => request.mock.calls.map(([url]) => url.pathname)
}

it('shows which number is linked', async () => {
  artsport(() => Response.json({ status: 'WORKING', me: { id: '15551230000:7@c.us', pushName: 'Front desk' } }))
  const { connections } = await (await GET(new Request('http://x/api/connections/waha'))).json()
  expect(connections).toEqual([expect.objectContaining({ status: 'WORKING', linked: { number: '+15551230000', name: 'Front desk' } })])
})

it.each(['restart', 'logout', 'stop'])('passes %s on to the bound session', async action => {
  const paths = artsport(() => Response.json({}))
  expect((await POST(body({ session: 'default', action }))).status).toBe(200)
  expect(paths()).toEqual([`/api/sessions/default/${action}`])
})

it('sends nothing for a command it does not know', async () => {
  const paths = artsport(() => Response.json({}))
  expect((await POST(body({ session: 'default', action: 'delete' }))).status).toBe(400)
  expect(paths()).toEqual([])
})
