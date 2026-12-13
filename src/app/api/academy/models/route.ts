import { REPLY_MODELS } from '@/lib/academy/reply-models'
import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

// OpenCode Go's public model list; it needs no key.
const GO_MODELS_URL = 'https://opencode.ai/inference/go/v1/models'

export async function GET() {
  try {
    await getCurrentAccount()
    const response = await fetch(GO_MODELS_URL, { signal: AbortSignal.timeout(8_000) }).catch(() => null)
    const body = response?.ok ? await response.json().catch(() => null) : null
    const ids: unknown[] = Array.isArray(body?.data) ? body.data.map((m: { id?: unknown }) => m.id) : []
    // A model the provider has retired is dropped; if its list is unreachable, the whole list is offered.
    return NextResponse.json({ models: ids.length ? REPLY_MODELS.filter(id => ids.includes(id)) : REPLY_MODELS })
  } catch (error) {
    return toErrorResponse(error)
  }
}
