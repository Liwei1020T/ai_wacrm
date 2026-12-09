import { afterEach, expect, it, vi } from 'vitest'
import { engineSendText as automationSend } from './automations/meta-send'
import { engineSendText as flowSend, engineSendMedia, engineSendInteractiveButtons } from './flows/meta-send'
import { dispatchInboundToAiReply } from './ai/auto-reply'
import { deliverBroadcast } from './whatsapp/broadcast-core'
import { UPSTREAM_SENDERS_OFF } from './upstream-senders'

const admin = vi.hoisted(() => vi.fn())
vi.mock('./ai/admin-client', () => ({ supabaseAdmin: admin }))

afterEach(() => vi.unstubAllEnvs())

it('keeps every automated upstream sender off by default', async () => {
  vi.stubEnv('ARTSPORT_UPSTREAM_SENDERS', '')
  const args = {} as never
  for (const send of [automationSend, flowSend, engineSendMedia, engineSendInteractiveButtons]) {
    await expect(send(args)).rejects.toThrow(UPSTREAM_SENDERS_OFF)
  }
  await expect(deliverBroadcast(args, args)).rejects.toThrow(UPSTREAM_SENDERS_OFF)
  await dispatchInboundToAiReply(args)
  expect(admin).not.toHaveBeenCalled()
})
