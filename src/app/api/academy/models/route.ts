import { NextResponse } from 'next/server'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'

// OpenCode Go's public model list; it needs no key.
const GO_MODELS_URL = 'https://opencode.ai/inference/go/v1/models'

// shortcut: a fixed list, so a new OpenCode Go model appears in the picker only when added here. Each of
// these answered in the required form through Hermes and read a picture on 12 December 2026. Models that train
// on what is sent ("contributor", "free") stay out: chats carry parents' and children's details.
const REPLY_MODELS = [
  'claude-haiku-5-5', 'deepseek-v4.1-flash', 'gemini-4-argon', 'glm-5.3-flash', 'gpt-5.6-luna', 'gpt-6-luna',
  'grok-4.7', 'hy4-flash', 'kimi-k3', 'kimi-k3.1-pro', 'minimax-m3', 'minimax-m3.1-flash', 'minimax-m4',
  'qwen3.7-plus', 'qwen3.8-flash', 'qwen3.8-max', 'qwen4-max', 'step-5',
]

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
