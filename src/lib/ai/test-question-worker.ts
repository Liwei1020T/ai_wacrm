import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, planTurn, type AgentContext } from './agent-turn.ts'
import { modelBusiness, type ModelInput } from './conversation-worker.ts'

// Answers an admin's test question with the real agent and the account's live data
// (migration 099). Nothing is sent, and no conversation, draft or memory is written.
export async function answerNextTestQuestion(
  db: SupabaseClient,
  generate: (input: ModelInput, signal: AbortSignal) => Promise<unknown>,
) {
  const claim = await db.rpc('claim_ai_test_question').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'
  const { id, account_id, question } = claim.data as { id: string; account_id: string; question: string }

  let reply: string | null = null
  let handoff: string | null = null
  let sources: { title: string; rank: number }[] = []
  try {
    const loaded = await db.rpc('get_agent_test_context', { p_account_id: account_id })
    if (loaded.error || !loaded.data) throw new Error('No agent context')
    const { accountId, ...business } = loaded.data as AgentContext
    const matches = await db.rpc('match_ai_knowledge_fts', { p_account_id: account_id, p_query: question.slice(0, 500), p_match_count: 5 })
    const rows = (matches.data ?? []) as { content: string; title: string; rank: number }[]
    sources = rows.map(row => ({ title: row.title, rank: row.rank }))
    const input: ModelInput = { messages: [{ role: 'user', content: question }], business: modelBusiness(business, rows.map(row => row.content)) }
    const attempt = async () => checkReplyLanguage(question, planTurn(await generate(input, AbortSignal.timeout(30_000)), { accountId, ...business }))
    // Real chats retry a rejected model turn with backoff; a test question gets one immediate retry.
    const turn = await attempt().catch(attempt)
    reply = turn.reply || null
    handoff = turn.handoff ?? null
  } catch (error) {
    // Both null marks the question FAILED; the reason (never the question) goes to the log.
    console.error('Test question failed:', error instanceof Error ? error.message : 'unknown error')
  }
  const finished = await db.rpc('finish_ai_test_question', { p_id: id, p_reply: reply, p_handoff: handoff, p_sources: sources })
  if (finished.error) throw finished.error
  return 'answered'
}
