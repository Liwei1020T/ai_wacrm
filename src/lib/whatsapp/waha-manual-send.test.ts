import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendManualWaha } from './waha-manual-send'

const rpc = vi.fn()
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc }) }))

// Pacing has its own test; here it would only slow things down.
vi.mock('./waha-send', async importOriginal => {
  const real = await importOriginal<typeof import('./waha-send')>()
  return { createWahaTextSender: (url: string, key: string, request?: typeof fetch) => real.createWahaTextSender(url, key, request, { humanize: false }) }
})

const args = { accountId: 'a', contactId: 'c', messageType: 'text', text: 'hello' }
const route = { session_name: 'default', chat_id: '60100000002@c.us', enabled: true }

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('manual WAHA reply', () => {
  it('leaves non-WAHA contacts to the existing Meta path', async () => {
    rpc.mockResolvedValue({ data: [] })
    await expect(sendManualWaha(args)).resolves.toEqual({ kind: 'not-waha' })
  })

  it('takes over before sending and never sends on a disabled binding or media', async () => {
    vi.stubEnv('WAHA_API_URL', 'http://waha:3000')
    vi.stubEnv('WAHA_API_KEY', 'k')
    vi.stubEnv('WAHA_CHAT_ALLOWLIST', '60100000002')
    const order: string[] = []
    vi.stubGlobal('fetch', vi.fn(async () => {
      order.push('send')
      return Response.json({ key: { fromMe: true, id: 'X', remoteJid: '60100000002@s.whatsapp.net' } })
    }))
    rpc.mockResolvedValue({ data: [route] })
    const beforeSend = async () => { order.push('takeover') }
    await expect(sendManualWaha({ ...args, beforeSend })).resolves.toMatchObject({ kind: 'sent' })
    expect(order).toEqual(['takeover', 'send'])

    await expect(sendManualWaha({ ...args, messageType: 'image' })).resolves.toMatchObject({ status: 400 })
    rpc.mockResolvedValue({ data: [{ ...route, enabled: false }] })
    await expect(sendManualWaha(args)).resolves.toMatchObject({ status: 503 })
    expect(order).toHaveLength(2)
  })
})
