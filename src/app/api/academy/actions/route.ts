import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/** Resolve an action item, or retry a failed/unknown coach notification. */
export async function PATCH(request: Request) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    if (!isUuid(body?.resolveId) && !isUuid(body?.retryNotificationId)) {
      return NextResponse.json({ error: 'Invalid command' }, { status: 400 })
    }
    const { error } = body.retryNotificationId
      ? await supabaseAdmin().rpc('admin_retry_coach_notification',
          { p_account_id: accountId, p_actor_id: userId, p_id: body.retryNotificationId })
      : await supabaseAdmin().from('action_items')
          .update({ resolved_at: new Date().toISOString(), resolved_by: userId })
          .eq('id', body.resolveId).eq('account_id', accountId)
    return error ? databaseError(error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
