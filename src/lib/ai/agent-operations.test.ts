import { describe, expect, it, vi } from 'vitest'
import { optionNumber, selectedOffer, checkReplyLanguage, planTurn, type AgentContext } from './agent-turn'
import { modelBusiness, runModel, scopeBusiness } from './conversation-worker'
import { DEFAULT_REPLY_MODEL, ModelHttpError, RejectedOutput } from './reply-model'

const slot = { id: 'one', class: 'Basic', minAge: 6, maxAge: 12, venue: 'Hall A', area: 'Area A',
  startAt: '2099-01-10T01:00:00Z', endAt: '2099-01-10T03:00:00Z' }
const base: AgentContext = { accountId: 'test', today: '2099-01-01', phone: '000000000', memory: null, students: [],
  bookings: [], draft: null, sessions: [slot, { ...slot, id: 'two', venue: 'Hall B', area: 'Area B' }],
  pricing: [{ class: 'Basic', amount: 120, currency: 'MYR', cycle: 'month', venue: 'Hall A' }] }
const booking = { type: 'PROPOSE_BOOKING', studentName: 'A', studentAge: 8, sessionId: 'one', parentName: 'Parent' }
const out = (action: object, language = 'en', reply = 'Hi') => ({ language, intent: 'TRIAL', reply, action })
const scoped = (content: string) => scopeBusiness(base, [{ role: 'user', content }])
const existing = { ...base, bookings: [{ id: 'b', status: 'CONFIRMED', revision: 1, student: 'A',
  sessionId: 'one', startAt: slot.startAt, class: slot.class, venue: slot.venue }] }

describe('agent business contract', () => {
  it.each(['Hi', 'hello', 'hai', '你好', '您好', '早安', 'Thanks', '谢谢', 'terima kasih', 'Hi!'])('greeting %s', q => {
    expect(scoped(q).sessions).toHaveLength(0)
    expect(scopeBusiness(existing, [{ role: 'user', content: q }])).toBe(existing)
  })
  it.each(['多少钱','我要改期','要取消','几多钱','怎么收费','还有位吗','哪里上课','几点','教练是谁','报名','地址','周六可以吗'])('short Chinese %s', q => {
    expect(() => checkReplyLanguage(q, planTurn(out({ type: 'NONE' }), base))).toThrow()
  })
  it.each(['Area A', 'Area B', 'Area A or Area B', 'near Area A', '除了Area B', 'selain Area A', 'Area A Hall B', 'other Area B', 'Area B附近', 'Area C'])('location %s', q => {
    const result = scoped(q)
    expect(result.sessions).toEqual(base.sessions)
    expect(result.pricing).toEqual(base.pricing)
  })
  for (const language of ['en','ms','zh']) {
    it.each(['Hall A', 'Hall B', 'Unknown', ''])('quote ' + language + ' %s', venue => {
      const ask = (reply = 'Basic at Hall A: RM120 a month') => planTurn(out({ type: 'QUOTE', class: 'Basic', venue }, language, reply), base)
      if (venue === 'Hall A') {
        expect(ask().reply).toContain('RM120')
        expect(() => ask('Basic at Hall A: RM150 a month')).toThrow()
        expect(() => ask('Basic at Hall A, see the fee list')).toThrow()
      }
      else if (venue === 'Hall B') expect(ask().handoff).toBe('MISSING_INFO')
      else expect(ask).toThrow()
    })
    it.each(['studentName','parentName','sessionId','studentAge'])('missing ' + language + ' %s', key => {
      expect(planTurn(out({ ...booking, [key]: undefined }, language), base).draft?.ready).toBe(false)
    })
    it.each(['CANCEL','MOVE','STARTED','INVALID'])('change ' + language + ' %s', kind => {
      const action = kind === 'MOVE' ? { type: 'PROPOSE_RESCHEDULE', sessionId: 'two', bookingId: 'b' }
        : { type: 'PROPOSE_CANCELLATION', bookingId: kind === 'INVALID' ? 'bad' : 'b' }
      const ask = () => planTurn(out(action, language), kind !== 'STARTED' ? existing :
        { ...existing, bookings: [{ ...existing.bookings[0], startAt: '2000-01-01' }] })
      if (kind === 'INVALID') expect(ask).toThrow()
      else if (kind === 'STARTED') expect(ask().handoff).toBe('CLASS_STARTED')
      else expect(ask().reply).toMatch(kind === 'MOVE' ? /确认改期|CONFIRM RESCHEDULE|SAHKAN PERUBAHAN/ : /确认取消|CONFIRM CANCELLATION|SAHKAN PEMBATALAN/)
    })
  }
  it.each([2,3,5,6,7,9,11,12,13,18])('age %i', studentAge => {
    expect(planTurn(out({ ...booking, studentAge }), base).draft?.ready).toBe(studentAge >= 6 && studentAge <= 12)
  })
  it.each(['B','C','丁','小明','弟弟','Kakak','Abang','Sister'])('new child %s', studentName => {
    const draft = { action: 'CREATE', status: 'COLLECTING', fields: booking }
    const next = planTurn(out({ type: 'PROPOSE_BOOKING', studentName }), { ...base, draft })
    expect(next.draft?.fields.studentAge).toBeUndefined()
    expect(next.draft?.fields.sessionId).toBeUndefined()
  })
  it.each(['COMPLAINT','REFUND','DISCOUNT','HUMAN_REQUEST','MISSING_INFO','other','',null])('handoff %s', reason => {
    expect(planTurn(out({ type: 'REQUEST_HANDOFF', reason }), base).handoff).toBe(reason && reason !== 'other' ? reason : 'AGENT_REQUEST')
  })
  it.each(['RM 200','MYR 100','已经订好了','预订成功','All set','Booked!','Sudah ditempah','Your trial is confirmed'])('unsupported claim %s', reply => {
    expect(() => planTurn(out({ type: 'NONE' }, 'en', reply), base)).toThrow()
  })
})

