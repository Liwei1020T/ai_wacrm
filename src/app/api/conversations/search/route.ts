import { NextResponse } from 'next/server'
import { databaseError } from '@/lib/academy/http'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { phoneSearchTerms } from '@/lib/contacts/search-filter'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'
import { isUuid } from '@/lib/api/v1/pagination'
import { INBOX_FILTERS, type InboxFilter } from '@/lib/inbox/inbox-filters'
import { CONVERSATION_SELECT, normalizeConversations } from '@/lib/inbox/conversations'

export async function POST(request: Request) {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()
    const limit = checkRateLimit(`inbox-phone-search:${userId}`, { limit: 120, windowMs: 60_000 })
    if (!limit.success) return rateLimitResponse(limit)
    const body = await request.json().catch(() => null)
    const terms = typeof body?.phone === 'string' && body.phone.length <= 64 ? phoneSearchTerms(body.phone) : []
    const filter = body?.filter ?? 'all'
    const tagIds = body?.tagIds ?? []
    const company = body?.company ?? null
    if (!terms.length || !INBOX_FILTERS.includes(filter as InboxFilter)
      || !Array.isArray(tagIds) || !tagIds.every(tag => typeof tag === 'string' && isUuid(tag))
      || (company !== null && typeof company !== 'string')) {
      return NextResponse.json({ error: 'Invalid phone search' }, { status: 400 })
    }

    const matches = await supabaseAdmin().rpc('find_conversations_by_phone', {
      p_account_id: accountId, p_terms: terms,
      // The SQL function predates "staff"; the inbox narrows these results itself.
      p_filter: filter === 'staff' || filter === 'needs_staff' ? 'all' : filter, p_tag_ids: tagIds, p_company: company,
    })
    if (matches.error) return databaseError(matches.error)
    const found = (matches.data ?? []) as { conversation_id: string; matched_phone: string }[]
    const phones = new Map(found.slice(0, 100).map(row => [row.conversation_id, row.matched_phone]))
    if (!phones.size) return NextResponse.json({ conversations: [], phones: {}, more: false })
    const rows = await supabase.from('conversations').select(CONVERSATION_SELECT)
      .eq('account_id', accountId).in('id', [...phones.keys()])
      .order('last_message_at', { ascending: false, nullsFirst: false }).order('id')
    if (rows.error) return databaseError(rows.error)
    return NextResponse.json({ conversations: normalizeConversations(rows.data), phones: Object.fromEntries(rows.data.map(row => [row.id, phones.get(row.id)])), more: found.length > 100 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
