import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { buildConversationContext } from '@/lib/ai/context'
import { supabaseAdmin } from '@/lib/ai/admin-client'
import { getT } from '@/lib/i18n/translate'

const t = getT('Api')

const WAIT_MS = 45_000
const POLL_MS = 700

const fail = (error: string, status: number, code: string) => NextResponse.json({ error, code }, { status })

/**
 * POST /api/ai/draft  (agent+)
 * Body: { conversation_id }
 * Returns: { draft } — a suggested reply for the agent to edit + send.
 *
 * Read-only for the chat: it never sends anything, just hands text back to the composer.
 */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('agent')

    const userLimit = checkRateLimit(`ai-draft:${userId}`, RATE_LIMITS.aiDraft)
    if (!userLimit.success) return rateLimitResponse(userLimit)
    // Also cap the whole team's draws on the shared BYO provider key.
    const accountLimit = checkRateLimit(
      `ai-draft-acct:${accountId}`,
      RATE_LIMITS.aiDraftAccount,
    )
    if (!accountLimit.success) return rateLimitResponse(accountLimit)

    const body = await request.json().catch(() => null)
    const conversationId =
      body && typeof body.conversation_id === 'string' ? body.conversation_id : ''
    if (!conversationId) {
      return NextResponse.json(
        { error: t('ai.conversationIdRequired') },
        { status: 400 },
      )
    }

    // RLS scopes the SSR client to the caller's account, so a missing
    // row means "not yours / not found" either way.
    const { data: conversation, error: convErr } = await supabase
      .from('conversations')
      .select('id')
      .eq('id', conversationId)
      .maybeSingle()
    if (convErr) {
      console.error('[ai/draft] conversation lookup error:', convErr)
      return NextResponse.json({ error: t('common.failedToLoadConversation') }, { status: 500 })
    }
    if (!conversation) {
      return NextResponse.json({ error: t('common.conversationNotFound') }, { status: 404 })
    }

    const messages = await buildConversationContext(supabase, conversationId)
    // Nothing to draft from — a brand-new thread with no customer text
    // would otherwise produce a nonsensical reply-to-nothing.
    if (!messages.some((m) => m.role === 'user')) {
      return NextResponse.json({ error: t('ai.noMessages'), code: 'no_messages' }, { status: 400 })
    }

    // The worker writes the draft with the same model, rules and data as the automatic replies (migration 126).
    const db = supabaseAdmin()
    const queued = await db
      .from('ai_test_questions')
      .insert({ account_id: accountId, created_by: userId, question: 'Inbox draft', conversation_id: conversationId })
      .select('id')
      .single()
    if (queued.error || !queued.data) return fail('The AI could not write a draft. Try again.', 500, 'draft_failed')

    let answer: { status: string; reply: string | null; handoff: string | null } | null = null
    const deadline = Date.now() + WAIT_MS
    while (Date.now() < deadline && answer?.status !== 'DONE' && answer?.status !== 'FAILED') {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      const read = await db.from('ai_test_questions').select('status, reply, handoff').eq('id', queued.data.id).maybeSingle()
      answer = read.data
    }
    await db.from('ai_test_questions').delete().eq('id', queued.data.id)

    if (answer?.reply) return NextResponse.json({ draft: answer.reply })
    if (answer?.handoff) return fail(`The AI would pass this chat to a person (${answer.handoff}). Please write the reply yourself.`, 422, 'handoff')
    return answer?.status === 'FAILED'
      ? fail('The AI could not write a draft. Try again.', 502, 'draft_failed')
      : fail('The AI took too long. Check that the reply worker is running.', 504, 'draft_timeout')
  } catch (err) {
    return toErrorResponse(err)
  }
}
