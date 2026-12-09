import { timingSafeEqual } from 'node:crypto'

/** True when `secret` equals AUTOMATION_CRON_SECRET, the worker's key for internal app calls. */
export function matchesCronSecret(secret: string | null): boolean {
  const expected = process.env.AUTOMATION_CRON_SECRET
  if (!expected || !secret) return false
  const a = Buffer.from(secret)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}
