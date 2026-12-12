import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const h = vi.hoisted(() => ({ embedTexts: vi.fn() }))
vi.mock('./embeddings', () => ({
  embedTexts: h.embedTexts,
  toVectorLiteral: (v: number[]) => `[${v.join(',')}]`,
}))

import { retrieveKnowledge, ingestDocument } from './knowledge'

interface FakeState {
  semantic: { id: string; content: string }[]
  fts: { id: string; content: string }[]
  chunks: { id: string; content: string; ai_knowledge_documents: { title: string } }[]
  rpcCalls: string[]
  replacement: { p_chunks: { content: string; embedding: string | null }[]; p_account_id: string; p_content: string } | null
  replaceResult: boolean
}

function makeDb() {
  const state: FakeState = {
    semantic: [],
    fts: [],
    // Too large to send whole, so the tests below search it.
    chunks: [{ id: 'big', content: 'x'.repeat(20_001), ai_knowledge_documents: { title: 'Big' } }],
    rpcCalls: [],
    replacement: null,
    replaceResult: true,
  }
  const db = {
    rpc: async (name: string, args: FakeState['replacement']) => {
      state.rpcCalls.push(name)
      if (name === 'match_ai_knowledge_semantic') return { data: state.semantic, error: null }
      if (name === 'match_ai_knowledge_fts') return { data: state.fts, error: null }
      if (name === 'replace_knowledge_chunks') state.replacement = args
      return { data: state.replaceResult, error: null }
    },
    from: () => {
      const query = {
        select: () => query, eq: () => query, order: () => query,
        limit: async () => ({ data: state.chunks, error: null }),
      }
      return query
    },
  }
  return { db: db as unknown as SupabaseClient, state }
}

beforeEach(() => {
  h.embedTexts.mockReset()
  h.embedTexts.mockImplementation(async (_key: string, inputs: string[]) =>
    inputs.map((_, i) => [i, i]),
  )
})

describe('retrieveKnowledge', () => {
  it('returns [] for an empty query without touching the DB', async () => {
    const { db, state } = makeDb()
    expect(await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, '  ')).toEqual([])
    expect(state.rpcCalls).toEqual([])
  })

  it('short-circuits (no embed, no RPC) when the KB is empty', async () => {
    const { db, state } = makeDb()
    state.chunks = []
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q')
    expect(out).toEqual([])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('returns a small knowledge base whole, past k, without embedding or searching', async () => {
    const { db, state } = makeDb()
    state.chunks = ['A', 'B', 'C'].map(c => ({ id: c, content: c, ai_knowledge_documents: { title: c } }))
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q', 2)
    expect(out).toEqual(['A', 'B', 'C'])
    expect(h.embedTexts).not.toHaveBeenCalled()
    expect(state.rpcCalls).toEqual([])
  })

  it('uses lexical FTS only when there is no embeddings key', async () => {
    const { db, state } = makeDb()
    state.fts = [{ id: 'f1', content: 'F1' }]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: null }, 'q')
    expect(out).toEqual(['F1'])
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_fts'])
    expect(h.embedTexts).not.toHaveBeenCalled()
  })

  it('uses semantic search when an embeddings key is present', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
      { id: 's3', content: 'S3' },
    ]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'S3'])
    expect(h.embedTexts).toHaveBeenCalledTimes(1)
    // Enough semantic hits → no FTS top-up.
    expect(state.rpcCalls).toEqual(['match_ai_knowledge_semantic'])
  })

  it('tops up with FTS and dedupes when semantic is short', async () => {
    const { db, state } = makeDb()
    state.semantic = [
      { id: 's1', content: 'S1' },
      { id: 's2', content: 'S2' },
    ]
    state.fts = [
      { id: 's2', content: 'S2-dup' }, // dedup by id
      { id: 'f1', content: 'F1' },
    ]
    const out = await retrieveKnowledge(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'q', 3)
    expect(out).toEqual(['S1', 'S2', 'F1'])
    expect(state.rpcCalls).toEqual([
      'match_ai_knowledge_semantic',
      'match_ai_knowledge_fts',
    ])
  })
})

describe('ingestDocument', () => {
  it('publishes the complete replacement with the source content and embeddings in a single RPC', async () => {
    const { db, state } = makeDb()
    h.embedTexts.mockImplementationOnce(async () => {
      expect(state.rpcCalls).toEqual([])
      return [[0, 0]]
    })
    await expect(ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', 'hello world'))
      .resolves.toEqual({ keywordOnly: false, embedError: null })
    expect(state.rpcCalls).toEqual(['replace_knowledge_chunks'])
    expect(state.replacement).toEqual({
      p_account_id: 'acct', p_document_id: 'doc-1', p_content: 'hello world',
      p_chunks: [{ content: 'hello world', embedding: '[0,0]' }], p_keyword_only: false,
    })
  })

  it('still publishes keyword chunks when embedding fails', async () => {
    const { db, state } = makeDb()
    const embedError = new Error('rate limited')
    h.embedTexts.mockRejectedValueOnce(embedError)
    await expect(ingestDocument(db, 'acct', { embeddingsApiKey: 'sk-x' }, 'doc-1', 'hello world'))
      .resolves.toEqual({ keywordOnly: true, embedError })
    expect(state.replacement?.p_chunks).toEqual([{ content: 'hello world', embedding: null }])
  })

  it('reports an index replacement skipped because the document changed', async () => {
    const { db, state } = makeDb()
    state.replaceResult = false
    await expect(ingestDocument(db, 'acct', { embeddingsApiKey: null }, 'doc-1', 'old text'))
      .rejects.toThrow('Document changed while indexing')
  })
})
