import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, planTurn, type AgentContext } from './agent-turn.ts'
import { buildConversationContext } from './context.ts'
import { currentQuestion } from './reception.ts'
import { receptionHints, runModel, scopeBusiness, modelBusiness, type Generate, type ModelInput } from './conversation-worker.ts'
import { keywordSearch, type KnowledgeSearch } from './knowledge-search.ts'

// Answers an admin's test question, or drafts a reply staff asked for in the Inbox (migration 126), with
// the real agent and the account's live data. Nothing is sent, and no conversation, draft or memory is written.
export async function answerNextTestQuestion(
  db: SupabaseClient,
  generate: Generate,
  search: KnowledgeSearch = keywordSearch(db),
  draftOnly = false,
) {
  const claim = await db.rpc('claim_ai_task', { p_draft: draftOnly }).maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'
  const { id, account_id, question, conversation_id } = claim.data as { id: string; account_id: string; question: string; conversation_id?: string | null }

  const start = Date.now()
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
    // Test-only scenario. Never load a real family or change an Inbox conversation.
    if (!conversation_id && (claim.data as { simulate_booking?: boolean }).simulate_booking) {
      const session = business.sessions[0]
      if (!session) throw new Error('No available trial for simulation')
      business.students = [{ id: 'test-student', name: 'Test Student', age: session.minAge ?? session.maxAge ?? 10, enrolled: false }]
      business.bookings = [{ id: 'test-booking', revision: 1, status: 'CONFIRMED', student: 'Test Student',
        sessionId: session.id, startAt: session.startAt, class: session.class, venue: session.venue }]
    }
    const history = (claim.data as { test_history?: unknown }).test_history
    const previous = Array.isArray(history) ? history.slice(-10).flatMap(m =>
      (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string'
        ? [{ role: m.role as 'user' | 'assistant', content: m.content.slice(0, 4096) }] : []) : []
    const messages = conversation_id
      ? await buildConversationContext(db, conversation_id, undefined, { includeAttachments: true })
      : [...previous, { role: 'user' as const, content: question }]
    const asked = currentQuestion(messages) || messages.findLast(m => m.role === 'user')?.content
    if (!asked) throw new Error('No customer text')
    const scoped = scopeBusiness(business, messages)
    const searching = Date.now()
    const rows = scoped !== business && !scoped.sessions.length ? [] : await search(account_id, asked)
    sources = rows.map(row => ({ title: row.title }))
    const input: ModelInput = { messages, ...receptionHints(scoped, asked), business: { ...modelBusiness(scoped, rows.map(row => row.content)), ...(conversation_id && { staffIsReplying: true }) } }
    // runModel asks once more when the checks refuse an answer, as it does for real chats.
    const turn = await runModel(db, generate, input, account_id, conversation_id ?? null, conversation_id ? 'draft' : 'test',
      AbortSignal.timeout(95000), { start, context: searching - start, search: Date.now() - searching, testId: id }, output => {
        const checked = checkReplyLanguage(asked, planTurn(output, { accountId, ...scoped }), scoped)
        if (conversation_id && (checked.draft || checked.offers)) throw new Error('Draft cannot propose a transaction')
        return checked
      })
    reply = turn.reply || null
    handoff = turn.handoff ?? null
  } catch (error) {
    // Both null marks the question FAILED; the reason (never the question) goes to the log.
    console.error(conversation_id ? 'Inbox draft failed:' : 'Test question failed:', error instanceof Error ? error.message : 'unknown error')
  }
  const finished = await db.rpc('finish_ai_test_question', { p_id: id, p_reply: reply, p_handoff: handoff, p_sources: sources })
  if (finished.error) throw finished.error
  return 'answered'
}
