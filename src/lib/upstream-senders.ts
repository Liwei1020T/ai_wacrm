/**
 * Upstream Broadcasts, Automations, Flows and the built-in AI auto-reply send
 * to Meta directly, bypassing AI/HUMAN ownership and the reply outbox, so they
 * are off unless explicitly enabled (SPEC §1.2).
 */
export const upstreamSendersEnabled = () => process.env.ARTSPORT_UPSTREAM_SENDERS === 'true'

export const UPSTREAM_SENDERS_OFF = 'Broadcasts, automations and flows cannot send messages in this installation'

export function assertUpstreamSendersEnabled() {
  if (!upstreamSendersEnabled()) throw new Error(UPSTREAM_SENDERS_OFF)
}
