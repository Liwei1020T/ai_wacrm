import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { createTranscriber, transcribeVoice } from './voice'

const account = '11111111-1111-4111-8111-111111111111'
const url = `/api/whatsapp/chat-media/account-${account}/inbound/a1.ogg`
const signal = new AbortController().signal
const note = (extra: object = {}) =>
  ({ id: 'm1', sender_type: 'customer', content_type: 'audio', content_text: null, media_url: url, created_at: new Date().toISOString(), ...extra })
const answer = (content: string | null, finish = 'stop') =>
  vi.fn<typeof fetch>(async () => Response.json({ choices: [{ finish_reason: finish, message: { content } }] }))

function fakeDb(rows: object[], type = 'audio/ogg; codecs=opus', bytes = 4) {
  const update = vi.fn((_values: object) => ({ eq: async () => ({ error: null }) }))
  const chain: Record<string, unknown> = { limit: async () => ({ data: rows, error: null }), update }
  for (const name of ['select', 'eq', 'order']) chain[name] = () => chain
  const download = vi.fn(async () => ({ data: new Blob([bytes === 4 ? 'opus' : new Uint8Array(bytes)], { type }), error: null }))
  return { db: { from: () => chain, storage: { from: () => ({ download }) } } as unknown as SupabaseClient, update }
}

describe('voice messages', () => {
  it('saves the words on the message', async () => {
    const request = answer('星期六有试课吗？')
    const { db, update } = fakeDb([note()])
    await transcribeVoice(db, account, 'c', createTranscriber('key', request), ['Hall A'], signal)
    expect(update).toHaveBeenCalledWith({ content_text: '🎤 星期六有试课吗？' })
    const body = JSON.parse(String(request.mock.calls[0][1]?.body))
    expect(body.messages[0].content).toContain('Hall A')
    expect(body.messages[1].content[0]).toEqual({ type: 'input_audio', input_audio: { data: Buffer.from('opus').toString('base64'), format: 'ogg' } })
  })

  it.each([['unclear', answer('[unclear]')], ['empty', answer(null)], ['cut off', answer('half a sen', 'length')]])(
    'leaves an %s recording for staff', async (_name, request) => {
      const { db, update } = fakeDb([note()])
      await transcribeVoice(db, account, 'c', createTranscriber('key', request), [], signal)
      expect(update).not.toHaveBeenCalled()
    })

  it('asks once more when the answer comes back empty', async () => {
    const request = answer('hello').mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop', message: { content: null } }] }))
    await expect(createTranscriber('key', request)(Buffer.from('x'), 'ogg', [], signal)).resolves.toBe('hello')
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('does not listen twice, or to another account or an unknown format', async () => {
    const request = answer('x')
    const other = url.replace(account, '22222222-2222-4222-8222-222222222222')
    for (const db of [fakeDb([note({ content_text: '🎤 done' })]).db, fakeDb([note({ media_url: other })]).db, fakeDb([note()], 'audio/amr').db, fakeDb([note()], 'audio/ogg', 400_001).db]) {
      await transcribeVoice(db, account, 'c', createTranscriber('key', request), [], signal)
    }
    expect(request).not.toHaveBeenCalled()
  })

  it('fails the turn when the service is down, so it is retried', async () => {
    const down = vi.fn<typeof fetch>(async () => new Response(null, { status: 503 }))
    await expect(transcribeVoice(fakeDb([note()]).db, account, 'c', createTranscriber('key', down), [], signal)).rejects.toThrow('503')
  })
})
