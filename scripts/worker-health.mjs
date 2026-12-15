import { statSync } from 'node:fs'

const maxAgeMs = {
  conversation: 120_000,
  'inbox-drafts': 120_000,
  'test-questions': 120_000,
  sessions: 65 * 60_000,
  reminders: 10 * 60_000,
}
if (process.env.WACRM_INTERNAL_URL && process.env.AUTOMATION_CRON_SECRET) {
  maxAgeMs['webhook-replay'] = 120_000
}
if (process.env.ARTSPORT_DISPATCH_ENABLED === 'true') {
  maxAgeMs.dispatch = 120_000
  maxAgeMs.coach = 120_000
  maxAgeMs['waha-status'] = 120_000
}

const now = Date.now()
const unhealthy = Object.entries(maxAgeMs).filter(([job, maxAge]) => {
  const timestamp = statSync(`/tmp/artsport-worker-${job}`, { throwIfNoEntry: false })?.mtimeMs
  return timestamp === undefined || now - timestamp > maxAge
})
if (unhealthy.length) {
  console.error('Stale worker jobs:', unhealthy.map(([job]) => job).join(', '))
  process.exitCode = 1
}
