import { supabaseAdmin } from '@/lib/flows/admin-client'
import { CHAT_MEDIA_BUCKET, chatMediaPath, chatMediaUrl } from '@/lib/media/chat-media'
import { createWahaTextSender, type WahaFile } from './waha-send'

export type WahaManualResult =
  | { kind: 'not-waha' }
  | { kind: 'error'; message: string; status: number }
  | { kind: 'sent'; providerMessageId: string; mediaUrl: string | null }

/** An admin's text, picture or file reply to a WAHA chat. Never falls back to another channel. */
export async function sendManualWaha(args: {
  accountId: string
  contactId: string
  messageType: string
  text: string | null | undefined
  mediaUrl?: string | null
  filename?: string | null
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
  let file: WahaFile | undefined
  let storedUrl: string | null = null
  let text = args.text?.trim() ? args.text : ''
  if (['image', 'video', 'document'].includes(args.messageType)) {
    // Only a file this account uploaded to chat-media: never an outside URL or another account's.
    const path = args.mediaUrl ? chatMediaPath(args.mediaUrl, args.accountId) : null
    if (!path) return { kind: 'error', message: 'Invalid chat attachment', status: 400 }
    const stored = await supabaseAdmin().storage.from(CHAT_MEDIA_BUCKET).download(path)
    if (stored.error) return { kind: 'error', message: 'Chat attachment is not available', status: 400 }
    const mimetype = stored.data.type.split(';')[0] || 'application/octet-stream'
    const filename = args.filename || path.slice(path.lastIndexOf('/') + 1)
    // WebP would arrive as a broken picture, so it goes as a file like video and documents.
    const image = args.messageType === 'image' && ['image/jpeg', 'image/png'].includes(mimetype)
    file = { image, mimetype, filename, data: Buffer.from(await stored.data.arrayBuffer()).toString('base64') }
    storedUrl = chatMediaUrl(path)
    // The inbox stores the file name as a document's text; WhatsApp already shows it.
    if (text === args.filename) text = ''
  } else if (args.messageType !== 'text' || !text) {
    return { kind: 'error', message: 'WAHA chats can send text, pictures and files only', status: 400 }
  }
  await args.beforeSend?.()
  // A person typed this reply, so no simulated typing; pacing would also eat the request timeout.
  const outcome = await createWahaTextSender(WAHA_API_URL, WAHA_API_KEY, fetch, { humanize: false })(
    target.session_name, target.chat_id, text, AbortSignal.timeout(file ? 90_000 : 20_000), undefined, file,
  )
  if (outcome.status === 'SENT') return { kind: 'sent', providerMessageId: outcome.providerMessageId, mediaUrl: storedUrl }
  return {
    kind: 'error',
    message: outcome.status === 'UNKNOWN'
      ? 'The send result is unknown. Check the chat on the phone before sending again.'
      : 'WAHA rejected the message',
    status: 502,
  }
}
