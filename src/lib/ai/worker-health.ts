import type { SupabaseClient } from '@supabase/supabase-js'

export const LOOPS = {
  conversation: 'Replies',
  dispatch: 'Sending',
  coach: 'Coach notices',
  'inbox-drafts': 'Inbox drafts',
  'test-questions': 'Knowledge tests',
} as const

export type Loop = keyof typeof LOOPS
export interface WorkerHealth {
  pulseSeconds: Partial<Record<Loop, number>> | null
  dispatchEnabled: boolean | null
  queued: number
  working: number
  oldestDueSeconds: number
  replies: number
  coaches: number
  oldestSendSeconds: number
  tests: number
  drafts: number
  unknown: number
  dead: number
  today: number
  dailyLimit: number | null
  lastAccepted: string | null
  /** WAHA status of a session that has not been WORKING for a minute; sends are paused meanwhile. */
  channelDown?: string | null
}

// The four conversation loops share a single throttle. A monitoring failure must never block a turn.
export function workerPulse(db: SupabaseClient, dispatchEnabled: boolean) {
  const next = new Map<string, number>()
  return (job: string) => {
    const now = Date.now()
    if (!Object.hasOwn(LOOPS, job) || (next.get(job) ?? 0) > now) return
    next.set(job, now + 30_000)
    void (async () => {
      const { error } = await db.rpc('worker_pulse', { p_job: job, p_dispatch_enabled: dispatchEnabled })
      if (error) throw error
    })().catch(() => console.warn('Worker pulse unavailable:', job))
  }
}

export function loopStatus(health: WorkerHealth, loop: Loop) {
  if ((loop === 'dispatch' || loop === 'coach') && health.dispatchEnabled === false) return 'Off'
  const age = health.pulseSeconds?.[loop]
  if (age == null) return 'No signal'
  return age > 120 ? 'Stale' : 'Active'
}

// Use the existing health monitor's 5-minute backlog threshold. Fresh polls do not prove delivery.
export function workerAlerts(h: WorkerHealth) {
  const alerts: string[] = []
  const stopped = (Object.keys(LOOPS) as Loop[]).filter(key => {
    const status = loopStatus(h, key)
    return status === 'Stale' || status === 'No signal'
  })
  if (stopped.length === Object.keys(LOOPS).length) alerts.push('No recent worker signal')
  else if (stopped.length) alerts.push('Check ' + stopped.map(key => LOOPS[key]).join(', '))
  if (h.channelDown) alerts.push(`WhatsApp disconnected (${h.channelDown}), sending paused`)
  if (h.dispatchEnabled === false) alerts.push('Sending off')
  if (h.dailyLimit === 0) alerts.push('AI paused')
  else if (h.dailyLimit != null && h.today >= h.dailyLimit) alerts.push('Daily reply limit reached')
  if (h.oldestDueSeconds >= 300 || h.oldestSendSeconds >= 300) alerts.push('Queue delayed')
  if (h.dead) alerts.push(h.dead + ' exhausted jobs')
  if (h.unknown) alerts.push(h.unknown + ' unverified deliveries')
  return alerts
}
