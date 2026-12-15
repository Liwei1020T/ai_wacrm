import { currentQuestion, familyFacts, selectionHints } from './reception.ts'
import { DEFAULT_REPLY_MODEL, isSimpleGreeting } from './defaults.ts'
import type { SupabaseClient } from '@supabase/supabase-js'
import { checkReplyLanguage, optionNumber, selectedOffer, planTurn, sessionSlot, type AgentContext, type Turn } from './agent-turn.ts'
import { buildConversationContext } from './context.ts'
import { pendingPictures } from './pending-media.ts'
import { transcribeVoice, type Transcribe } from './voice.ts'
import type { ShowTyping } from './typing.ts'
import { keywordSearch, type KnowledgeSearch } from './knowledge-search.ts'
import { logAgentAttempt, logAiUsage } from './usage.ts'
import { attemptFailure, ModelHttpError, RejectedOutput } from './reply-model.ts'
import type { ChatMessage } from './types'

/** One class at one venue on one weekday and time; `dates` maps each date to the sessionId to propose. Empty fields are left out. */
type ModelSession = { class: string; minAge?: number; maxAge?: number; venue: string; weekday: string; time: string; coach?: string; dates: Record<string, string> }
type ModelVenue = { venue: string; area: string; address?: string; maps?: string }
/** Venues that charge the same share one list. `venues: null` is the price where a venue's own list lacks the class. RM is left out. */
type ModelPriceList = { venues: string[] | null; prices: (Omit<AgentContext['pricing'][number], 'venue' | 'currency'> & { currency?: string })[] }
export type ModelInput = {
  selection?: ReturnType<typeof selectionHints>
  family?: ReturnType<typeof familyFacts>
  messages: ChatMessage[]
  /** Data URLs of pictures the customer just sent. */
  images?: string[]
  business: Omit<AgentContext, 'accountId' | 'sessions' | 'pricing'> & { sessions: ModelSession[]; venues: ModelVenue[]; pricing: ModelPriceList[]; knowledge: string[] }
}
export type AgentModel = { model: string | null; fallback?: string; instructions?: string }
export type ModelUsage = { model: string; promptTokens: number; completionTokens: number; totalTokens: number; cachedTokens?: number }
/** `conversation` keeps one chat on the provider's cache (reply-model.ts); without it every call starts cold. */
export type Generate = (input: ModelInput, signal: AbortSignal, model?: AgentModel, onUsage?: (usage: ModelUsage) => void,
  repair?: RejectedOutput, conversation?: string) => Promise<unknown>

/** Tokens spent by the reply model, for the AI usage page. Best effort: never delays or fails a reply. */
export function recordUsage(db: SupabaseClient, accountId: string, conversationId: string | null, draft = false) {
  return ({ model, ...usage }: ModelUsage) => {
    void logAiUsage(db, { accountId, conversationId, mode: conversationId && !draft ? 'auto_reply' : 'draft', provider: 'openai_compatible', model, usage })
  }
}

/** The reply model and own instructions an admin set in Academy → AI settings (migrations 101, 120). */
export async function loadAgentModel(db: SupabaseClient, accountId: string): Promise<AgentModel | undefined> {
  const { data, error } = await db.from('business_settings').select('agent_model, agent_instructions, fallback_model').eq('account_id', accountId).maybeSingle()
  if (error) throw new Error('Agent configuration unavailable')
  const instructions = data?.agent_instructions?.trim()
  if (!data || (!data.agent_model && !instructions && !data.fallback_model)) return undefined
  return { model: data.agent_model ?? null,
    ...(data.fallback_model && { fallback: data.fallback_model }), ...(instructions && { instructions }) }
}

// The table repeats every price for every venue (142 rows, 12 different lists on 11 December 2026).
function priceLists(rows: AgentContext['pricing']): ModelPriceList[] {
  const byVenue = new Map<string | null, ModelPriceList['prices']>()
  for (const { venue, currency, ...price } of rows) {
    byVenue.set(venue, [...(byVenue.get(venue) ?? []), currency === 'MYR' ? price : { ...price, currency }])
  }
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
    // No raw timestamps: the model sees each session as weekday, time and the dates it runs.
    const { weekday, date, time } = sessionSlot(startAt, endAt)
    const key = JSON.stringify([name, venue, weekday, time, coach?.name])
    const group = groups.get(key) ?? { class: name, ...(minAge != null && { minAge }), ...(maxAge != null && { maxAge }),
      venue, weekday, time, ...(coach?.name && { coach: coach.name }), dates: {} }
    refs.set(id, `s${index + 1}`)
    group.dates[date] = `s${index + 1}`
    groups.set(key, group)
    venues.set(venue, { venue, area, ...(address && { address }), ...(maps && { maps }) })
  })
  const ref = (id: unknown) => refs.get(String(id)) ?? id
  return {
    // What every customer shares comes first, so the provider can reuse it from its cache. Searched knowledge
    // differs with each question, so it follows the timetable.
    venues: [...venues.values()].sort((a, b) => a.venue.localeCompare(b.venue)),
    pricing: priceLists(pricing),
    today,
    sessions: [...groups.values()],
    knowledge,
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
  // Otherwise everything: a previous area is a preference, never a restriction, and follow-ups compare venues.
  return isSimpleGreeting(messages, b, media) ? { ...b, familyHistory: undefined, sessions: [], pricing: [] } : b
}

