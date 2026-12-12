import type { SupabaseClient } from '@supabase/supabase-js'
import type { AiConfig } from './types'
import { chunkText } from './chunk'
import { embedTexts, toVectorLiteral } from './embeddings'
import { wholeKnowledge } from './knowledge-search'

// ============================================================
// Knowledge base: ingest (chunk + optionally embed) and hybrid
// retrieve (semantic when an embeddings key is present, topped up with
// lexical full-text search).
// ============================================================

export interface IngestResult {
  keywordOnly: boolean
  embedError: unknown
}


export interface MatchRow {
  id: string
  content: string
  title?: string
}

/**
 * (Re)build the chunks for one document. Re-chunks the content and —
 * when the account has an embeddings key — embeds each chunk. Runs under
 * whatever client the caller passes (service-role for ingest routes).
 */
export async function ingestDocument(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  documentId: string,
  content: string,
): Promise<IngestResult> {
  const chunks = chunkText(content)

  // Embed if a key is set, but DON'T let an embedding failure stop the
  // chunks from being stored: a failed embed must still leave the
  // document searchable lexically.
  let embeddings: number[][] | null = null
  let embedError: unknown = null
  if (config.embeddingsApiKey && chunks.length > 0) {
    try {
      embeddings = await embedTexts(config.embeddingsApiKey, chunks)
    } catch (err) {
      embedError = err
    }
  }

  const { data: replaced, error } = await db.rpc('replace_knowledge_chunks', {
    p_account_id: accountId,
    p_document_id: documentId,
    p_content: content,
    p_chunks: chunks.map((piece, i) => ({
      content: piece,
      embedding: embeddings ? toVectorLiteral(embeddings[i]) : null,
    })),
    p_keyword_only: embedError !== null,
  })
  if (error) {
    await db.from('ai_knowledge_documents').update({ index_state: 'FAILED' })
      .eq('id', documentId).eq('account_id', accountId).eq('content', content).eq('index_state', 'PENDING')
    throw error
  }
  if (!replaced) throw new Error('Document changed while indexing')

  return { keywordOnly: embedError !== null, embedError }
}

/**
 * Retrieve knowledge excerpts for `queryText`: the whole knowledge base when it is small,
 * otherwise up to `k` relevant ones.
 *
 * Semantic-primary when an embeddings key is configured (embed the
 * query → cosine-nearest chunks), then topped up with lexical full-text
 * matches to fill `k`. Lexical-only when there's no key. Best-effort:
 * any failure (no KB, embedding error, RPC error) degrades to fewer or
 * zero results and never throws into the draft / auto-reply path.
 */
export async function retrieveKnowledge(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  queryText: string,
  k = 5,
): Promise<string[]> {
  return (await retrieveKnowledgeChunks(db, accountId, config, queryText, k)).map(row => row.content)
}

/** Same as retrieveKnowledge, keeping each chunk's id and document title. */
export async function retrieveKnowledgeChunks(
  db: SupabaseClient,
  accountId: string,
  config: Pick<AiConfig, 'embeddingsApiKey'>,
  queryText: string,
  k = 5,
): Promise<MatchRow[]> {
  const query = queryText.trim()
  if (!query || k <= 0) return []

  // A small (or empty) knowledge base is returned whole: no search and no paid embedding call.
  const whole = await wholeKnowledge(db, accountId)
  if (whole) return whole

  const picked = new Map<string, MatchRow>() // id → row, preserves order

  // Semantic path.
  if (config.embeddingsApiKey) {
    try {
      const [queryEmbedding] = await embedTexts(config.embeddingsApiKey, [query])
      if (queryEmbedding) {
        const { data, error } = await db.rpc('match_ai_knowledge_semantic', {
          p_account_id: accountId,
          p_query_embedding: toVectorLiteral(queryEmbedding),
          p_match_count: k,
        })
        if (!error && Array.isArray(data)) {
          for (const row of data as MatchRow[]) picked.set(row.id, row)
        }
      }
    } catch (err) {
      console.error('[ai knowledge] semantic retrieval failed, falling back to FTS:', err)
    }
  }

  // Lexical top-up (also the sole path when there's no embeddings key).
  if (picked.size < k) {
    try {
      const { data, error } = await db.rpc('match_ai_knowledge_fts', {
        p_account_id: accountId,
        p_query: query,
        p_match_count: k,
      })
      if (!error && Array.isArray(data)) {
        for (const row of data as MatchRow[]) {
          if (picked.size >= k) break
          if (!picked.has(row.id)) picked.set(row.id, row)
        }
      }
    } catch (err) {
      console.error('[ai knowledge] lexical retrieval failed:', err)
    }
  }

  return Array.from(picked.values()).slice(0, k)
}
