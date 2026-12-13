import { currentQuestion, familyFacts, selectionHints } from './reception.ts'
import { isSimpleGreeting } from './defaults.ts'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, optionNumber, selectedOffer, planTurn, sessionSlot, type AgentContext, type Turn } from './agent-turn.ts'
import { buildConversationContext } from './context.ts'
import { pendingPictures } from './pending-media.ts'
import { transcribeVoice, type Transcribe } from './voice.ts'
import type { ShowTyping } from './typing.ts'
import { keywordSearch, type KnowledgeSearch } from './knowledge-search.ts'
import { logAiUsage } from './usage.ts'
import type { ChatMessage } from './types'

/** One class at one venue on one weekday and time; `dates` maps each date to the sessionId to propose. */
type ModelSession = Pick<AgentContext['sessions'][number], 'class' | 'minAge' | 'maxAge' | 'venue'>
  & { weekday: string; time: string; coach: string | null; dates: Record<string, string> }
type ModelVenue = { venue: string; area: string; address: string | null; maps: string | null }
/** Venues that charge the same share one list. `venues: null` is the price where a venue's own list lacks the class. */
type ModelPriceList = { venues: string[] | null; prices: Omit<AgentContext['pricing'][number], 'venue'>[] }
export type ModelInput = {
  selection?: ReturnType<typeof selectionHints>
  family?: ReturnType<typeof familyFacts>
  messages: ChatMessage[]
  /** Data URLs of pictures the customer just sent. */
  images?: string[]
  business: Omit<AgentContext, 'accountId' | 'sessions' | 'pricing'> & { sessions: ModelSession[]; venues: ModelVenue[]; pricing: ModelPriceList[]; knowledge: string[] }
}
export type AgentModel = { provider: string | null; model: string | null; fallback?: string; instructions?: string }
export type ModelUsage = { model: string; promptTokens: number; completionTokens: number; totalTokens: number }
export type Generate = (input: ModelInput, signal: AbortSignal, model?: AgentModel, onUsage?: (usage: ModelUsage) => void) => Promise<unknown>

/** Tokens spent by Hermes, for the AI usage page. Best effort: never delays or fails a reply. */
export function recordUsage(db: SupabaseClient, accountId: string, conversationId: string | null, draft = false) {
  return ({ model, ...usage }: ModelUsage) => {
    void logAiUsage(db, { accountId, conversationId, mode: conversationId && !draft ? 'auto_reply' : 'draft', provider: 'openai_compatible', model, usage })
  }
}

/** The reply model and own instructions an admin set in Academy → AI settings (migrations 101, 120). */
export async function loadAgentModel(db: SupabaseClient, accountId: string): Promise<AgentModel | undefined> {
  const { data, error } = await db.from('business_settings').select('agent_provider, agent_model, agent_instructions, fallback_model').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error('Agent configuration unavailable')
  const instructions = data?.agent_instructions?.trim()
  if (!data || (!data.agent_model && !instructions && !data.fallback_model)) return undefined
  return { provider: data.agent_provider ?? null, model: data.agent_model ?? null,
    ...(data.fallback_model && { fallback: data.fallback_model }), ...(instructions && { instructions }) }
}

// The table repeats every price for every venue (142 rows, 12 different lists on 11 December 2026).
function priceLists(rows: AgentContext['pricing']): ModelPriceList[] {
  const byVenue = new Map<string | null, ModelPriceList['prices']>()
  for (const { venue, ...price } of rows) byVenue.set(venue, [...(byVenue.get(venue) ?? []), price])
  const lists = new Map<string, ModelPriceList>()
  for (const [venue, prices] of [...byVenue].sort(([a], [b]) => String(a).localeCompare(String(b)))) {
    prices.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    const key = JSON.stringify([venue === null, prices])
    const list = lists.get(key) ?? { venues: venue === null ? null : [], prices }
    if (venue !== null) list.venues?.push(venue)
    lists.set(key, list)
  }
  return [...lists.values()]
}

/**
 * What the model sees of the account. Sessions are merged so three weeks stay small, with short refs
 * ("s12" = the 12th session, resolved in planTurn) instead of ids. The coach's phone goes only into
 * the server-rendered confirmation.
 */
