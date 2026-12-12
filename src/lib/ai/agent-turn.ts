// Validates one model proposal and renders every business-critical sentence
// on the server (SPEC §6.5, §8.3). Runs under node --experimental-strip-types.

import { DEFAULT_TEMPLATES, renderTemplate, templateError } from './confirmation-template.ts'

export type Language = 'en' | 'zh' | 'ms'
export interface AgentContext {
  accountId: string
  today: string
  phone: string | null
  memory: { language: Language | null; interest: string | null } | null
  students: { id: string; name: string; age: number; enrolled: boolean }[]
  bookings: { id: string; revision: number; status: string; student: string; sessionId: string; startAt: string; class: string; venue: string }[]
  draft: { action: string; status: string; fields: Record<string, unknown> } | null
  sessions: { id: string; startAt: string; endAt: string; class: string; minAge: number | null; maxAge: number | null; venue: string; area: string; address?: string | null; maps?: string | null
    coach?: { name: string; phone: string | null } | null }[]
  pricing: { class: string; venue: string | null; amount: number; currency: string; cycle: string }[]
  confirmationTemplate?: Partial<Record<Language, string>> | null
}

export interface Turn {
  reply: string
  language: Language
  interest: string | null
  handoff?: string
  draft?: { action: 'CREATE' | 'RESCHEDULE' | 'CANCEL'; ready: boolean; fields: Record<string, unknown>; successText: string }
}

const INTENTS = ['ENQUIRY', 'TRIAL', 'RESCHEDULE', 'CANCEL', 'EXISTING_STUDENT', 'HANDOFF', 'UNKNOWN']
const ACTION_KEYS: Record<string, string[]> = {
  NONE: [],
  REQUEST_HANDOFF: ['reason'],
  PROPOSE_BOOKING: ['studentName', 'studentAge', 'parentName', 'contactPhone', 'sessionId', 'studentId', 'level', 'notes'],
  PROPOSE_RESCHEDULE: ['bookingId', 'sessionId'],
  PROPOSE_CANCELLATION: ['bookingId'],
}
// The model may never announce a result; only a committed transaction does.
const CLAIMS_SUCCESS = /(booking|trial|class) (is|has been) (now )?(confirmed|booked|cancell?ed|rescheduled)|successfully (booked|cancell?ed|rescheduled)|预约(已)?成功|已(经)?(为您|帮您)?(预约|取消|改期)(成功|好)|tempahan (anda )?(telah )?(berjaya|disahkan|dibatalkan)/i

// A line that could be read as "it is done" may not sit above a summary that still needs a yes, and one
// asking for the yes would repeat the summary's own last line.
const SOUNDS_DONE = /\b(booked|confirmed|reserved|cancell?ed|rescheduled|all set|done)\b|已(经)?.{0,8}(预约|报名|取消|改)|(预约|订|报名|取消|改)(好|了|成功)|(dah|sudah|telah) (di)?(book|tempah|batal|tukar|sah)|berjaya|confirm|确认|sahkan/i

type Session = AgentContext['sessions'][number]
// shortcut: billing_cycle is admin free text; only these common words are translated and anything
// else stays as typed. Upgrade to per-language cycle names in pricing_plans if admins need others.
const CYCLE_WORDS: Record<'zh' | 'ms', [RegExp, string][]> = {
  zh: [[/RM\s?(\d+(?:\.\d+)?) each/gi, '每堂RM$1'], [/(\d+) class(?:es)?\s*\/\s*week/gi, '每周$1堂'], [/(\d+) weeks?/gi, '$1周'],
    [/(\d+) class(?:es)?/gi, '$1堂课'], [/(\d+) hours?/gi, '$1小时'], [/single class/gi, '单堂'], [/month/gi, '每月']],
  ms: [[/RM\s?(\d+(?:\.\d+)?) each/gi, 'RM$1 sekelas'], [/(\d+) class(?:es)?\s*\/\s*week/gi, '$1 kelas/minggu'], [/(\d+) weeks?/gi, '$1 minggu'],
    [/(\d+) class(?:es)?/gi, '$1 kelas'], [/(\d+) hours?/gi, '$1 jam'], [/single class/gi, 'satu kelas'], [/month/gi, 'sebulan']],
}
const cycleName = (language: Language, cycle: string) =>
  language === 'en' ? cycle : CYCLE_WORDS[language].reduce((text, [pattern, word]) => text.replace(pattern, word), cycle)

