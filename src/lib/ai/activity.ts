import { SLOW_REPLY_MS, type Category } from './review'

export const seconds = (ms: number) => (ms / 1000).toFixed(1) + 's'

export interface Run {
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
}

export const stages: Record<string, string> = {
  auto: 'Auto reply',
  draft: 'Inbox draft',
  test: 'Knowledge test',
  voice: 'Voice note',
  decision: 'Decision',
  dispatch: 'Dispatch',
}

export function latestReview(row: Pick<Run, 'reply_reviews'>) {
  return row.reply_reviews?.filter((r) => r.category !== 'Handoff').sort((a, b) => b.id - a.id)[0]
}

type Outcome = Pick<Run, 'purpose' | 'result' | 'receipt_status'>

// The provider can accept a send and report failure later. Keep the original attempt intact.
export function failureReason({ purpose, result, receipt_status }: Outcome) {
  if (receipt_status === 'FAILED') return 'Delivery failed'
  if (result === 'UNKNOWN') return 'Delivery unknown'
  if (result === 'FAILED' && purpose === 'dispatch') return 'Send failed'
  if (result.startsWith('rejected')) return 'Reply rejected'
  if (result === 'timeout') return 'Timed out'
  if (result === 'http_429') return 'Rate limited'
  if (result === 'http_402') return 'Provider credit issue'
  if (result === 'http_401' || result === 'http_403') return 'Provider access denied'
  if (result.startsWith('http_')) return 'Provider error'
  if (result === 'unclear') return 'Unclear audio'
  if (result === 'failed' || result === 'FAILED') return 'Attempt failed'
  return null
}

export function outcomeLabel(row: Outcome) {
  const failure = failureReason(row)
  if (failure) return failure
  if (row.receipt_status === 'DELIVERED') return 'Delivered'
  if (row.result === 'SENT') return 'Accepted by provider'
  if (row.result === 'returned') return 'Reply generated'
  if (row.result === 'handoff') return 'Handed to staff'
  return row.result.charAt(0).toUpperCase() + row.result.slice(1)
}

export function eventDuration(row: Pick<Run, 'purpose' | 'total_ms' | 'elapsed_ms' | 'model_ms'>) {
  if (row.purpose === 'decision') return null
  if (row.purpose === 'voice') return { ms: row.elapsed_ms, label: 'audio' }
  if (row.purpose === 'dispatch')
    return row.total_ms != null
      ? { ms: row.total_ms, label: 'total' }
      : { ms: row.elapsed_ms, label: 'dispatch' }
  return row.model_ms != null ? { ms: row.model_ms, label: 'model' } : { ms: row.elapsed_ms, label: 'elapsed' }
}

export const filters = {
  All: () => true,
  Failures: (r: Run) => !!failureReason(r),
  Slow: (r: Run) => r.purpose === 'dispatch' && r.result === 'SENT' && (r.total_ms ?? 0) > SLOW_REPLY_MS,
  Retries: (r: Run) => r.policy.endsWith('-retry') || r.policy.endsWith('-fallback'),
  Flagged: (r: Run) => !!r.review_flags?.length,
  Corrections: (r: Run) => (latestReview(r)?.category ?? 'Correct') !== 'Correct',
}
export type ActivityFilter = keyof typeof filters