export function modelBusiness(business: Omit<AgentContext, 'accountId'>, knowledge: string[]): ModelInput['business'] {
  const groups = new Map<string, ModelSession>()
  const venues = new Map<string, ModelVenue>()
  const refs = new Map<string, string>()
  const { sessions, pricing, today, ...customer } = business
  sessions.forEach((session, index) => {
    const { id, startAt, endAt, class: name, minAge, maxAge, venue, area, address, maps, coach } = session
    // No raw timestamps: the model offers weekday + am/pm time and gives the date once a weekday is picked.
    const { weekday, date, time } = sessionSlot(startAt, endAt)
    const key = JSON.stringify([name, venue, weekday, time, coach?.name])
    const group = groups.get(key) ?? { class: name, minAge, maxAge, venue, weekday, time, coach: coach?.name ?? null, dates: {} }
    refs.set(id, `s${index + 1}`)
    group.dates[date] = `s${index + 1}`
    groups.set(key, group)
    venues.set(venue, { venue, area, address: address ?? null, maps: maps ?? null })
  })
  const ref = (id: unknown) => refs.get(String(id)) ?? id
  return {
    // What every customer shares comes first, so the provider can reuse it from its cache.
    venues: [...venues.values()].sort((a, b) => a.venue.localeCompare(b.venue)),
    pricing: priceLists(pricing),
    knowledge,
    today,
    sessions: [...groups.values()],
    ...customer,
    bookings: customer.bookings.map(b => ({ ...b, sessionId: String(ref(b.sessionId)) })),
    draft: customer.draft && { ...customer.draft, fields: { ...customer.draft.fields, sessionId: ref(customer.draft.fields?.sessionId) } },
    confirmationTemplate: undefined,
  }
}

// Under the 60 s job lease. A 30 s cut-off restarted slow answers from zero (36-71 s replies on 11 December).
export const MODEL_TIMEOUT_MS = 45_000

type Business = Omit<AgentContext, 'accountId'>

export function receptionHints(business: Business, question: string) {
  return {
    ...(business.sessions.length && { selection: selectionHints(question, business) }),
    ...(business.familyHistory?.length && { family: familyFacts(business.familyHistory) }),
  }
}

export function scopeBusiness(b: Business, messages: ChatMessage[], media = false): Business {
  if (isSimpleGreeting(messages, b, media))
    return { ...b, familyHistory: undefined, sessions: [], pricing: [] }
  if (b.sessions.some(s => !s.area || !s.venue)) return b
  // A previous area is a preference, never a restriction. Preserve chronological order
  // and all prices so follow-ups can compare venues and refer to earlier alternatives.
  return b
}

export async function runModel(db: SupabaseClient, generate: Generate, input: ModelInput, account: string,
  chat: string | null, purpose: 'auto' | 'draft' | 'test', signal: AbortSignal,
  timing: { start: number; revision?: number; context?: number; search?: number }) {
  const settings = await loadAgentModel(db, account)
  const attempt = async (model: AgentModel | undefined, fallback: boolean) => {
    signal.throwIfAborted()
    const start = Date.now()
    let used: ModelUsage | undefined
    let result = 'failed'
    try {
      const output = await generate(input, AbortSignal.any([signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]), model, usage => {
        used = usage
        recordUsage(db, account, chat, purpose !== 'auto')(usage)
      })
      result = 'returned'
      return output
    } catch (e) {
      const http = /Hermes replied with HTTP (\d{3})/.exec(String(e))
      result = http ? 'http_' + http[1] : signal.aborted || (e instanceof Error && e.name === 'TimeoutError') ? 'timeout' : 'failed'
      throw e
    } finally {
      void (async () => {
        const { error } = await db.from('agent_attempts').insert({
          account_id: account, conversation_id: chat, revision: timing.revision, purpose, result,
          context_ms: timing.context, search_ms: timing.search, model_ms: Date.now() - start,
          elapsed_ms: Date.now() - timing.start, requested_model: model?.model ?? 'default',
          reported_model: used?.model, tokens: used?.totalTokens, provider: model?.provider ?? 'default',
          policy: fallback ? 'v3-fallback' : 'v3',
        })
        if (error) console.warn('Agent metrics unavailable')
      })().catch(() => {})
    }
  }
  try { return await attempt(settings, false) } catch (error) {
    if (!settings?.fallback || settings.fallback === settings.model || signal.aborted ||
      !/Hermes replied with HTTP (429|5\d\d)/.test(String(error))) throw error
    return attempt({ ...settings, provider: 'opencode-go', model: settings.fallback }, true)
  }
}

