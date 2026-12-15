'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ChevronRight, RefreshCw } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button, buttonVariants } from '@/components/ui/button'
import { api, FIELD_CLASS, malaysiaTime } from '@/components/academy/api'

import { useAuth } from '@/hooks/use-auth'
import { screening } from '@/lib/ai/review'
import { Performance, Trends, type Day, type Conversion } from './activity-summary'
import { cn } from '@/lib/utils'
import {
  eventDuration,
  failureReason,
  filters,
  latestReview,
  outcomeLabel,
  seconds,
  stages,
  type ActivityFilter,
  type Run,
} from '@/lib/ai/activity'
import { ReceptionDetail } from './reception-detail'
import { ReplyTimeline } from './reply-timeline'
import { useWorkerHealth, WorkerPanel } from './worker-status'

export function AgentRuns() {
  const { accountId } = useAuth()
  return accountId ? <Activity key={accountId} account={accountId} /> : null
}

function Replay({ question }: { question: string }) {
  const [state, set] = useState('Replay synthetic test')
  return (
    <div className="my-2 break-words">
      <p>{question}</p>
      <Button
        size="sm"
        variant="outline"
        disabled={state !== 'Replay synthetic test'}
        onClick={async () => {
          set('Queueing…')
          const result = await api('/api/ai/knowledge/test', 'POST', { question })
          set(result ? 'Queued · see Knowledge tests' : 'Replay synthetic test')
        }}
      >
        {state}
      </Button>{' '}
      Uses the configured model · no sends or bookings
    </div>
  )
}

const filterNames = Object.keys(filters) as ActivityFilter[]
const pageSize = 25
function Activity({ account }: { account: string }) {
  const [days, setDays] = useState<Day[] | null>([])
  const [conversion, setConversion] = useState<Conversion | null>()
  const [rows, setRows] = useState<Run[] | null>()
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(true)
  const health = useWorkerHealth(account, revision)
  function refresh() {
    setBusy(true)
    setRevision((n) => n + 1)
  }

  useEffect(() => {
    let active = true
    const db = createClient()
    async function load() {
      const [events, trends, rate] = await Promise.all([
        db
          .from('agent_attempts')
          .select(
            'id,created_at,purpose,result,policy,elapsed_ms,context_ms,search_ms,model_ms,requested_model,reported_model,tokens,conversation_id,outbox_id,total_ms,debounce_ms,worker_wait_ms,transport_ms,first_reply,receipt_ms,receipt_status,review_flags,reply_reviews(id,category,correction,example_question)'
          )
          .eq('account_id', account)
          .order('created_at', { ascending: false })
          .limit(300),
        db.rpc('reception_trends', { p_account: account }),
        db.rpc('reception_conversion', { p_account: account }),
      ])
      if (!active) return
      setRows(events.error ? null : events.data)
      setDays(trends.error ? null : Array.isArray(trends.data) ? trends.data : [])
      setConversion(rate.error ? null : rate.data)
      setBusy(false)
    }
    void load().catch(() => {
      if (!active) return
      setRows(null)
      setDays(null)
      setConversion(null)
      setBusy(false)
    })
    return () => {
      active = false
    }
  }, [revision, account])

  return (
    <section className="bg-card rounded-lg border text-sm" aria-labelledby="activity-title" aria-busy={busy}>
      <header className="flex items-center justify-between gap-2 p-4">
        <div>
          <h2 id="activity-title" className="text-base font-semibold">
            AI activity
          </h2>
          <p className="text-muted-foreground text-xs">
            {rows && rows.length > 0 ? 'Latest ' + rows.length + ' events · ' : ''}Malaysia time
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={refresh} disabled={busy}>
          <RefreshCw aria-hidden className={busy ? 'motion-safe:animate-spin' : ''} /> Refresh
        </Button>
      </header>
      <WorkerPanel health={health} />
      {rows === undefined ? (
        <p className="px-4 pb-4" role="status">
          Loading activity…
        </p>
      ) : rows === null ? (
        <p className="px-4 pb-4" role="alert">
          Activity unavailable. Retry with Refresh.
        </p>
      ) : !rows.length ? (
        <p className="px-4 pb-4">
          No activity yet. Test a question in{' '}
          <Link href="/academy?tab=knowledge_base" className="underline">
            Knowledge base
          </Link>{' '}
          to see the first result.
        </p>
      ) : (
        <Performance rows={rows} />
      )}
      <Trends days={days} conversion={conversion} />
      {!!rows?.length && <ActivityList rows={rows} onSaved={refresh} />}
    </section>
  )
}

