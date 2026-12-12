import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, planTurn, type AgentContext } from './agent-turn.ts'
import { buildConversationContext } from './context.ts'
import { MODEL_TIMEOUT_MS, loadAgentModel, modelBusiness, recordUsage, type Generate, type ModelInput } from './conversation-worker.ts'
import { keywordSearch, type KnowledgeSearch } from './knowledge-search.ts'

// Answers an admin's test question, or drafts a reply staff asked for in the Inbox (migration 126), with
// the real agent and the account's live data. Nothing is sent, and no conversation, draft or memory is written.
export async function answerNextTestQuestion(
  db: SupabaseClient,
  generate: Generate,
  search: KnowledgeSearch = keywordSearch(db),
) {
  const claim = await db.rpc('claim_ai_test_question').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'
  const { id, account_id, question, conversation_id } = claim.data as { id: string; account_id: string; question: string; conversation_id?: string | null }

  let reply: string | null = null
  let handoff: string | null = null
  let sources: { title: string | null }[] = []
  try {
    const loaded = conversation_id
      ? await db.rpc('get_agent_context', { p_conversation_id: conversation_id })
      : await db.rpc('get_agent_test_context', { p_account_id: account_id })
    if (loaded.error || !loaded.data) throw new Error('No agent context')
    const { accountId, ...business } = loaded.data as AgentContext
    // A queued row only ever reads a chat of its own account.
    if (accountId !== account_id) throw new Error('Wrong account')
    const messages = conversation_id
      ? await buildConversationContext(db, conversation_id, undefined, { includeAttachments: true })
      : [{ role: 'user' as const, content: question }]
    const asked = messages.findLast(m => m.role === 'user')?.content
    if (!asked) throw new Error('No customer text')
    const rows = await search(account_id, asked)
    sources = rows.map(row => ({ title: row.title }))
    const input: ModelInput = { messages, business: { ...modelBusiness(business, rows.map(row => row.content)), ...(conversation_id && { staffIsReplying: true }) } }
    const model = await loadAgentModel(db, account_id)
    let words = ''
    const attempt = async () => {
      const output = await generate(input, AbortSignal.timeout(MODEL_TIMEOUT_MS), model, recordUsage(db, account_id, conversation_id ?? null))
      words = String((output as { reply?: unknown }).reply ?? '').trim()
      return checkReplyLanguage(asked, planTurn(output, { accountId, ...business }))
    }
    // Real chats retry a rejected model turn with backoff; a queued one gets one immediate retry.
    const turn = await attempt().catch(attempt)
    reply = (conversation_id && turn.draft ? words : turn.reply) || null
    handoff = turn.handoff ?? null
  } catch (error) {
    // Both null marks the question FAILED; the reason (never the question) goes to the log.
    console.error(conversation_id ? 'Inbox draft failed:' : 'Test question failed:', error instanceof Error ? error.message : 'unknown error')
  }
  const finished = await db.rpc('finish_ai_test_question', { p_id: id, p_reply: reply, p_handoff: handoff, p_sources: sources })
  if (finished.error) throw finished.error
  return 'answered'
}
