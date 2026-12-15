// ============================================================
// Tunables shared by the reply worker and the knowledge base.
// ============================================================

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_CONTEXT_MESSAGE_LIMIT = 40
export const DEFAULT_REPLY_MODEL = 'deepseek-v4.1-flash'

/** Only an isolated greeting can skip the catalogue and other business rules. */
export function isSimpleGreeting(messages: { role: string; content: string }[], business: {
  draft?: unknown; bookings?: unknown[]; students?: unknown[]
}, media: boolean) {
  return !media && !business.draft && !business.bookings?.length && !business.students?.length &&
    messages.length === 1 && messages[0].role === 'user' &&
    /^(hi|hello|hai|你好|您好|早安|thanks|谢谢|terima kasih)[!！。. ]*$/i.test(messages[0].content.trim())
}

/** Per-call provider timeout. Override with `AI_REQUEST_TIMEOUT_MS`. */
export function aiRequestTimeoutMs(): number {
  const raw = Number(process.env.AI_REQUEST_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_REQUEST_TIMEOUT_MS
}

/** How many recent text messages to feed the model. Override with
 *  `AI_CONTEXT_MESSAGE_LIMIT`. */
export function aiContextMessageLimit(): number {
  const raw = Number(process.env.AI_CONTEXT_MESSAGE_LIMIT)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_CONTEXT_MESSAGE_LIMIT
}
