import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, expect, it, vi } from 'vitest'
import { sendMetaAiReply } from './meta-ai-send'

vi.mock('./encryption', () => ({ decrypt: () => 'fixture-token' }))

const reply = { accountId: 'account-a', conversationId: 'conversation-a', phoneNumberId: '12345', text: 'Test reply' }

function database(phoneNumberId = '12345') {
  const rows: Record<string, object> = {
    conversations: { contact_id: 'contact-a' },
    contacts: { phone: '+60123456789' },
    whatsapp_config: { phone_number_id: phoneNumberId, access_token: 'fixture-ciphertext' },
  }
  const scopes: string[] = []
  const db = {
    from(table: string) {
      const query = {
        select: () => query,
        eq(column: string, value: string) {
          if (column === 'account_id') scopes.push(`${table}=${value}`)
          return query
        },
        maybeSingle: async () => ({ data: rows[table] }),
      }
      return query
    },
  } as unknown as SupabaseClient
  return { db, scopes }
}

afterEach(() => vi.unstubAllGlobals())

it('sends once to the account-scoped Meta phone and returns the receipt', async () => {
  const { db, scopes } = database()
  const signal = new AbortController().signal
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ messages: [{ id: 'wamid.fixture' }] }))
  vi.stubGlobal('fetch', request)

  expect(await sendMetaAiReply(db, reply, signal))
    .toEqual({ status: 'SENT', providerMessageId: 'wamid.fixture' })
  expect(scopes).toEqual(['conversations=account-a', 'contacts=account-a', 'whatsapp_config=account-a'])
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\/12345\/messages$/), expect.objectContaining({
    signal,
    body: expect.stringContaining('"to":"60123456789"'),
  }))
})

it.each([[400, 'FAILED'], [500, 'UNKNOWN'], [200, 'UNKNOWN']])('classifies HTTP %i without retrying', async (status, expected) => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status }))
  vi.stubGlobal('fetch', request)
  expect(await sendMetaAiReply(database().db, reply, new AbortController().signal)).toEqual({ status: expected })
  expect(request).toHaveBeenCalledTimes(1)
})

it('skips the network when the configured phone ID is invalid', async () => {
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  expect(await sendMetaAiReply(database('99999').db, reply, new AbortController().signal)).toEqual({ status: 'FAILED' })
  expect(request).not.toHaveBeenCalled()
})
