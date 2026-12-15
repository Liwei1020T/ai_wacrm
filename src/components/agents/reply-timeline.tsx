'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { malaysiaTime } from '@/components/academy/api'
import { outcomeLabel, seconds, stages } from '@/lib/ai/activity'

interface Event {
  at: string
  stage: string
  result: string
  policy: string
  model: string | null
  tokens: number | null
  modelMs: number | null
  elapsedMs: number
  receipt: string | null
  receiptMs: number | null
}
// Shape of public.reception_timeline (migration 132).
interface Timeline {
  revision: number
  kind: string | null
  status: string | null
  unlinked: boolean
  received: string | null
  due: string | null
  claimed: string | null
  queued: string | null
  sending: string | null
  accepted: string | null
  events: Event[]
}

const clock = [
  ['received', 'Customer message received'],
  ['due', 'Message merge ended'],
  ['claimed', 'Worker picked it up'],
  ['queued', 'Reply queued to send'],
  ['sending', 'Sending started'],
  ['accepted', 'Provider accepted'],
] as const

export function timelineSteps(t: Timeline) {
  const steps = [
    ...clock.flatMap(([key, label]) => (t[key] ? [{ at: t[key]!, label, detail: '' }] : [])),
    ...t.events.map((e) => ({
      at: e.at,
      label: (stages[e.stage] ?? e.stage) + (e.policy.endsWith('-retry') ? ' · Retry' : e.policy.endsWith('-fallback') ? ' · Fallback' : ''),
      detail: [
        outcomeLabel({ purpose: e.stage, result: e.result, receipt_status: e.receipt }),
        e.stage === 'dispatch' || e.stage === 'decision' ? null : e.modelMs != null ? 'model ' + seconds(e.modelMs) : seconds(e.elapsedMs),
        e.model,
        e.tokens != null ? e.tokens + ' tokens' : null,
        e.receiptMs != null ? 'receipt after ' + seconds(e.receiptMs) : null,
      ].filter(Boolean).join(' · '),
    })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const start = steps.length ? Date.parse(steps[0].at) : 0
  return steps.map((s) => ({ ...s, offset: Date.parse(s.at) - start }))
}

/** Admin-only: the database returns null to other members. */
export function ReplyTimeline({ conversation, attempt }: { conversation: string; attempt?: number }) {
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Timeline | null>()
  async function load() {
    setOpen(true)
    setData(undefined)
    const { data, error } = await createClient().rpc('reception_timeline', {
      p_conversation: conversation,
      p_attempt: attempt ?? null,
    })
    setData(error ? null : (data as Timeline | null))
  }
  const steps = data ? timelineSteps(data) : []
  return (
    <>
      <Button variant="outline" size="sm" className="max-sm:min-h-10" onClick={load}>
        {attempt ? 'Timeline' : 'AI timeline'}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto text-sm">
          <DialogHeader>
            <DialogTitle>Reply timeline</DialogTitle>
            <DialogDescription>
              {data && steps.length
                ? 'Turn ' + data.revision + (data.status ? ' · ' + data.status : '') + ' · started ' + malaysiaTime(steps[0].at)
                : 'One customer turn, from message to provider'}
            </DialogDescription>
          </DialogHeader>
          {data === undefined ? (
            <p role="status">Loading…</p>
          ) : !data ? (
            <div className="space-y-2">
              <p>No AI turn recorded for this {attempt ? 'event' : 'chat'}.</p>
              <Button variant="outline" size="sm" onClick={load}>Retry</Button>
            </div>
          ) : (
            <>
              {data.unlinked && (
                <p className="font-medium">Several sends share this turn. Showing the selected event only.</p>
              )}
              {data.kind === 'TRIAL_REMINDER' && <p>Trial reminder · not a reply to a customer message.</p>}
              <ol className="divide-y tabular-nums">
                {steps.map((s, i) => (
                  <li key={i} className="grid grid-cols-[4.5rem_1fr] gap-x-3 py-2">
                    <span className="text-muted-foreground text-right">{(i ? '+' : '') + seconds(s.offset)}</span>
                    <span className="wrap-anywhere">
                      <span className="font-medium">{s.label}</span>
                      {s.detail && <span className="text-muted-foreground block text-xs">{s.detail}</span>}
                    </span>
                  </li>
                ))}
              </ol>
              {data.queued && !data.accepted && data.status !== 'FAILED' && (
                <p className="text-muted-foreground text-xs">No provider acceptance recorded yet.</p>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