const modelDb = (settings: object | null, insert = vi.fn().mockResolvedValue({})) => {
  const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: settings }), insert }
  return { db: { from: () => query } as never, insert }
}
const run = (db: never, generate: ReturnType<typeof vi.fn>, check: (output: unknown) => unknown = output => output) =>
  runModel(db, generate as never, { messages: [], business: modelBusiness(base, []) }, 'test', null, 'test', new AbortController().signal, { start: Date.now() }, check)

it.each([401,403,429,500,503])('only moves eligible failures to the fallback model %i', async code => {
  const generate = vi.fn().mockRejectedValueOnce(new ModelHttpError(code)).mockResolvedValue('ok')
  const result = run(modelDb({ fallback_model: 'alternate' }).db, generate)
  if (code === 401 || code === 403) await expect(result).rejects.toBeInstanceOf(ModelHttpError)
  else await expect(result).resolves.toBe('ok')
  expect(generate).toHaveBeenCalledTimes(code < 429 ? 1 : 2)
})

it('does not request the implicit default a second time as its own fallback', async () => {
  const generate = vi.fn().mockRejectedValue(new ModelHttpError(429))
  await expect(run(modelDb({ fallback_model: DEFAULT_REPLY_MODEL }).db, generate)).rejects.toBeInstanceOf(ModelHttpError)
  expect(generate).toHaveBeenCalledTimes(1)
})

it.each(['AbortError', 'TimeoutError'])('never retries a cancelled turn (%s)', async name => {
  const abort = new AbortController()
  const { db, insert } = modelDb({ fallback_model: 'alternate' })
  const generate = vi.fn(async () => {
    abort.abort(new DOMException('cancelled', name))
    abort.signal.throwIfAborted()
  })
  await expect(runModel(db, generate, { messages: [], business: modelBusiness(base, []) }, 'a', 'chat', 'auto',
    abort.signal, { start: Date.now() }, value => value)).rejects.toMatchObject({ name })
  expect(generate).toHaveBeenCalledTimes(1)
  expect(insert).toHaveBeenCalledWith(expect.objectContaining({
    result: name === 'AbortError' ? 'interrupted' : 'timeout',
  }))
})

