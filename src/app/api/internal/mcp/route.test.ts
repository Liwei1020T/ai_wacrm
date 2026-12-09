import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const eq = vi.fn()
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const query = { select: () => query, eq: (c: string, v: unknown) => { eq(c, v); return query }, limit: async () => ({ data: [{ id: 'a' }], error: null }) }
      return query
    },
  }),
}))

const token = 'x'.repeat(40)
const call = (body: unknown, auth = `Bearer ${token}`) => POST(new Request('http://localhost/api/internal/mcp', {
  method: 'POST', headers: { authorization: auth }, body: JSON.stringify(body),
}))
const tool = (name: string, args = {}) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })

afterEach(() => { vi.unstubAllEnvs(); eq.mockClear() })

describe('private MCP endpoint', () => {
  it('is absent until configured and rejects a wrong token', async () => {
    expect((await call(tool('get_areas'))).status).toBe(404)
    vi.stubEnv('ARTSPORT_ACCOUNT_ID', 'acc')
    vi.stubEnv('MCP_READ_TOKEN', token)
    expect((await call(tool('get_areas'), 'Bearer nope')).status).toBe(401)
  })

  it('scopes reads to the configured account and refuses other tools or identity arguments', async () => {
    vi.stubEnv('ARTSPORT_ACCOUNT_ID', 'acc')
    vi.stubEnv('MCP_READ_TOKEN', token)
    expect(await (await call(tool('get_areas'))).json()).toHaveProperty('result.content')
    expect(eq).toHaveBeenCalledWith('account_id', 'acc')
    expect(await (await call(tool('run_sql'))).json()).toHaveProperty('error')
    expect(await (await call(tool('get_areas', { account_id: 'other' }))).json()).toHaveProperty('error')
  })
})
