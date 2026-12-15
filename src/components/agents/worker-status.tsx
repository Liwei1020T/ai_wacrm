'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'
import { LOOPS, loopStatus, workerAlerts, type Loop, type WorkerHealth } from '@/lib/ai/worker-health'

const wait = (s: number) => (s < 60 ? s + 's' : s < 3600 ? Math.round(s / 60) + ' min' : Math.round(s / 3600) + ' h')

/** null when unavailable or not an admin (the RPC returns null for other members). */
export function useWorkerHealth(account: string | null, revision = 0) {
  const [health, setHealth] = useState<WorkerHealth | null>()
  useEffect(() => {
    if (!account) return
    let active = true
    void createClient()
      .rpc('reception_health', { p_account: account })
      .then(({ data, error }) => active && setHealth(error ? null : (data as WorkerHealth | null)))
    return () => {
      active = false
    }
  }, [account, revision])
  return health
}

export function workerSummary(h: WorkerHealth) {
  const alerts = workerAlerts(h)
  const queue = h.queued + h.working + h.replies
  return alerts.length ? alerts.join(' · ') : 'AI worker active' + (queue ? ' · ' + queue + ' in queue' : '')
}

export function WorkerPanel({ health }: { health: WorkerHealth | null | undefined }) {
  if (health === undefined) return <p className="px-4 pb-3" role="status">Checking worker…</p>
  if (!health) return <p className="px-4 pb-3" role="alert">Worker status unavailable. Retry with Refresh.</p>
  const alerts = workerAlerts(health)
  const metrics = [
    { name: 'Waiting replies', value: health.queued, note: health.queued ? 'oldest ' + wait(health.oldestDueSeconds) : '' },
    { name: 'Writing now', value: health.working },
    { name: 'To send', value: health.replies + health.coaches, note: health.coaches ? health.coaches + ' coach' : '' },
    { name: 'AI turns today', value: health.dailyLimit == null ? health.today : health.today + ' / ' + health.dailyLimit },
  ]
  return (
    <div className="mx-4 mb-3 space-y-2 rounded-lg border p-3" aria-labelledby="worker-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 id="worker-title" className="font-medium">Worker</h3>
        <ul className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {(Object.keys(LOOPS) as Loop[]).map((loop) => {
            const status = loopStatus(health, loop)
            return (
              <li key={loop} className="inline-flex items-center gap-1.5">
                <span aria-hidden className={cn('size-2 rounded-full',
                  status === 'Active' ? 'bg-status-good' : status === 'Off' ? 'bg-muted-foreground/60' : 'bg-status-critical')} />
                {LOOPS[loop]} · {status}
              </li>
            )
          })}
        </ul>
      </div>
      <dl className="grid grid-cols-2 gap-y-2 tabular-nums sm:grid-cols-4">
        {metrics.map((m) => (
          <div key={m.name}>
            <dt className="text-muted-foreground text-xs">{m.name}</dt>
            <dd className="font-semibold">
              {m.value} {m.note && <span className="text-muted-foreground text-xs font-normal">{m.note}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {alerts.length > 0 && (
        <p role="alert" className="text-destructive font-medium">{alerts.join(' · ')}</p>
      )}
      <p className="text-muted-foreground text-xs">
        This account only. A loop shows Active after a poll in the last two minutes; that does not prove delivery.
      </p>
    </div>
  )
}
