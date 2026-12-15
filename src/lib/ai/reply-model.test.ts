import { expect, it, vi } from 'vitest'
import { loadAgentModel, runModel } from './conversation-worker'
import { createReplyModel, DEFAULT_REPLY_MODEL, ModelHttpError, OPENCODE_GO_CHAT_URL, RejectedOutput } from './reply-model'

const history = {
  messages: [
    { role: 'user' as const, content: 'Hello' },
    { role: 'assistant' as const, content: 'How can I help?' },
    { role: 'user' as const, content: 'Is there a trial?' },
  ],
  business: { today: '2026-12-09', phone: null, memory: null, students: [], bookings: [], draft: null, sessions: [], pricing: [], venues: [], knowledge: [] },
}
const reply = (content: unknown, extra: Record<string, unknown> = {}) => vi.fn<typeof fetch>(async () =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { content } }], ...extra }))
const body = (request: ReturnType<typeof reply>, call = 0) => JSON.parse(String(request.mock.calls[call][1]?.body))

it('sends the CRM history to OpenCode Go with a fresh session for every turn', async () => {
  const request = reply('{"reply":"Which course?"}')
  const generate = createReplyModel('test-key', undefined, request)
  const signal = new AbortController().signal
  await expect(generate(history, signal)).resolves.toEqual({ reply: 'Which course?' })
  await expect(generate(history, signal)).resolves.toEqual({ reply: 'Which course?' })
  expect(request.mock.calls[0][0]).toEqual(new URL(OPENCODE_GO_CHAT_URL))
  expect(request.mock.calls[0][1]?.signal).toBe(signal)
  expect(request.mock.calls[0][1]?.redirect).toBe('error')
  // The data, then the format reminder last. JSON.stringify never puts a blank line inside the data.
  const [data, reminder] = body(request).messages.at(-1).content.split('\n\n')
  expect(JSON.parse(data)).toEqual(history)
  expect(Object.keys(JSON.parse(data)).at(-1)).toBe('messages')
  expect(reminder).toContain('JSON object')
  expect(body(request)).toMatchObject({ stream: false })
  const sessions = request.mock.calls.map(([, init]) => new Headers(init?.headers).get('x-opencode-session'))
  expect(new Set(sessions).size).toBe(2)
  expect(body(request).max_tokens).toBeGreaterThan(1000)
})

it('keeps one chat on one provider session, named by a hash and never the CRM id', async () => {
  const request = reply('{"reply":"Which course?"}')
  const generate = createReplyModel('test-key', undefined, request)
  for (const chat of ['chat-a', 'chat-a', 'chat-b']) await generate(history, AbortSignal.timeout(1000), undefined, undefined, undefined, chat)
  const [a, again, b] = request.mock.calls.map(([, init]) => new Headers(init?.headers).get('x-opencode-session'))
  expect(again).toBe(a)
  expect(b).not.toBe(a)
  expect(a).toMatch(/^[0-9a-f]{32}$/)
  expect(JSON.stringify(request.mock.calls)).not.toContain('chat-a')
})

it('shows the model only the last digits of the WhatsApp number', async () => {
  const request = reply('{}')
  await createReplyModel('k', undefined, request)({ ...history, business: { ...history.business, phone: '+60 12-345 6789' } }, AbortSignal.timeout(1000))
  const data = JSON.parse(body(request).messages.at(-1).content.split('\n\n')[0])
  expect(data.business.phone).toBe('•••6789')
  expect(JSON.stringify(data)).not.toContain('12-345')
})

it.each([
  { content: 'plain prose, not JSON' },
  { content: '{"reply":"Hi"}', tool_calls: [{}] },
  { content: '{"reply":"Hi"}', function_call: { name: 'unexpected' } },
  { content: '{"reply":"Hi"}', tool_calls: {} },
])('refuses a completion that is not a plain JSON reply', async (message) => {
  const request: typeof fetch = async () => Response.json({ choices: [{ finish_reason: 'stop', message }] })
  await expect(createReplyModel('test-key', undefined, request)(history, new AbortController().signal)).rejects.toBeInstanceOf(RejectedOutput)
})

