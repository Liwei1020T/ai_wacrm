import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { decrypt } from '@/lib/whatsapp/encryption'
import { getPhoneNumberHealth } from '@/lib/whatsapp/meta-api'
import {
  parseMessagingLimit,
  parseQualityRating,
  type PhoneHealth,
} from '@/lib/whatsapp/phone-health'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { supabaseAdmin } from '@/lib/flows/admin-client'

const CACHE_HEADERS = { 'Cache-Control': 'private, max-age=300' }

function reply(body: PhoneHealth) {
  return NextResponse.json(body, { headers: CACHE_HEADERS })
}

const EMPTY: Omit<PhoneHealth, 'state'> = {
  displayPhoneNumber: null,
  quality: 'UNKNOWN',
  limit: null,
}

/** Status of the account's customer-facing WAHA session, the channel used when Meta is not set up. */
async function wahaHealth(accountId: string): Promise<PhoneHealth> {
  const { WAHA_API_URL, WAHA_API_KEY, ARTSPORT_ACCOUNT_ID } = process.env
  if (!WAHA_API_URL || !WAHA_API_KEY || ARTSPORT_ACCOUNT_ID !== accountId) return { state: 'disconnected', ...EMPTY }
  const { data } = await supabaseAdmin().rpc('list_waha_connections', { p_account_id: accountId })
  const row = (data as { session_name: string; enabled: boolean; purpose: string; phone: string | null }[] | null)
    ?.find((r) => r.enabled && r.purpose !== 'COACH_NOTIFICATION')
  if (!row) return { state: 'disconnected', ...EMPTY, provider: 'WAHA' }
  const response = await fetch(new URL(`/api/sessions/${encodeURIComponent(row.session_name)}`, WAHA_API_URL), {
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
    headers: { 'X-Api-Key': WAHA_API_KEY, Accept: 'application/json' },
  }).catch(() => null)
  if (!response?.ok) return { state: 'unavailable', ...EMPTY, provider: 'WAHA' }
  const { status } = (await response.json()) as { status?: string }
  return status === 'WORKING'
    ? { state: 'connected', ...EMPTY, displayPhoneNumber: row.phone, quality: 'GREEN', provider: 'WAHA' }
    : { state: 'disconnected', ...EMPTY, provider: 'WAHA' }
}

export async function GET() {
  try {
    const { supabase, accountId, userId } = await getCurrentAccount()

    const limit = checkRateLimit(`whatsapp-health:${userId}`, RATE_LIMITS.whatsappHealth)
    if (!limit.success) return rateLimitResponse(limit)

    const { data: config } = await supabase
      .from('whatsapp_config')
      .select('phone_number_id, access_token, status')
      .eq('account_id', accountId)
      .maybeSingle()

    if (!config || config.status !== 'connected' || !config.phone_number_id) {
      return reply(await wahaHealth(accountId))
    }

    try {
      const info = await getPhoneNumberHealth({
        phoneNumberId: config.phone_number_id,
        accessToken: decrypt(config.access_token),
      })
      return reply({
        state: 'connected',
        displayPhoneNumber: info.display_phone_number ?? null,
        quality: parseQualityRating(info.quality_rating),
        limit: parseMessagingLimit(info.whatsapp_business_manager_messaging_limit),
      })
    } catch (err) {
      console.error('[whatsapp/health] lookup failed:', err instanceof Error ? err.message : err)
      return reply({ state: 'unavailable', ...EMPTY })
    }
  } catch (err) {
    return toErrorResponse(err)
  }
}