it('asks once more when the checks refuse an answer, then gives up with the reason recorded', async () => {
  const { db, insert } = modelDb(null)
  const refuse = () => { throw new Error('Reply states a price') }
  const generate = vi.fn().mockResolvedValue({})
  await expect(run(db, generate, refuse)).rejects.toBeInstanceOf(RejectedOutput)
  expect(generate).toHaveBeenCalledTimes(2)
  await vi.waitFor(() => expect(insert).toHaveBeenCalledTimes(2))
  expect(insert.mock.calls.map(([row]) => [row.result, row.policy])).toEqual([
    ['rejected: Reply states a price', 'v4'], ['rejected: Reply states a price', 'v4-retry']])
  const fixed = vi.fn().mockResolvedValueOnce({}).mockResolvedValueOnce({ ok: true })
  await expect(run(modelDb(null).db, fixed, output => { if (!(output as { ok?: boolean }).ok) throw new Error('bad'); return output }))
    .resolves.toEqual({ ok: true })
})

// Replies a live chat or the review showed being refused, and so retried five times before staff took over.
it.each(['每月4堂课，每堂2小时哦 😊', '一堂课2小时，小朋友会学基本步法', 'Have you booked a trial with us before?',
  'Kelas 1 jam setiap minggu, sesuai untuk pemula', 'Has your son been booked into a class before?',
  'Sorry, that class was cancelled due to hall closure.', 'The Saturday class was cancelled because of the public holiday.'])('allows the everyday reply %s', reply => {
  expect(planTurn(out({ type: 'NONE' }, 'en', reply), base).reply).toBe(reply)
})
it.each(['Your trial was cancelled due to the change.', 'Your class is cancelled.'])('still refuses a booking result %s', reply => {
  expect(() => planTurn(out({ type: 'NONE' }, 'en', reply), base)).toThrow(/claims a result/)
})
it.each(['每月140', '一堂课是40', 'Fee: 150', '离 Air Itam 最近的是 Bukit Jambul，车程大约 10 分钟',
  'It is about 15 minutes drive from you', 'Only 5 km away'])('still refuses the price or distance %s', reply => {
  expect(() => planTurn(out({ type: 'NONE' }, 'en', reply), base)).toThrow(/price|distance/)
})

it.each(['Your booking is not confirmed yet.', '请回复确认，当前还没有预约成功。'])('allows pending status %s', reply => {
  expect(planTurn(out({ type: 'NONE' }, 'en', reply), base).reply).toBe(reply)
})
it.each(['明天直接到球馆就行，名额已经给您留好了。','The monthly fee is 150.', 'Not booked yet. Actually it is confirmed.'])('rejects unverified %s', reply => {
  expect(() => planTurn(out({ type: 'NONE' }, 'en', reply), base)).toThrow()
})
const twoOffers = '1. Hall B 9am-11am\n2. Hall A 9am-11am\nWhich one?'
it.each(['2', '第二个', 'No. 2', 'yang kedua', 'second one'])('uses sent order for %s', word => {
  const offered = planTurn(out({ type: 'OPTIONS', sessions: ['s2','s1'] }, 'en', twoOffers), base)
  expect(selectedOffer(optionNumber(word), offered.offers!, base).draft?.fields.sessionId).toBe('one')
  expect(selectedOffer(optionNumber(word), offered.offers!, { ...base, sessions: [] }).draft).toBeUndefined()
})
it('lets the model word a session and its price, and checks both', () => {
  const action = { type: 'OPTIONS', sessions: ['s1'], fees: true }
  const ask = (reply: string, a: object = action) => planTurn(out(a, 'en', reply), base)
  expect(ask('Hall A has 9-11am 😊 It is RM120 a month. Bring water!').reply).toMatch(/Hall A.*RM120.*Bring water/)
  for (const wrong of ['Hall A 9-11am, fee: 150', 'Hall A 9-11am, RM150 a month', 'Hall A 10am-12pm, RM120 a month',
    'Hall B 9-11am, RM120 a month', 'Hall A 9-11am, ask me for the fee']) expect(() => ask(wrong)).toThrow()
  expect(() => ask('1. Hall A 9-11am\n2. Hall A 9-11am', { ...action, sessions: ['s2', 's2'] })).toThrow()
  expect(optionNumber('2, but change venue')).toBe(0)
})
it('keeps alternatives for both implicit and explicit comparisons', () => {
  const h = [{ role: 'user' as const, content: 'Area A' }]
  expect(scopeBusiness(base, [...h, { role: 'user', content: 'Saturday?' }]).sessions).toHaveLength(2)
  expect(scopeBusiness(base, [...h, { role: 'user', content: 'Area B?' }]).sessions).toHaveLength(2)
})

