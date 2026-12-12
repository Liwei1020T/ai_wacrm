import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  accountId: '00000000-0000-4000-8000-000000000001',
  getCurrentAccount: vi.fn(),
  requireApiKey: vi.fn(),
  findMessage: vi.fn(),
  download: vi.fn(),
}))
vi.mock('@/lib/auth/account', () => ({ getCurrentAccount: mocks.getCurrentAccount }))
vi.mock('@/lib/auth/api-context', () => ({ requireApiKey: mocks.requireApiKey }))

import { GET } from './route'

const accountPath = `account-${mocks.accountId}`
const read = (objectPath: string[], apiKey = false) => GET(
  new Request('https://crm.example/api/whatsapp/chat-media/test', {
    headers: apiKey ? { Authorization: 'Bearer fixture' } : undefined,
  }),
  { params: Promise.resolve({ objectPath }) },
)

beforeEach(() => {
  vi.resetAllMocks()
  const query = {
    select: () => query, eq: () => query, limit: () => query, maybeSingle: mocks.findMessage,
  }
  const context = {
    accountId: mocks.accountId,
    supabase: { from: () => query, storage: { from: () => ({ download: mocks.download }) } },
  }
  mocks.getCurrentAccount.mockResolvedValue(context)
  mocks.requireApiKey.mockResolvedValue(context)
  mocks.download.mockResolvedValue({ data: new Blob(['fixture'], { type: 'image/png' }), error: null })
})

describe('private chat attachment access', () => {
  it('serves a same-account attachment with private cache policy', async () => {
    const response = await read([accountPath, 'inbound', 'photo.png'])
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(mocks.download).toHaveBeenCalledWith(`${accountPath}/inbound/photo.png`)
  })

  it('rejects a cross-account path before visiting Storage', async () => {
    const response = await read(['account-00000000-0000-4000-8000-000000000002', 'photo.png'])
    expect(response.status).toBe(404)
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it('requires an existing message link for API key downloads', async () => {
    mocks.findMessage.mockResolvedValueOnce({ data: null, error: null }).mockResolvedValueOnce({ data: { id: 'message' }, error: null })
    expect((await read([accountPath, 'photo.png'], true)).status).toBe(404)
    expect(mocks.requireApiKey).toHaveBeenCalledWith(expect.any(Request), 'messages:read')
    expect(mocks.download).not.toHaveBeenCalled()
    expect((await read([accountPath, 'photo.png'], true)).status).toBe(200)
  })
})
