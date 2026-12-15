import type { SupabaseClient } from '@supabase/supabase-js'

type Reply = { id: string; accountId: string; conversationId: string; text: string }
type RoutedReply =
  | (Reply & { provider: 'META'; phoneNumberId: string })
  | (Reply & { provider: 'WAHA'; session: string; chatId: string })
export type SendOutcome =
  | { status: 'SENT'; providerMessageId: string }
  | { status: 'FAILED' | 'UNKNOWN' }

/** Milliseconds since the customer's last message, counted as typing already done. The longer they waited, the sooner
 * the reply goes; a reminder sent days later only gets the shortest typing. */
export async function customerWaitedMs(db: SupabaseClient, conversationId: string) {
  const { data } = await db.from('messages').select('created_at').eq('conversation_id', conversationId)
    .eq('sender_type', 'customer').order('created_at', { ascending: false }).limit(1)
  const waited = Date.now() - Date.parse(data?.[0]?.created_at ?? '')
  return waited > 0 ? waited : 0
}

export async function dispatchNextAiReply(
  db: SupabaseClient,
  send: (reply: RoutedReply, signal: AbortSignal, stillWanted: () => Promise<boolean>) => Promise<SendOutcome>,
) {
  const claim = await db.rpc('claim_ai_dispatch_work').maybeSingle()
  if (claim.error) throw claim.error
  if (!claim.data) return 'idle'
  const row = claim.data as {
    id: string
    account_id: string
    conversation_id: string
    dispatch_token: string
    reply_text: string
    provider: 'META' | 'WAHA' | null
    meta_phone_number_id: string | null
    waha_session: string | null
    waha_chat_id: string | null
  }

  const reply = { id: row.id, accountId: row.account_id, conversationId: row.conversation_id, text: row.reply_text }
  const stillWanted = async () => {
    const check = await db.rpc('ai_reply_still_wanted', { p_id: row.id, p_token: row.dispatch_token })
    return check.error ? false : check.data === true
  }
  let outcome: SendOutcome = { status: 'FAILED' }
  try {
    const signal = AbortSignal.timeout(30_000)
    if (row.provider === 'META' && row.meta_phone_number_id) {
      outcome = await send({ ...reply, provider: 'META', phoneNumberId: row.meta_phone_number_id }, signal, stillWanted)
    } else if (row.provider === 'WAHA' && row.waha_session && row.waha_chat_id) {
      outcome = await send({
        ...reply, provider: 'WAHA', session: row.waha_session, chatId: row.waha_chat_id,
      }, signal, stillWanted)
    }
    if (outcome.status === 'SENT' && !outcome.providerMessageId.trim()) {
      outcome = { status: 'UNKNOWN' }
    }
  } catch {
    outcome = { status: 'UNKNOWN' }
  }

  const result = await db.rpc('finish_ai_dispatch_work', {
    p_id: row.id,
    p_token: row.dispatch_token,
    p_status: outcome.status,
    p_provider_message_id: outcome.status === 'SENT' ? outcome.providerMessageId : null,
    ...(outcome.status === 'SENT' && {
      p_waha_session: row.provider === 'WAHA' ? row.waha_session : null,
      p_meta_phone_number_id: row.provider === 'META' ? row.meta_phone_number_id : null,
    }),
  })
  if (result.error) throw result.error
  return result.data ? outcome.status : 'stale'
}
