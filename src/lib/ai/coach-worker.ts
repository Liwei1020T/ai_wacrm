import type { SupabaseClient } from '@supabase/supabase-js'
import type { SendOutcome } from './outbound-worker'

export interface CoachNotice {
  id: string
  account_id: string
  dispatch_token: string
  body: string
  params: string[]
  phone: string | null
  chat_id: string | null
  provider: 'META' | 'WAHA' | null
  waha_session: string | null
  meta_phone_number_id: string | null
  template_name: string | null
  template_language: string
}

export async function dispatchNextCoachNotification(
  db: SupabaseClient,
  send: (notice: CoachNotice, signal: AbortSignal) => Promise<SendOutcome>,
) {
  const claim = await db.rpc('claim_coach_notification').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'
  const notice = claim.data as CoachNotice

  let outcome: SendOutcome = { status: 'FAILED' }
  if (notice.provider) {
    try {
      outcome = await send(notice, AbortSignal.timeout(30_000))
    } catch {
      outcome = { status: 'UNKNOWN' }
    }
  }
  const result = await db.rpc('finish_coach_notification', {
    p_id: notice.id,
    p_token: notice.dispatch_token,
    p_status: outcome.status,
    p_provider_message_id: outcome.status === 'SENT' ? outcome.providerMessageId : null,
  })
  if (result.error) throw result.error
  return result.data ? outcome.status : 'stale'
}
