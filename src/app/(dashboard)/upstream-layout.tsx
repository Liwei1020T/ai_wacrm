import { notFound } from 'next/navigation'
import { connection } from 'next/server'
import { upstreamSendersEnabled } from '@/lib/upstream-senders'

// Upstream Pipelines, Broadcasts, Automations and Flows are hidden unless enabled (SPEC §1.2).
export default async function UpstreamLayout({ children }: { children: React.ReactNode }) {
  await connection() // read the flag per request, not at build time
  if (!upstreamSendersEnabled()) notFound()
  return children
}
