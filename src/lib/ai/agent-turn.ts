// Validates one model proposal: the model words offers and quotes, the server checks every time, date, venue
// and amount in them, and renders every summary (SPEC §6.5, §8.3). Runs under node --experimental-strip-types.

import { DEFAULT_TEMPLATES, renderTemplate, templateError } from './confirmation-template.ts'
import { checkAmounts, checkOffers, checkStatedTimes, checkVenuePrices, checkVenues, readAmounts, statesFacts, type Plan } from './reply-facts.ts'

export type Language = 'en' | 'zh' | 'ms'
export interface AgentContext {
  accountId: string
  familyHistory?: import('./reception.ts').Evidence[] | null
  staffHistory?: { sent_time: string; words: string | null }[] | null
  today: string
  phone: string | null
  memory: { language: Language | null; interest: string | null } | null
  students: { id: string; name: string; age: number; enrolled: boolean; preferredArea?: string | null; preferredTime?: string | null; preferenceUpdated?: string | null }[]
  bookings: { id: string; revision: number; status: string; student: string; endAt?: string; sessionId: string; startAt: string; class: string; venue: string }[]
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
  offers?: Offer[]
  quoted?: { class: string; venue: string }
  handoff?: string
  staffBrief?: string
  draft?: { action: 'CREATE' | 'RESCHEDULE' | 'CANCEL'; ready: boolean; fields: Record<string, unknown>; successText: string }
}

const INTENTS = ['ENQUIRY', 'TRIAL', 'RESCHEDULE', 'CANCEL', 'EXISTING_STUDENT', 'HANDOFF', 'UNKNOWN']
const ACTION_KEYS: Record<string, string[]> = {
  NONE: [],
  STATUS: [],
  OPTIONS: ['sessions', 'fees'],
  QUOTE: ['class', 'venue'],
  REQUEST_HANDOFF: ['reason', 'brief'],
  PROPOSE_BOOKING: ['studentName', 'studentAge', 'parentName', 'contactPhone', 'sessionId', 'studentId', 'level', 'notes'],
  PROPOSE_RESCHEDULE: ['bookingId', 'sessionId'],
  PROPOSE_CANCELLATION: ['bookingId'],
}
// The model may never announce a result; only a committed transaction does.
const CLAIMS_SUCCESS = /已.{0,8}(留位|登记|排好)|预订成功|搞定了|reserved for you|dah book|\b(booked|reserved|cancelled|canceled|rescheduled|all set|confirmed)\b|已.{0,10}(安排|订|約|预订|改期|取消|报名|预约)|订好了|安排好了|预约好了|(?:sudah|telah|dah) (?:di)?(?:tempah|tukar|batal|sah)|(booking|trial|class) (is|has been) (now )?(confirmed|booked|cancell?ed|rescheduled)|successfully (booked|cancell?ed|rescheduled)|预约(已)?成功|已(经)?(为您|帮您)?(预约|取消|改期)(成功|好)|tempahan (anda )?(telah )?(berjaya|disahkan|dibatalkan)/i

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

function plansFor(context: AgentContext, cls: string, venue: string) {
  // Venue-specific plans win over the class-wide ones.
  const own = context.pricing.filter(p => p.class === cls && p.venue === venue)
  return own.length ? own : context.pricing.filter(p => p.class === cls && !p.venue)
}
const money = (p: { amount: number; currency: string }) => `${p.currency === 'MYR' ? 'RM' : p.currency + ' '}${p.amount}`

function bookedMessage(language: Language, fields: Record<string, unknown>, s: Session, context: AgentContext): string {
  const saved = context.confirmationTemplate?.[language]
  const template = saved && !templateError(saved) ? saved : DEFAULT_TEMPLATES[language]
  const locale = { en: 'en-GB', zh: 'zh-CN', ms: 'ms-MY' }[language]
  const tz = { timeZone: 'Asia/Kuala_Lumpur' }
  const plans = plansFor(context, s.class, s.venue)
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

// A single turn can contain 1,800 sessions. Share ICU formatters, never customer or timetable data.
const timeZone = 'Asia/Kuala_Lumpur'
const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: 'numeric', minute: '2-digit', hourCycle: 'h23' })
const slotDay = new Intl.DateTimeFormat('en-CA', { timeZone, weekday: 'long' })
const slotDate = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' })

