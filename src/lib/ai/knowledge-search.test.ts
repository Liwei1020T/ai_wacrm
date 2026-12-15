import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { createKnowledgeSearch } from './knowledge-search'

const rpc = vi.fn(async () => ({ data: [{ content: 'keyword hit', title: 'Doc' }] }))
// `rows` is what the send-it-all query sees; more than 100 chunks means the knowledge base is searched.
let rows = Array.from({ length: 101 }, (_, i) => ({ id: String(i), content: 'x', ai_knowledge_documents: { title: 'Big' } }))
const query = { select: () => query, eq: () => query, order: () => query, limit: async () => ({ data: rows, error: null }) }
const from = vi.fn(() => query)
const db = { rpc, from } as unknown as SupabaseClient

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
    from.mockClear()
    await expect(search('acc', 'q')).resolves.toEqual([{ content: 'keyword hit', title: 'Doc' }])
    expect(from).toHaveBeenCalledTimes(1) // the size check runs once, not again for the fallback
  })

  it('returns a small knowledge base whole instead of searching it', async () => {
    const large = rows
    rows = [{ id: 'a', content: 'Bring water', ai_knowledge_documents: { title: 'FAQ' } }]
    rpc.mockClear()
    const request = vi.fn()
    const search = createKnowledgeSearch(db, 'http://wacrm:3000', 'secret', request as typeof fetch)
    await expect(search('acc', '要带什么')).resolves.toEqual([{ id: 'a', content: 'Bring water', title: 'FAQ' }])
    expect(request).not.toHaveBeenCalled()
    expect(rpc).not.toHaveBeenCalled()
    rows = large
  })

  it('uses keyword search without an app address', async () => {
    await expect(createKnowledgeSearch(db)('acc', 'q')).resolves.toEqual([{ content: 'keyword hit', title: 'Doc' }])
  })
})