/**
 * One model turn, checked by `check` (planTurn and friends). An answer the checks refuse is asked for once more,
 * then thrown as RejectedOutput so the chat goes to staff (SPEC §6.5); 429/5xx can move to the fallback model.
 */
export async function runModel<T>(db: SupabaseClient, generate: Generate, input: ModelInput, account: string,
  chat: string | null, purpose: 'auto' | 'draft' | 'test', signal: AbortSignal,
  timing: { start: number; revision?: number; context?: number; search?: number; testId?: string }, check: (output: unknown) => T): Promise<T> {
  const settings = await loadAgentModel(db, account)
  const attempt = async (model: AgentModel | undefined, policy: string, repair?: RejectedOutput) => {
    signal.throwIfAborted()
    const start = Date.now()
    let used: ModelUsage | undefined
    let result = 'failed'
    try {
      const output = await generate(input, AbortSignal.any([signal, AbortSignal.timeout(MODEL_TIMEOUT_MS)]), model, usage => {
        used = usage
        recordUsage(db, account, chat, purpose !== 'auto')(usage)
      }, repair, chat ?? undefined)
      try {
        const checked = check(output)
        result = 'returned'
        return checked
      } catch (e) {
        throw new RejectedOutput(e instanceof Error ? e.message : 'Invalid model output')
      }
    } catch (e) {
      result = attemptFailure(e, signal)
      throw e
    } finally {
      void logAgentAttempt(db, {
        account_id: account, conversation_id: chat, revision: timing.revision, purpose, result,
        ...(purpose === 'test' && timing.testId && { test_question_id: timing.testId }),
        context_ms: timing.context, search_ms: timing.search, model_ms: Date.now() - start,
        elapsed_ms: Date.now() - timing.start, requested_model: model?.model ?? DEFAULT_REPLY_MODEL,
        reported_model: used?.model, tokens: used?.totalTokens, cached_tokens: used?.cachedTokens, policy,
      })
    }
  }
  try { return await attempt(settings, 'v4') } catch (error) {
    if (signal.aborted) throw error
    if (error instanceof RejectedOutput) return attempt(settings, 'v4-retry', error)
    const status = error instanceof ModelHttpError ? error.status : 0
    if (!settings?.fallback || settings.fallback === (settings.model ?? DEFAULT_REPLY_MODEL) || !(status === 429 || status >= 500)) throw error
    return attempt({ ...settings, model: settings.fallback }, 'v4-fallback')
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
  // A new customer message ends this turn's lease: stop within 2 s so the newer messages are answered (migration 134).
  const watchdog = setInterval(async () => {
    try {
      const check = await db.rpc('agent_lease_valid', lease)
      if (check.error || !check.data) abort.abort()
    } catch { abort.abort() }
  }, 2000)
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
  let language: Turn['language'] = 'en'
  try {
    const loaded = await db.rpc('get_agent_context', { p_conversation_id: conversation_id })
    if (loaded.error || !loaded.data) throw new Error('No agent context')
    const { accountId, ...full } = loaded.data as AgentContext
    language = full.memory?.language ?? 'en'
    // Before the history is read, so it carries the words. A turn that outlives the 60 s lease is retried
    // and finds the transcript already saved.
    if (transcribe) {
      await transcribeVoice(db, accountId, conversation_id, transcribe, [...new Set(full.sessions.map(s => s.venue))],
        AbortSignal.any([signal, AbortSignal.timeout(20_000)]), recordUsage(db, accountId, conversation_id), lease.p_message_revision)
    }
    const messages = await buildConversationContext(db, conversation_id, undefined, { includeAttachments: true })
    const last = messages.at(-1)
    if (last?.role !== 'user') throw new Error('No current customer text')
    const pictures = await pendingPictures(db, accountId, conversation_id)
    if (!pictures) {
      const handed = await db.rpc('apply_agent_turn', {
        ...lease, p_turn: { reply: '', language, interest: null, handoff: 'UNSUPPORTED_MEDIA' },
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
      const said = [...messages.map(m => m.content), ...knowledge,
        ...[...business.staffHistory ?? [], ...business.familyHistory ?? []].map(h => h.words ?? ''),
        ...business.students.map(s => s.preferredTime ?? '')].join('\n')
      const input = { messages, ...receptionHints(business, question),
        business: modelBusiness(business, knowledge), ...(pictures.length && { images: pictures }) }
      turn = await runModel(db, generate, input, accountId, conversation_id, 'auto', signal,
        { start, revision: lease.p_message_revision, context: searching - start, search: Date.now() - searching },
        output => checkReplyLanguage(question, planTurn(output, { accountId, ...business }, said), business))
    }
    signal.throwIfAborted()
  } catch (error) {
    // A fixed category only: it names the failure without carrying the customer's text.
    console.error('Conversation turn failed:', attemptFailure(error, signal))
    // Asked twice and refused twice, or a key/credit problem: staff answer instead of five more attempts.
    const handoff = error instanceof RejectedOutput ? 'AI_INVALID_OUTPUT'
      : (error instanceof ModelHttpError && [401, 402, 403].includes(error.status)) || /Agent configuration unavailable/.test(String(error)) ? 'AI_UNAVAILABLE' : null
    if (handoff) {
      const handed = await db.rpc('apply_agent_turn', { ...lease, p_turn: { reply: '', language, interest: null, handoff } })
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