export async function processNextConversation(
  db: SupabaseClient,
  generate: Generate,
  search: KnowledgeSearch = keywordSearch(db),
  transcribe?: Transcribe,
  showTyping?: ShowTyping,
) {
  const start = Date.now()
  const claim = await db.rpc('claim_agent_work').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'

  const { conversation_id, lease_token, message_revision, confirmation } = claim.data as {
    conversation_id: string
    lease_token: string
    message_revision: number
    confirmation: string
  }
  const lease = {
    p_conversation_id: conversation_id,
    p_lease_token: lease_token,
    p_message_revision: message_revision,
  }

  // Confirmations are decided by the database, never by the model.
  if (confirmation === 'COMMITTED') return 'committed'
  if (confirmation === 'HANDOFF') return 'handoff'
  // The database already staged the "pick another session" reply and closed this revision.
  if (typeof confirmation === 'string' && confirmation.startsWith('REJECTED:')) return 'rejected'

  const abort = new AbortController()
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(Math.max(1, 52_000 - (Date.now() - start)))])
  const stopTyping = await showTyping?.(conversation_id)
  const watchdog = setInterval(async () => {
    try {
      const check = await db.rpc('agent_lease_valid', lease)
      if (check.error || !check.data) abort.abort()
    } catch { abort.abort() }
  }, 6000)
  let outcome = 'stale'
  try {
    outcome = await answerTurn(db, generate, search, transcribe, lease, conversation_id, signal, start)
    return outcome
  } finally {
    // A staged reply, or the notice that goes with a handoff, is sent next, so "typing" is not stopped for the customer.
    clearInterval(watchdog)
    stopTyping?.(outcome === 'staged' || outcome === 'handoff')
  }
}

type Lease = { p_conversation_id: string; p_lease_token: string; p_message_revision: number }

async function answerTurn(db: SupabaseClient, generate: Generate, search: KnowledgeSearch, transcribe: Transcribe | undefined,
  lease: Lease, conversation_id: string, signal: AbortSignal, start: number): Promise<string> {
  let turn: Turn
  try {
    const loaded = await db.rpc('get_agent_context', { p_conversation_id: conversation_id })
    if (loaded.error || !loaded.data) throw new Error('No agent context')
    const { accountId, ...full } = loaded.data as AgentContext
    // Before the history is read, so it carries the words. A turn that outlives the 60 s lease is retried
    // and finds the transcript already saved.
    if (transcribe) {
      await transcribeVoice(db, accountId, conversation_id, transcribe, [...new Set(full.sessions.map(s => s.venue))],
        AbortSignal.any([signal, AbortSignal.timeout(20_000)]), recordUsage(db, accountId, conversation_id))
    }
    const messages = await buildConversationContext(db, conversation_id, undefined, { includeAttachments: true })
    const last = messages.at(-1)
    if (last?.role !== 'user') throw new Error('No current customer text')
    const pictures = await pendingPictures(db, accountId, conversation_id)
    if (!pictures) {
      const handed = await db.rpc('apply_agent_turn', {
        ...lease, p_turn: { reply: '', language: full.memory?.language ?? 'en', interest: null, handoff: 'UNSUPPORTED_MEDIA' },
      })
      if (handed.error) throw handed.error
      return handed.data ? 'handoff' : 'stale'
    }
    // Only admin-published, enabled documents are searched; a miss is not an error.
    signal.throwIfAborted()
    // A bare ordinal belongs to the last delivered list only. Never discard a sibling message in the same batch.
    const number = !pictures.length && messages.at(-2)?.role === 'assistant' ? optionNumber(last.content) : 0
    const list = number ? await db.rpc('agent_offers', { p_conversation_id: conversation_id }) : null
    if (list?.error) throw list.error
    if (Array.isArray(list?.data)) {
      turn = selectedOffer(number, list.data, loaded.data)
    } else {
      const business = scopeBusiness(full, messages, !!pictures.length)
      const searching = Date.now()
      const question = currentQuestion(messages)
      const knowledge = business !== full && !business.sessions.length ? [] : (await search(accountId, question)).map(row => row.content)
      const input = { messages, ...receptionHints(business, question),
        business: modelBusiness(business, knowledge), ...(pictures.length && { images: pictures }) }
      const output = await runModel(db, generate, input, accountId, conversation_id, 'auto', signal,
        { start, revision: lease.p_message_revision, context: searching - start, search: Date.now() - searching })
      signal.throwIfAborted()
      turn = checkReplyLanguage(question, planTurn(output, { accountId, ...business }), business)
    }
    signal.throwIfAborted()
  } catch (error) {
    // Message only: it names the failure without carrying the customer's text.
    console.error('Conversation turn failed', signal.aborted ? 'expired' : 'rejected')
    if (/Hermes replied with HTTP (401|403|402)|Agent configuration unavailable/.test(String(error))) {
      const handed = await db.rpc('apply_agent_turn', { ...lease, p_turn: { reply: '', language: 'en', interest: null, handoff: 'AI_UNAVAILABLE' } })
      if (handed.error) throw handed.error
      return handed.data ? 'handoff' : 'stale'
    }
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
