'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { api, malaysiaTime } from '@/components/academy/api'

import { useAuth } from '@/hooks/use-auth'
import { advice, screening, latency, penalties, type Category } from '@/lib/ai/review'
import { ReceptionDetail } from './reception-detail'

interface Day {
  day: string
  sent: number
  failed: number
  reviewed: number
  corrections: number
  critical: number
  p95_ms: number | null
}

interface Run {
  conversation_id: string | null
  outbox_id: string | null
  first_reply: boolean | null
  receipt_ms: number | null
  receipt_status: string | null
  review_flags: string[] | null
  total_ms: number | null
  debounce_ms: number | null
  worker_wait_ms: number | null
  transport_ms: number | null
  reply_reviews: {
    id: number
    category: Category | 'Handoff'
    correction: string
    example_question: string | null
  }[]
  id: number
  created_at: string
  purpose: string
  result: string
  policy: string
  elapsed_ms: number
  context_ms: number | null
  search_ms: number | null
  model_ms: number | null
  requested_model: string | null
  reported_model: string | null
  tokens: number | null
}

export function AgentRuns() {
  const { accountId } = useAuth()
  return accountId ? <Activity key={accountId} account={accountId} /> : null
}

function latest(row: Run) {
  return row.reply_reviews?.filter((r) => r.category !== 'Handoff').sort((a, b) => b.id - a.id)[0]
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

function Activity({ account }: { account: string }) {
  const [days, setDays] = useState<Day[] | null>([])
  const [filter, setFilter] = useState('All')
  const [conversion, setConversion] = useState<{ contacts: number; booked: number } | null>(null)
  const [rows, setRows] = useState<Run[] | null>()
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    void createClient()
      .rpc('reception_trends', { p_account: account })
      .then(({ data, error }) => {
        if (active) setDays(error ? null : Array.isArray(data) ? data : [])
      })
    void createClient()
      .rpc('reception_conversion', { p_account: account })
      .then(({ data }) => {
        if (active) setConversion(data)
      })
    void createClient()
      .from('agent_attempts')
      .select(
        'id,created_at,purpose,result,policy,elapsed_ms,context_ms,search_ms,model_ms,requested_model,reported_model,tokens,conversation_id,outbox_id,total_ms,debounce_ms,worker_wait_ms,transport_ms,first_reply,receipt_ms,receipt_status,review_flags,reply_reviews(id,category,correction,example_question)'
      )
      .eq('account_id', account)
      .order('created_at', { ascending: false })
      .limit(300)
      .then(({ data, error }) => {
        if (active) setRows(error ? null : data)
      })
    return () => {
      active = false
    }
  }, [revision, account])
  const modelTimes = (rows ?? [])
    .flatMap((r) => (r.model_ms === null ? [] : [r.model_ms]))
    .sort((a, b) => a - b)
  const p95 = modelTimes[Math.ceil(modelTimes.length * 0.95) - 1]
  const all = rows ?? []
  const sent = all.filter((r) => r.purpose === 'dispatch' && r.result === 'SENT')
  const stats = latency(sent.flatMap((r) => (r.total_ms == null ? [] : [r.total_ms])))
  const first = latency(sent.flatMap((r) => (r.first_reply && r.total_ms != null ? [r.total_ms] : [])))
  const screened = sent.filter((r) => r.review_flags)
  const versions = new Map<string, number[]>()
  for (const row of all) {
    if (row.purpose !== 'auto' || !row.conversation_id) continue
    const key = row.policy + ' · ' + (row.reported_model || row.requested_model || 'default')
    const values = versions.get(key) ?? []
    values.push(row.model_ms ?? row.elapsed_ms)
    versions.set(key, values)
  }
  const reviews = sent.flatMap((r) => latest(r) ?? [])
  const issues = reviews.filter((r) => r.category !== 'Correct')
  const score = reviews.length
    ? Math.round(
        reviews.reduce((sum, r) => sum + 100 - penalties[r.category as Category], 0) / reviews.length
      )
    : null
  const visible = all.filter(
    (r) =>
      filter === 'All' ||
      r.purpose === filter ||
      (filter === 'Corrections' && latest(r) && latest(r).category !== 'Correct') ||
      (filter === 'Flagged' && !!r.review_flags?.length) ||
      (filter === 'Slow' && (r.total_ms ?? 0) > 20000) ||
      (filter === 'Failures' && /failed|timeout|unknown|http_/i.test(r.result)) ||
      (filter === 'Failures' && r.receipt_status === 'FAILED')
  )
  const secs = (ms: number) => (ms / 1000).toFixed(1) + 's'
  return (
    <section className="bg-card space-y-2 rounded-lg border p-4 text-sm">
      <header className="flex items-center justify-between">
        <h2 className="font-medium">AI quality · Recent AI activity</h2>
        <Button variant="outline" size="sm" onClick={() => setRevision((n) => n + 1)}>
          Refresh
        </Button>
      </header>
      {rows && rows.length > 0 && (
        <p className="text-muted-foreground">
          Last {rows.length} events · {modelTimes.length} model attempts ·{' '}
          {rows.filter((r) => r.policy.endsWith('-fallback')).length} fallback attempts
          {modelTimes.length >= 20 && ' · Model P95 ' + (p95 / 1000).toFixed(1) + 's'}
        </p>
      )}
      {days === null ? (
        <p role="alert">Trends unavailable. Retry with Refresh.</p>
      ) : (
        days.length > 0 && (
          <details>
            <summary className="cursor-pointer">30-day trends · Malaysia time</summary>
            <div className="max-h-60 overflow-auto">
              <table className="w-full text-right text-xs tabular-nums">
                <thead>
                  <tr>
                    {['Day', 'Sent', 'Failed / unknown', 'Reviewed', 'Corrections', 'Critical', 'P95'].map(
                      (h) => (
                        <th key={h} className="p-2">
                          {h}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.day} className="border-t">
                      {[
                        d.day,
                        d.sent,
                        d.failed,
                        d.reviewed,
                        d.corrections,
                        d.critical,
                        d.p95_ms == null ? '—' : secs(d.p95_ms),
                      ].map((v, i) => (
                        <td key={i} className="p-2 whitespace-nowrap">
                          {v}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )
      )}
      {conversion && (
        <p>
          30 days · {conversion.booked} of {conversion.contacts} AI contacts later booked or completed a trial{' '}
          {conversion.contacts > 0 &&
            '(' + Math.round((100 * conversion.booked) / conversion.contacts) + '%)'}
        </p>
      )}
      {stats && (
        <p className="tabular-nums">
          First inbound to provider acceptance · {stats.count} replies · Mean {secs(stats.mean)} · P50{' '}
          {secs(stats.p50)} · P95 {secs(stats.p95)} · {stats.slow} over 20s
        </p>
      )}
      {first && (
        <p>
          First replies · {first.count} · median {secs(first.p50)}
        </p>
      )}
      {!!screened.length && (
        <p>
          Automatic style checks · {screened.filter((r) => r.review_flags?.length).length} flagged /{' '}
          {screened.length} screened · accuracy requires review
        </p>
      )}
      {!!versions.size && (
        <details>
          <summary className="cursor-pointer">Model and policy comparison</summary>
          {Array.from(versions, ([key, v]) => (
            <p key={key}>
              {key} · {v.length} attempts · P50 {secs(latency(v)!.p50)}
            </p>
          ))}
        </details>
      )}
      {issues.length > 0 && (
        <details>
          <summary className="cursor-pointer">Improvement suggestions</summary>
          {Object.entries(advice).map(([k, v]) => {
            const count = issues.filter((r) => r.category === k).length
            return count ? (
              <p key={k}>
                {k} × {count} · {v}
              </p>
            ) : null
          })}
        </details>
      )}
      {sent.length > 0 && (
        <p>
          Staff review · {reviews.length}/{sent.length} reviewed ·{' '}
          {score === null ? 'No score yet' : score + '/100'} · {issues.length} corrections ·{' '}
          {issues.filter((r) => r.category === 'Critical').length} critical
        </p>
      )}
      <div className="flex flex-wrap gap-1">
        {[
          'All',
          'auto',
          'draft',
          'test',
          'dispatch',
          'decision',
          'Slow',
          'Flagged',
          'Failures',
          'Corrections',
        ].map((f) => (
          <Button
            key={f}
            size="sm"
            variant={filter === f ? 'default' : 'outline'}
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {f}
          </Button>
        ))}
      </div>
      {rows === null ? (
        <p role="alert">Activity unavailable. Retry with Refresh.</p>
      ) : !rows ? (
        <p role="status">Loading…</p>
      ) : !visible.length ? (
        <p>No recent activity.</p>
      ) : (
        <div className="max-h-80 divide-y overflow-auto">
          {visible.map((row) => (
            <details key={row.id} className="py-2 tabular-nums">
              <summary className="cursor-pointer">
                {malaysiaTime(row.created_at)} · {row.purpose} · {row.result}
                {row.purpose !== 'decision' && ' · ' + (row.elapsed_ms / 1000).toFixed(1) + 's'}
              </summary>
              <div className="text-muted-foreground py-2 break-words">
                {row.purpose === 'decision' ? (
                  'Business decision · check dispatch for delivery status'
                ) : row.purpose === 'dispatch' ? (
                  'Queued ' + (row.context_ms ?? '—') + ' ms'
                ) : (
                  <>
                    Context {row.context_ms ?? '—'} ms · Search {row.search_ms ?? '—'} ms · Model{' '}
                    {row.model_ms ?? '—'} ms
                    <br />
                    Requested {row.requested_model} · Reported {row.reported_model ?? '—'} ·{' '}
                    {row.tokens ?? '—'} tokens · {row.policy}
                  </>
                )}
              </div>
              {row.total_ms != null && (
                <p>
                  End to dispatch result {secs(row.total_ms)} · Merge {row.debounce_ms ?? '—'} ms · Worker
                  wait {row.worker_wait_ms ?? '—'} ms · Transport {row.transport_ms ?? '—'} ms
                </p>
              )}
              {row.receipt_status && (
                <p>
                  Receipt · {row.receipt_status} {row.receipt_ms != null && secs(row.receipt_ms)}
                </p>
              )}
              {row.review_flags && (
                <p>
                  Style screen {screening(row.review_flags)}/100 ·{' '}
                  {row.review_flags.join(' · ') || 'No flags'}
                </p>
              )}
              {latest(row)?.example_question && (
                <Replay key={latest(row).id} question={latest(row).example_question!} />
              )}
              {latest(row) && (
                <p className="break-words">
                  {latest(row).category} · {latest(row).correction}
                </p>
              )}
              {row.outbox_id && row.conversation_id && row.purpose === 'dispatch' && row.result === 'SENT' && (
                <ReceptionDetail
                  conversation={row.conversation_id}
                  attempt={row.id}
                  onSaved={() => setRevision((n) => n + 1)}
                />
              )}
            </details>
          ))}
        </div>
      )}
    </section>
  )
}
