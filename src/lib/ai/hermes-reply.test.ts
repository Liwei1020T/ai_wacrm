import { expect, it, vi } from 'vitest'
import { loadAgentModel } from './conversation-worker'
import { createHermesReply } from './hermes-reply'

const history = {
  messages: [
    { role: 'user' as const, content: 'Hello' },
    { role: 'assistant' as const, content: 'How can I help?' },
    { role: 'user' as const, content: 'Is there a trial?' },
  ],
  business: { today: '2026-12-09', phone: null, memory: null, students: [], bookings: [], draft: null, sessions: [], pricing: [], venues: [], knowledge: [] },
}

it('sends CRM history with a fresh isolated identifier for every turn', async () => {
  const request = vi.fn<typeof fetch>(async (_url, init) => {
    const headers = new Headers(init?.headers)
    const body = JSON.parse(String(init?.body))
    expect(body.stream).toBe(false)
    // The data, then the format reminder last. JSON.stringify never puts a blank line inside the data.
    const [data, reminder] = body.messages.at(-1).content.split('\n\n')
    expect(JSON.parse(data)).toEqual(history)
    expect(Object.keys(JSON.parse(data)).at(-1)).toBe('messages')
    expect(reminder).toContain('JSON object')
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

it("adds the owner's instructions after the fixed rules without overriding the model", async () => {
  const bodies: { messages: { content: string }[]; model?: string }[] = []
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)))
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }), {
      headers: { 'X-Hermes-Session-Id': (init?.headers as Record<string, string>)['X-Hermes-Session-Id'] },
    })
  })
  const generate = createHermesReply('http://hermes:8642', 'key', request as unknown as typeof fetch)
  const input = { messages: [], business: {} } as unknown as Parameters<typeof generate>[0]
  await generate(input, AbortSignal.timeout(1_000))
  await generate(input, AbortSignal.timeout(1_000), { provider: null, model: null, instructions: '称呼对方家长' })
  const [plain, own] = bodies.map(b => b.messages[0].content)
  expect(own.startsWith(plain)).toBe(true)
  expect(own).toContain('which always win')
  expect(own.endsWith('称呼对方家长')).toBe(true)
  expect(bodies[1]).not.toHaveProperty('model')
  // All five skills are in the prompt, without their front matter, and the output format comes after them.
  expect(plain.match(/^## artsport-/gm)).toHaveLength(5)
  expect(plain).toContain('Each student gets one free trial.')
  expect(plain).not.toContain('description:')
  expect(plain.indexOf('Return only JSON')).toBeGreaterThan(plain.indexOf('## artsport-human-handoff'))
})

it('loads instructions even when no model is chosen, and nothing when both are empty', async () => {
  const db = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) as never
  expect(await loadAgentModel(db({ agent_provider: null, agent_model: null, agent_instructions: ' 亲切一点 ' }), 'a'))
    .toEqual({ provider: null, model: null, instructions: '亲切一点' })
  expect(await loadAgentModel(db({ agent_provider: 'deepseek', agent_model: 'm', agent_instructions: null }), 'a'))
    .toEqual({ provider: 'deepseek', model: 'm' })
  expect(await loadAgentModel(db({ agent_provider: null, agent_model: null, agent_instructions: '  ' }), 'a')).toBeUndefined()
})

it('reports the tokens Hermes spent, even when the completion is then rejected', async () => {
  const request = vi.fn(async (_url: unknown, init?: RequestInit) => new Response(JSON.stringify({
    model: 'hermes-agent', usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }, choices: [{ finish_reason: 'length' }],
  }), { headers: { 'X-Hermes-Session-Id': (init?.headers as Record<string, string>)['X-Hermes-Session-Id'] } }))
  const generate = createHermesReply('http://hermes:8642', 'key', request as unknown as typeof fetch)
  const onUsage = vi.fn()
  await expect(generate({ messages: [], business: {} } as never, AbortSignal.timeout(1_000), undefined, onUsage)).rejects.toThrow()
  expect(onUsage).toHaveBeenCalledWith({ model: 'hermes-agent', promptTokens: 10, completionTokens: 2, totalTokens: 12 })
})

it('attaches the customer pictures as image parts, outside the JSON', async () => {
  const request = vi.fn<typeof fetch>(async (_url, init) => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '{"reply":"Yes"}' } }],
  }, { headers: { 'X-Hermes-Session-Id': new Headers(init?.headers).get('X-Hermes-Session-Id')! } }))
  await createHermesReply('http://hermes:8642', 'test-key', request)({ ...history, images: ['data:image/png;base64,AAAA'] }, new AbortController().signal)
  const [text, picture, last] = JSON.parse(String(request.mock.calls[0][1]?.body)).messages.at(-1).content
  expect(last).toEqual({ type: 'text', text: expect.stringContaining('JSON object') })
  expect(JSON.parse(text.text)).toEqual(history)
  expect(picture).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } })
})

it('reads a reply that a model wrapped in a code fence', async () => {
  const request = vi.fn<typeof fetch>(async (_url, init) => Response.json({
    choices: [{ finish_reason: 'stop', message: { content: '```json\n{"reply":"Hi"}\n```' } }],
  }, { headers: { 'X-Hermes-Session-Id': new Headers(init?.headers).get('X-Hermes-Session-Id')! } }))
  await expect(createHermesReply('http://hermes:8642', 'key', request)(history, new AbortController().signal)).resolves.toEqual({ reply: 'Hi' })
})

it('keeps the academy voice for greetings and all skills for business questions or custom instructions', async () => {
  const prompts: string[] = []
  const request: typeof fetch = async (_, init) => {
    prompts.push(JSON.parse(String(init?.body)).messages[0].content)
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] },
      { headers: { 'X-Hermes-Session-Id': new Headers(init?.headers).get('X-Hermes-Session-Id')! } })
  }
  const generate = createHermesReply('http://hermes:8642', 'key', request)
  for (const [content, instructions] of [['你好',''], ['Hi, what are the fees?', ''], ['Hello', 'Use a formal tone']]) {
    await generate({ ...history, messages: [{ role: 'user', content }] }, AbortSignal.timeout(1000),
      { provider: null, model: null, instructions })
  }
  expect(prompts[0]).toContain('Art Sport Badminton Academy')
  expect(prompts[0]).toContain('Bahasa Melayu')
  expect(prompts[1]).toContain('## artsport-trial-booking')
  expect(prompts[2]).toContain('Use a formal tone')
})
