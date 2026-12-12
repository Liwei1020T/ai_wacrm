import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendManualWaha } from './waha-manual-send'

const rpc = vi.fn()
const download = vi.fn()
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => ({ rpc, storage: { from: () => ({ download }) } }) }))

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

  it('takes over before sending and never sends on a disabled binding or a voice note', async () => {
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

    await expect(sendManualWaha({ ...args, messageType: 'audio' })).resolves.toMatchObject({ status: 400 })
    rpc.mockResolvedValue({ data: [{ ...route, enabled: false }] })
    await expect(sendManualWaha(args)).resolves.toMatchObject({ status: 503 })
    expect(order).toHaveLength(2)
  })

  it("sends the account's own picture or file, and nothing else", async () => {
    vi.stubEnv('WAHA_API_URL', 'http://waha:3000')
    vi.stubEnv('WAHA_API_KEY', 'k')
    vi.stubEnv('WAHA_CHAT_ALLOWLIST', '60100000002')
    const request = vi.fn(async (_url: URL, _init: RequestInit) => Response.json({ key: { fromMe: true, id: 'M', remoteJid: '60100000002@s.whatsapp.net' } }))
    vi.stubGlobal('fetch', request)
    rpc.mockResolvedValue({ data: [route] })
    const account = '11111111-1111-4111-8111-111111111111'
    const mediaUrl = `/api/whatsapp/chat-media/account-${account}/a1.pdf`
    const media = { ...args, accountId: account, mediaUrl, filename: 'fees.pdf' }

    download.mockResolvedValue({ data: new Blob(['jpg'], { type: 'image/jpeg' }), error: null })
    await expect(sendManualWaha({ ...media, messageType: 'image', text: 'our hall' }))
      .resolves.toEqual({ kind: 'sent', providerMessageId: 'true_60100000002@c.us_M', mediaUrl })
    download.mockResolvedValue({ data: new Blob(['pdf'], { type: 'application/pdf' }), error: null })
    await sendManualWaha({ ...media, messageType: 'document', text: 'fees.pdf' })

    const sent = request.mock.calls.map(([url, init]) => [url.pathname, JSON.parse(String(init.body))])
    expect(sent[0]).toEqual(['/api/sendImage', { session: 'default', chatId: route.chat_id, caption: 'our hall',
      file: { mimetype: 'image/jpeg', filename: 'fees.pdf', data: Buffer.from('jpg').toString('base64') } }])
    expect(sent[1][0]).toBe('/api/sendFile')
    expect(sent[1][1]).not.toHaveProperty('caption')

    for (const bad of ['https://example.com/a.pdf', mediaUrl.replace(account, '22222222-2222-4222-8222-222222222222')]) {
      await expect(sendManualWaha({ ...media, messageType: 'document', mediaUrl: bad })).resolves.toMatchObject({ status: 400 })
    }
    expect(request).toHaveBeenCalledTimes(2)
  })
})
