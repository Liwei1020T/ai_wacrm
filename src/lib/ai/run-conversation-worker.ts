import { writeFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { createClient } from '@supabase/supabase-js'
import { dispatchNextCoachNotification } from './coach-worker.ts'
import { processNextConversation } from './conversation-worker.ts'
import { answerNextTestQuestion } from './test-question-worker.ts'
import { createKnowledgeSearch } from './knowledge-search.ts'
import { dispatchNextAiReply } from './outbound-worker.ts'
import { sendMetaAiReply } from '../whatsapp/meta-ai-send.ts'
import { sendMetaCoachNotice } from '../whatsapp/meta-coach-send.ts'
import { createWahaTextSender } from '../whatsapp/waha-send.ts'
import { createHermesReply } from './hermes-reply.ts'
import { DEFAULT_REMINDERS } from './confirmation-template.ts'

async function main() {
  if (process.env.ARTSPORT_WORKER_ENABLED !== 'true') {
    console.log('Conversation worker is disabled')
    return
  }

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, HERMES_API_URL, API_SERVER_KEY } = process.env
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !HERMES_API_URL || !API_SERVER_KEY) {
    throw new Error('Incomplete worker configuration')
  }

  const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(5_000) }),
    },
  })
  const reply = createHermesReply(HERMES_API_URL, API_SERVER_KEY)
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

  async function poll(run: () => Promise<string>, name: string, idleMs = 1_000) {
    while (!stop.signal.aborted) {
      try {
        // Container healthcheck reads this file's age.
        await writeFile('/tmp/worker-heartbeat', String(Date.now()))
        if (await run() !== 'idle') continue
      } catch {
        console.error(`${name} operation failed`)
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
    poll(() => processNextConversation(db, reply, search), 'Conversation worker'),
    poll(() => answerNextTestQuestion(db, reply, search), 'Test question worker', 2_000),
    poll(generateSessions, 'Session generator', 3_600_000),
    // Queues day-before trial reminders into the reply outbox; the dispatch worker sends them.
    poll(async () => {
      const queued = await db.rpc('queue_trial_reminders', { p_defaults: DEFAULT_REMINDERS })
      if (queued.error) throw queued.error
      return 'idle'
    }, 'Trial reminders', 300_000),
    WACRM_INTERNAL_URL && AUTOMATION_CRON_SECRET && poll(replayWebhooks, 'Webhook replay', 15_000),
    waha && poll(() => dispatchNextAiReply(db, (message, signal, stillWanted) =>
      message.provider === 'META'
        ? sendMetaAiReply(db, message, signal)
        : waha(message.session, message.chatId, message.text, signal, stillWanted)
    ), 'Dispatch worker'),
    waha && poll(() => dispatchNextCoachNotification(db, (notice, signal) =>
      notice.provider === 'META'
        ? sendMetaCoachNotice(db, notice, signal)
        : wahaCoach!(notice.waha_session!, notice.chat_id ?? '', notice.body, signal)
    ), 'Coach notifier'),
  ])
}

main().catch(() => {
  console.error('Conversation worker could not start')
  process.exitCode = 1
})
