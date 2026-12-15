import type { SupabaseClient } from '@supabase/supabase-js'

export type KnowledgeMatch = { content: string; title: string | null }
export type KnowledgeSearch = (accountId: string, query: string) => Promise<KnowledgeMatch[]>

// A knowledge base this small is sent whole with every reply: nothing is missed and no embedding is needed.
export const WHOLE_KNOWLEDGE_CHARS = 20_000
const WHOLE_KNOWLEDGE_CHUNKS = 100

/** Every enabled chunk, in a stable order, when the knowledge base is small; null means search it. */
export async function wholeKnowledge(db: SupabaseClient, accountId: string) {
  try {
    const { data, error } = await db.from('ai_knowledge_chunks')
      .select('id, content, ai_knowledge_documents!inner(title)')
      .eq('account_id', accountId)
      .eq('ai_knowledge_documents.enabled', true)
      .order('document_id')
      .order('chunk_index')
      .limit(WHOLE_KNOWLEDGE_CHUNKS + 1)
    if (error || !data || data.length > WHOLE_KNOWLEDGE_CHUNKS) return null
    const rows = data as unknown as { id: string; content: string; ai_knowledge_documents: { title: string } }[]
    if (rows.reduce((total, row) => total + row.content.length, 0) > WHOLE_KNOWLEDGE_CHARS) return null
    return rows.map(row => ({ id: row.id, content: row.content, title: row.ai_knowledge_documents.title }))
  } catch {
    return null // the search below still gets its chance
  }
}

async function keywordMatches(db: SupabaseClient, accountId: string, query: string): Promise<KnowledgeMatch[]> {
  const matches = await db.rpc('match_ai_knowledge_fts', { p_account_id: accountId, p_query: query.slice(0, 500), p_match_count: 5 })
  if (matches.error) throw new Error('Knowledge lookup unavailable')
  return ((matches.data ?? []) as { content: string; title?: string }[]).map(row => ({ content: row.content, title: row.title ?? null }))
}

/** Enabled documents only, straight from the database: all of them when small, else keyword matches. */
export function keywordSearch(db: SupabaseClient): KnowledgeSearch {
  return async (accountId, query) => (await wholeKnowledge(db, accountId)) ?? keywordMatches(db, accountId, query)
}

/**
 * Asks the app, which adds semantic search when the account has an embeddings key
 * (/api/internal/knowledge). Falls back to keyword search when the app does not answer.
 */
export function createKnowledgeSearch(db: SupabaseClient, internalUrl?: string, secret?: string, request = fetch): KnowledgeSearch {
  if (!internalUrl || !secret) return keywordSearch(db)
  const endpoint = new URL('/api/internal/knowledge', internalUrl)
  return async (accountId, query) => {
    // Nothing to search when it all fits, so no trip to the app either.
    const whole = await wholeKnowledge(db, accountId)
    if (whole) return whole
    try {
      const response = await request(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret },
        body: JSON.stringify({ accountId, query: query.slice(0, 500) }),
        signal: AbortSignal.timeout(8_000),
      })
      const body = response.ok ? await response.json() : null
      if (Array.isArray(body?.matches)) return body.matches as KnowledgeMatch[]
    } catch {
      // fall through to keyword search
    }
    return keywordMatches(db, accountId, query)
  }
}
