import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { workerAlerts, workerPulse, type WorkerHealth } from './worker-health'

const fresh = { conversation: 5, dispatch: 5, coach: 5, 'inbox-drafts': 5, 'test-questions': 5 }
const health = (extra: Partial<WorkerHealth> = {}): WorkerHealth => ({
  pulseSeconds: fresh, dispatchEnabled: true, queued: 0, working: 0, oldestDueSeconds: 0, replies: 0, coaches: 0,
  oldestSendSeconds: 0, tests: 0, drafts: 0, unknown: 0, dead: 0, today: 3, dailyLimit: 30, lastAccepted: null, ...extra,
})

describe('worker alerts', () => {
  it('is quiet when every loop polled recently', () => {
    expect(workerAlerts(health())).toEqual([])
  })

  it('names stale loops, or the whole worker when none reports', () => {
    expect(workerAlerts(health({ pulseSeconds: { ...fresh, dispatch: 300 } }))).toEqual(['Check Sending'])
    expect(workerAlerts(health({ pulseSeconds: null }))).toEqual(['No recent worker signal'])
  })

  it('does not treat switched-off sending as stale, but says it is off', () => {
    expect(workerAlerts(health({ dispatchEnabled: false, pulseSeconds: { conversation: 5, 'inbox-drafts': 5, 'test-questions': 5 } })))
      .toEqual(['Sending off'])
  })

  it('says WhatsApp is disconnected and sending is paused', () => {
    expect(workerAlerts(health({ channelDown: 'SCAN_QR_CODE' }))).toEqual(['WhatsApp disconnected (SCAN_QR_CODE), sending paused'])
    expect(workerAlerts(health({ channelDown: null }))).toEqual([])
  })

  it('reports pause, limit, delay, exhausted and unverified work', () => {
    expect(workerAlerts(health({ dailyLimit: 0 }))).toEqual(['AI paused'])
    expect(workerAlerts(health({ today: 30, oldestSendSeconds: 300, dead: 2, unknown: 1 })))
      .toEqual(['Daily reply limit reached', 'Queue delayed', '2 exhausted jobs', '1 unverified deliveries'])
  })
})

describe('worker pulse', () => {
  it('writes each known loop at most every 30 seconds and never throws', async () => {
    const rpc = vi.fn(async () => ({ error: new Error('down') }))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const pulse = workerPulse({ rpc } as unknown as SupabaseClient, true)
    pulse('conversation')
    pulse('conversation')
    pulse('sessions')
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('worker_pulse', { p_job: 'conversation', p_dispatch_enabled: true })
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('Worker pulse unavailable:', 'conversation'))
    warn.mockRestore()
  })
})
