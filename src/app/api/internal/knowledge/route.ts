// Knowledge search for the conversation worker, which cannot load the embeddings code or
// decrypt the key itself. Semantic + keyword when the account has an embeddings key.
import { NextResponse } from 'next/server'
import { matchesCronSecret } from '@/lib/auth/cron-secret'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { loadEmbeddingsKey } from '@/lib/ai/config'
import { retrieveKnowledgeChunks } from '@/lib/ai/knowledge'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  if (!matchesCronSecret(request.headers.get('x-cron-secret'))) return new Response(null, { status: 401 })
  const body = await request.json().catch(() => null)
  const accountId = typeof body?.accountId === 'string' && UUID.test(body.accountId) ? body.accountId : null
  const query = typeof body?.query === 'string' ? body.query.slice(0, 500) : ''
  if (!accountId || !query.trim()) return NextResponse.json({ error: 'accountId and query are required' }, { status: 400 })
  const db = supabaseAdmin()
  const { key } = await loadEmbeddingsKey(db, accountId)
  const rows = await retrieveKnowledgeChunks(db, accountId, { embeddingsApiKey: key }, query, 5)
  return NextResponse.json({ semantic: Boolean(key), matches: rows.map(({ content, title }) => ({ content, title: title ?? null })) })
}
