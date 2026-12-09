import { createHmac } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from './route'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))

function request(session = 'default', secret = 'test-hook-secret') {
  const body = JSON.stringify({
    session,
    event: 'message',
    payload: {
      id: 'false_123@lid_abc', from: '123@lid', fromMe: false,
      hasMedia: false, body: 'Hello', timestamp: 1_800_000_000,
    },
  })
  return new Request('http://localhost/api/webhooks/waha', {
    method: 'POST', body,
    headers: {
      'X-Webhook-Hmac-Algorithm': 'sha512',
      'X-Webhook-Hmac': createHmac('sha512', secret).update(body).digest('hex'),
    },
  })
}

beforeEach(() => {
  rpc.mockReset()
  vi.stubEnv('WAHA_WEBHOOK_SECRET', 'test-hook-secret')
  vi.stubEnv('WAHA_WEBHOOK_SESSION', 'default')
})
afterEach(() => vi.unstubAllEnvs())

it('rejects a wrong signature or different session before invoking storage', async () => {
  expect((await POST(request('default', 'wrong'))).status).toBe(401)
  expect((await POST(request('other'))).status).toBe(403)
  expect(rpc).not.toHaveBeenCalled()
})

it('acknowledges a verified direct message only after a successful database write', async () => {
  rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ error: { code: 'unavailable' } })
  expect((await POST(request())).status).toBe(204)
  expect(rpc).toHaveBeenCalledWith('record_waha_webhook_event', {
    p_event: expect.objectContaining({ session: 'default', kind: 'inbound', providerMessageId: 'false_123@lid_abc' }),
  })
  expect((await POST(request())).status).toBe(503)
})

it('rejects a valid signature when the database has no enabled binding', async () => {
  rpc.mockResolvedValueOnce({ data: false })
  expect((await POST(request())).status).toBe(403)
})
