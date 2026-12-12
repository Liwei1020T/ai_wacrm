import { NextResponse } from 'next/server'
import { isUuid } from '@/lib/api/v1/pagination'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'

/**
 * Which channel a reply to this chat goes out on, decided the same way
 * as the send path: a WAHA mapping wins. The inbox needs it because
 * Meta's 24-hour window and templates do not apply to WAHA chats.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, accountId } = await requireRole('viewer')
    const { id } = await params
    if (!isUuid(id)) return NextResponse.json({ error: 'Invalid conversation id' }, { status: 400 })

    const { data: conversation } = await supabase
      .from('conversations')
      .select('contact_id')
      .eq('id', id)
      .eq('account_id', accountId)
      .maybeSingle()
    if (!conversation) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 })

    const { data, error } = await supabaseAdmin().rpc('get_waha_target', {
      p_account_id: accountId, p_contact_id: conversation.contact_id,
    })
    if (error) return NextResponse.json({ error: 'Could not resolve the WhatsApp route' }, { status: 503 })

    return NextResponse.json({ waha: Array.isArray(data) && data.length > 0 })
  } catch (error) {
    return toErrorResponse(error)
  }
}
