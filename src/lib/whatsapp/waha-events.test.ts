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

it('keeps the text and time of a message sent from the phone, and only those', () => {
  const sent = (patch: object) => normalizeWahaEvent({
    ...incoming, event: 'message.any',
    payload: { ...incoming.payload, id: 'true_123@lid_abc', to: '123@lid', fromMe: true, source: 'app', ...patch },
  }, 'default')
  expect(sent({})).toEqual({
    session: 'default', kind: 'outbound', providerMessageId: 'true_123@lid_abc', chatId: '123@lid',
    source: 'APP', text: 'Hello', timestamp: 1_800_000_000,
  })
  expect(sent({ hasMedia: true, body: 'menu' })).toMatchObject({ text: '[Attachment - open WhatsApp to view] menu' })
  // No usable time or text: still an outbound event (it takes the chat over) but nothing to save.
  expect(sent({ timestamp: undefined })).not.toHaveProperty('text')
  expect(sent({ body: '' })).not.toHaveProperty('text')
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

it('carries the sender name, a visible phone and the media reference', () => {
  const event = normalizeWahaEvent({
    ...incoming,
    payload: {
      ...incoming.payload, hasMedia: true, body: 'court photo',
      media: { url: 'http://localhost:3000/api/files/default/abc.jpeg', mimetype: 'image/jpeg', filename: null },
      _data: { pushName: '  Mei Ling ', key: { remoteJidAlt: '60123456789@s.whatsapp.net' } },
    },
  }, 'default')
  expect(event).toMatchObject({
    kind: 'inbound', pushName: 'Mei Ling', phone: '60123456789', caption: 'court photo',
    media: { url: 'http://localhost:3000/api/files/default/abc.jpeg', mimetype: 'image/jpeg' },
  })
  // A phone-number chat gives its own digits; nothing is invented when WhatsApp hides the number.
  expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, id: 'false_60111222333@c.us_x', from: '60111222333@c.us' } }, 'default'))
    .toMatchObject({ phone: '60111222333' })
  expect(normalizeWahaEvent(incoming, 'default')).not.toHaveProperty('phone')
  expect(normalizeWahaEvent({ ...incoming, payload: { ...incoming.payload, _data: { key: { remoteJidAlt: 'abc@lid' } } } }, 'default'))
    .not.toHaveProperty('phone')
})
