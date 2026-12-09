import { setTimeout as sleep } from 'node:timers/promises'
import type { SendOutcome } from '../ai/outbound-worker'
import { wahaChatAllowed } from './waha-guard.ts'

// groups: only the coach-notice sender may post to a group; customer replies never can.
type Options = { allow?: string; humanize?: boolean; groups?: boolean }
let lastSendAt = 0 // shortcut: per process, enough for one worker; use a DB clock for several workers

export function createWahaTextSender(baseUrl: string, apiKey: string, request = fetch, { allow, humanize = true, groups = false }: Options = {}) {
  const endpoint = new URL('/api/sendText', baseUrl)
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || !apiKey) {
    throw new Error('Invalid WAHA configuration')
  }

  return async (
    session: string, chatId: string, text: string, signal: AbortSignal,
    stillWanted: () => Promise<boolean> = async () => true,
  ): Promise<SendOutcome> => {
    if (!session.trim() || !(/^\d+@(c\.us|lid)$/.test(chatId) || (groups && /^\d+(-\d+)?@g\.us$/.test(chatId))) || !text.trim() || !wahaChatAllowed(chatId, allow)) {
      return { status: 'FAILED' }
    }

    let requested = false
    try {
      if (humanize) {
        // Instant, evenly spaced replies look automated; show typing and keep a gap between sends.
        // The slot is reserved before waiting so concurrent senders in this process queue up.
        const typingMs = Math.min(1500 + text.length * 40, 8000) + Math.random() * 1500
        const startAt = Math.max(Date.now(), lastSendAt + 5000 + Math.random() * 4000)
        lastSendAt = startAt + typingMs
        if (startAt > Date.now()) await sleep(startAt - Date.now(), undefined, { signal })
        const typing = (path: string) => request(new URL(path, baseUrl), {
          method: 'POST', redirect: 'error', signal,
          headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ session, chatId }),
        }).catch(() => null)
        await typing('/api/startTyping')
        await sleep(typingMs, undefined, { signal })
        await typing('/api/stopTyping')
      }
      // The owner may have taken over while we waited.
      if (!await stillWanted()) return { status: 'FAILED' }
      requested = true
      const response = await request(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session, chatId, text, linkPreview: false }),
      })
      if ([400, 401, 403, 404, 422].includes(response.status)) return { status: 'FAILED' }
      if (!response.ok) return { status: 'UNKNOWN' }

      // NOWEB returns a Baileys message key; webhook IDs use the serialized key.
      const { key } = await response.json()
      if (key?.fromMe !== true || typeof key.id !== 'string' || !key.id.trim()
        || typeof key.remoteJid !== 'string' || !/^\d+(-\d+)?@(s\.whatsapp\.net|c\.us|lid|g\.us)$/.test(key.remoteJid)) {
        return { status: 'UNKNOWN' }
      }
      const jid = key.remoteJid.replace(/@s\.whatsapp\.net$/, '@c.us')
      return { status: 'SENT', providerMessageId: `true_${jid}_${key.id}` }
    } catch {
      // Nothing left this machine before the send request, so nothing can have been delivered.
      return { status: requested ? 'UNKNOWN' : 'FAILED' }
    }
  }
}
