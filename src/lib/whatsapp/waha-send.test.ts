import { expect, it, vi } from 'vitest'
import { createWahaStatusReader, createWahaTextSender } from './waha-send'

const signal = new AbortController().signal

it('sends on the specified session and normalizes the NOWEB receipt', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
    key: { fromMe: true, remoteJid: '15551230000@s.whatsapp.net', id: 'fixture' },
  }, { status: 201 }))
  const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '15551230000,123@lid', humanize: false })
  await expect(send('default', '15551230000@c.us', 'Hello', signal))
    .resolves.toEqual({ status: 'SENT', providerMessageId: 'true_15551230000@c.us_fixture' })
  const [url, init] = request.mock.calls[0]
  expect(url).toEqual(new URL('http://waha:3000/api/sendText'))
  expect(new Headers(init?.headers).get('X-Api-Key')).toBe('test-key')
  expect(JSON.parse(String(init?.body))).toEqual({
    session: 'default', chatId: '15551230000@c.us', text: 'Hello', linkPreview: false,
  })
  expect(init?.signal).toBe(signal)
})

it('rejects group destinations before any request', async () => {
  const request = vi.fn<typeof fetch>()
  const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '15551230000,123@lid', humanize: false })
  await expect(send('default', '123@g.us', 'Hello', signal)).resolves.toEqual({ status: 'FAILED' })
  expect(request).not.toHaveBeenCalled()
})

it('lets the coach-notice sender post to an allow-listed group only', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ key: { fromMe: true, id: 'G1', remoteJid: '120363001@g.us' } })))
  const coach = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '120363001@g.us', humanize: false, groups: true })
  await expect(coach('default', '120363001@g.us', 'New trial', signal)).resolves.toEqual({ status: 'SENT', providerMessageId: 'true_120363001@g.us_G1' })
  await expect(coach('default', '999@g.us', 'New trial', signal)).resolves.toEqual({ status: 'FAILED' })
  expect(request).toHaveBeenCalledTimes(1)
})

it.each([[401, 'FAILED'], [500, 'UNKNOWN'], [201, 'UNKNOWN']])(
  'classifies HTTP %s with no usable receipt as %s', async (code, status) => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status: Number(code) }))
    const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '15551230000,123@lid', humanize: false })
    await expect(send('default', '123@lid', 'Hello', signal)).resolves.toEqual({ status })
    expect(request).toHaveBeenCalledTimes(1)
  },
)

it('refuses chats that are not on the allow-list, before any request', async () => {
  const request = vi.fn<typeof fetch>()
  const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '', humanize: false })
  await expect(send('default', '15551230000@c.us', 'Hello', signal)).resolves.toEqual({ status: 'FAILED' })
  const other = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '+15551230000', humanize: false })
  await expect(other('default', '15559999999@c.us', 'Hello', signal)).resolves.toEqual({ status: 'FAILED' })
  expect(request).not.toHaveBeenCalled()
})

it('does not send when the reply is no longer wanted (owner took over)', async () => {
  const request = vi.fn<typeof fetch>()
  const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '123@lid', humanize: false })
  await expect(send('default', '123@lid', 'Hello', signal, async () => false)).resolves.toEqual({ status: 'FAILED' })
  expect(request).not.toHaveBeenCalled()
})

it('reports FAILED, not UNKNOWN, when aborted before the send request', async () => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null))
  const send = createWahaTextSender('http://waha:3000', 'test-key', request, { allow: '123@lid' })
  await expect(send('default', '123@lid', 'Hello', AbortSignal.abort())).resolves.toEqual({ status: 'FAILED' })
  expect(request.mock.calls.every(([url]) => !String(url).endsWith('/api/sendText'))).toBe(true)
})

it.each([['another chat', '15551239999@c.us', 2000], ['the same chat', '15551230000@c.us', 5000]])(
  'waits after a send to %s for its typing and the gap', async (_label, second, gap) => {
    vi.resetModules()
    vi.doMock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }))
    const { setTimeout: sleep } = await import('node:timers/promises')
    const { createWahaTextSender: fresh } = await import('./waha-send')
    vi.spyOn(Math, 'random').mockReturnValue(0)
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    const request = vi.fn<typeof fetch>(async () => Response.json({ key: { fromMe: true, remoteJid: '1@c.us', id: 'x' } }))
    const send = fresh('http://waha:3000', 'test-key', request, { allow: '15551230000,15551239999' })
    await send('default', '15551230000@c.us', 'Hi', signal)
    vi.mocked(sleep).mockClear()
    await send('default', second, 'Hi', signal)
    // 'Hi' types for 1580 ms; the next send starts that plus the gap later.
    expect(vi.mocked(sleep).mock.calls[0][0]).toBe(1580 + gap)
    vi.restoreAllMocks()
    vi.doUnmock('node:timers/promises')
  })

it('reads a session status, and reports UNREACHABLE when WAHA does not answer', async () => {
  const request = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ name: 'default', status: 'WORKING' }))
    .mockResolvedValueOnce(Response.json({ name: 'default', status: 'SCAN_QR_CODE' }))
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockRejectedValueOnce(new Error('ECONNREFUSED'))
  const status = createWahaStatusReader('http://waha:3000', 'test-key', request)
  await expect(status('default')).resolves.toBe('WORKING')
  await expect(status('default')).resolves.toBe('SCAN_QR_CODE')
  await expect(status('default')).resolves.toBe('UNREACHABLE')
  await expect(status('default')).resolves.toBe('UNREACHABLE')
  const [url, init] = request.mock.calls[0]
  expect(url).toEqual(new URL('http://waha:3000/api/sessions/default'))
  expect(init?.method).toBeUndefined()
})