function ActivityList({ rows, onSaved }: { rows: Run[]; onSaved: () => void }) {
  const [filter, setFilter] = useState<ActivityFilter>('All')
  const [stage, setStage] = useState('')
  const [reason, setReason] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const selected = stage ? rows.filter((r) => r.purpose === stage) : rows
  const reasons = new Map<string, number>()
  for (const row of selected) {
    const issue = failureReason(row)
    if (issue) reasons.set(issue, (reasons.get(issue) ?? 0) + 1)
  }
  const visible = selected.filter((row) => filters[filter](row) && (!reason || failureReason(row) === reason))
  function select(next: ActivityFilter, purpose = stage) {
    setFilter(next)
    setStage(purpose)
    setReason('')
    setLimit(pageSize)
  }
  return (
    <>
      <div className="space-y-2 border-t px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Filter events" className="flex flex-wrap gap-1">
            {filterNames.map((name) => (
              <Button
                key={name}
                size="sm"
                className="max-sm:px-2"
                variant={filter === name ? 'default' : 'outline'}
                aria-pressed={filter === name}
                onClick={() => select(name)}
              >
                {name}{' '}
                <span className="ml-0.5 text-xs tabular-nums">{selected.filter(filters[name]).length}</span>
              </Button>
            ))}
          </div>
          <select
            aria-label="Activity stage"
            className={cn(FIELD_CLASS, 'sm:h-8 sm:w-auto')}
            value={stage}
            onChange={(e) => select(filter, e.target.value)}
          >
            <option value="">All stages</option>
            {Object.entries(stages).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {filter === 'Failures' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Failure reason"
              className={cn(FIELD_CLASS, 'sm:h-8 sm:w-auto')}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value)
                setLimit(pageSize)
              }}
            >
              <option value="">All failure reasons</option>
              {reason && !reasons.has(reason) && <option value={reason}>{reason} (0)</option>}
              {Array.from(reasons, ([label, count]) => (
                <option key={label} value={label}>
                  {label} ({count})
                </option>
              ))}
            </select>
            <p className="text-muted-foreground text-xs">
              A failed attempt can be followed by a successful retry.
            </p>
          </div>
        )}
        <p className="sr-only" role="status">
          {visible.length} matching events
        </p>
      </div>
      <div className="@container divide-y border-t">
        {visible.slice(0, limit).map((row) => (
          <EventRow key={row.id} row={row} onSaved={onSaved} />
        ))}
        {!visible.length && (
          <div className="flex flex-wrap items-center gap-2 p-4">
            No events match these filters.
            <Button variant="outline" size="sm" onClick={() => select('All', '')}>
              Clear filters
            </Button>
          </div>
        )}
        {visible.length > limit && (
          <div className="px-4 py-2">
            <Button variant="outline" size="sm" onClick={() => setLimit(limit + pageSize)}>
              Show more ({visible.length - limit} left)
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

function EventRow({ row, onSaved }: { row: Run; onSaved: () => void }) {
  const review = latestReview(row)
  const duration = eventDuration(row)
  const dispatch = row.purpose === 'dispatch'
  const voice = row.purpose === 'voice'
  const detail = row.result.startsWith('rejected: ') ? row.result.slice(10) : ''
  const attempt = row.policy.endsWith('-retry')
    ? ' · Retry'
    : row.policy.endsWith('-fallback')
      ? ' · Fallback'
      : ''
  return (
    <details className="group/row px-4 tabular-nums">
      <summary className="hover:bg-muted/40 focus-visible:outline-ring -mx-2 flex min-h-11 cursor-pointer list-none items-center gap-2 rounded px-2 py-2 focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="text-muted-foreground size-4 shrink-0 group-open/row:rotate-90" />
        <span className="grid min-w-0 flex-1 items-center gap-x-3 @2xl:grid-cols-[9rem_9rem_1fr]">
          <span className="text-muted-foreground text-xs">{malaysiaTime(row.created_at)}</span>
          <span className="text-muted-foreground text-xs">
            {stages[row.purpose] ?? row.purpose}
            {attempt}
          </span>
          <span
            className={cn(
              'font-medium wrap-anywhere',
              filters.Failures(row)
                ? 'text-destructive'
                : row.receipt_status === 'DELIVERED' && 'text-emerald-700'
            )}
          >
            {outcomeLabel(row)}
            {detail && ' · ' + detail}
          </span>
        </span>
        {duration && (
          <span className={cn('shrink-0 text-right', filters.Slow(row) && 'text-destructive')}>
            {seconds(duration.ms)}{' '}
            <span className="text-muted-foreground text-xs max-sm:block">{duration.label}</span>
          </span>
        )}
      </summary>
      <div className="bg-muted/40 mb-3 space-y-2 rounded-md p-3 text-sm wrap-anywhere">
        {row.purpose === 'decision' ? (
          <p>Check dispatch for delivery status.</p>
        ) : dispatch ? (
          <>
            <p>
              Dispatch · {row.result}
              {row.receipt_status && ' · Receipt ' + row.receipt_status}{' '}
              {row.receipt_ms != null && seconds(row.receipt_ms)}
            </p>
            {row.result === 'UNKNOWN' && (
              <p className="font-medium">
                Check the WhatsApp conversation before resending. The message may have arrived.
              </p>
            )}
            {row.receipt_status === 'FAILED' && (
              <p>The provider accepted the message, then reported that delivery failed.</p>
            )}
            <p className="text-muted-foreground">
              Merge {row.debounce_ms ?? '—'} ms · Worker wait {row.worker_wait_ms ?? '—'} ms · Queued{' '}
              {row.context_ms ?? '—'} ms · Transport {row.transport_ms ?? '—'} ms
            </p>
          </>
        ) : (
          <>
            {row.result.startsWith('http_') && <p>Provider response · HTTP {row.result.slice(5)}</p>}
            {voice ? (
              <p>Transcription time includes any second attempt on an empty transcript.</p>
            ) : (
              <p>
                Context {row.context_ms ?? '—'} ms · Search {row.search_ms ?? '—'} ms · Model{' '}
                {row.model_ms ?? '—'} ms · Elapsed {seconds(row.elapsed_ms)}
              </p>
            )}
            <p className="text-muted-foreground">
              Requested {row.requested_model ?? '—'} · Reported {row.reported_model ?? '—'} ·{' '}
              {row.tokens ?? '—'} tokens · {row.policy}
            </p>
          </>
        )}
        {row.review_flags && (
          <p>
            Style screen {screening(row.review_flags)}/100 · {row.review_flags.join(' · ') || 'No flags'}
          </p>
        )}
        {review && (
          <p>
            {review.category}
            {review.correction && ' · ' + review.correction}
          </p>
        )}
        {review?.example_question && <Replay key={review.id} question={review.example_question} />}
        <div className="flex flex-wrap gap-2">
          {row.conversation_id && (
            <Link
              href={'/inbox?c=' + row.conversation_id}
              className={buttonVariants({ variant: 'outline', size: 'sm', className: 'max-sm:min-h-10' })}
            >
              Open chat
            </Link>
          )}
          {row.conversation_id && ['auto', 'voice', 'decision', 'dispatch'].includes(row.purpose) && (
            <ReplyTimeline conversation={row.conversation_id} attempt={row.id} />
          )}
          {row.outbox_id && row.conversation_id && dispatch && row.result === 'SENT' && (
            <ReceptionDetail conversation={row.conversation_id} attempt={row.id} onSaved={onSaved} />
          )}
        </div>
      </div>
    </details>
  )
}