/** Clock time in Malaysia as `9am` or `4:30pm`, in every language (the owner wants am/pm, not 上午/下午). */
export function ampm(iso: string): string {
  const parts = clock.formatToParts(new Date(iso))
  const hour = Number(parts.find(p => p.type === 'hour')!.value)
  const minute = parts.find(p => p.type === 'minute')!.value
  return `${hour % 12 || 12}${minute === '00' ? '' : `:${minute}`}${hour < 12 ? 'am' : 'pm'}`
}

/** How the model sees a session: weekday and am/pm time to offer, the date only for after a weekday is chosen. */
export function sessionSlot(startAt: string, endAt: string) {
  const start = new Date(startAt)
  return { weekday: slotDay.format(start), date: slotDate.format(start), time: `${ampm(startAt)}-${ampm(endAt)}` }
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

// Accept a bare name only when the proposal actually fills a missing name in the
// existing conversation language. A short question must still trigger the language check.
function suppliedName(text: string, turn: Turn, context?: Pick<AgentContext, 'memory' | 'draft'>) {
  const prior = context?.draft
  const next = turn.draft
  if (prior?.action !== 'CREATE' || prior.status !== 'COLLECTING' || next?.action !== 'CREATE' ||
    context?.memory?.language !== turn.language || turn.language === 'zh') return false
  const name = text.trim()
  if (!/^\p{Script=Han}{2,5}$/u.test(name) || /多少|几岁|价格|收费|学费|费用|怎么|哪里|几点|可以吗|试课|取消|改期/.test(name)) return false
  return ['studentName', 'parentName'].some(field => !prior.fields[field] && next.fields[field] === name)
}

export function checkReplyLanguage(customerText: string, turn: Turn, context?: Pick<AgentContext, 'memory' | 'draft'>): Turn {
  const han = (value: string) => (value.match(/\p{Script=Han}/gu) ?? []).length
  if (turn.reply && (han(customerText) >= 6 || (han(customerText) >= 2 && !/[a-z]/i.test(customerText))) && han(turn.reply) === 0
    && !suppliedName(customerText, turn, context)) throw new Error('Reply language mismatch')
  return turn
}

// An amount in free text. 每月/一堂课 followed by a count of classes, hours or weeks ("每月4堂课") is not a price.
const PRICE = /(?:RM|MYR|\$)\s*\d|\d\s*(?:令吉|马币|ringgit|MYR|RM)|(?:fees?|price|costs?|yuran|harga|收费|学费|费用|价格)\s*(?:is|are|为|是|:)?\s*\d|(?:每月|一堂课?|每堂)\s*(?:是|为|:)?\s*\d+(?![\d.]|\s*(?:堂|节|次|小时|个|周|天|分钟|岁))/i
// The model knows venue areas and addresses, never how far anyone lives (a live reply said "车程大约 10 分钟").
const DISTANCE = /车程|开车.{0,6}分钟|\d\s*(?:公里|km\b)|\bminutes?\s+(?:drive|away)\b|\bminit\s+(?:perjalanan|memandu)\b/i

/** `plans`: the reply may state these amounts, and must state one when `required`; any other is refused. */
function checkedReply(reply: string, plans?: Plan[], required = false) {
  let assertion = reply.normalize('NFKC')
    .replace(/\bnot (?:yet )?(confirmed|booked|reserved|cancelled|canceled|rescheduled)\b/gi, '')
    .replace(/(?:还没有|尚未|没有|还没)预约成功/g, '')
    // A question about the past ("Have you booked a trial before?") claims nothing.
    .replace(/\b(?:have|has|had|did|do|does|were|was|are|is)\s+(?:you|your\s+\w+|he|she|they|we)\s+(?:\w+\s+){0,2}(?:booked|reserved|confirmed|cancell?ed|rescheduled)\b/gi, '')
    // The academy calling off a class for a reason ("that class was cancelled due to hall closure") is not the customer's booking.
    .replace(/\b(?:that|the|this)\s+(?:\w+\s+)?(?:class|session|lesson)\s+(?:was|is|has been|got)\s+cancell?ed\s+(?:due to|because)\b/gi, '')
  if (CLAIMS_SUCCESS.test(assertion) || /已.{0,10}(留好|订好|保留|安排)|名额.{0,8}留好/.test(assertion)) throw new Error('Reply claims a result')
  if (plans) {
    checkAmounts(assertion, plans, required)
    for (const a of readAmounts(assertion)) assertion = assertion.slice(0, a.at) + ' '.repeat(a.end - a.at) + assertion.slice(a.end)
  }
  // Left over: an amount in a form the reader does not take ("the fee is 150").
  if (PRICE.test(assertion)) throw new Error('Reply states a price')
  if (DISTANCE.test(assertion)) throw new Error('Reply states a distance')
  return reply
}

export type Offer = Pick<Session, 'id' | 'class' | 'venue' | 'startAt' | 'endAt'>

export function optionNumber(message: string) {
  const match = /^(?:第|option\s*|no\.?\s*|yang\s+)?([123一二三]|first|second|third|pertama|kedua|ketiga)(?:个|個|场| one)?[.!。！]?$/i.exec(message.trim())
  if (!match) return 0
  const word = match[1].toLowerCase()
  return ['1','一','first','pertama'].includes(word) ? 1 : ['2','二','second','kedua'].includes(word) ? 2 : 3
}

export function selectedOffer(number: number, offers: Offer[], context: AgentContext): Turn {
  const choice = offers[number - 1]
  const language = context.memory?.language ?? 'en'
  const valid = choice && context.sessions.find(s => s.id === choice.id && s.startAt === choice.startAt &&
    s.endAt === choice.endAt && s.venue === choice.venue && s.class === choice.class && Date.parse(s.startAt) > Date.now())
  if (!valid || (context.draft && context.draft.action !== 'CREATE')) {
    return { language, interest: null, reply: {
      en: 'Please choose again. Which venue and time would you like?',
      zh: '请重新选择，您想在哪个场馆、什么时间上课？',
      ms: 'Sila pilih semula. Tempat dan masa yang mana?'
    }[language] }
  }
  const fields = context.draft?.fields ?? {}
  const missing = [
    !fields.studentName && { en: 'student name', zh: '学生姓名', ms: 'nama pelajar' }[language],
    !fields.studentAge && { en: 'age', zh: '年龄', ms: 'umur' }[language],
    !fields.parentName && Number(fields.studentAge ?? 18) < 18 && { en: 'parent name', zh: '家长姓名', ms: 'nama ibu bapa' }[language],
    !fields.contactPhone && !context.phone && { en: 'phone number', zh: '联系电话', ms: 'nombor telefon' }[language],
  ].filter(Boolean).join(language === 'zh' ? '、' : ', ')
  const reply = missing ? { en: 'Please share the ', zh: '麻烦提供', ms: 'Sila berikan ' }[language] + missing : 'OK'
  return planTurn({ intent: 'TRIAL', language, reply, action: { type: 'PROPOSE_BOOKING', sessionId: valid.id } }, context)
}

/** `said`: the conversation and knowledge the model was given; a plain reply's times are checked against it and the sessions. */
export function planTurn(raw: unknown, context: AgentContext, said?: string): Turn {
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
    const reason = String(action.reason ?? '').toUpperCase()
    const handoff = output.intent === 'EXISTING_STUDENT' ? 'EXISTING_STUDENT'
      : ['COMPLAINT', 'REFUND', 'DISCOUNT', 'HUMAN_REQUEST', 'MISSING_INFO'].includes(reason) ? reason : 'AGENT_REQUEST'
    const staffBrief = typeof action.brief === 'string' ? action.brief.trim().slice(0, 500) : ''
    return { ...base, reply: '', handoff, ...(staffBrief && { staffBrief }) }
  }
  // A change request with no booking must not start a new trial or repeat a model claim.
  const missingTrial = (output.intent === 'CANCEL' || output.intent === 'RESCHEDULE')
    && !context.bookings.some(b => b.status === 'CONFIRMED')
  if (type === 'STATUS' || missingTrial) {
    const rows = context.bookings.filter(b => b.status === 'CONFIRMED' && Date.parse(b.startAt) > Date.now())
    const title = rows.length ? { zh: '已确认的试课', en: 'Confirmed trials', ms: 'Kelas yang disahkan' }
      : { zh: '这个号码目前没有已确认的未来试课。', en: 'No upcoming trial is confirmed for this number.', ms: 'Tiada kelas akan datang yang disahkan untuk nombor ini.' }
    return { ...base, reply: [title[language], ...rows.map(b => [b.student, b.class, b.venue, formatWhen(b.startAt, language)].join(' · '))].join('\n') }
  }
  if (!reply || Array.from(reply).length > 4096) throw new Error('Invalid reply text')
  if (type === 'OPTIONS') {
    if (!Array.isArray(action.sessions) || !action.sessions.length || action.sessions.length > 3 ||
        (action.fees !== undefined && typeof action.fees !== 'boolean')) throw new Error('Invalid options')
    const offers: Offer[] = []
    for (const ref of action.sessions) {
      const s = typeof ref === 'string' && /^s[1-9]\d*$/.test(ref) && context.sessions[Number(ref.slice(1)) - 1]
      if (!s || offers.some(x => x.id === s.id) || Date.parse(s.startAt) <= Date.now()) throw new Error('Invalid session option')
      const { id, startAt, endAt, venue, class: cls } = s
      offers.push({ id, startAt, endAt, venue, class: cls })
    }
    const plans = offers.map(s => plansFor(context, s.class, s.venue))
    if (action.fees && plans.some(p => !p.length)) return { ...base, reply: '', handoff: 'MISSING_INFO' }
    const venues = [...new Set(context.sessions.map(s => s.venue))]
    checkOffers(reply, offers, context.today, venues)
    checkVenuePrices(reply, offers.map((o, i) => ({ venue: o.venue, plans: plans[i] })), venues)
    return { ...base, offers, reply: checkedReply(reply, plans.flat(), action.fees === true) }
  }
  if (type === 'QUOTE') {
    const cls = text(action.class, 120)
    const venue = text(action.venue, 200)
    if (!cls || !venue || !context.sessions.some(s => s.class === cls && s.venue === venue)) throw new Error('Unknown class or venue')
    const rows = plansFor(context, cls, venue)
    if (!rows.length) return { ...base, reply: '', handoff: 'MISSING_INFO' }
    checkVenues(reply, [venue], [...new Set(context.sessions.map(s => s.venue))])
    return { ...base, quoted: { class: cls, venue }, reply: checkedReply(reply, rows, true) }
  }
  // Only text that reaches the customer may not claim success; full proposals send the server's summary.
  const own = () => checkedReply(reply)
  if (type === 'NONE') {
    if (said !== undefined) checkStatedTimes(reply, [...context.sessions, ...context.bookings], said)
    return { ...base, reply: own() }
  }
  // The model's own friendly line may open a summary; every fact in the summary is rendered here, and the
  // summary asks for the yes itself.
  const lead = reply.length <= 200 && !/[?？]/.test(reply) && !statesFacts(reply) && !SOUNDS_DONE.test(reply) && !CLAIMS_SUCCESS.test(reply) ? [reply, ''] : []

  // The model names a session by its short ref (see modelBusiness); real ids are still accepted.
  const ref = /^s([1-9]\d*)$/.exec(String(action.sessionId))
  if (ref && !context.sessions.some(s => s.id === action.sessionId)) {
    action.sessionId = context.sessions[Number(ref[1]) - 1]?.id ?? action.sessionId
  }
  const session = context.sessions.find(s => s.id === action.sessionId)
  const line = (label: string, value: unknown) => `${label}: ${value}`
  const sessionLines = (s: AgentContext['sessions'][number]) =>
    [line(t.cls, s.class), line(t.venue, s.venue), line(t.when, formatWhen(s.startAt, language) + ' – ' + ampm(s.endAt))]

  if (type === 'PROPOSE_BOOKING') {
    const prior = context.draft?.action === 'CREATE' ? context.draft.fields : {}
    const student = action.studentId ? context.students.find(s => s.id === action.studentId) : undefined
    if (action.studentId && !student) throw new Error('Unknown student')
    if (student?.enrolled) return { ...base, reply: '', handoff: 'EXISTING_STUDENT' }
    const proposedName = text(action.studentName, 80)
    const same = (a: unknown, b: unknown) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase()
    if (student && ((proposedName && !same(proposedName, student.name)) ||
      (action.studentAge != null && action.studentAge !== student.age))) return { ...base, reply: '', handoff: 'STUDENT_CHANGED' }
    // A numbered choice can precede a name. An incompatible age can indicate a different child.
    const changed = (student && prior.studentId && student.id !== prior.studentId) ||
      (prior.studentName && (proposedName || student) && !same(proposedName ?? student?.name, prior.studentName))
    const ageConflict = student && !prior.studentId && !prior.studentName &&
      prior.studentAge != null && prior.studentAge !== student.age
    const previous = changed || ageConflict ? {} : prior
    const age = action.studentAge ?? student?.age ?? previous.studentAge
    if (age !== undefined && !(Number.isInteger(age) && (age as number) >= 2 && (age as number) <= 99)) {
      throw new Error('Invalid age')
    }
    // The model sees the WhatsApp number masked (maskPhone), so a malformed number falls back to the one we know.
    const valid = (value: unknown) => {
      const p = value?.toString().replace(/[\s-]/g, '')
      return p && /^\+?[0-9]{8,15}$/.test(p) ? p : undefined
    }
    const phone = valid(text(action.contactPhone, 20)) ?? valid(prior.contactPhone) ?? valid(context.phone)
    const fields = {
      studentId: student?.id ?? previous.studentId,
      studentName: student?.name ?? proposedName ?? previous.studentName,
      studentAge: age,
      parentName: text(action.parentName, 80) ?? prior.parentName,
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
    const chooseAgain = ageConflict && prior.sessionId && !chosen ? {
      en: 'Please choose a class time again for this student.',
      zh: '请为这位学生重新选择上课时间。',
      ms: 'Sila pilih semula waktu kelas untuk pelajar ini.',
    }[language] : null
    if (!ready) return { ...base, reply: chooseAgain ?? own(), draft: { action: 'CREATE', ready, fields, successText: '' } }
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
    line(t.when, formatWhen(booking.startAt, language) + (booking.endAt ? " – " + ampm(booking.endAt) : ""))]
  const change = {
    en: ['Reply CONFIRM CANCELLATION to cancel.', 'Reply CONFIRM RESCHEDULE to change the booking.', 'From', 'To'],
    zh: ['如需取消，请回复「确认取消」。', '如需改期，请回复「确认改期」。', '原场次', '新场次'],
    ms: ['Balas SAHKAN PEMBATALAN untuk membatalkan.', 'Balas SAHKAN PERUBAHAN JADUAL untuk menukar jadual.', 'Asal', 'Baharu'],
  }[language]
  if (type === 'PROPOSE_CANCELLATION') {
    return {
      ...base,
      reply: [...lead, t.cancel, ...current, '', change[0]].join('\n'),
      draft: { action: 'CANCEL', ready: true, fields: { bookingId: booking.id, revision: booking.revision }, successText: t.cancelled },
    }
  }
  const student = context.students.filter(s => s.name === booking.student)
  if (session && (student.length > 1 || (student.length === 1 &&
    (student[0].age < (session.minAge ?? 0) || student[0].age > (session.maxAge ?? 99))))) {
    return { ...base, reply: '', handoff: 'STUDENT_CHANGED' }
  }
  if (!session || session.id === booking.sessionId) return { ...base, reply: own() }
  const details = [line(t.student, booking.student), ...sessionLines(session)]
  return {
    ...base,
    reply: [...lead, t.move, change[2], ...current, '', change[3], ...sessionLines(session), '', change[1]].join('\n'),
    draft: { action: 'RESCHEDULE', ready: true, fields: { bookingId: booking.id, revision: booking.revision, sessionId: session.id },
      successText: [t.moved, ...details, ...(session.maps ? [session.maps] : []), ...(session.coach ? [line(t.coach, session.coach.phone ? `${session.coach.name} (${session.coach.phone})` : session.coach.name)] : [])].join('\n') },
  }
}
