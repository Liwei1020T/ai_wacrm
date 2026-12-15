export const penalties = {
  Correct: 0,
  Facts: 25,
  Understanding: 20,
  Booking: 20,
  Memory: 15,
  Tone: 10,
  Progress: 10,
  Critical: 100,
}
export type Category = keyof typeof penalties
export const SLOW_REPLY_MS = 20_000
export function latency(samples: number[]) {
  const values = samples.filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b)
  if (!values.length) return null
  const percentile = (p: number) => values[Math.ceil(values.length * p) - 1]
  return {
    count: values.length,
    mean: values.reduce((a, b) => a + b, 0) / values.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    slow: values.filter((n) => n > SLOW_REPLY_MS).length,
  }
}

export function screening(flags: string[]) {
  // Only observable style / repetition signals. Do not infer factual accuracy.
  if (flags.includes('Check internal wording')) return 0
  return (
    100 -
    (flags.includes('Long reply') ? penalties.Tone : 0) -
    (flags.includes('Repeated reply') ? penalties.Progress : 0)
  )
}

export const advice = {
  Critical: 'Check the source and transaction before any further action.',
  Facts: 'Verify published course and pricing records.',
  Understanding: 'Add a paraphrase to the language tests.',
  Booking: 'Replay the booking with a synthetic student.',
  Memory: 'Check which child and correction the reply used.',
  Tone: 'Compare a shorter reply in the same language.',
  Progress: 'Identify the missing next step.',
}
