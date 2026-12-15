// End-to-end check on the LOCAL stack with a fake model and fake WAHA sender:
// signed WAHA webhook -> CRM -> worker -> summary -> "confirm" -> booking -> coach notice.
// Needs the app started with WAHA_WEBHOOK_SECRET/SESSION and AUTOMATION_CRON_SECRET
// equal to the values passed here, and WAHA_CHAT_ALLOWLIST=60100000001,60100000002. Usage:
//   node scripts/e2e-local.mjs <supabase .env> [--keep]
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createClient } from '@supabase/supabase-js'

const env = Object.fromEntries(readFileSync(process.argv[2], 'utf8').split('\n')
  .filter(line => line.includes('=') && !line.startsWith('#')).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
const SECRET = process.env.E2E_SECRET
assert.ok(SECRET, 'set E2E_SECRET')
const APP = 'http://127.0.0.1:13000'
const db = createClient('http://127.0.0.1:8000', env.SERVICE_ROLE_KEY, { auth: { persistSession: false } })
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data }
const insert = async (table, row) => must(await db.from(table).insert(row).select().single())

const sent = []
let sessionId
const fake = createServer((request, response) => {
  let body = ''
  request.on('data', chunk => { body += chunk })
  request.on('end', () => {
    const json = JSON.parse(body)
    response.setHeader('Content-Type', 'application/json')
    if (request.url === '/v1/chat/completions') {
      const content = json.messages.at(-1).content // the data, a blank line, then a one-line reminder
      const input = JSON.parse(content.slice(0, content.lastIndexOf('\n\n')))
      sessionId = input.business.sessions[0].id
      return response.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        reply: 'Let me check.', intent: 'TRIAL', language: 'en',
        action: { type: 'PROPOSE_BOOKING', studentName: 'E2E Child', studentAge: 9, parentName: 'E2E Parent', sessionId },
      }) } }] }))
    }
    sent.push(json)
    response.end(JSON.stringify({ key: { fromMe: true, id: randomUUID().replaceAll('-', ''), remoteJid: json.chatId } }))
  })
})
await new Promise(resolve => fake.listen(0, '127.0.0.1', resolve))
const fakeUrl = `http://127.0.0.1:${fake.address().port}`

