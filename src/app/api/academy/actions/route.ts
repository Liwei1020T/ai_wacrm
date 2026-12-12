import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { isTrialTaskOutcome } from '@/lib/academy/trial-task-outcomes'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Resolve an action item, or retry a failed/unknown coach notification. */
export async function PATCH(request: Request) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    const resolve = isUuid(body?.resolveId)
    const retry = isUuid(body?.retryNotificationId)
    if (resolve === retry) {
      return NextResponse.json({ error: 'Invalid command' }, { status: 400 })
    }
    if (body?.outcome !== undefined || body?.note !== undefined) {
      if (!resolve || !isTrialTaskOutcome(body.outcome)
        || (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500))) {
        return NextResponse.json({ error: 'Choose an outcome and keep the note within 500 characters' }, { status: 400 })
      }
      const { error } = await supabaseAdmin().rpc('record_trial_task_outcome', {
        p_account_id: accountId, p_actor_id: userId, p_action_id: body.resolveId,
        p_outcome: body.outcome, p_note: body.note?.trim() || null,
      })
      return error ? databaseError(error) : NextResponse.json({ ok: true })
    }
    const { error } = retry
      ? await supabaseAdmin().rpc('admin_retry_coach_notification',
          { p_account_id: accountId, p_actor_id: userId, p_id: body.retryNotificationId })
      : await supabaseAdmin().from('action_items')
          .update({ resolved_at: new Date().toISOString(), resolved_by: userId })
          .eq('id', body.resolveId).eq('account_id', accountId).is('resolved_at', null)
    return error ? databaseError(error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
