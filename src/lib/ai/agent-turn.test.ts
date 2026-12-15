import { describe, expect, it } from 'vitest'
import { checkReplyLanguage, planTurn, sessionSlot, type AgentContext } from './agent-turn'

const session = { id: 's1', startAt: '2099-01-03T05:00:00Z', endAt: '2099-01-03T07:00:00Z', class: 'Basic', minAge: 6, maxAge: 12, venue: 'Hall A', area: 'Penang' }
const context: AgentContext = {
  accountId: 'acc', today: '2026-12-09', phone: '+60123456789', memory: null,
  students: [{ id: 'st', name: 'Enrolled', age: 9, enrolled: true }],
  bookings: [{ id: 'b1', revision: 2, status: 'CONFIRMED', student: 'Ali', sessionId: 's0', startAt: '2099-01-01T05:00:00Z', class: 'Basic', venue: 'Hall A' }],
  draft: null, sessions: [session], pricing: [],
}
const out = (action: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  ({ reply: 'ok', intent: 'TRIAL', language: 'en', action, ...extra })
const booking = { type: 'PROPOSE_BOOKING', studentName: 'Ali', studentAge: 9, parentName: 'Siti', sessionId: 's1' }

it('formats Malaysia midnight, midday and the calendar year consistently across turns', () => {
  expect(sessionSlot('2026-12-31T16:00:00Z', '2027-01-01T12:30:00+08:00'))
    .toEqual({ weekday: 'Friday', date: '2027-01-01', time: '12am-12:30pm' })
  expect(sessionSlot('2026-12-31T15:30:00Z', '2026-12-31T16:00:00Z'))
    .toEqual({ weekday: 'Thursday', date: '2026-12-31', time: '11:30pm-12am' })
})

describe('planTurn', () => {
  it('renders the summary itself from validated fields', () => {
    const turn = planTurn(out(booking, { reply: 'model text', language: 'zh' }), context)
    expect(turn.draft).toMatchObject({ action: 'CREATE', ready: true, fields: { sessionId: 's1', contactPhone: '+60123456789' } })
    expect(turn.reply).toContain('回复「确认」')
    expect(turn.reply).toContain('Hall A')
    expect(turn.reply.startsWith('model text\n\n免费试课确认')).toBe(true)
  })

  it.each(['已经帮您预约好了', "You're all set!", 'Booked you in 😊', 'Saturday 9am it is', '这样可以吗？', 'Sudah ditempah ya', 'Just give it a confirm ya', '麻烦确认一下'])(
    'drops an opening line that could mislead: %s', reply => {
      expect(planTurn(out(booking, { reply, language: 'zh' }), context).reply.startsWith('免费试课确认')).toBe(true)
    })

  it('keeps collecting until required fields and a real session exist', () => {
    expect(planTurn(out({ ...booking, parentName: undefined }), context).draft?.ready).toBe(false)
    expect(planTurn(out({ ...booking, sessionId: 'invented' }), context).draft?.ready).toBe(false)
    expect(planTurn(out({ ...booking, studentAge: 30 }), context).draft?.ready).toBe(false)
  })

  it('rejects model-supplied authority and success claims', () => {
    expect(() => planTurn(out({ ...booking, confirmed: true }), context)).toThrow()
    expect(() => planTurn(out({ ...booking, customerId: 'x' }), context)).toThrow()
    expect(() => planTurn(out({ type: 'RUN_SQL' }), context)).toThrow()
    expect(() => planTurn(out({ type: '__proto__' }), context)).toThrow()
    expect(() => planTurn(out({ type: 'NONE' }, { reply: 'Your trial has been confirmed!' }), context)).toThrow()
    expect(() => planTurn(out({ type: 'NONE' }, { reply: '预约成功' }), context)).toThrow()
    expect(() => planTurn(out({ type: 'PROPOSE_CANCELLATION', bookingId: 'someone-else' }), context)).toThrow()
  })

  it('ignores success wording in model text the server replaces, rejects it where the text is sent', () => {
    const said = { reply: "Aiden's trial is booked for Thursday; confirm to cancel." }
    const cancel = planTurn(out({ type: 'PROPOSE_CANCELLATION', bookingId: 'b1' }, said), context)
    expect(cancel.draft?.action).toBe('CANCEL')
    expect(cancel.reply).not.toContain('is booked')
    expect(() => planTurn(out({ ...booking, parentName: undefined }, { reply: 'Your trial is booked.' }), context)).toThrow()
    expect(() => planTurn(out({ type: 'PROPOSE_RESCHEDULE', bookingId: 'b1', sessionId: 'invented' }, { reply: 'Your trial has been rescheduled.' }), context)).toThrow()
  })

  it('keeps the known phone when the model echoes a masked one', () => {
    const turn = planTurn(out({ ...booking, contactPhone: '+601****6789' }), context)
    expect(turn.draft).toMatchObject({ ready: true, fields: { contactPhone: '+60123456789' } })
  })

  it('hands enrolled students and explicit requests to a human', () => {
    expect(planTurn(out({ ...booking, studentId: 'st' }), context).handoff).toBe('EXISTING_STUDENT')
    expect(planTurn(out({ type: 'REQUEST_HANDOFF' }), context).handoff).toBe('AGENT_REQUEST')
    expect(planTurn(out({ type: 'NONE' }, { intent: 'EXISTING_STUDENT' }), context).handoff).toBe('EXISTING_STUDENT')
  })

  it('binds a cancellation to the current booking revision', () => {
    expect(planTurn(out({ type: 'PROPOSE_CANCELLATION', bookingId: 'b1' }), context).draft?.fields).toEqual({ bookingId: 'b1', revision: 2 })
  })
})

describe('checkReplyLanguage', () => {
  const turn = (reply: string) => ({ language: 'en' as const, interest: null, reply })
  it('rejects a reply with no Chinese to a Chinese message', () => {
    expect(() => checkReplyLanguage('老板，我孩子7岁想学羽毛球，一个月几多钱？', turn('Hai boss! Yuran RM100'))).toThrow('Reply language mismatch')
  })
  it('accepts a Chinese name inside an English message and handoffs without text', () => {
    expect(checkReplyLanguage('My daughter 陈雅琪 is 8', turn('Great, which area?')).reply).toBe('Great, which area?')
    expect(checkReplyLanguage('我要找负责人，你们太过分了', turn('')).reply).toBe('')
  })
})

describe('confirmed booking message', () => {
  const coached = { ...session, coach: { name: 'Coach Mei', phone: '+60100000003' } }
  const priced: AgentContext = { ...context, sessions: [coached], pricing: [
    { class: 'Basic', venue: null, amount: 30, currency: 'MYR', cycle: 'single class' },
    { class: 'Basic', venue: 'Hall A', amount: 140, currency: 'MYR', cycle: 'month (4 weeks)' },
    { class: 'Basic', venue: 'Hall A', amount: 80, currency: 'MYR', cycle: 'registration fee (one-time)' },
  ] }
  it('follows the owner template with coach, venue fees and what to bring', () => {
    const text = planTurn(out(booking), priced).draft!.successText
    expect(text).toContain('Your trial class is booked')
    expect(text).toContain('📞 Coach: Coach Mei (+60100000003)')
    expect(text).toContain('💰 Fee: RM140 / month (4 weeks)')
    expect(text).not.toContain('RM30')
    expect(text).toContain('📝 Registration fee: RM80')
    expect(text).toContain('Covered sports shoes')
    expect(planTurn(out(booking, { language: 'zh' }), priced).draft!.successText).toContain('📞 教练：Coach Mei')
  })
  it('translates the billing cycle in the Chinese and Malay messages', () => {
    const cycles = (cycle: string) => ({ ...priced, pricing: [{ class: 'Basic', venue: 'Hall A', amount: 160, currency: 'MYR', cycle }] })
    const fee = (cycle: string, language: string) => planTurn(out(booking, { language }), cycles(cycle)).draft!.successText
    expect(fee('month (4 weeks)', 'zh')).toContain('💰 收费：RM160 / 每月 (4周)')
    expect(fee('month, 2 classes/week', 'zh')).toContain('RM160 / 每月, 每周2堂')
    expect(fee('month (4 classes, RM160 each)', 'zh')).toContain('RM160 / 每月 (4堂课, 每堂RM160)')
    expect(fee('single class (2 hours)', 'ms')).toContain('💰 Yuran: RM160 / satu kelas (2 jam)')
    expect(fee('month, 1 class/week', 'ms')).toContain('RM160 / sebulan, 1 kelas/minggu')
    expect(fee('term', 'zh')).toContain('RM160 / term')
  })
  it('uses the template saved in settings, and the default when the saved one is broken', () => {
    const saved = { ...priced, confirmationTemplate: { en: 'Booked {student} with {coach} on {date}', zh: 'bad {nope}' } }
    expect(planTurn(out(booking), saved).draft!.successText).toBe(`Booked Ali with Coach Mei (+60100000003) on ${
      new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(session.startAt))}`)
    expect(planTurn(out(booking, { language: 'zh' }), saved).draft!.successText).toContain('试课已预约成功')
  })
  it('leaves out the coach and fees it does not have', () => {
    const text = planTurn(out(booking), context).draft!.successText
    expect(text).not.toContain('Coach')
    expect(text).not.toContain('💰')
  })
})

it('writes times as am/pm in every language and offers sessions by weekday', async () => {
  const { ampm, formatWhen, sessionSlot } = await import('./agent-turn')
  expect(ampm('2099-01-03T01:00:00Z')).toBe('9am')
  expect(ampm('2099-01-03T08:30:00Z')).toBe('4:30pm')
  expect(ampm('2099-01-03T04:00:00Z')).toBe('12pm')
  expect(ampm('2099-01-02T16:00:00Z')).toBe('12am')
  expect(sessionSlot('2099-01-03T01:00:00Z', '2099-01-03T03:00:00Z')).toEqual({ weekday: 'Saturday', date: '2099-01-03', time: '9am-11am' })
  for (const language of ['en', 'zh', 'ms'] as const) {
    const when = formatWhen('2099-01-03T08:00:00Z', language)
    expect(when).toMatch(/4pm$/)
    expect(when).not.toMatch(/上午|下午|PTG|PG/)
  }
})


it.each(['已经帮你订好了！', "You're booked in for tomorrow!", 'Kelas percubaan sudah ditempah.', 'RM 9876'])(
  'rejects unverified result or price %s', reply => {
    expect(() => planTurn(out({ type: 'NONE' }, { reply }), context)).toThrow()
  })

it('does not transfer age or session to a sibling or relabel an existing student', () => {
  const draft = planTurn(out(booking), context).draft!
  const second = planTurn(out({ type: 'PROPOSE_BOOKING', studentName: 'B' }),
    { ...context, draft: { ...draft, status: 'COLLECTING' } })
  expect(second.draft?.ready).toBe(false)
  expect(second.draft?.fields.sessionId).toBeUndefined()
  expect(second.draft?.fields.studentAge).toBeUndefined()
  expect(planTurn(out({ ...booking, studentId: 'a' }), { ...context,
    students: [{ id: 'a', name: 'B', age: 9, enrolled: false }] }).handoff).toBe('STUDENT_CHANGED')
})

it('checks quotes against the venue plan', () => {
  const plan = { class: 'Basic', currency: 'MYR', cycle: 'month', amount: 100 }
  const quote = (reply: string) => planTurn(out({ type: 'QUOTE', class: 'Basic', venue: 'Hall A' }, { reply }),
    { ...context, pricing: [{ ...plan, venue: null }, { ...plan, venue: 'Hall A', amount: 120 }] })
  expect(quote('Hall A is RM120 a month').reply).toBe('Hall A is RM120 a month')
  expect(() => quote('Hall A is RM100 a month')).toThrow()
})

it('checks the times of a plain reply against the sessions and what was said', () => {
  const plain = (reply: string, said = '') => () => planTurn(out({ type: 'NONE' }, { reply }), context, said)
  expect(plain('Hall A class is 1pm to 3pm')).not.toThrow()
  expect(plain('Hall A class starts at 4pm')).toThrow(/time no session has/)
  expect(plain('Sure, we will call you at 4pm', 'Please call me after 4pm')).not.toThrow()
  // Without `said` (older callers) the check is off.
  expect(() => planTurn(out({ type: 'NONE' }, { reply: 'Hall A class starts at 4pm' }), context)).not.toThrow()
})