const until = async (what, check) => {
  for (let i = 0; i < 120; i++) {
    const value = await check()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  throw new Error(`Timed out waiting for ${what}`)
}

const email = `e2e-${Date.now()}@example.invalid`
const password = randomUUID()
const { user } = must(await db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { invite_exempt: true } }))
const account = must(await db.from('profiles').select('account_id').eq('user_id', user.id).single()).account_id
let worker
try {
  const area = await insert('areas', { account_id: account, code: 'PG', name: 'E2E Area' })
  const venue = await insert('venues', { account_id: account, area_id: area.id, name: 'E2E Hall' })
  const klass = await insert('class_types', { account_id: account, name: 'E2E Basic', min_age: 6, max_age: 12 })
  const day = new Date(Date.now() + 8 * 3_600_000 + 2 * 86_400_000).getUTCDay()
  const schedule = await insert('schedules', { account_id: account, venue_id: venue.id, class_type_id: klass.id, weekday: day, start_time: '13:00', end_time: '15:00', trial_available: true })
  const coach = await insert('coaches', { account_id: account, name: 'E2E Coach', phone: '+60100000001', notify_opt_in: true })
  await insert('coach_assignments', { account_id: account, coach_id: coach.id, schedule_id: schedule.id })
  await insert('business_settings', { account_id: account, new_conversation_mode: 'AI' })
  must(await db.rpc('generate_class_sessions', { p_account_id: account }))
  must(await db.rpc('save_waha_connection', { p_account_id: account, p_actor_id: user.id, p_session: 'default', p_enabled: true, p_purpose: 'BOTH', p_phone: null }))

  const inbound = async (text, id = randomUUID().replaceAll('-', ''), signature) => {
    const body = JSON.stringify({ event: 'message', session: 'default', payload: {
      id: `false_60100000002@c.us_${id}`, from: '60100000002@c.us', fromMe: false, body: text, hasMedia: false,
      timestamp: Math.floor(Date.now() / 1000) } })
    return fetch(`${APP}/api/webhooks/waha`, { method: 'POST', body, headers: {
      'X-Webhook-Hmac-Algorithm': 'sha512', 'X-Webhook-Hmac': signature ?? createHmac('sha512', SECRET).update(body).digest('hex') } })
  }
  assert.equal((await inbound('forged', 'forged', 'a'.repeat(128))).status, 401)

  worker = spawn(process.execPath, ['--experimental-strip-types', 'src/lib/ai/run-conversation-worker.ts'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, ARTSPORT_WORKER_ENABLED: 'true', ARTSPORT_DISPATCH_ENABLED: 'true',
      SUPABASE_URL: 'http://127.0.0.1:8000', SUPABASE_SERVICE_ROLE_KEY: env.SERVICE_ROLE_KEY,
      OPENCODE_GO_CHAT_URL: `${fakeUrl}/v1/chat/completions`, OPENCODE_GO_API_KEY: 'e2e', WAHA_API_URL: fakeUrl, WAHA_API_KEY: 'e2e',
      ENCRYPTION_KEY: env.ENCRYPTION_KEY, WACRM_INTERNAL_URL: APP, WAHA_HUMANIZE: 'false', WAHA_CHAT_ALLOWLIST: '60100000001,60100000002', AUTOMATION_CRON_SECRET: SECRET },
  })

  // Three quick messages and a duplicate delivery become one model turn.
  for (const [text, id] of [['hello', 'm1'], ['I want a trial', 'm2'], ['for my son', 'm3'], ['for my son', 'm3']]) {
    assert.equal((await inbound(text, `${account.slice(0, 8)}${id}`)).status, 204)
  }
  const summary = await until('confirmation summary', () => sent.find(m => m.text.includes('reply CONFIRM')))
  assert.match(summary.text, /E2E Child[\s\S]*E2E Hall/)
  const contactIds = must(await db.from('contacts').select('id').eq('account_id', account))
  assert.equal(contactIds.length, 1)
  assert.equal(must(await db.from('trial_bookings').select('id').eq('account_id', account)).length, 0)
  await until('summary in CRM', async () => (await db.from('messages').select('id', { count: 'exact', head: true }).eq('sender_type', 'bot').eq('content_text', summary.text)).count === 1)

  assert.equal((await inbound('Confirm', `${account.slice(0, 8)}m4`)).status, 204)
  await until('booking', async () => must(await db.from('trial_bookings').select('id').eq('account_id', account)).length === 1)
  await until('success reply', () => sent.find(m => m.text.startsWith('Your free trial is confirmed.')))
  await until('coach notice', () => sent.find(m => m.chatId === '60100000001@c.us' && m.text.startsWith('NEW TRIAL BOOKING')))
  assert.equal(sent.length, 3, `expected exactly three sends, got ${sent.length}`)

  // A stored but unprocessed Meta delivery is picked up by the worker's replay loop.
  const body = JSON.stringify({ entry: [], e2e: randomUUID() })
  must(await db.rpc('record_meta_webhook_delivery', { p_body: body }))
  const state = `select processing_state from app_private.meta_webhook_deliveries where body_hash = sha256(convert_to('${body}', 'UTF8'))`
  await until('webhook replay', async () =>
    execFileSync('docker', ['exec', 'artsport-v4-db-1', 'psql', '-XAt', '-U', 'postgres', '-d', 'postgres', '-c', state]).toString().trim() === 'DONE')
  console.log('E2E PASSED')
  if (process.argv.includes('--keep')) console.log(JSON.stringify({ email, password }))
} finally {
  worker?.kill('SIGTERM')
  fake.close()
  if (!process.argv.includes('--keep')) {
    await db.from('accounts').delete().eq('id', account)
    await db.auth.admin.deleteUser(user.id)
  }
}
