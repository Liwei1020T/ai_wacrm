import { cn } from '@/lib/utils'
import { filters, latestReview, seconds, type Run } from '@/lib/ai/activity'
import { advice, latency, penalties, type Category } from '@/lib/ai/review'

const disclosure =
  'min-h-10 cursor-pointer rounded-sm py-2 font-medium focus-visible:outline-2 focus-visible:outline-ring'

export interface Day {
  day: string
  sent: number
  failed: number
  reviewed: number
  corrections: number
  critical: number
  p95_ms: number | null
}

export type Conversion = { contacts: number; booked: number }

export function Performance({ rows }: { rows: Run[] }) {
  const dispatch = rows.filter((r) => r.purpose === 'dispatch')
  const sent = dispatch.filter((r) => r.result === 'SENT')
  const stats = latency(sent.flatMap((r) => (r.total_ms == null ? [] : [r.total_ms])))
  const deliveryIssues = dispatch.filter(filters.Failures).length
  return (
    <>
      <dl className="mx-4 grid grid-cols-2 gap-y-3 rounded-lg border py-3 tabular-nums sm:grid-cols-4">
        {[
          { name: 'Accepted', value: sent.length },
          { name: 'Median wait', value: stats ? seconds(stats.p50) : '—' },
          { name: 'Over 20s', value: stats?.slow ?? '—', alert: stats?.slow },
          { name: 'Delivery issues', value: deliveryIssues, alert: deliveryIssues },
        ].map((m) => (
          <div key={m.name} className="px-3 even:border-l sm:not-first:border-l">
            <dt className="text-muted-foreground text-xs">{m.name}</dt>
            <dd className={cn('mt-0.5 text-lg font-semibold', m.alert && 'text-destructive')}>{m.value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground px-4 pt-2 text-xs">
        Wait runs from the first message to provider acceptance{stats ? ' (' + stats.count + ' timed)' : ''}.
        Delivery is tracked separately.
      </p>
      <div className="mx-4 mt-1 flex items-start justify-between gap-2">
        <Quality rows={rows} sent={sent} waits={stats} />
        <a
          href="#token-usage"
          className="text-muted-foreground focus-visible:outline-ring inline-flex min-h-10 shrink-0 items-center rounded-sm underline underline-offset-2 focus-visible:outline-2"
        >
          Token usage
        </a>
      </div>
    </>
  )
}

function Quality({ rows, sent, waits }: { rows: Run[]; sent: Run[]; waits: ReturnType<typeof latency> }) {
  const models = latency(rows.flatMap((r) => (r.model_ms == null || r.purpose === 'voice' ? [] : [r.model_ms])))
  const voice = rows.filter((r) => r.purpose === 'voice')
  const transcribed = voice.filter((r) => r.result === 'transcribed')
  const first = latency(sent.flatMap((r) => (r.first_reply && r.total_ms != null ? [r.total_ms] : [])))
  const screened = sent.filter((r) => r.review_flags)
  const versions = new Map<string, number[]>()
  for (const row of rows) {
    if (row.purpose !== 'auto' || !row.conversation_id) continue
    const key = row.policy + ' · ' + (row.reported_model || row.requested_model || 'default')
    const values = versions.get(key) ?? []
    values.push(row.model_ms ?? row.elapsed_ms)
    versions.set(key, values)
  }
  const reviews = sent.flatMap((r) => latestReview(r) ?? [])
  const issues = reviews.filter((r) => r.category !== 'Correct')
  const score = reviews.length
    ? Math.round(reviews.reduce((sum, r) => sum + 100 - penalties[r.category as Category], 0) / reviews.length)
    : null
  return (
    <details className="min-w-0">
      <summary className={disclosure}>
        Quality and timing
        <span className="max-sm:hidden">
          {' '}
          · {reviews.length}/{sent.length} reviewed
        </span>
      </summary>
      <div className="space-y-2 pb-3 tabular-nums">
        <p>
          Model attempts · {models?.count ?? 0} total · {rows.filter((r) => r.policy.endsWith('-retry')).length}{' '}
          retries after rejection · {rows.filter((r) => r.policy.endsWith('-fallback')).length} fallback
          {models && models.count >= 20 && ' · P95 ' + seconds(models.p95)}
        </p>
        {!!voice.length && (
          <p>
            Voice notes · {transcribed.length}/{voice.length} transcribed · median{' '}
            {seconds(latency(voice.map((r) => r.elapsed_ms))!.p50)}
          </p>
        )}
        {waits && (
          <p>
            Wait · Mean {seconds(waits.mean)} · P50 {seconds(waits.p50)} · P95 {seconds(waits.p95)}
          </p>
        )}
        {first && (
          <p>
            First replies · {first.count} · median {seconds(first.p50)}
          </p>
        )}
        {!!screened.length && (
          <p>
            Style checks · {screened.filter(filters.Flagged).length}/{screened.length} flagged · accuracy
            requires review
          </p>
        )}
        <p>
          Staff review · {reviews.length}/{sent.length} reviewed ·{' '}
          {score === null ? 'No score yet' : score + '/100'} · {issues.length} corrections ·{' '}
          {issues.filter((r) => r.category === 'Critical').length} critical
        </p>
        {Object.entries(advice).map(([k, v]) => {
          const count = issues.filter((r) => r.category === k).length
          return count ? (
            <p key={k}>
              {k} × {count} · {v}
            </p>
          ) : null
        })}
        {!!versions.size && (
          <details>
            <summary className={disclosure}>Model and policy comparison</summary>
            {Array.from(versions, ([key, v]) => (
              <p key={key}>
                {key} · {v.length} attempts · P50 {seconds(latency(v)!.p50)}
              </p>
            ))}
          </details>
        )}
      </div>
    </details>
  )
}

export function Trends({ days, conversion }: { days: Day[] | null; conversion?: Conversion | null }) {
  return (
    <div className="px-4 pb-2">
      {days === null && <p role="alert">Trends unavailable. Retry with Refresh.</p>}
      {conversion === null && <p role="alert">Trial conversion unavailable. Retry with Refresh.</p>}
      {(!!days?.length || conversion) && (
        <details>
          <summary className={disclosure}>30-day trends · Malaysia time</summary>
          {conversion && (
            <p className="pb-2">
              {conversion.booked} of {conversion.contacts} AI contacts later booked or completed a trial{' '}
              {conversion.contacts > 0 &&
                '(' + Math.round((100 * conversion.booked) / conversion.contacts) + '%)'}
            </p>
          )}
          {!!days?.length && (
            <div
              className="max-h-60 overflow-auto"
              role="region"
              aria-label="Daily dispatch results"
              tabIndex={0}
            >
              <table className="w-full text-right text-xs tabular-nums">
                <thead>
                  <tr>
                    {['Day', 'Accepted', 'Failed / unknown', 'Reviewed', 'Corrections', 'Critical', 'P95'].map(
                      (h) => (
                        <th scope="col" key={h} className="p-2">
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
                        d.p95_ms == null ? '—' : seconds(d.p95_ms),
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
          )}
        </details>
      )}
    </div>
  )
}
