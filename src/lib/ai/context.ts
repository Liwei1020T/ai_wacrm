import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults.ts'
import { ATTACHMENT_NOTE, VOICE_MARK } from '../whatsapp/waha-events.ts'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_type: string
  content_text: string | null
}

const ATTACHMENT_TYPES = ['image', 'video', 'audio', 'document']
// The picture itself is attached to the turn that answers it (pending-media.ts).
const PICTURE_NOTE = '[Picture]'
const VOICE_NOTE = '[Voice message]'

/**
 * Fetch the last N text messages of a conversation and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. Non-text messages (media,
 * templates, interactive) are excluded — they carry no text to model.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
  // The WhatsApp worker must see that a customer sent something other than text (a note plus any
  // caption), so the model does not answer as if the message were not there.
  { includeAttachments = false }: { includeAttachments?: boolean } = {},
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_type, content_text')
    .eq('conversation_id', conversationId)
    // An unsent or failed draft is not a public reply or evidence of an agreement.
    .or('sender_type.eq.customer,status.in.(sent,delivered,read)')
    .in('content_type', includeAttachments ? ['text', ...ATTACHMENT_TYPES] : ['text'])
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .map((m) => ({
      sender: m.sender_type,
      text: m.content_type === 'text' || m.content_type === undefined
        ? m.content_text?.trim() ?? ''
        : m.sender_type !== 'customer' ? ''
          : m.content_type === 'audio' && m.content_text?.startsWith(VOICE_MARK) ? `${VOICE_NOTE} ${m.content_text.slice(VOICE_MARK.length)}`
            : `${m.content_type === 'image' ? PICTURE_NOTE : ATTACHMENT_NOTE} ${m.content_text ?? ''}`.trim(),
    }))
    .filter((m) => m.text)
    .map((m) => ({ role: m.sender === 'customer' ? 'user' : 'assistant', content: includeAttachments && m.sender === 'agent' ? '[Staff] ' + m.text : m.text }))
}