it('keeps numbers in the CRM, including in a draft and previous server summaries', async () => {
  const request = reply('{}')
  const business = {
    ...history.business, phone: '+60100001234',
    draft: { action: 'CREATE', status: 'COLLECTING', fields: { contactPhone: '+60100005678' } },
    staffHistory: [{ sent_time: '2099-01-02', words: 'Coach (+60100004321)' }],
  }
  const messages = [
    { role: 'assistant' as const, content: '联系电话: +60100005678\nCoach: A (+60100004321)\nTR-20990102-001' },
    { role: 'user' as const, content: 'Use a different phone +60100008765' },
  ]
  await createReplyModel('k', undefined, request)({ business, messages }, AbortSignal.timeout(1000))
  const json = body(request).messages[1].content.split('\n\n')[0]
  expect(json).not.toMatch(/6010000(1234|5678|4321)/)
  expect(JSON.parse(json).business.draft.fields.contactPhone).toBe('•••5678')
  expect(JSON.parse(json).messages[0].content).toContain('TR-20990102-001')
  expect(JSON.parse(json).messages[1]).toEqual(messages[1])
  expect(business.draft.fields.contactPhone).toBe('+60100005678')
  expect(messages[0].content).toContain('+60100005678')
})

it('refuses a broken 200 response without logging provider text', async () => {
  const request = async () => new Response('invalid envelope')
  await expect(createReplyModel('k', undefined, request)(history, AbortSignal.timeout(1000)))
    .rejects.toBeInstanceOf(RejectedOutput)
})

it.each(['Reply states a price', 'private error details'])('repairs a refusal without replaying unsafe text (%s)', async reason => {
  const request = reply('{"reply":"ok"}')
    .mockResolvedValueOnce(Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{"reply":"unsafe answer"}' } }] }))
  const insert = vi.fn().mockResolvedValue({})
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null }), insert }
  const db = { from: () => query } as never
  const check = vi.fn().mockImplementationOnce(() => { throw new Error(reason) }).mockReturnValueOnce('checked')
  const result = await runModel(db, createReplyModel('k', undefined, request), history, 'a', 'c', 'auto',
    AbortSignal.timeout(1000), { start: Date.now() }, check)
  expect(result).toBe('checked')
  expect(request).toHaveBeenCalledTimes(2)
  const retry = body(request, 1)
  // Same system message, data and provider session, so the retry is served from the cache; the hint comes last.
  expect(retry.messages[0]).toEqual(body(request).messages[0])
  const [first, second] = [body(request), retry].map(b => b.messages[1].content as string)
  expect(second.startsWith(first)).toBe(true)
  expect(second).toMatch(/Regenerate the answer/)
  if (reason === 'Reply states a price') expect(second.slice(first.length)).toMatch(/QUOTE/i)
  const sessions = request.mock.calls.map(([, init]) => new Headers(init?.headers).get('x-opencode-session'))
  expect(sessions[1]).toBe(sessions[0])
  expect(JSON.stringify(retry)).not.toMatch(/unsafe answer|private error details/)
  expect(JSON.stringify(insert.mock.calls)).not.toContain('private error details')
})

it('reports the HTTP status, so the worker can tell a busy provider from a bad key', async () => {
  const request: typeof fetch = async () => new Response('busy', { status: 429 })
  const error = await createReplyModel('k', undefined, request)(history, AbortSignal.timeout(1000)).catch((e: ModelHttpError) => e)
  expect(error).toBeInstanceOf(ModelHttpError)
  expect((error as ModelHttpError).status).toBe(429)
})

it('refuses an unusable configuration', () => {
  expect(() => createReplyModel('')).toThrow()
  expect(() => createReplyModel('k', 'ftp://example.test/v1')).toThrow()
  expect(() => createReplyModel('k', 'https://user:pw@example.test/v1')).toThrow()
})

it('sends the admin-chosen model, and the default otherwise', async () => {
  const request = reply('{"reply":"Hi"}')
  const generate = createReplyModel('test-key', undefined, request)
  await generate(history, AbortSignal.timeout(1000), { model: 'qwen3.8-flash' })
  await generate(history, AbortSignal.timeout(1000))
  expect(body(request, 0).model).toBe('qwen3.8-flash')
  expect(body(request, 1).model).toBe(DEFAULT_REPLY_MODEL)
  expect(body(request, 1)).not.toHaveProperty('provider')
})

