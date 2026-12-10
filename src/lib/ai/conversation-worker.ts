import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, planTurn, type AgentContext, type Turn } from './agent-turn.ts'
import { buildConversationContext } from './context.ts'
import { ATTACHMENT_NOTE } from '../whatsapp/waha-events.ts'
import { keywordSearch, type KnowledgeSearch } from './knowledge-search.ts'
import type { ChatMessage } from './types'

export type ModelInput = { messages: ChatMessage[]; business: Omit<AgentContext, 'accountId'> & { knowledge: string[] } }
export type AgentModel = { provider: string | null; model: string }
export type Generate = (input: ModelInput, signal: AbortSignal, model?: AgentModel) => Promise<unknown>

/** The reply model an admin picked in Academy → AI settings (migration 101); none = Hermes's default. */
export async function loadAgentModel(db: SupabaseClient, accountId: string): Promise<AgentModel | undefined> {
  try {
    const { data } = await db.from('business_settings').select('agent_provider, agent_model').eq('account_id', accountId).maybeSingle()
    return data?.agent_model ? { provider: data.agent_provider ?? null, model: data.agent_model } : undefined
  } catch {
    return undefined
  }
}

/** What the model sees of the account: the coach's phone goes only into the server-rendered confirmation. */
export function modelBusiness(business: Omit<AgentContext, 'accountId'>, knowledge: string[]): ModelInput['business'] {
  const sessions = business.sessions.map(session => ({ ...session, coach: session.coach && { name: session.coach.name, phone: null } }))
  return { ...business, sessions, confirmationTemplate: undefined, knowledge }
}

export async function processNextConversation(
  db: SupabaseClient,
  generate: Generate,
  search: KnowledgeSearch = keywordSearch(db),
) {
  const claim = await db.rpc('claim_conversation_work').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'

  const { conversation_id, lease_token, message_revision } = claim.data as {
    conversation_id: string
    lease_token: string
    message_revision: number
  }
  const lease = {
    p_conversation_id: conversation_id,
    p_lease_token: lease_token,
    p_message_revision: message_revision,
  }

  // Confirmations are decided by the database, never by the model.
  const confirmed = await db.rpc('try_confirm_draft', lease)
  if (confirmed.error) throw confirmed.error
  if (confirmed.data === 'COMMITTED') return 'committed'
  if (confirmed.data === 'HANDOFF') return 'handoff'
  // The database already staged the "pick another session" reply and closed this revision.
  if (typeof confirmed.data === 'string' && confirmed.data.startsWith('REJECTED:')) return 'rejected'

  let turn: Turn
  try {
    const loaded = await db.rpc('get_agent_context', { p_conversation_id: conversation_id })
    if (loaded.error || !loaded.data) throw new Error('No agent context')
    const { accountId, ...business } = loaded.data as AgentContext
    const messages = await buildConversationContext(db, conversation_id)
    const last = messages.at(-1)
    if (last?.role !== 'user') throw new Error('No current customer text')
    if (last.content.startsWith(ATTACHMENT_NOTE)) {
      const handed = await db.rpc('apply_agent_turn', {
        ...lease, p_turn: { reply: '', language: business.memory?.language ?? 'en', interest: null, handoff: 'UNSUPPORTED_MEDIA' },
      })
      if (handed.error) throw handed.error
      return handed.data ? 'handoff' : 'stale'
    }
    // Only admin-published, enabled documents are searched; a miss is not an error.
    const knowledge = (await search(accountId, last.content)).map(row => row.content)
    const output = await generate({ messages, business: modelBusiness(business, knowledge) }, AbortSignal.timeout(30_000), await loadAgentModel(db, accountId))
    turn = checkReplyLanguage(last.content, planTurn(output, { accountId, ...business }))
  } catch {
    const failure = await db.rpc('fail_conversation_work', lease)
    if (failure.error) throw failure.error
    return failure.data ? 'failed' : 'stale'
  }

  // An ambiguous database response must not trigger a second completion attempt.
  const result = await db.rpc('apply_agent_turn', { ...lease, p_turn: turn })
  if (result.error) throw result.error
  if (!result.data) return 'stale'
  return turn.handoff ? 'handoff' : 'staged'
}
