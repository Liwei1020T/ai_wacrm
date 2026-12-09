import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const crawl = vi.hoisted(() => vi.fn())
const calls = vi.hoisted(() => [] as { table: string; op: string; args: unknown[] }[])
const rows = vi.hoisted(() => ({ existing: [] as unknown[], doc: null as unknown }))

// Minimal query-builder stand-in: records every write, answers reads from `rows`.
vi.hoisted(() => {
  const g = globalThis as unknown as { fakeDb: unknown }
  g.fakeDb = {
    from(table: string) {
      let op = 'select'
      const builder: Record<string, unknown> = {}
      for (const name of ['select', 'eq', 'in', 'upsert', 'update', 'insert', 'delete', 'maybeSingle', 'single']) {
        builder[name] = (...args: unknown[]) => {
          if (['upsert', 'update', 'insert', 'delete'].includes(name)) { op = name; calls.push({ table, op, args }) }
          return builder
        }
      }
      builder.then = (resolve: (value: unknown) => void) => resolve(
        op !== 'select' ? { data: { id: 'kdoc' }, error: null }
          : table === 'notion_documents' && rows.doc ? { data: rows.doc, error: null }
          : { data: rows.existing, error: null })
      return builder
    },
  }
})
vi.mock('@/lib/knowledge/notion', () => ({ crawlNotion: crawl }))
vi.mock('@/lib/academy/http', () => ({
  requireAdminWrite: async () => ({ accountId: 'artsport', userId: 'admin', limited: null }),
  databaseError: () => new Response(null, { status: 500 }),
}))
vi.mock('@/lib/auth/account', () => ({ getCurrentAccount: vi.fn(), toErrorResponse: () => new Response(null, { status: 500 }) }))
vi.mock('@/lib/flows/admin-client', () => ({ supabaseAdmin: () => (globalThis as unknown as { fakeDb: unknown }).fakeDb }))
vi.mock('@/lib/ai/config', () => ({ loadEmbeddingsKey: async () => ({ key: null, corrupt: false }) }))
vi.mock('@/lib/ai/knowledge', () => ({ ingestDocument: vi.fn() }))

import { PATCH, POST } from './route'

const hash = (title: string, content: string) => createHash('sha256').update(`${title}\n${content}`).digest('hex')
const page = (pageId: string, content: string) => ({ pageId, title: pageId, url: `https://notion.so/${pageId}`, content, lastEdited: null })

beforeEach(() => {
  vi.stubEnv('NOTION_TOKEN', 'token')
  vi.stubEnv('NOTION_ROOT_PAGE_ID', 'root')
  vi.stubEnv('ARTSPORT_ACCOUNT_ID', 'artsport')
})
afterEach(() => { vi.unstubAllEnvs(); calls.length = 0; rows.existing = []; rows.doc = null; crawl.mockReset() })

it('re-reviews changed pages, skips unchanged ones and flags vanished pages without unpublishing', async () => {
  rows.existing = [
    { page_id: 'same', content_hash: hash('same', 'A'), status: 'PUBLISHED' },
    { page_id: 'edited', content_hash: hash('edited', 'old'), status: 'PUBLISHED' },
    { page_id: 'gone', content_hash: 'x', status: 'PUBLISHED' },
  ]
  crawl.mockResolvedValue([page('same', 'A'), page('edited', 'new'), page('fresh', 'C')])
  const response = await POST()
  expect(await response.json()).toEqual({ pages: 3, changed: 2, missing: 1 })
  const upserts = calls.filter(c => c.op === 'upsert').map(c => (c.args[0] as { page_id: string; status: string }))
  expect(upserts.map(u => [u.page_id, u.status])).toEqual([['edited', 'PENDING_REVIEW'], ['fresh', 'PENDING_REVIEW']])
  expect(calls.filter(c => c.op === 'update')).toEqual([{ table: 'notion_documents', op: 'update', args: [{ status: 'MISSING' }] }])
  expect(calls.some(c => c.table === 'ai_knowledge_documents')).toBe(false)
})

it('leaves knowledge untouched when Notion fails or returns nothing', async () => {
  crawl.mockRejectedValueOnce(new Error('429'))
  expect((await POST()).status).toBe(502)
  crawl.mockResolvedValueOnce([page('empty', '')])
  expect((await POST()).status).toBe(502)
  expect(calls).toEqual([])
})

it('refuses to publish text the admin did not review', async () => {
  rows.doc = { id: '00000000-0000-4000-8000-000000000001', content_hash: 'current', title: 't', content: 'c', published_version: 0 }
  const response = await PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify({
    id: '00000000-0000-4000-8000-000000000001', decision: 'PUBLISH', contentHash: 'older',
  }) }))
  expect(response.status).toBe(409)
  expect(calls).toEqual([])
})

it('a repeated import of unchanged pages writes nothing', async () => {
  rows.existing = [
    { page_id: 'a', content_hash: hash('a', 'A'), status: 'PUBLISHED' },
    { page_id: 'b', content_hash: hash('b', 'B'), status: 'PENDING_REVIEW' },
  ]
  crawl.mockResolvedValue([page('a', 'A'), page('b', 'B')])
  for (let run = 0; run < 2; run++) {
    expect(await (await POST()).json()).toEqual({ pages: 2, changed: 0, missing: 0 })
  }
  expect(calls).toEqual([])
})

it('republishing a reviewed page rebuilds its index in the same knowledge document', async () => {
  const { ingestDocument } = await import('@/lib/ai/knowledge')
  rows.doc = { id: '00000000-0000-4000-8000-000000000002', content_hash: 'h', title: 't', content: 'c',
    published_version: 1, knowledge_document_id: 'kdoc' }
  const response = await PATCH(new Request('http://x', { method: 'PATCH', body: JSON.stringify({
    id: '00000000-0000-4000-8000-000000000002', decision: 'PUBLISH', contentHash: 'h',
  }) }))
  expect(response.status).toBe(200)
  expect(calls.filter(c => c.table === 'ai_knowledge_documents').map(c => c.op)).toEqual(['update'])
  expect(ingestDocument).toHaveBeenCalledWith(expect.anything(), 'artsport', expect.anything(), 'kdoc', 't\nc')
})
