// Coach notices outside the service window need an approved template (SPEC §11).
import type { SupabaseClient } from '@supabase/supabase-js'
import type { CoachNotice } from '../ai/coach-worker'
import type { SendOutcome } from '../ai/outbound-worker'
import { decrypt } from './encryption.ts'
import { META_API_BASE } from './meta-text.ts'

export async function sendMetaCoachNotice(
  db: SupabaseClient, notice: CoachNotice, signal: AbortSignal, request = fetch,
): Promise<SendOutcome> {
  const config = await db.from('whatsapp_config').select('access_token')
    .eq('account_id', notice.account_id).eq('phone_number_id', notice.meta_phone_number_id).maybeSingle()
  if (config.error || !config.data || !/^\d+$/.test(notice.meta_phone_number_id ?? '') || !notice.template_name || !notice.phone) {
    return { status: 'FAILED' }
  }
  let token: string
  try {
    token = decrypt(config.data.access_token)
  } catch {
    return { status: 'FAILED' }
  }
  try {
    const response = await request(`${META_API_BASE}/${notice.meta_phone_number_id}/messages`, {
      method: 'POST',
      signal,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: notice.phone.replace(/^\+/, ''),
        type: 'template',
        template: {
          name: notice.template_name,
          language: { code: notice.template_language },
          components: [{ type: 'body', parameters: notice.params.map(text => ({ type: 'text', text })) }],
        },
      }),
    })
    if ([400, 401, 403, 404, 422].includes(response.status)) return { status: 'FAILED' }
    if (!response.ok) return { status: 'UNKNOWN' }
    const id = (await response.json())?.messages?.[0]?.id
    return typeof id === 'string' && id ? { status: 'SENT', providerMessageId: id } : { status: 'UNKNOWN' }
  } catch {
    return { status: 'UNKNOWN' }
  }
}
