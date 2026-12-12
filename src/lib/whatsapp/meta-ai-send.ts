import type { SupabaseClient } from '@supabase/supabase-js'
import type { SendOutcome } from '../ai/outbound-worker'
import { decrypt } from './encryption.ts'
import { MetaApiError, sendTextMessage } from './meta-text.ts'
import { resolveContactSendTarget } from './wa-identity.ts'

export async function sendMetaAiReply(
  db: SupabaseClient,
  reply: { accountId: string; conversationId: string; phoneNumberId: string; text: string },
  signal: AbortSignal,
  stillWanted: () => Promise<boolean> = async () => true,
): Promise<SendOutcome> {
  const conversation = await db.from('conversations').select('contact_id')
    .eq('id', reply.conversationId).eq('account_id', reply.accountId).maybeSingle()
  if (conversation.error || !conversation.data) return { status: 'FAILED' }

  const [contact, config] = await Promise.all([
    db.from('contacts').select('phone, wa_user_id')
      .eq('id', conversation.data.contact_id).eq('account_id', reply.accountId).maybeSingle(),
    db.from('whatsapp_config').select('phone_number_id, access_token')
      .eq('account_id', reply.accountId).eq('phone_number_id', reply.phoneNumberId).maybeSingle(),
  ])
  const target = resolveContactSendTarget(contact.data)
  if (contact.error || config.error || !target || !config.data
    || config.data.phone_number_id !== reply.phoneNumberId || !/^\d+$/.test(config.data.phone_number_id) || signal.aborted) {
    return { status: 'FAILED' }
  }

  let accessToken: string
  try {
    accessToken = decrypt(config.data.access_token)
  } catch {
    return { status: 'FAILED' }
  }

  if (!await stillWanted()) return { status: 'FAILED' }

  try {
    const { messageId } = await sendTextMessage({
      phoneNumberId: config.data.phone_number_id,
      accessToken,
      to: target.target,
      text: reply.text,
      signal,
    })
    return typeof messageId === 'string' && messageId.trim()
      ? { status: 'SENT', providerMessageId: messageId }
      : { status: 'UNKNOWN' }
  } catch (error) {
    return error instanceof MetaApiError && [400, 401, 403, 404, 422].includes(error.httpStatus)
      ? { status: 'FAILED' }
      : { status: 'UNKNOWN' }
  }
}
