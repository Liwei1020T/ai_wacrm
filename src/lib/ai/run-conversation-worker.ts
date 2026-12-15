import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { dispatchNextCoachNotification } from './coach-worker.ts'
import { processNextConversation } from './conversation-worker.ts'
import { answerNextTestQuestion } from './test-question-worker.ts'
import { createKnowledgeSearch } from './knowledge-search.ts'
import { customerWaitedMs, dispatchNextAiReply } from './outbound-worker.ts'
import { sendMetaAiReply } from '../whatsapp/meta-ai-send.ts'
import { sendMetaCoachNotice } from '../whatsapp/meta-coach-send.ts'
import { createWahaStatusReader, createWahaTextSender } from '../whatsapp/waha-send.ts'
import { createReplyModel, OPENCODE_GO_CHAT_URL } from './reply-model.ts'
import { createTranscriber } from './voice.ts'
import { createTypingIndicator } from './typing.ts'
import { DEFAULT_REMINDERS } from './confirmation-template.ts'
import { workerPulse } from './worker-health.ts'

async function main() {
  if (process.env.ARTSPORT_WORKER_ENABLED !== 'true') {
    console.log('Conversation worker is disabled')
    return
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENCODE_GO_API_KEY } = process.env
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !OPENCODE_GO_API_KEY) {
    throw new Error('Incomplete worker configuration')
  }

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5_000) }),
    },
  })
  // Replies and voice transcripts both go to OpenCode Go; the URL is overridden only by the local e2e script.
  const modelUrl = process.env.OPENCODE_GO_CHAT_URL || OPENCODE_GO_CHAT_URL
  const reply = createReplyModel(OPENCODE_GO_API_KEY, modelUrl)
  const transcribe = createTranscriber(OPENCODE_GO_API_KEY, modelUrl)
  const stop = new AbortController()
  process.once('SIGINT', () => stop.abort())
  process.once('SIGTERM', () => stop.abort())

  const dispatchEnabled = process.env.ARTSPORT_DISPATCH_ENABLED === 'true'
  const { WAHA_API_URL, WAHA_API_KEY, ENCRYPTION_KEY, WACRM_INTERNAL_URL, AUTOMATION_CRON_SECRET } = process.env
  if (dispatchEnabled && (!WAHA_API_URL || !WAHA_API_KEY || !/^[0-9a-f]{64}$/i.test(ENCRYPTION_KEY ?? ''))) {
    throw new Error('Incomplete dispatch configuration')
  }
  const waha = dispatchEnabled ? createWahaTextSender(WAHA_API_URL!, WAHA_API_KEY!, fetch, { humanize: process.env.WAHA_HUMANIZE !== 'false' }) : null
  const wahaCoach = dispatchEnabled ? createWahaTextSender(WAHA_API_URL!, WAHA_API_KEY!, fetch, { humanize: process.env.WAHA_HUMANIZE !== 'false', groups: true }) : null

  const search = createKnowledgeSearch(db, WACRM_INTERNAL_URL, AUTOMATION_CRON_SECRET)
  // "Typing…" while the answer is worked out; only where replies are really sent, and off with WAHA_HUMANIZE=false.
  const showTyping = dispatchEnabled && process.env.WAHA_HUMANIZE !== 'false' ? createTypingIndicator(db, WAHA_API_URL!, WAHA_API_KEY!) : undefined

  const CONVERSATION_LOOPS = 4
  const pulse = workerPulse(db, dispatchEnabled)

  async function poll(run: () => Promise<string>, name: string, idleMs = 1_000) {
    while (!stop.signal.aborted) {
      try {
        const outcome = await run()
        pulse(name)
        await writeFile(`/tmp/artsport-worker-${name}`, String(Date.now()))
        if (outcome !== 'idle') continue
      } catch (error) {
        // Message and code only: a stack, cause or details could carry request bodies. Supabase errors are plain objects.
        const e = error as { message?: unknown; code?: unknown }
        console.error(`${name} operation failed: ${[e?.code, e?.message ?? String(error)].filter(Boolean).join(' ')}`)
        // A long-interval job (reminders, sessions) that failed, e.g. while the database was still starting, retries soon.
        await delay(Math.min(idleMs, 15_000), undefined, { signal: stop.signal }).catch(() => {})
        continue
      }
      await delay(idleMs, undefined, { signal: stop.signal }).catch(() => {})
    }
  }

  // Interrupted Meta deliveries are replayed by the app that owns the webhook code.
  async function replayWebhooks() {
    const response = await fetch(new URL('/api/whatsapp/webhook', WACRM_INTERNAL_URL), {
      method: 'POST',
      headers: { 'x-cron-secret': AUTOMATION_CRON_SECRET! },
      signal: AbortSignal.timeout(60_000),
    })
    if (!response.ok) throw new Error(`replay HTTP ${response.status}`)
    return (await response.json()).claimed ? 'replayed' : 'idle'
  }

  // Sessions WAHA does not report as WORKING. While any is down nothing is sent; messages still arrive and replies
  // wait in the outbox (sending into a dead session would only end FAILED or UNKNOWN).
  // shortcut: pauses every send when any session is down; filter by session once one deployment has several.
  const down = new Set<string>()
  const wahaStatus = dispatchEnabled ? createWahaStatusReader(WAHA_API_URL!, WAHA_API_KEY!) : null
  async function checkSessions() {
    const sessions = await db.rpc('waha_session_names')
    if (sessions.error) throw sessions.error
    const names = (sessions.data ?? []) as string[]
    for (const name of down) if (!names.includes(name)) down.delete(name)
    for (const name of names) {
      const status = await wahaStatus!(name)
      if (status === 'WORKING') down.delete(name)
      else down.add(name)
      const saved = await db.rpc('record_waha_session_status', { p_session: name, p_status: status })
      if (saved.error) throw saved.error
    }
    return 'idle'
  }
  const whenUp = (send: () => Promise<string>) => () => down.size ? Promise.resolve('idle') : send()

  async function generateSessions() {
    const schedules = await db.from('schedules').select('account_id').eq('active', true)
    if (schedules.error) throw schedules.error
    for (const account of new Set(schedules.data.map(row => row.account_id))) {
      const made = await db.rpc('generate_class_sessions', { p_account_id: account })
      if (made.error) throw made.error
    }
    return 'idle'
  }

  await Promise.all([
    // Several chats are answered at once (a claim skips chats another loop holds). Sending stays one at a time.
    ...Array.from({ length: CONVERSATION_LOOPS }, () => poll(() => processNextConversation(db, reply, search, transcribe, showTyping), 'conversation')),
    poll(() => answerNextTestQuestion(db, reply, search, true), 'inbox-drafts'),
    poll(() => answerNextTestQuestion(db, reply, search), 'test-questions', 2_000),
    poll(async () => {
      const { error } = await db.from('ai_test_questions').delete().not('draft_version', 'is', null)
        .lt('created_at', new Date(Date.now() - 600000).toISOString())
      if (error) throw new Error('Draft cleanup unavailable')
      return 'idle'
    }, 'draft-cleanup', 300000),
    poll(generateSessions, 'sessions', 3_600_000),
    // Queues day-before trial reminders into the reply outbox; the dispatch worker sends them.
    poll(async () => {
      const queued = await db.rpc('queue_trial_reminders', { p_defaults: DEFAULT_REMINDERS })
      if (queued.error) throw queued.error
      return 'idle'
    }, 'reminders', 300_000),
    WACRM_INTERNAL_URL && AUTOMATION_CRON_SECRET && poll(replayWebhooks, 'webhook-replay', 15_000),
    wahaStatus && poll(checkSessions, 'waha-status', 30_000),
    waha && poll(whenUp(() => dispatchNextAiReply(db, async (message, signal, stillWanted) =>
      message.provider === 'META'
        ? sendMetaAiReply(db, message, signal, stillWanted)
        : waha(message.session, message.chatId, message.text, signal, stillWanted, undefined, await customerWaitedMs(db, message.conversationId))
    )), 'dispatch'),
    waha && poll(whenUp(() => dispatchNextCoachNotification(db, (notice, signal) =>
      notice.provider === 'META'
        ? sendMetaCoachNotice(db, notice, signal)
        : wahaCoach!(notice.waha_session!, notice.chat_id ?? '', notice.body, signal)
    )), 'coach'),
  ])
}

main().catch(() => {
  console.error('Conversation worker could not start')
  process.exitCode = 1
})
