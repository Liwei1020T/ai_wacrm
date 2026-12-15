export const ATTACHMENT_NOTE = '[Attachment - open WhatsApp to view]'
/** Starts the saved transcript of a voice message (voice.ts). */
export const VOICE_MARK = '🎤 '
const directChat = /^\d+@(c\.us|lid)$/
const NON_TEXT = /^(location|liveLocation|contact|contactsArray|pollCreation|sticker|document|documentWithCaption|image|video|audio|ptv)Message\w*$/
const deliveryStatus = new Map([
  [-1, 'FAILED'], [1, 'SENT'], [2, 'DELIVERED'], [3, 'READ'], [4, 'READ'],
] as const)

/** A phone-number JID (`60123456789@c.us` or `@s.whatsapp.net`) as digits, else null. */
function phoneOf(jid: unknown): string | null {
  const match = typeof jid === 'string' ? /^(\d{6,15})@(c\.us|s\.whatsapp\.net)$/.exec(jid) : null
  return match ? match[1] : null
}

function trimmed(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}

function object(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null
}

export function normalizeWahaEvent(input: unknown, expectedSession: string) {
  const event = object(input)
  const payload = object(event?.payload)
  if (!expectedSession || event?.session !== expectedSession || !payload
    || typeof payload.id !== 'string' || typeof payload.fromMe !== 'boolean') return null

  const chatId = payload.fromMe ? payload.to : payload.from
  if (typeof chatId !== 'string' || !directChat.test(chatId) || payload.isGroupStatus === true
    || !payload.id.startsWith(`${payload.fromMe}_${chatId}_`)
    || payload.id.length <= `${payload.fromMe}_${chatId}_`.length) return null

  const base = { session: expectedSession, providerMessageId: payload.id, chatId }
  if (event.event === 'message.ack') {
    if (!payload.fromMe) return null
    const status = deliveryStatus.get(payload.ack as -1 | 1 | 2 | 3 | 4)
    return status ? { ...base, kind: 'delivery' as const, status } : null
  }
  if (event.event !== 'message' && event.event !== 'message.any') return null
  // Attachments are not understood yet, but they must still reach the Inbox.
  const caption = typeof payload.body === 'string' ? payload.body.trim() : ''
  // Locations, contact cards, polls and similar carry no text and may not set hasMedia.
  const rich = Object.keys(object(object(payload._data)?.message) ?? {}).some(key => NON_TEXT.test(key))
  const text = payload.hasMedia === true || (rich && !caption) ? `${ATTACHMENT_NOTE} ${caption}`.trim()
    : payload.hasMedia === false ? caption : ''
  const timed = typeof payload.timestamp === 'number' && Number.isSafeInteger(payload.timestamp) && payload.timestamp > 0
  if (payload.fromMe) {
    // A reply typed on the phone (APP) is saved as a staff message; the text also lets an API echo settle an UNKNOWN send.
    const sent = text && timed ? { text: payload.hasMedia === false && caption ? payload.body as string : text, timestamp: payload.timestamp as number } : {}
    return {
      ...base, kind: 'outbound' as const,
      source: payload.source === 'api' ? 'API' : payload.source === 'app' ? 'APP' : 'UNKNOWN',
      ...sent,
    }
  }
  if (!text || !timed) return null
  // NOWEB passes the Baileys message as `_data`: the sender's own display name, and for a
  // hidden-number (@lid) chat sometimes the phone JID as `remoteJidAlt` / `senderPn`.
  const data = object(payload._data)
  const key = object(data?.key)
  const pushName = trimmed(data?.pushName, 100)
  const phone = phoneOf(chatId) ?? phoneOf(key?.remoteJidAlt) ?? phoneOf(key?.senderPn)
  // WAHA downloads media itself and keeps it for a few minutes at `media.url`.
  const media = object(payload.media)
  const mediaRef = payload.hasMedia === true && typeof media?.url === 'string'
    ? { url: media.url, mimetype: trimmed(media.mimetype, 100), filename: trimmed(media.filename, 200) }
    : undefined
  return {
    ...base, kind: 'inbound' as const,
    text: payload.hasMedia === false && caption ? payload.body as string : text,
    timestamp: payload.timestamp as number,
    ...(pushName && { pushName }),
    ...(phone && { phone }),
    ...(mediaRef && { media: mediaRef, caption }),
  }
}
