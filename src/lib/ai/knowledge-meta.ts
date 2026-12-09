// Academy knowledge base fields on ai_knowledge_documents (migration 099).
export const KNOWLEDGE_CATEGORIES = ['FAQ', 'POLICY', 'CLASS', 'GENERAL'] as const
export const KNOWLEDGE_LANGUAGES = ['en', 'zh', 'ms'] as const

export type KnowledgeMeta = { category?: string; language?: string | null; enabled?: boolean }

/** Picks the optional category, language (null = any) and enabled fields from a request body. */
export function parseKnowledgeMeta(body: unknown): { meta: KnowledgeMeta; error?: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  const meta: KnowledgeMeta = {}
  if (input.category !== undefined) {
    if (!KNOWLEDGE_CATEGORIES.includes(input.category as never)) return { meta, error: 'Unknown category' }
    meta.category = input.category as string
  }
  if (input.language !== undefined) {
    if (input.language !== null && !KNOWLEDGE_LANGUAGES.includes(input.language as never)) return { meta, error: 'Unknown language' }
    meta.language = input.language as string | null
  }
  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') return { meta, error: 'enabled must be true or false' }
    meta.enabled = input.enabled
  }
  return { meta }
}
