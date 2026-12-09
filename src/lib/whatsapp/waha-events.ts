export const ATTACHMENT_NOTE = '[Attachment - open WhatsApp to view]'
const directChat = /^\d+@(c\.us|lid)$/
const NON_TEXT = /^(location|liveLocation|contact|contactsArray|pollCreation|sticker|document|documentWithCaption|image|video|audio|ptv)Message\w*$/
const deliveryStatus = new Map([
  [-1, 'FAILED'], [1, 'SENT'], [2, 'DELIVERED'], [3, 'READ'], [4, 'READ'],
] as const)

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
  if (payload.fromMe) {
    return {
      ...base, kind: 'outbound' as const,
      source: payload.source === 'api' ? 'API' : payload.source === 'app' ? 'APP' : 'UNKNOWN',
    }
  }
  // Attachments are not understood yet, but they must still reach the Inbox.
  const caption = typeof payload.body === 'string' ? payload.body.trim() : ''
  // Locations, contact cards, polls and similar carry no text and may not set hasMedia.
  const rich = Object.keys(object(object(payload._data)?.message) ?? {}).some(key => NON_TEXT.test(key))
  const text = payload.hasMedia === true || (rich && !caption) ? `${ATTACHMENT_NOTE} ${caption}`.trim()
    : payload.hasMedia === false ? caption : ''
  if (!text
    || typeof payload.timestamp !== 'number' || !Number.isSafeInteger(payload.timestamp) || payload.timestamp <= 0) {
    return null
  }
  return { ...base, kind: 'inbound' as const, text: payload.hasMedia === false && caption ? payload.body as string : text, timestamp: payload.timestamp }
}
