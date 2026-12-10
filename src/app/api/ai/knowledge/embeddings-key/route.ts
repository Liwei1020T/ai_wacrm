import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { loadEmbeddingsKey } from '@/lib/ai/config'
import { embedTexts } from '@/lib/ai/embeddings'
import { encrypt } from '@/lib/whatsapp/encryption'

/** GET — whether semantic knowledge search is on (admin+). Never returns the key. */
export async function GET() {
  try {
    const { supabase, accountId } = await requireRole('admin')
    const { key, corrupt } = await loadEmbeddingsKey(supabase, accountId)
    return NextResponse.json({ configured: Boolean(key), corrupt })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** PUT { key: string | null } (admin+) — check the key against the embeddings endpoint with one tiny embedding, then store it encrypted. */
export async function PUT(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-key:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const key = body?.key === null ? null : typeof body?.key === 'string' ? body.key.trim() : undefined
    if (key === undefined || key === '') return NextResponse.json({ error: 'Enter a key, or null to remove it' }, { status: 400 })
    if (key) {
      try {
        await embedTexts(key, ['test'])
      } catch {
        return NextResponse.json({ error: 'The embeddings service rejected this key' }, { status: 400 })
      }
    }
    const { error } = await supabase.rpc('set_account_embeddings_key', { p_account_id: accountId, p_encrypted_key: key && encrypt(key) })
    if (error) return NextResponse.json({ error: 'Could not save the key' }, { status: 500 })
    return NextResponse.json({ configured: Boolean(key) })
  } catch (err) {
    return toErrorResponse(err)
  }
}
