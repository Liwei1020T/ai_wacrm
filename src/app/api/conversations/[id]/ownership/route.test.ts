import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PATCH } from './route'

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  rpc: vi.fn(),
  single: vi.fn(),
}))

vi.mock('@/lib/auth/account', () => ({
  requireRole: mocks.requireRole,
  toErrorResponse: () => Response.json({}, { status: 403 }),
}))
vi.mock('@/lib/flows/admin-client', () => ({
  supabaseAdmin: () => ({ rpc: mocks.rpc }),
}))
vi.mock('@/lib/inbox/handler', () => ({ claimIfUnassigned: vi.fn(), releaseOwn: vi.fn() }))
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimit: () => ({ success: true }),
  RATE_LIMITS: { adminAction: {} },
}))

const id = 'f0000000-0000-4000-8000-000000000001'

function changeOwnership(body: object) {
  return PATCH(
    new Request('http://localhost/api/conversations/ownership', {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.requireRole.mockResolvedValue({ accountId: 'trusted-account', userId: 'trusted-user' })
  mocks.rpc.mockReturnValue({ single: mocks.single })
})

describe('conversation ownership command', () => {
  it('uses the authenticated admin identity and the requested revision', async () => {
    mocks.single.mockResolvedValue({ data: { handling_mode: 'AI', ownership_version: 8 } })
    const result = await changeOwnership({
      mode: 'AI', expectedVersion: 7, accountId: 'other-account', userId: 'other-user',
    })
    expect(result.status).toBe(200)
    expect(mocks.requireRole).toHaveBeenCalledWith('admin')
    expect(mocks.rpc).toHaveBeenCalledWith('set_conversation_ownership', {
      p_account_id: 'trusted-account',
      p_conversation_id: id,
      p_actor_id: 'trusted-user',
      p_expected_version: 7,
      p_mode: 'AI',
    })
    expect(await result.json()).toEqual({ handling_mode: 'AI', ownership_version: 8 })
  })

  it.each([['PT409', 409], ['P0002', 404], ['42501', 403]] as const)(
    'maps database error %s to HTTP %s', async (code, status) => {
      mocks.single.mockResolvedValue({ error: { code } })
      expect((await changeOwnership({ mode: 'HUMAN', expectedVersion: 7 })).status).toBe(status)
    },
  )

  it('rejects an invalid version or missing admin role before any database write', async () => {
    expect((await changeOwnership({ mode: 'AI', expectedVersion: -1 })).status).toBe(400)
    mocks.requireRole.mockRejectedValue(new Error('Forbidden'))
    expect((await changeOwnership({ mode: 'AI', expectedVersion: 0 })).status).toBe(403)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
