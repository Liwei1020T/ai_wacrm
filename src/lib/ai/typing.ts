// Shows a WhatsApp customer "typing…" while the AI works out its answer (owner decision, 12 December 2026).
// Best effort: a failure here never delays or fails a reply. Runs under node --experimental-strip-types.

import type { SupabaseClient } from '@supabase/supabase-js'
import { wahaChatAllowed } from '../whatsapp/waha-guard.ts'

/** Starts "typing…" for a conversation; what it returns ends it. When a reply is staged nothing is sent to stop it: the sender picks the reply up within about a second and starts "typing" again itself. */
export type ShowTyping = (conversationId: string) => Promise<(replyStaged: boolean) => void>

const nothing = () => {}

export function createTypingIndicator(db: SupabaseClient, baseUrl: string, apiKey: string, request = fetch, allow?: string): ShowTyping {
  return async conversationId => {
    try {
      const { data } = await db.rpc('waha_typing_target', { p_conversation_id: conversationId }).maybeSingle()
      const target = data as { waha_session: string; waha_chat_id: string } | null
      // The same rule as sending: personal chats and groups never get a sign of life from the AI.
      if (!target || !/^\d+@(c\.us|lid)$/.test(target.waha_chat_id) || !wahaChatAllowed(target.waha_chat_id, allow)) return nothing
      const ping = (path: string) => request(new URL(path, baseUrl), {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5_000),
        headers: { 'X-Api-Key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ session: target.waha_session, chatId: target.waha_chat_id }),
      }).catch(() => null)
      void ping('/api/startTyping')
      // WhatsApp lets "typing" lapse after a few seconds, so it is renewed.
      const timer = setInterval(() => void ping('/api/startTyping'), 7_000)
      return replyStaged => {
        clearInterval(timer)
        if (!replyStaged) void ping('/api/stopTyping')
      }
    } catch {
      return nothing
    }
  }
}
