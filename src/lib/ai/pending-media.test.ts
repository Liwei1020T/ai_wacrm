import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { pendingPictures } from './pending-media'

const account = '11111111-1111-4111-8111-111111111111'
const url = `/api/whatsapp/chat-media/account-${account}/inbound/a1.jpg`
const at = (secondsAgo: number) => new Date(1_800_000_000_000 - secondsAgo * 1000).toISOString()
const row = (content_type: string, secondsAgo: number, extra: object = {}) =>
  ({ sender_type: 'customer', content_type, content_text: null, media_url: null, created_at: at(secondsAgo), ...extra })

function fakeDb(rows: object[], file = new Blob(['jpeg-bytes'], { type: 'image/jpeg' })) {
  const chain: Record<string, unknown> = { limit: async () => ({ data: rows, error: null }) }
  for (const name of ['select', 'eq', 'order']) chain[name] = () => chain
  const download = vi.fn(async () => ({ data: file, error: null }))
  return { db: { from: () => chain, storage: { from: () => ({ download }) } } as unknown as SupabaseClient, download }
}

describe('pendingPictures', () => {
  it('gives the model the pictures sent with this question', async () => {
    const { db, download } = fakeDb([row('text', 0, { content_text: 'is this the hall?' }), row('image', 5, { media_url: url })])
    await expect(pendingPictures(db, account, 'c')).resolves.toEqual([`data:image/jpeg;base64,${Buffer.from('jpeg-bytes').toString('base64')}`])
    expect(download).toHaveBeenCalledWith(`account-${account}/inbound/a1.jpg`)
  })

  it.each([
    ['a voice message', [row('audio', 0, { media_url: url })]],
    ['a voice message just before the text', [row('text', 0, { content_text: 'ok?' }), row('audio', 8, { media_url: url })]],
    ['a video', [row('video', 0, { media_url: url })]],
    ['an attachment that was not copied', [row('text', 0, { content_text: '[Attachment - open WhatsApp to view]' })]],
    ["another account's picture", [row('image', 0, { media_url: url.replace(account, '22222222-2222-4222-8222-222222222222') })]],
  ])('asks for a person for %s', async (_name, rows) => {
    await expect(pendingPictures(fakeDb(rows).db, account, 'c')).resolves.toBeNull()
  })

  it('answers a voice message once it has been written down', async () => {
    await expect(pendingPictures(fakeDb([row('audio', 0, { media_url: url, content_text: '🎤 is there a trial?' })]).db, account, 'c')).resolves.toEqual([])
  })

  it('ignores voice messages from before the last reply or from long ago', async () => {
    const text = row('text', 0, { content_text: 'hello again' })
    const answered = [text, row('text', 10, { sender_type: 'bot', content_text: 'please wait' }), row('audio', 20)]
    await expect(pendingPictures(fakeDb(answered).db, account, 'c')).resolves.toEqual([])
    await expect(pendingPictures(fakeDb([text, row('audio', 600)]).db, account, 'c')).resolves.toEqual([])
  })

  it('does not send the model more than it can take', async () => {
    const big = new Blob([new Uint8Array(2_000_001)], { type: 'image/jpeg' })
    const rows = [row('image', 0, { media_url: url }), row('image', 5, { media_url: url })]
    await expect(pendingPictures(fakeDb(rows, big).db, account, 'c')).resolves.toBeNull()
  })
})
