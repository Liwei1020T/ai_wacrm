import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { createKnowledgeSearch } from './knowledge-search'

const rpc = vi.fn(async () => ({ data: [{ content: 'keyword hit', title: 'Doc' }] }))
const db = { rpc } as unknown as SupabaseClient

describe('knowledge search for the worker', () => {
  it('uses the app search and sends the shared secret', async () => {
    const request = vi.fn(async () => Response.json({ matches: [{ content: 'semantic hit', title: 'FAQ' }] }))
    const search = createKnowledgeSearch(db, 'http://wacrm:3000', 'secret', request as typeof fetch)
    await expect(search('acc', 'q')).resolves.toEqual([{ content: 'semantic hit', title: 'FAQ' }])
    const [, init] = request.mock.calls[0] as unknown as [URL, RequestInit]
    expect((init.headers as Record<string, string>)['x-cron-secret']).toBe('secret')
  })

  it('falls back to keyword search when the app fails', async () => {
    const request = vi.fn(async () => new Response(null, { status: 500 }))
    const search = createKnowledgeSearch(db, 'http://wacrm:3000', 'secret', request as typeof fetch)
    await expect(search('acc', 'q')).resolves.toEqual([{ content: 'keyword hit', title: 'Doc' }])
  })

  it('uses keyword search without an app address', async () => {
    await expect(createKnowledgeSearch(db)('acc', 'q')).resolves.toEqual([{ content: 'keyword hit', title: 'Doc' }])
  })
})
