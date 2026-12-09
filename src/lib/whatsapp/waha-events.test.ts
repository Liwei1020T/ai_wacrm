import { expect, it } from 'vitest'
import { normalizeWahaEvent } from './waha-events'

const incoming = {
  session: 'default',
  event: 'message',
  payload: {
    id: 'false_123@lid_abc', from: '123@lid', fromMe: false,
    hasMedia: false, body: 'Hello', timestamp: 1_800_000_000,
  },
}

it('assigns the same provider identity to duplicate delivery event types', () => {
  const first = normalizeWahaEvent(incoming, 'default')
  expect(first).toEqual({
    session: 'default', kind: 'inbound', providerMessageId: 'false_123@lid_abc',
    chatId: '123@lid', text: 'Hello', timestamp: 1_800_000_000,
  })
  expect(normalizeWahaEvent({ ...incoming, event: 'message.any' }, 'default')).toEqual(first)
})

it.each([['api', 'API'], ['app', 'APP'], [undefined, 'UNKNOWN']])(
  'keeps outbound source %s out of inbound automation', (source, expected) => {
  const result = normalizeWahaEvent({
    ...incoming, event: 'message.any',
    payload: { ...incoming.payload, id: 'true_123@lid_abc', to: '123@lid', fromMe: true, source },
  }, 'default')
  expect(result).toMatchObject({ kind: 'outbound', source: expected })
})

it('maps a device acknowledgement to a correlated delivery update', () => {
  expect(normalizeWahaEvent({
    ...incoming, event: 'message.ack',
    payload: { id: 'true_123@lid_abc', to: '123@lid', fromMe: true, ack: 2 },
  }, 'default')).toMatchObject({ kind: 'delivery', providerMessageId: 'true_123@lid_abc', status: 'DELIVERED' })
})

it('ignores other sessions, groups, status broadcasts and non-text messages', () => {
  expect(normalizeWahaEvent(incoming, 'other-session')).toBeNull()
  for (const patch of [
    { id: 'false_123@g.us_abc', from: '123@g.us' },
    { id: 'false_status@broadcast_abc', from: 'status@broadcast' },
    { hasMedia: undefined }, { fromMe: undefined }, { body: '' },
  ]) {
    expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, ...patch } }, 'default')).toBeNull()
  }
})

it('keeps an attachment visible as a placeholder', () => {
  expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, hasMedia: true, body: '' } }, 'default'))
    .toMatchObject({ kind: 'inbound', text: '[Attachment - open WhatsApp to view]' })
})

it('keeps a location or contact card visible even without hasMedia', () => {
  for (const message of [{ locationMessage: {} }, { contactMessage: {} }, { pollCreationMessageV3: {} }]) {
    expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, hasMedia: undefined, body: '', _data: { message } } }, 'default'))
      .toMatchObject({ kind: 'inbound', text: '[Attachment - open WhatsApp to view]' })
  }
  expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, body: '', _data: { message: { protocolMessage: {} } } } }, 'default'))
    .toBeNull()
})
