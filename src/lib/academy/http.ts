import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

/** Every academy write: admin membership plus a per-admin rate limit. */
export async function requireAdminWrite() {
  const ctx = await requireRole('admin')
  const limit = checkRateLimit(`academy:${ctx.userId}`, RATE_LIMITS.send)
  return { ...ctx, limited: limit.success ? null : rateLimitResponse(limit) }
}

const BUSINESS_ERRORS: Record<string, string> = {
  ALREADY_ENROLLED: 'This student is already enrolled.',
  ALREADY_BOOKED: 'This student already has an active trial.',
  TRIAL_USED: 'This student has already used the free trial.',
  NO_SHOW_REVIEW: 'This student missed a trial before. Enter a reason to book again.',
  SESSION_UNAVAILABLE: 'That session is not open for trials.',
  BOOKING_CHANGED: 'The booking changed. Reload and try again.',
  BOOKING_CLOSED: 'This booking is already closed.',
  RESULT_TOO_EARLY: 'A result can only be recorded after the class starts.',
  NOT_RETRYABLE: 'Only failed or unknown notifications can be retried.',
  SESSION_IN_USE: 'That session name belongs to another account.',
}

export function databaseError(error: { code?: string; message: string }) {
  const [status, message] = error.code === 'PT409' ? [409, BUSINESS_ERRORS[error.message] ?? 'Conflict']
    : error.code === 'P0002' ? [404, 'Not found']
    : error.code === '42501' ? [403, 'Admin membership required']
    : error.code === '23505' ? [409, 'A record with these values already exists.']
    : ['23503', '23514', '23502', '22P02', '22023'].includes(error.code ?? '') ? [400, 'The values conflict with a business rule.']
    : [500, 'Could not save']
  if (status === 500) console.error('[academy] database error', error.code)
  return NextResponse.json({ error: message }, { status })
}
