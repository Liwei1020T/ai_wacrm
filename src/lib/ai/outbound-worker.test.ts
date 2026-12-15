import type { SupabaseClient } from '@supabase/supabase-js'
import { expect, it, vi } from 'vitest'
import { customerWaitedMs, dispatchNextAiReply } from './outbound-worker'

function database(provider: 'META' | 'WAHA' | null = 'META') {
  const rpc = vi.fn().mockReturnValueOnce({
    maybeSingle: async () => ({
      data: {
        id: 'reply', account_id: 'account', conversation_id: 'thread',
        dispatch_token: 'current-lease', reply_text: 'Hello',
        provider, meta_phone_number_id: '12345', waha_session: 'default', waha_chat_id: '123@lid',
      },
    }),
  }).mockResolvedValueOnce({ data: true })
  return { rpc, db: { rpc } as unknown as SupabaseClient }
}

it('saves a provider receipt against the claimed dispatch token', async () => {
  const { rpc, db } = database()
  const send = vi.fn(async () => ({ status: 'SENT' as const, providerMessageId: 'receipt' }))
  await expect(dispatchNextAiReply(db, send)).resolves.toBe('SENT')
  expect(send).toHaveBeenCalledWith({
    id: 'reply', accountId: 'account', conversationId: 'thread', text: 'Hello', provider: 'META', phoneNumberId: '12345',
  }, expect.any(AbortSignal), expect.any(Function))
  expect(rpc).toHaveBeenLastCalledWith('finish_ai_dispatch_work', {
    p_id: 'reply', p_token: 'current-lease', p_status: 'SENT', p_provider_message_id: 'receipt',
    p_waha_session: null, p_meta_phone_number_id: '12345',
  })
})

it('passes only the WAHA binding to the sender and never falls back on failure', async () => {
  const { db } = database('WAHA')
  const send = vi.fn().mockResolvedValue({ status: 'FAILED' })
  await expect(dispatchNextAiReply(db, send)).resolves.toBe('FAILED')
  expect(send).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    provider: 'WAHA', session: 'default', chatId: '123@lid',
  }), expect.any(AbortSignal), expect.any(Function))
})

it('fails closed when the worker has no valid provider binding', async () => {
  const { db } = database(null)
  const send = vi.fn()
  await expect(dispatchNextAiReply(db, send)).resolves.toBe('FAILED')
  expect(send).not.toHaveBeenCalled()
})

it('records an interrupted send as UNKNOWN and never invokes the provider twice', async () => {
  const { rpc, db } = database()
  const send = vi.fn().mockRejectedValue(new Error('Provider response lost'))
  await expect(dispatchNextAiReply(db, send)).resolves.toBe('UNKNOWN')
  expect(send).toHaveBeenCalledTimes(1)
  expect(rpc).toHaveBeenLastCalledWith('finish_ai_dispatch_work', expect.objectContaining({
    p_status: 'UNKNOWN', p_provider_message_id: null,
  }))
})

it.each([[8, 8000], [600, 600_000]])('counts a wait of %s s as %s ms of typing already done', async (secondsAgo, expected) => {
  const chain: Record<string, unknown> = { limit: async () => ({ data: [{ created_at: new Date(Date.now() - secondsAgo * 1000).toISOString() }] }) }
  for (const name of ['select', 'eq', 'order']) chain[name] = () => chain
  const waited = await customerWaitedMs({ from: () => chain } as unknown as SupabaseClient, 'thread')
  expect(Math.round(waited / 1000) * 1000).toBe(expected)
})
