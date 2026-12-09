import type { SupabaseClient } from '@supabase/supabase-js'

export type KnowledgeMatch = { content: string; title: string | null }
export type KnowledgeSearch = (accountId: string, query: string) => Promise<KnowledgeMatch[]>

/** Keyword search straight from the database; enabled documents only. A miss is not an error. */
export function keywordSearch(db: SupabaseClient): KnowledgeSearch {
  return async (accountId, query) => {
    const matches = await db.rpc('match_ai_knowledge_fts', { p_account_id: accountId, p_query: query.slice(0, 500), p_match_count: 5 })
    return ((matches.data ?? []) as { content: string; title?: string }[]).map(row => ({ content: row.content, title: row.title ?? null }))
  }
}

/**
 * Asks the app, which adds semantic search when the account has an embeddings key
 * (/api/internal/knowledge). Falls back to keyword search when the app does not answer.
 */
export function createKnowledgeSearch(db: SupabaseClient, internalUrl?: string, secret?: string, request = fetch): KnowledgeSearch {
  const fallback = keywordSearch(db)
  if (!internalUrl || !secret) return fallback
  const endpoint = new URL('/api/internal/knowledge', internalUrl)
  return async (accountId, query) => {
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
    return fallback(accountId, query)
  }
}