it('keeps Butterworth pricing when a Bukit Mertajam conversation switches to 北海', () => {
  const context = { ...base, sessions: [
    { ...slot, area: 'Bukit Mertajam' }, { ...slot, id: 'two', area: 'Butterworth', venue: 'Hall B' },
  ], pricing: [...base.pricing, { ...base.pricing[0], venue: 'Hall B', amount: 145 }] }
  const scope = scopeBusiness(context, [
    { role: 'user', content: 'Bukit Mertajam classes?' },
    { role: 'assistant', content: 'Which area would you like to compare?' },
    { role: 'user', content: '北海的 Basic 一个月多少钱？' },
  ])
  const quote = (reply: string) => planTurn(out({ type: 'QUOTE', venue: 'Hall B', class: 'Basic' }, 'zh', reply), { ...scope, accountId: 'test' })
  expect(quote('北海 Hall B 的 Basic 每月RM145').reply).toContain('RM145')
  expect(() => quote('北海 Hall B 的 Basic 每月RM120')).toThrow()
})

it('keeps a numbered offer when the family identifies the first student by ID', () => {
  const student = { id: 'child', name: 'Mei', age: 9, enrolled: false }
  const family = { ...base, students: [student] }
  const options = planTurn(out({ type: 'OPTIONS', sessions: ['s2', 's1'] }, 'en', twoOffers), family)
  const choice = selectedOffer(1, options.offers!, family)
  const draft = { action: 'CREATE', status: 'COLLECTING', fields: choice.draft!.fields }
  const identify = out({ type: 'PROPOSE_BOOKING', studentId: student.id, parentName: 'Parent' })
  expect(planTurn(identify, { ...family, draft }).draft).toMatchObject({
    ready: true, fields: { studentId: 'child', studentAge: 9, sessionId: 'two' },
  })
  const matchingAge = { ...draft, fields: { ...draft.fields, studentAge: 9 } }
  expect(planTurn(identify, { ...family, draft: matchingAge }).draft?.fields.sessionId).toBe('two')
  const conflictingAge = { ...draft, fields: { ...draft.fields, studentAge: 8 } }
  expect(planTurn(identify, { ...family, draft: conflictingAge })).toMatchObject({
    reply: 'Please choose a class time again for this student.',
    draft: { ready: false, fields: { studentAge: 9, sessionId: undefined } },
  })
  const sibling = { ...draft, fields: { ...draft.fields, studentId: 'other', studentName: 'Lin' } }
  expect(planTurn(identify, { ...family, draft: sibling }).draft?.fields.sessionId).toBeUndefined()
})

it.each(['en', 'ms'] as const)('accepts a Chinese name while collecting details in %s', language => {
  const context = { ...base, memory: { language, interest: null },
    draft: { action: 'CREATE', status: 'COLLECTING', fields: { sessionId: 'one' } } }
  const reply = language === 'ms' ? 'Berapa umur pelajar?' : 'How old is the student?'
  const turn = planTurn(out({ type: 'PROPOSE_BOOKING', studentName: '小明' }, language, reply), context)
  expect(checkReplyLanguage('小明', turn, context)).toBe(turn)
  expect(() => checkReplyLanguage('几岁', turn, context)).toThrow()
  expect(() => checkReplyLanguage('小明', turn, base)).toThrow()
  const question = planTurn(out({ type: 'PROPOSE_BOOKING', studentName: '价格' }, language, reply), context)
  expect(() => checkReplyLanguage('价格', question, context)).toThrow()
})
