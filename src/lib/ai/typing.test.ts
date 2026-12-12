import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createTypingIndicator } from './typing'

const chat = '15551230000@c.us'
const database = (data: unknown, boom = false) => ({
  rpc: () => ({ maybeSingle: async () => { if (boom) throw new Error('down'); return { data } } }),
}) as unknown as SupabaseClient
const target = { waha_session: 'default', waha_chat_id: chat }
const paths = (request: ReturnType<typeof vi.fn>) => request.mock.calls.map(([url]) => new URL(String(url)).pathname)

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

it('shows typing at once, renews it, and stops it when no reply is coming', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('{}'))
  const stop = await createTypingIndicator(database(target), 'http://waha:3000', 'key', request, chat)('thread')
  expect(paths(request)).toEqual(['/api/startTyping'])
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({ session: 'default', chatId: chat })
  expect(new Headers(request.mock.calls[0][1]?.headers).get('X-Api-Key')).toBe('key')
  await vi.advanceTimersByTimeAsync(15_000)
  expect(paths(request)).toEqual(['/api/startTyping', '/api/startTyping', '/api/startTyping'])
  stop(false)
  expect(paths(request).at(-1)).toBe('/api/stopTyping')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(request).toHaveBeenCalledTimes(4)
})

it('leaves typing on for the sender once a reply is staged', async () => {
  const request = vi.fn<typeof fetch>(async () => new Response('{}'))
  const stop = await createTypingIndicator(database(target), 'http://waha:3000', 'key', request, chat)('thread')
  stop(true)
  await vi.advanceTimersByTimeAsync(30_000)
  expect(paths(request)).toEqual(['/api/startTyping'])
})

it.each([
  ['a chat that is not on the allow-list', target, '99999@c.us'],
  ['a group', { ...target, waha_chat_id: '120363001@g.us' }, '120363001@g.us'],
  ['a chat that is not WhatsApp via WAHA', null, chat],
])('never shows typing in %s', async (_name, row, allow) => {
  const request = vi.fn<typeof fetch>()
  const stop = await createTypingIndicator(database(row), 'http://waha:3000', 'key', request, allow)('thread')
  stop(false)
  expect(request).not.toHaveBeenCalled()
})

it('never breaks a reply when the lookup or WAHA fails', async () => {
  const request = vi.fn<typeof fetch>(async () => { throw new Error('WAHA down') })
  await expect(createTypingIndicator(database(null, true), 'http://waha:3000', 'key', request, chat)('thread')).resolves.toBeTypeOf('function')
  const stop = await createTypingIndicator(database(target), 'http://waha:3000', 'key', request, chat)('thread')
  expect(() => stop(false)).not.toThrow()
})
