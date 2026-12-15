import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { buildConversationContext } from './context'

/** Minimal fake matching the query chain in buildConversationContext:
 *  from().select().eq().or().in().order().limit() → { data, error }. */
function fakeDb(rows: unknown[]): SupabaseClient {
  const chain = {
    from: () => chain,
    select: () => chain,
    eq: () => chain,
    or: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => Promise.resolve({ data: rows, error: null }),
  }
  return chain as unknown as SupabaseClient
}

describe('buildConversationContext', () => {
  it('keeps inbound messages and only public sent replies before applying the history limit', async () => {
    const db = fakeDb([])
    const or = vi.fn(() => db)
    Object.assign(db, { or })
    await buildConversationContext(db, 'chat')
    expect(or).toHaveBeenCalledWith('sender_type.eq.customer,status.in.(sent,delivered,read)')
  })

  it('maps sender_type to role and returns chronological order', async () => {
    // DB returns newest-first (created_at DESC); the fn reverses it.
    const rows = [
      { sender_type: 'customer', content_text: 'third' },
      { sender_type: 'agent', content_text: 'second' },
      { sender_type: 'customer', content_text: 'first' },
    ]
    const out = await buildConversationContext(fakeDb(rows), 'conv-1')
    expect(out).toEqual([
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ])
  })

  it('treats bot messages as assistant', async () => {
    const out = await buildConversationContext(
      fakeDb([{ sender_type: 'bot', content_text: 'auto reply' }]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'assistant', content: 'auto reply' }])
  })

  it('drops empty / whitespace-only messages', async () => {
    const out = await buildConversationContext(
      fakeDb([
        { sender_type: 'customer', content_text: '   ' },
        { sender_type: 'customer', content_text: null },
        { sender_type: 'customer', content_text: 'real' },
      ]),
      'conv-1',
    )
    expect(out).toEqual([{ role: 'user', content: 'real' }])
  })

  it('shows a customer attachment as the placeholder only when asked', async () => {
    const rows = [
      { sender_type: 'customer', content_type: 'image', content_text: 'is this the court?' },
      { sender_type: 'agent', content_type: 'document', content_text: null },
      { sender_type: 'customer', content_type: 'text', content_text: 'hi' },
    ]
    expect(await buildConversationContext(fakeDb(rows), 'conv-1', 20, { includeAttachments: true })).toEqual([
      { role: 'user', content: 'hi' },
      { role: 'user', content: '[Picture] is this the court?' },
    ])
  })
})

it('uses forty recent messages by default and honours a configured history size', async () => {
  const original = process.env.AI_CONTEXT_MESSAGE_LIMIT
  const limits: number[] = []
  const db = fakeDb([])
  Object.assign(db, { limit: async (n: number) => { limits.push(n); return { data: [], error: null } } })
  try {
    delete process.env.AI_CONTEXT_MESSAGE_LIMIT
    await buildConversationContext(db, 'test')
    process.env.AI_CONTEXT_MESSAGE_LIMIT = '56'
    await buildConversationContext(db, 'test')
    expect(limits).toEqual([40, 56])
  } finally {
    if (original === undefined) delete process.env.AI_CONTEXT_MESSAGE_LIMIT
    else process.env.AI_CONTEXT_MESSAGE_LIMIT = original
  }
})
