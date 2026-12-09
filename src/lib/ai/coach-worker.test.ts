import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import { dispatchNextCoachNotification } from './coach-worker'

function fixture(provider: 'WAHA' | null) {
  const rpc = vi.fn((name: string, _args?: unknown) => name === 'claim_coach_notification'
    ? { maybeSingle: async () => ({ data: { id: 'n', dispatch_token: 't', provider } }) }
    : Promise.resolve({ data: true }))
  return { rpc, db: { rpc } as unknown as SupabaseClient }
}

it('never sends without a configured route', async () => {
  const send = vi.fn()
  const { db } = fixture(null)
  await expect(dispatchNextCoachNotification(db, send)).resolves.toBe('FAILED')
  expect(send).not.toHaveBeenCalled()
})

it('records a thrown send as UNKNOWN after a single attempt', async () => {
  const send = vi.fn().mockRejectedValue(new Error('timeout'))
  const { db, rpc } = fixture('WAHA')
  await expect(dispatchNextCoachNotification(db, send)).resolves.toBe('UNKNOWN')
  expect(send).toHaveBeenCalledTimes(1)
  expect(rpc).toHaveBeenLastCalledWith('finish_coach_notification',
    { p_id: 'n', p_token: 't', p_status: 'UNKNOWN', p_provider_message_id: null })
})