function bookedMessage(language: Language, fields: Record<string, unknown>, s: Session, context: AgentContext): string {
  const saved = context.confirmationTemplate?.[language]
  const template = saved && !templateError(saved) ? saved : DEFAULT_TEMPLATES[language]
  const locale = { en: 'en-GB', zh: 'zh-CN', ms: 'ms-MY' }[language]
  const tz = { timeZone: 'Asia/Kuala_Lumpur' }
  // Venue-specific plans win over the class-wide ones.
  const own = context.pricing.filter(p => p.class === s.class && p.venue === s.venue)
  const plans = own.length ? own : context.pricing.filter(p => p.class === s.class && !p.venue)
  const money = (p: { amount: number; currency: string }) => `${p.currency === 'MYR' ? 'RM' : p.currency + ' '}${p.amount}`
  const reg = plans.find(p => p.cycle.startsWith('registration'))
  const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))
  return renderTemplate(template, {
    student: str(fields.studentName), age: str(fields.studentAge), parent: str(fields.parentName),
    date: new Intl.DateTimeFormat(locale, { ...tz, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(s.startAt)),
    time: `${ampm(s.startAt)} – ${ampm(s.endAt)}`, venue: s.venue, address: str(s.address), maps: str(s.maps), area: s.area, class: s.class,
    coach: s.coach ? (s.coach.phone ? `${s.coach.name} (${s.coach.phone})` : s.coach.name) : '',
    fee: plans.filter(p => !p.cycle.startsWith('registration')).map(p => `${money(p)} / ${cycleName(language, p.cycle)}`).join('; '),
    registration_fee: reg ? money(reg) : '',
  })
}

const TEXT = {
  en: {
    confirm: 'Have a quick check, and reply CONFIRM if it all looks right 😊',
    book: 'Free trial summary', move: 'Reschedule summary', cancel: 'Cancellation summary',
    student: 'Student', age: 'Age', parent: 'Parent/guardian', phone: 'Contact', cls: 'Class', venue: 'Venue', when: 'Date and time', coach: 'Coach',
    moved: 'Your trial has been rescheduled.', cancelled: 'Your trial has been cancelled.',
    ageRange: 'That class does not cover this age. Which other class would you like?',
  },
  zh: {
    confirm: '麻烦看一下资料对不对，没问题回复「确认」就可以啦 😊',
    book: '免费试课确认', move: '改期确认', cancel: '取消确认',
    student: '学生', age: '年龄', parent: '家长', phone: '联系电话', cls: '班别', venue: '场馆', when: '日期时间', coach: '教练',
    moved: '您的试课已改期。', cancelled: '您的试课已取消。',
    ageRange: '这个班别不适合该年龄，请问想考虑其他班别吗？',
  },
  ms: {
    confirm: 'Tolong semak ya, kalau semua betul balas SAHKAN 😊',
    book: 'Ringkasan kelas percubaan percuma', move: 'Ringkasan tukar jadual', cancel: 'Ringkasan pembatalan',
    student: 'Pelajar', age: 'Umur', parent: 'Ibu bapa/penjaga', phone: 'Telefon', cls: 'Kelas', venue: 'Tempat', when: 'Tarikh dan masa', coach: 'Jurulatih',
    moved: 'Kelas percubaan anda telah ditukar jadual.', cancelled: 'Kelas percubaan anda telah dibatalkan.',
    ageRange: 'Kelas ini tidak sesuai untuk umur tersebut. Kelas lain yang mana anda mahu?',
  },
}

/** Clock time in Malaysia as `9am` or `4:30pm`, in every language (the owner wants am/pm, not 上午/下午). */
export function ampm(iso: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(iso))
  const hour = Number(parts.find(p => p.type === 'hour')!.value)
  const minute = parts.find(p => p.type === 'minute')!.value
  return `${hour % 12 || 12}${minute === '00' ? '' : `:${minute}`}${hour < 12 ? 'am' : 'pm'}`
}

