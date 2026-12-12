import type { SupabaseClient } from '@supabase/supabase-js'

// Records who is looking after a chat, so the Inbox can show it. Pass the
// caller's own client: the "assigned to you" notification is skipped only when
// auth.uid() is the assignee. Best effort: a failure must not stop a reply.

/** A staff member who replies or takes over gets the chat, unless it already has someone. */
export async function claimIfUnassigned(db: SupabaseClient, conversationId: string, userId: string) {
  const { error } = await db.from('conversations').update({ assigned_agent_id: userId })
    .eq('id', conversationId).is('assigned_agent_id', null)
  if (error) console.error('[handler] could not claim conversation', error.code)
}

/** Giving a chat back to the AI releases only the caller's own name. */
export async function releaseOwn(db: SupabaseClient, conversationId: string, userId: string) {
  const { error } = await db.from('conversations').update({ assigned_agent_id: null })
    .eq('id', conversationId).eq('assigned_agent_id', userId)
  if (error) console.error('[handler] could not release conversation', error.code)
}
