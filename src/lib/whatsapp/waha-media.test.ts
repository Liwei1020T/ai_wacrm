import { describe, expect, it, vi } from 'vitest'
import { contentTypeForMime, mirrorWahaMedia } from './waha-media'

const ACCOUNT = '11111111-2222-3333-4444-555555555555'

function setup(response: Response) {
  const upload = vi.fn().mockResolvedValue({ error: null })
  const request = vi.fn().mockResolvedValue(response)
  const run = (url = 'http://localhost:3000/api/files/default/3EB0ABC.jpeg') => mirrorWahaMedia({
    storage: { from: () => ({ upload }) }, accountId: ACCOUNT, session: 'default',
    providerMessageId: 'false_123@lid_3EB0ABC', timestamp: 1_800_000_000,
    media: { url, mimetype: 'image/jpeg' }, baseUrl: 'http://waha:3000', apiKey: 'k', request,
  })
  return { upload, request, run }
}

describe('mirrorWahaMedia', () => {
  it('copies the file from the configured WAHA host into the account folder', async () => {
    const { upload, request, run } = setup(new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }))
    const result = await run()
    expect(request.mock.calls[0][0].href).toBe('http://waha:3000/api/files/default/3EB0ABC.jpeg')
    expect(request.mock.calls[0][1].headers).toEqual({ 'X-Api-Key': 'k' })
    expect(upload.mock.calls[0][0]).toMatch(new RegExp(`^account-${ACCOUNT}/inbound/3EB0ABC-image-1800000000\\.jpg$`))
    expect(result).toEqual({
      mediaUrl: expect.stringMatching(/^\/api\/whatsapp\/chat-media\/account-/), mediaType: 'image/jpeg', contentType: 'image',
    })
  })

  it('refuses any other WAHA route or session', async () => {
    const { request, run } = setup(new Response('x'))
    expect(await run('http://localhost:3000/api/sessions/default')).toBeNull()
    expect(await run('http://localhost:3000/api/files/other/a.jpeg')).toBeNull()
    expect(await run('http://localhost:3000/api/files/default/../sessions')).toBeNull()
    expect(request).not.toHaveBeenCalled()
  })

  it('gives up on a failed or oversized download', async () => {
    expect(await setup(new Response(null, { status: 404 })).run()).toBeNull()
    expect(await setup(new Response('x', { headers: { 'content-length': String(17 * 1024 * 1024) } })).run()).toBeNull()
  })
})

it('maps MIME types to message content types', () => {
  expect(contentTypeForMime('audio/ogg')).toBe('audio')
  expect(contentTypeForMime('image/webp')).toBe('image')
  expect(contentTypeForMime('application/pdf')).toBe('document')
})