/** How the model sees a session: weekday and am/pm time to offer, the date only for after a weekday is chosen. */
export function sessionSlot(startAt: string, endAt: string) {
  const day = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur', ...options }).format(new Date(startAt))
  return { weekday: day({ weekday: 'long' }), date: day({ year: 'numeric', month: '2-digit', day: '2-digit' }), time: `${ampm(startAt)}-${ampm(endAt)}` }
}

export function formatWhen(iso: string, language: Language): string {
  const date = new Intl.DateTimeFormat({ en: 'en-GB', zh: 'zh-CN', ms: 'ms-MY' }[language], {
    timeZone: 'Asia/Kuala_Lumpur', weekday: 'long', day: 'numeric', month: 'short', year: 'numeric',
  }).format(new Date(iso))
  return `${date} ${ampm(iso)}`
}

function text(value: unknown, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > max || /[\r\n]/.test(value)) throw new Error('Invalid proposal field')
  return value.trim() || undefined
}

// The model sometimes answers a Chinese message in Malay or English; a thrown turn is retried.
// Six Han characters keeps a Chinese name inside an English message from tripping it.
export function checkReplyLanguage(customerText: string, turn: Turn): Turn {
  const han = (value: string) => (value.match(/\p{Script=Han}/gu) ?? []).length
  if (turn.reply && han(customerText) >= 6 && han(turn.reply) === 0) throw new Error('Reply language mismatch')
  return turn
}

