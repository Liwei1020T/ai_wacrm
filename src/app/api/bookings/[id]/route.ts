import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { isUuid } from '@/lib/api/v1/pagination'
import { toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const ACTIONS = ['RESCHEDULE', 'CANCEL', 'COMPLETE', 'NO_SHOW']

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { accountId, userId, limited } = await requireAdminWrite()
    if (limited) return limited
    const { id } = await params
    const body = await request.json().catch(() => null)
    const reason = String(body?.reason ?? '').trim().slice(0, 500)
    if (!isUuid(id) || !ACTIONS.includes(body?.action) || !Number.isSafeInteger(body?.expectedRevision)
      || (body.action === 'RESCHEDULE' && !isUuid(body.sessionId)) || !reason) {
      return NextResponse.json({ error: 'Choose an action and enter a reason' }, { status: 400 })
    }
    const { error } = await supabaseAdmin().rpc('admin_change_booking', {
      p_account_id: accountId, p_actor_id: userId, p_booking_id: id, p_expected_revision: body.expectedRevision,
      p_action: body.action, p_session_id: body.action === 'RESCHEDULE' ? body.sessionId : null, p_reason: reason,
    })
    return error ? databaseError(error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
