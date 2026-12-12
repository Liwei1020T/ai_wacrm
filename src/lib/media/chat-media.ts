import type { SupabaseClient } from '@supabase/supabase-js'

export const CHAT_MEDIA_BUCKET = 'chat-media'

const PREFIX = '/api/whatsapp/chat-media/'
const LEGACY = '/storage/v1/object/public/chat-media/'
const OBJECT = /^account-[0-9a-f-]{36}\/(?:inbound\/)?[a-z0-9_-]+\.[a-z0-9]{1,16}$/i

export function chatMediaUrl(path: string): string {
  return PREFIX + path
}

export function chatMediaPath(value: string, accountId: string): string | null {
  let path: string
  if (value.startsWith(PREFIX)) {
    path = value.slice(PREFIX.length)
  } else {
    try {
      const pathname = new URL(value).pathname
      if (!pathname.startsWith(LEGACY)) return null
      path = pathname.slice(LEGACY.length)
    } catch {
      return null
    }
  }
  return OBJECT.test(path) && path.startsWith(`account-${accountId}/`) ? path : null
}

export function isChatMediaReference(value: string): boolean {
  if (value.startsWith(PREFIX)) return true
  try {
    return new URL(value).pathname.startsWith(LEGACY)
  } catch {
    return false
  }
}

export async function signedChatMediaUrl(
  storage: SupabaseClient['storage'], path: string,
): Promise<string | null> {
  const { data, error } = await storage.from(CHAT_MEDIA_BUCKET).createSignedUrl(path, 300)
  if (error || !data?.signedUrl) return null
  const signed = new URL(data.signedUrl)
  const publicBase = process.env.NEXT_PUBLIC_SUPABASE_URL
  return publicBase ? new URL(signed.pathname + signed.search, publicBase).href : signed.href
}