it("adds the owner's instructions after the fixed rules, with the output format before them", async () => {
  const request = reply('{}')
  const generate = createReplyModel('key', undefined, request)
  const input = { messages: [], business: {} } as unknown as Parameters<typeof generate>[0]
  await generate(input, AbortSignal.timeout(1_000))
  await generate(input, AbortSignal.timeout(1_000), { model: null, instructions: '称呼对方家长' })
  const [plain, own] = [0, 1].map(call => body(request, call).messages[0].content as string)
  expect(own.startsWith(plain)).toBe(true)
  expect(own).toContain('which always win')
  expect(own.endsWith('称呼对方家长')).toBe(true)
  // One source of rules: no separate skill files, and nothing that contradicts "never put amounts in free text".
  expect(plain).not.toContain('## artsport-')
  expect(plain).not.toMatch(/Quote MYR amounts/)
  expect(plain).toContain('each student gets one free trial')
  expect(plain.trimEnd().endsWith('{"type": "PROPOSE_CANCELLATION", "bookingId"}}.')).toBe(true)
})

it('loads instructions even when no model is chosen, and nothing when both are empty', async () => {
  const db = (row: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row }) }) }) }) }) as never
  expect(await loadAgentModel(db({ agent_model: null, agent_instructions: ' 亲切一点 ' }), 'a'))
    .toEqual({ model: null, instructions: '亲切一点' })
  expect(await loadAgentModel(db({ agent_model: 'm', agent_instructions: null }), 'a')).toEqual({ model: 'm' })
  expect(await loadAgentModel(db({ agent_model: null, agent_instructions: '  ' }), 'a')).toBeUndefined()
})

it('reports the tokens and the real model, even when the completion is then refused', async () => {
  const request = vi.fn<typeof fetch>(async () => Response.json({
    model: 'deepseek-v4.1-flash', usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 }, choices: [{ finish_reason: 'length' }],
  }))
  const onUsage = vi.fn()
  await expect(createReplyModel('key', undefined, request)({ messages: [], business: {} } as never, AbortSignal.timeout(1_000), undefined, onUsage)).rejects.toThrow()
  expect(onUsage).toHaveBeenCalledWith({ model: 'deepseek-v4.1-flash', promptTokens: 10, completionTokens: 2, totalTokens: 12 })
})

it('reports the prompt tokens served from the provider cache', async () => {
  const request = reply('{"reply":"Hi"}', { usage: { prompt_tokens: 100, completion_tokens: 5, total_tokens: 105, prompt_tokens_details: { cached_tokens: 96 } } })
  const onUsage = vi.fn()
  await createReplyModel('key', undefined, request)(history, AbortSignal.timeout(1_000), undefined, onUsage)
  expect(onUsage).toHaveBeenCalledWith(expect.objectContaining({ promptTokens: 100, cachedTokens: 96 }))
})

it('attaches the customer pictures as image parts, outside the JSON', async () => {
  const request = reply('{"reply":"Yes"}')
  await createReplyModel('test-key', undefined, request)({ ...history, images: ['data:image/png;base64,AAAA'] }, new AbortController().signal)
  const [text, picture, last] = body(request).messages.at(-1).content
  expect(last).toEqual({ type: 'text', text: expect.stringContaining('JSON object') })
  expect(JSON.parse(text.text)).toEqual(history)
  expect(picture).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } })
})

it('reads a reply that a model wrapped in a code fence', async () => {
  await expect(createReplyModel('key', undefined, reply('```json\n{"reply":"Hi"}\n```'))(history, new AbortController().signal)).resolves.toEqual({ reply: 'Hi' })
})

it('keeps the academy voice for greetings and the full rules for business questions or custom instructions', async () => {
  const request = reply('{}')
  const generate = createReplyModel('key', undefined, request)
  for (const [content, instructions] of [['你好', ''], ['Hi, what are the fees?', ''], ['Hello', 'Use a formal tone']]) {
    await generate({ ...history, messages: [{ role: 'user', content }] }, AbortSignal.timeout(1000), { model: null, instructions })
  }
  const prompts = [0, 1, 2].map(call => body(request, call).messages[0].content as string)
  expect(prompts[0]).toContain('Art Sport Badminton Academy')
  expect(prompts[0]).toContain('Bahasa Melayu')
  expect(prompts[1]).toContain('the server checks every time, date, venue and amount')
  expect(prompts[2]).toContain('Use a formal tone')
})