export function planTurn(raw: unknown, context: AgentContext): Turn {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid model output')
  const output = raw as Record<string, unknown>
  if (Object.keys(output).some(k => !['reply', 'intent', 'language', 'interest', 'action'].includes(k))) {
    throw new Error('Unexpected model field')
  }
  const reply = typeof output.reply === 'string' ? output.reply.trim() : ''
  const action = (output.action ?? { type: 'NONE' }) as Record<string, unknown>
  const type = String(action.type)
  const allowed = Object.hasOwn(ACTION_KEYS, type) ? ACTION_KEYS[type] : null
  if (!INTENTS.includes(String(output.intent)) || !allowed
    || Object.keys(action).some(k => k !== 'type' && !allowed.includes(k))) {
    throw new Error('Proposal outside the allowlist')
  }
  const language: Language = output.language === 'zh' || output.language === 'ms' ? output.language : 'en'
  const base = { language, interest: text(output.interest, 200) ?? null }
  const t = TEXT[language]

  if (type === 'REQUEST_HANDOFF' || output.intent === 'HANDOFF' || output.intent === 'EXISTING_STUDENT') {
    const handoff = output.intent === 'EXISTING_STUDENT' ? 'EXISTING_STUDENT' : 'AGENT_REQUEST'
    return { ...base, reply: '', handoff }
  }
  if (!reply || Array.from(reply).length > 4096) throw new Error('Invalid reply text')
  // Only text that reaches the customer may not claim success; full proposals send the server's summary.
  const own = () => { if (CLAIMS_SUCCESS.test(reply)) throw new Error('Invalid reply text'); return reply }
  if (type === 'NONE') return { ...base, reply: own() }
  // The model's own friendly line may open a summary; every fact in the summary is rendered here.
  const lead = reply.length <= 120 && !/[\d\n?？]/.test(reply) && !SOUNDS_DONE.test(reply) && !CLAIMS_SUCCESS.test(reply) ? [reply, ''] : []

  // The model names a session by its short ref (see modelBusiness); real ids are still accepted.
  const ref = /^s([1-9]\d*)$/.exec(String(action.sessionId))
  if (ref && !context.sessions.some(s => s.id === action.sessionId)) {
    action.sessionId = context.sessions[Number(ref[1]) - 1]?.id ?? action.sessionId
  }
  const session = context.sessions.find(s => s.id === action.sessionId)
  const line = (label: string, value: unknown) => `${label}: ${value}`
  const sessionLines = (s: AgentContext['sessions'][number]) =>
    [line(t.cls, s.class), line(t.venue, s.venue), line(t.when, formatWhen(s.startAt, language))]

  if (type === 'PROPOSE_BOOKING') {
    const previous = context.draft?.action === 'CREATE' ? context.draft.fields : {}
    const student = action.studentId ? context.students.find(s => s.id === action.studentId) : undefined
    if (action.studentId && !student) throw new Error('Unknown student')
    if (student?.enrolled) return { ...base, reply: '', handoff: 'EXISTING_STUDENT' }
    const age = action.studentAge ?? student?.age ?? previous.studentAge
    if (age !== undefined && !(Number.isInteger(age) && (age as number) >= 2 && (age as number) <= 99)) {
      throw new Error('Invalid age')
    }
    // Hermes masks numbers it shows the model, so a malformed number falls back to the one we know.
    const valid = (value: unknown) => {
      const p = value?.toString().replace(/[\s-]/g, '')
      return p && /^\+?[0-9]{8,15}$/.test(p) ? p : undefined
    }
    const phone = valid(text(action.contactPhone, 20)) ?? valid(previous.contactPhone) ?? valid(context.phone)
    const fields = {
      studentId: student?.id,
      studentName: text(action.studentName, 80) ?? student?.name ?? previous.studentName,
      studentAge: age,
      parentName: text(action.parentName, 80) ?? previous.parentName,
      contactPhone: phone,
      sessionId: session?.id ?? (action.sessionId ? undefined : previous.sessionId),
      level: text(action.level, 80) ?? previous.level,
      notes: text(action.notes, 300) ?? previous.notes,
    }
    const chosen = context.sessions.find(s => s.id === fields.sessionId)
    if (chosen && typeof age === 'number'
      && ((chosen.minAge && age < chosen.minAge) || (chosen.maxAge && age > chosen.maxAge))) {
      return { ...base, reply: t.ageRange, draft: { action: 'CREATE', ready: false, fields: { ...fields, sessionId: undefined }, successText: '' } }
    }
    const ready = Boolean(chosen && fields.studentName && fields.studentAge && fields.contactPhone
      && (fields.parentName || (age as number) >= 18))
    if (!ready) return { ...base, reply: own(), draft: { action: 'CREATE', ready, fields, successText: '' } }
    const details = sessionLines(chosen!)
    return {
      ...base,
      reply: [...lead, t.book, line(t.student, fields.studentName), line(t.age, age),
        ...(fields.parentName ? [line(t.parent, fields.parentName)] : []),
        line(t.phone, fields.contactPhone), ...details, '', t.confirm].join('\n'),
      draft: { action: 'CREATE', ready, fields, successText: bookedMessage(language, fields, chosen!, context) },
    }
  }

  const booking = context.bookings.find(b => b.id === action.bookingId && b.status === 'CONFIRMED')
  if (!booking) throw new Error('Unknown booking')
  if (Date.parse(booking.startAt) <= Date.now()) return { ...base, reply: '', handoff: 'CLASS_STARTED' }
  const current = [line(t.student, booking.student), line(t.cls, booking.class), line(t.venue, booking.venue),
    line(t.when, formatWhen(booking.startAt, language))]
  if (type === 'PROPOSE_CANCELLATION') {
    return {
      ...base,
      reply: [...lead, t.cancel, ...current, '', t.confirm].join('\n'),
      draft: { action: 'CANCEL', ready: true, fields: { bookingId: booking.id, revision: booking.revision }, successText: t.cancelled },
    }
  }
  if (!session || session.id === booking.sessionId) return { ...base, reply: own() }
  const details = [line(t.student, booking.student), ...sessionLines(session)]
  return {
    ...base,
    reply: [...lead, t.move, ...details, '', t.confirm].join('\n'),
    draft: { action: 'RESCHEDULE', ready: true, fields: { bookingId: booking.id, revision: booking.revision, sessionId: session.id },
      successText: [t.moved, ...details, ...(session.maps ? [session.maps] : []), ...(session.coach ? [line(t.coach, session.coach.phone ? `${session.coach.name} (${session.coach.phone})` : session.coach.name)] : [])].join('\n') },
  }
}
