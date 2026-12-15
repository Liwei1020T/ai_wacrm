import { NextResponse } from 'next/server'
import { getCurrentAccount, requireRole, toErrorResponse } from '@/lib/auth/account'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'

// Each test question costs one real model call; the worker answers it (migration 099).
const DAILY_LIMIT = 100

/** GET /api/ai/knowledge/test — the account's latest test questions (any member). */
export async function GET() {
  try {
    const { supabase, accountId } = await getCurrentAccount()
    const { data, error } = await supabase
      .from('ai_test_questions')
      .select('id, question, status, reply, handoff, sources, created_at, simulate_booking')
      .eq('account_id', accountId)
      .is('conversation_id', null) // Inbox drafts share the queue (migration 126)
      .is('check_run', null) // Bulk checks have their own history and must not displace manual tests.
      .order('created_at', { ascending: false })
      .limit(10)
    if (error) return NextResponse.json({ error: 'Could not load test questions' }, { status: 500 })
    return NextResponse.json({ questions: data ?? [] })
  } catch (err) {
    return toErrorResponse(err)
  }
}

/** POST /api/ai/knowledge/test { question } (admin+) — queue a question for the real agent. */
export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await requireRole('admin')
    const limit = checkRateLimit(`ai-kb-test:${userId}`, RATE_LIMITS.adminAction)
    if (!limit.success) return rateLimitResponse(limit)

    const body = await request.json().catch(() => null)
    const question = typeof body?.question === 'string' ? body.question.trim() : ''
    if (!question || question.length > 500) {
      return NextResponse.json({ error: 'Enter a question of up to 500 characters' }, { status: 400 })
    }
    let simulate = body.simulate === true
    let history: unknown[] = []
    if (body.previousId) {
      const previous = await supabase.from('ai_test_questions').select('question,reply,test_history,simulate_booking')
        .eq('account_id', accountId).eq('id', body.previousId).eq('status', 'DONE').is('conversation_id', null).is('check_run', null).maybeSingle()
      const row = previous.data
      if (!row?.reply) return NextResponse.json({ error: 'Choose an answered test question' }, { status: 400 })
      simulate = row.simulate_booking
      history = [...(row.test_history ?? []), { role: 'user', content: row.question }, { role: 'assistant', content: row.reply }].slice(-10)
    }
    const since = new Date(Date.now() - 24 * 3600_000).toISOString()
    const { count, error: countError } = await supabase
      .from('ai_test_questions')
      .select('id', { count: 'exact', head: true })
      .eq('account_id', accountId)
      .is('conversation_id', null)
      .gte('created_at', since)
    if (countError) return NextResponse.json({ error: 'Could not queue the question' }, { status: 500 })
    if ((count ?? 0) >= DAILY_LIMIT) {
      return NextResponse.json({ error: `Test limit reached (${DAILY_LIMIT} per day)` }, { status: 429 })
    }
    const { data, error } = await supabase
      .from('ai_test_questions')
      .insert({ account_id: accountId, created_by: userId, question, simulate_booking: simulate, test_history: history })
      .select('id')
      .single()
    if (error || !data) return NextResponse.json({ error: 'Could not queue the question' }, { status: 500 })
    return NextResponse.json({ id: data.id })
  } catch (err) {
    return toErrorResponse(err)
  }
}
