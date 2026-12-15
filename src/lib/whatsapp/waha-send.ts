import { setTimeout as sleep } from 'node:timers/promises'
import type { SendOutcome } from '../ai/outbound-worker'
import { wahaChatAllowed } from './waha-guard.ts'

// groups: only the coach-notice sender may post to a group; customer replies never can.
type Options = { allow?: string; humanize?: boolean; groups?: boolean }
/** `data` is base64. `image` shows as a picture in WhatsApp; everything else arrives as a file. */
export type WahaFile = { image: boolean; mimetype: string; filename: string; data: string }
// shortcut: per process, enough for one worker; use a DB clock for several workers
let lastSendAt = 0
const lastSendTo = new Map<string, number>()

/** A session's WAHA status ("WORKING", "SCAN_QR_CODE", "FAILED"…); "UNREACHABLE" when WAHA does not answer. Read only. */
export function createWahaStatusReader(baseUrl: string, apiKey: string, request = fetch) {
  return async (session: string): Promise<string> => {
    const response = await request(new URL(`/api/sessions/${encodeURIComponent(session)}`, baseUrl), {
      redirect: 'error', signal: AbortSignal.timeout(5_000),
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
    }).catch(() => null)
    if (!response?.ok) return 'UNREACHABLE'
    const body = await response.json().catch(() => null) as { status?: unknown } | null
    return typeof body?.status === 'string' && body.status.trim() ? body.status.trim().slice(0, 40) : 'UNREACHABLE'
  }
}

export function createWahaTextSender(baseUrl: string, apiKey: string, request = fetch, { allow, humanize = true, groups = false }: Options = {}) {
  const endpoint = new URL('/api/sendText', baseUrl)
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || !apiKey) {
    throw new Error('Invalid WAHA configuration')
  }

  return async (
    session: string, chatId: string, text: string, signal: AbortSignal,
    stillWanted: () => Promise<boolean> = async () => true,
    file?: WahaFile, // then `text` is its caption and may be empty
    waitedMs = 0, // how long the customer has already waited for this answer
  ): Promise<SendOutcome> => {
    if (!session.trim() || !(/^\d+@(c\.us|lid)$/.test(chatId) || (groups && /^\d+(-\d+)?@g\.us$/.test(chatId))) || !(text.trim() || file) || !wahaChatAllowed(chatId, allow)) {
      return { status: 'FAILED' }
    }

    let requested = false
    try {
      if (humanize) {
        // Instant, evenly spaced replies look automated; show typing and keep a gap between sends.
        // The slot is reserved before waiting so concurrent senders in this process queue up.
        // The time spent thinking up the answer counts as typing it (the customer saw "typing…" all along).
        const typingMs = Math.max(700, Math.min(1500 + text.length * 40, 8000) - waitedMs) + Math.random() * 800
        // 5-9 s between messages in one chat; another chat waits only 2-4 s after any send (owner, 14 December 2026).
        const startAt = Math.max(Date.now(), lastSendAt + 2000 + Math.random() * 2000,
          (lastSendTo.get(chatId) ?? 0) + 5000 + Math.random() * 4000)
        lastSendAt = startAt + typingMs
        lastSendTo.set(chatId, lastSendAt)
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
      const target = file ? new URL(file.image ? '/api/sendImage' : '/api/sendFile', baseUrl) : endpoint
      const content = file
        ? { file: { mimetype: file.mimetype, filename: file.filename, data: file.data }, caption: text.trim() || undefined }
        : { text, linkPreview: false }
      const response = await request(target, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session, chatId, ...content }),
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
