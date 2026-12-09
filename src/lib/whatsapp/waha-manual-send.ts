import { supabaseAdmin } from '@/lib/flows/admin-client'
import { createWahaTextSender } from './waha-send'

export type WahaManualResult =
  | { kind: 'not-waha' }
  | { kind: 'error'; message: string; status: number }
  | { kind: 'sent'; providerMessageId: string }

/** An admin's text reply to a WAHA chat. Never falls back to another channel. */
export async function sendManualWaha(args: {
  accountId: string
  contactId: string
  messageType: string
  text: string | null | undefined
  beforeSend?: () => Promise<void>
}): Promise<WahaManualResult> {
  const { data, error } = await supabaseAdmin().rpc('get_waha_target', {
    p_account_id: args.accountId, p_contact_id: args.contactId,
  })
  if (error) return { kind: 'error', message: 'Could not resolve the WhatsApp route', status: 503 }
  const target = (data as { session_name: string; chat_id: string; enabled: boolean }[] | null)?.[0]
  if (!target) return { kind: 'not-waha' }
  const { WAHA_API_URL, WAHA_API_KEY } = process.env
  if (!target.enabled || !WAHA_API_URL || !WAHA_API_KEY) {
    return { kind: 'error', message: 'This WAHA connection is not available', status: 503 }
  }
  if (args.messageType !== 'text' || !args.text?.trim()) {
    return { kind: 'error', message: 'Only text replies are supported on WAHA chats', status: 400 }
  }
  await args.beforeSend?.()
  // A person typed this reply, so no simulated typing; pacing would also eat the request timeout.
  const outcome = await createWahaTextSender(WAHA_API_URL, WAHA_API_KEY, fetch, { humanize: false })(
    target.session_name, target.chat_id, args.text, AbortSignal.timeout(20_000),
  )
  if (outcome.status === 'SENT') return { kind: 'sent', providerMessageId: outcome.providerMessageId }
  return {
    kind: 'error',
    message: outcome.status === 'UNKNOWN'
      ? 'The send result is unknown. Check the chat on the phone before sending again.'
      : 'WAHA rejected the message',
    status: 502,
  }
}
