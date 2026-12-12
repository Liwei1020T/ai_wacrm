import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { claimIfUnassigned, releaseOwn } from '@/lib/inbox/handler'

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`conversation-ownership:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const { id } = await params
    const body = await request.json().catch(() => null)
    const mode = body?.mode
    const expectedVersion = body?.expectedVersion
    const resolve = body?.resolve
    if (resolve !== undefined) {
      if (!isUuid(id) || (resolve !== 'AI' && resolve !== 'HUMAN')
        || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
        return NextResponse.json({ error: 'Invalid ownership command' }, { status: 400 })
      }
    } else if (!isUuid(id) || (mode !== 'AI' && mode !== 'HUMAN')
      || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
      return NextResponse.json({ error: 'Invalid ownership command' }, { status: 400 })
    }

    const command = {
      p_account_id: accountId,
      p_conversation_id: id,
      p_actor_id: userId,
      p_expected_version: expectedVersion,
    }
    const { data, error } = await (resolve !== undefined
      ? supabaseAdmin().rpc('resolve_conversation', { ...command, p_resume: resolve })
      : supabaseAdmin().rpc('set_conversation_ownership', { ...command, p_mode: mode })).single()

    if (error?.code === 'P0002') {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })
    }
    if (error?.code === 'PT409') {
      return NextResponse.json({ error: 'Conversation ownership changed' }, { status: 409 })
    }
    if (error?.code === '42501') {
      return NextResponse.json({ error: 'Admin membership required' }, { status: 403 })
    }
    if (error) {
      console.error('[conversation-ownership] command failed', error.code)
      return NextResponse.json({ error: 'Could not change ownership' }, { status: 500 })
    }
    if (mode === 'HUMAN') await claimIfUnassigned(supabase, id, userId)
    else if (mode === 'AI' || resolve === 'AI') await releaseOwn(supabase, id, userId)
    return NextResponse.json(data)
  } catch (error) {
    return toErrorResponse(error)
  }
}
