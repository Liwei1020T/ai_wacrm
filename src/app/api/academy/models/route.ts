import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

// OpenCode Go's public model list, for the reply-model picker. No key needed; entitlement is checked on use.
const GO_MODELS_URL = 'https://opencode.ai/inference/go/v1/models'

export async function GET() {
  try {
    await getCurrentAccount()
    const response = await fetch(GO_MODELS_URL, { signal: AbortSignal.timeout(8_000) }).catch(() => null)
    const body = response?.ok ? await response.json().catch(() => null) : null
    const ids: string[] = Array.isArray(body?.data) ? body.data.map((m: { id?: unknown }) => m.id).filter((id: unknown): id is string => typeof id === 'string') : []
    // Embedding and decision models cannot write replies.
    return NextResponse.json({ models: ids.filter(id => !/embedding|decision/.test(id)).sort() })
  } catch (error) {
    return toErrorResponse(error)
  }
}
