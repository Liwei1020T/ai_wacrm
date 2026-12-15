import type { SupabaseClient } from '@supabase/supabase-js'
import { CHAT_MEDIA_BUCKET, chatMediaPath } from '../media/chat-media.ts'
import { ATTACHMENT_NOTE, VOICE_MARK } from '../whatsapp/waha-events.ts'

// The model looks at pictures and reads transcribed voice messages (voice.ts); video, files and voice
// that could not be written down go to a person (owner, 11 and 12 December 2026).
const UNREADABLE = new Set(['video', 'document'])
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const MAX_IMAGES = 3 // shortcut: only the newest three; raise if parents often send more at once
// All together. Hermes refused requests over 10 MB, and 5.9 MB already took 27 s of the 45 s model timeout.
const MAX_TOTAL_BYTES = 4_000_000
// One turn answers the unanswered messages sent close together, not a voice note from last week.
const BATCH_MS = 2 * 60_000

type Row = { id: string; sender_type: string; content_type: string; content_text: string | null; media_url: string | null; created_at: string }

/** The customer's unanswered messages that this turn is for, newest first. */
export async function pendingBatch(db: SupabaseClient, conversationId: string): Promise<Row[]> {
  const { data, error } = await db.from('messages')
    .select('id, sender_type, content_type, content_text, media_url, created_at')
    .eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(20)
  if (error) throw error
  const rows = (data ?? []) as Row[]
  const since = Date.parse(rows[0]?.created_at ?? '') - BATCH_MS
  const batch: Row[] = []
  for (const row of rows) {
    if (row.sender_type !== 'customer' || Date.parse(row.created_at) < since) break
    batch.push(row)
  }
  return batch
}

/** Pictures (data URLs) the model should see for this turn, or null when a person has to answer. */
export async function pendingPictures(db: SupabaseClient, accountId: string, conversationId: string): Promise<string[] | null> {
  const batch = await pendingBatch(db, conversationId)
  // ATTACHMENT_NOTE marks what never reached storage: a failed copy, a location, a contact card.
  if (batch.some(row => UNREADABLE.has(row.content_type) || row.content_text?.startsWith(ATTACHMENT_NOTE)
    || (row.content_type === 'audio' && !row.content_text?.startsWith(VOICE_MARK))
    || (row.content_type === 'image' && !row.media_url))) return null

  const pictures: string[] = []
  let bytes = 0
  for (const row of batch.filter(r => r.content_type === 'image').slice(0, MAX_IMAGES).reverse()) {
    const path = chatMediaPath(row.media_url!, accountId)
    if (!path) return null
    const file = await db.storage.from(CHAT_MEDIA_BUCKET).download(path)
    // Thrown, so the turn is retried like any other temporary failure.
    if (file.error) throw new Error('Could not read a customer picture')
    const type = file.data.type.split(';')[0]
    bytes += file.data.size
    if (!IMAGE_TYPES.has(type) || bytes > MAX_TOTAL_BYTES) return null
    pictures.push(`data:${type};base64,${Buffer.from(await file.data.arrayBuffer()).toString('base64')}`)
  }
  return pictures
}
