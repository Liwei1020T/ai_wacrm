import { expect, it, vi } from 'vitest'
import { createHermesReply } from './hermes-reply'

const history = {
  messages: [
    { role: 'user' as const, content: 'Hello' },
    { role: 'assistant' as const, content: 'How can I help?' },
    { role: 'user' as const, content: 'Is there a trial?' },
  ],
  business: { today: '2026-12-09', phone: null, memory: null, students: [], bookings: [], draft: null, sessions: [], pricing: [], knowledge: [] },
}

it('sends CRM history with a fresh isolated identifier for every turn', async () => {
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const headers = new Headers(init?.headers)
    const body = JSON.parse(String(init?.body))
    expect(body.stream).toBe(false)
    expect(JSON.parse(body.messages.at(-1).content)).toEqual(history)
    expect(headers.has('X-Hermes-Session-Key')).toBe(false)
    expect(init?.redirect).toBe('error')
    return Response.json({
      choices: [{ finish_reason: 'stop', message: { content: '{"reply":"Which course?"}' } }],
    }, { headers: { 'X-Hermes-Session-Id': headers.get('X-Hermes-Session-Id')! } })
  })
  const generate = createHermesReply('http://hermes:8642', 'test-key', request)
  const signal = new AbortController().signal
  await expect(generate(history, signal)).resolves.toEqual({ reply: 'Which course?' })
  await expect(generate(history, signal)).resolves.toEqual({ reply: 'Which course?' })
  expect(request.mock.calls[0][0]).toEqual(new URL('http://hermes:8642/v1/chat/completions'))
  expect(request.mock.calls[0][1]?.signal).toBe(signal)
  const sessions = request.mock.calls.map(([, init]) => new Headers(init?.headers).get('X-Hermes-Session-Id'))
  expect(new Set(sessions).size).toBe(2)
})

it.each([
  { content: 'plain prose, not JSON' },
  { content: '{"reply":"Hi"}', tool_calls: [{}] },
])('rejects a completion that can do more than reply', async (message) => {
  const request: typeof fetch = async (_url, init) => Response.json({
    choices: [{ finish_reason: 'stop', message }],
  }, { headers: { 'X-Hermes-Session-Id': new Headers(init?.headers).get('X-Hermes-Session-Id')! } })
  await expect(createHermesReply('http://hermes:8642', 'test-key', request)(
    history, new AbortController().signal,
  )).rejects.toThrow()
})

it('rejects a response for a different transcript', async () => {
  const request: typeof fetch = async () => Response.json(
    { choices: [{ finish_reason: 'stop', message: { content: '{"reply":"Hi"}' } }] },
    { headers: { 'X-Hermes-Session-Id': 'unexpected-id' } },
  )
  await expect(createHermesReply('http://hermes:8642', 'test-key', request)(
    history, new AbortController().signal,
  )).rejects.toThrow('Unexpected Hermes session')
})

it('sends the admin-chosen provider and model, and none by default', async () => {
  const bodies: Record<string, unknown>[] = []
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)))
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"reply":"Hi"}' } }] },
      { headers: { 'X-Hermes-Session-Id': new Headers(init?.headers).get('X-Hermes-Session-Id')! } })
  })
  const generate = createHermesReply('http://hermes:8642', 'test-key', request)
  const signal = new AbortController().signal
  await generate(history, signal, { provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
  await generate(history, signal)
  expect(bodies[0]).toMatchObject({ provider: 'opencode-go', model: 'deepseek-v4.1-flash' })
  expect(bodies[1]).not.toHaveProperty('model')
  expect(bodies[1]).not.toHaveProperty('provider')
})
