// Reads back the times, dates, weekdays, venues and amounts a model-written reply states, so the server can
// check them against the sessions and prices it offered (SPEC §6.5): the model words things, the data decides.
// Runs under node --experimental-strip-types.

/** Minutes after midnight in Malaysia; `either` means no am/pm was given, so 12 hours later matches too. */
export type Clock = { minutes: number; either: boolean }
type Found<T> = { at: number; end: number; value: T }

const AM = /^(?:am|a\.m\.|早上|上午|凌晨|清晨|pagi)$/i
const PM = /^(?:pm|p\.m\.|下午|傍晚|晚上|中午|petang|malam|tengah ?hari)$/i

function clock(hour: number, minute = 0, period?: string): Clock | null {
  if (hour > 23 || minute > 59) return null
  if (hour > 12 || hour === 0) return { minutes: hour * 60 + minute, either: false }
  if (period && AM.test(period)) return { minutes: (hour % 12) * 60 + minute, either: false }
  if (period && PM.test(period)) return { minutes: (hour % 12 + 12) * 60 + minute, either: false }
  return { minutes: (hour % 12) * 60 + minute, either: true }
}

export const sameClock = (c: Clock, minutes: number) => c.either ? c.minutes % 720 === minutes % 720 : c.minutes === minutes

/** Full-width digits and colons as ASCII; ①②③ are kept, since they number choices. */
const plain = (text: string) => text.replace(/[０-９：]/g, ch => ch === '：' ? ':' : String.fromCharCode(ch.charCodeAt(0) - 0xFF10 + 48))

/** Runs each pattern in turn over a copy, blanking what it took so a later pattern cannot read it again. */
function scan<T>(text: string, patterns: [RegExp, (m: RegExpExecArray) => T[] | T | null][]): Found<T>[] {
  let rest = plain(text)
  const found: Found<T>[] = []
  for (const [pattern, read] of patterns) {
    for (const m of rest.matchAll(pattern)) {
      const value = read(m as RegExpExecArray)
      if (value === null) continue
      for (const v of Array.isArray(value) ? value : [value]) found.push({ at: m.index!, end: m.index! + m[0].length, value: v })
      rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index! + m[0].length)
    }
  }
  return found.sort((a, b) => a.at - b.at)
}

const ZH_PERIOD = '(早上|上午|中午|下午|傍晚|晚上|凌晨|清晨)'
const EN_SUFFIX = '(a\\.m\\.|p\\.m\\.|am|pm)(?![a-z])'
const MS_PERIOD = '(pagi|tengah ?hari|petang|malam)'
const CONNECTOR = /^\s*(?:-|–|—|~|～|to|until|till|到|至|hingga|sehingga|sampai)\s*$/i

type Range = [Clock, Clock]
/** Every clock time, and the ranges among them ("9-11am", "早上9点到11点", "pukul 9 hingga 11 pagi"). */
export function readTimes(text: string): { times: Found<Clock>[]; ranges: Range[] } {
  const ranges: Range[] = []
  const pair = (a: Clock | null, b: Clock | null) => { if (a && b) ranges.push([a, b]); return a && b ? [a, b] : null }
  const times = scan<Clock>(text, [
    // "9-11am", "11-1pm": one suffix for both ends; a start past the end belongs to the morning.
    [new RegExp(`\\b(\\d{1,2})(?:[:.](\\d{2}))?\\s*(?:-|–|—|~|～|to)\\s*(\\d{1,2})(?:[:.](\\d{2}))?\\s*${EN_SUFFIX}`, 'gi'), m => {
      const start = Number(m[1]), end = Number(m[3])
      const period = /p/i.test(m[5]) && start % 12 > end % 12 ? 'am' : m[5]
      return pair(clock(start, Number(m[2] ?? 0), period), clock(end, Number(m[4] ?? 0), m[5]))
    }],
    // "下午3到5点", "9-11点"
    [new RegExp(`${ZH_PERIOD}?\\s*(\\d{1,2})(?::(\\d{2}))?\\s*(?:-|–|—|~|～|到|至)\\s*(\\d{1,2})(?::(\\d{2}))?\\s*点`, 'g'), m =>
      pair(clock(Number(m[2]), Number(m[3] ?? 0), m[1]), clock(Number(m[4]), Number(m[5] ?? 0), m[1]))],
    [new RegExp(`\\b(\\d{1,2})(?:[:.](\\d{2}))?\\s*${EN_SUFFIX}`, 'gi'), m => clock(Number(m[1]), Number(m[2] ?? 0), m[3])],
    [new RegExp(`${ZH_PERIOD}?\\s*(\\d{1,2})\\s*点(?:(半)|\\s*(\\d{1,2})\\s*分)?`, 'g'), m =>
      clock(Number(m[2]), m[3] ? 30 : Number(m[4] ?? 0), m[1])],
    [new RegExp(`${ZH_PERIOD}\\s*(\\d{1,2}):(\\d{2})`, 'g'), m => clock(Number(m[2]), Number(m[3]), m[1])],
    [new RegExp(`\\b(?:pukul|jam)\\s*(\\d{1,2})(?:[.:](\\d{2}))?(?:\\s*${MS_PERIOD})?(?![a-z])`, 'gi'), m =>
      clock(Number(m[1]), Number(m[2] ?? 0), m[3])],
    [new RegExp(`\\b(\\d{1,2})(?:[.:](\\d{2}))?\\s*${MS_PERIOD}(?![a-z])`, 'gi'), m => clock(Number(m[1]), Number(m[2] ?? 0), m[3])],
    [/\b(\d{1,2}):(\d{2})\b/g, m => clock(Number(m[1]), Number(m[2]))],
  ])
  const plainText = plain(text)
  for (let i = 1; i < times.length; i++) {
    const [a, b] = [times[i - 1], times[i]]
    // Ranges read whole above already sit next to each other with nothing between.
    if (a.end < b.at && CONNECTOR.test(plainText.slice(a.end, b.at))) ranges.push([a.value, b.value])
  }
  return { times, ranges }
}

const MONTH = '(jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch)?|mac|apr(?:il)?|may|mei|june?|jul(?:y|ai)?|aug(?:ust)?|ogos|sep(?:t|tember)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dis(?:ember)?)'
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, mac: 3, apr: 4, may: 5, mei: 5, jun: 6, jul: 7, aug: 8, ogo: 8,
  sep: 9, oct: 10, okt: 10, nov: 11, dec: 12, dis: 12 }
const month = (word: string) => MONTHS[word.toLowerCase().slice(0, 3)]

/** A date as written: the month is missing for "26号", "19 hb" or "the 26th". */
export type Day = { month?: number; day: number }
export function readDates(text: string): Day[] {
  const day = (d: string, m?: number): Day | null => Number(d) >= 1 && Number(d) <= 31 && (m === undefined || (m >= 1 && m <= 12))
    ? { day: Number(d), ...(m !== undefined && { month: m }) } : null
  return scan<Day>(text, [
    [/\b20\d\d-(\d{2})-(\d{2})\b/g, m => day(m[2], Number(m[1]))],
    [/(\d{1,2})\s*月\s*(\d{1,2})\s*(?:日|号|號)?/g, m => day(m[2], Number(m[1]))],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\.?(?![a-z])`, 'gi'), m => day(m[1], month(m[2]))],
    [new RegExp(`\\b${MONTH}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)`, 'gi'), m => day(m[2], month(m[1]))],
    [/(\d{1,2})\s*(?:号|號)(?![码碼场場馆館])/g, m => day(m[1])],
    [/\b(\d{1,2})\s*hb\b/gi, m => day(m[1])],
    [/\bthe\s+(\d{1,2})(?:st|nd|rd|th)\b/gi, m => day(m[1])],
  ]).map(f => f.value)
}

const WEEKDAYS = ['日天|sun|ahad', '一|mon|isnin', '二|tues|selasa', '三|wednes|rabu', '四|thurs|khamis', '五|fri|jumaat', '六|satur|sabtu']
/** Weekdays as 0 (Sunday) to 6. */
export function readWeekdays(text: string): number[] {
  const index = (word: string) => WEEKDAYS.findIndex(w => w.split('|').some(part => part.includes(word.toLowerCase()) || word.toLowerCase().startsWith(part)))
  return scan<number>(text, [
    // "每周一次" is once a week, not Monday.
    [/(?:星期|礼拜|禮拜|(?<!每)[周週])([一二三四五六日天])(?![次堂节節个個])/g, m => index(m[1])],
    [/\b(sun|mon|tues|wednes|thurs|fri|satur)day\b/gi, m => index(m[1])],
    [/\b(ahad|isnin|selasa|rabu|khamis|jumaat|sabtu)\b/gi, m => index(m[1])],
  ]).map(f => f.value)
}

/** Amounts of money, and where they sit. */
export function readAmounts(text: string): Found<number>[] {
  const amount = Number
  return scan<number>(text, [
    // A comma ends the amount ("RM40, plus RM80"); only a thousands comma ("RM1,200") is refused.
    [/(?:RM|MYR)\s*(\d+(?:\.\d{1,2})?)(?!\d|,\d)/gi, m => amount(m[1])],
    [/(\d+(?:\.\d{1,2})?)\s*(?:令吉|马币|ringgit|MYR|RM)(?![a-z])/gi, m => amount(m[1])],
    [/\$\s*(\d+(?:\.\d{1,2})?)/g, m => amount(m[1])],
    // "每月140" without RM; "每月4堂课" counts classes, not money.
    [/(?:每月|一个月|每个月|一堂课?|每堂|单堂|一节课?)\s*(?:是|为|要|:)?\s*(\d+)(?![\d.]|\s*(?:堂|节|次|小时|个|周|天|分钟|岁))/g, m => amount(m[1])],
  ])
}

/** True when a line states a time, date or amount: such a line is not a fact-free lead above a summary. */
export const statesFacts = (text: string) => readTimes(text).times.length > 0 || readDates(text).length > 0 || readAmounts(text).length > 0

// Words most venue names share; what is left names the venue ("CHK Arena, Bukit Mertajam" → CHK, Bukit, Mertajam).
const GENERIC = /^(?:badminton|court|arena|hall|sports?|centre|center|complex|kompleks|dewan|the|and|beside|school|international|association|branch|persatuan|taman|club)$/i
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const venueWords = (venue: string) => venue.split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 3 && !GENERIC.test(w))
/**
 * Where the reply first names this venue, in full or by one of its own words (it may shorten "Kota Permai MBSP
 * Badminton Court"); -1 if never. With `all` (every venue name the model was given), a word that also appears in
 * another venue's name no longer counts: "Bukit" names neither "Bukit Jambul" nor "CHK Arena, Bukit Mertajam".
 */
export function venueAt(text: string, venue: string, all: string[] = []) {
  const full = text.toLowerCase().indexOf(venue.toLowerCase())
  const shared = new Set(all.filter(v => v !== venue).flatMap(venueWords).map(w => w.toLowerCase()))
  const words = venueWords(venue).filter(w => !shared.has(w.toLowerCase()))
    .map(w => new RegExp(`(?:^|[^\\p{L}])${escape(w)}(?:[^\\p{L}]|$)`, 'iu').exec(text)?.index ?? -1)
  const found = [full, ...words].filter(i => i >= 0)
  return found.length ? Math.min(...found) : -1
}

/** The reply may name only `allowed` among `all` venues (an offer or quote must not drift to another venue). */
export function checkVenues(text: string, allowed: string[], all: string[]) {
  for (const venue of all) {
    if (!allowed.includes(venue) && venueAt(text, venue, all) >= 0) throw new Error('Reply names a venue not offered')
  }
}

/**
 * Each amount after a venue's name, up to the next venue named, must be one of that venue's plans: a price of
 * venue A written beside venue B is refused. Amounts before any venue are checked against all plans by checkAmounts.
 */
export function checkVenuePrices(text: string, venues: { venue: string; plans: Plan[] }[], all: string[]) {
  const marks = [...new Set(venues.map(v => v.venue))]
    .map(venue => ({ venue, at: venueAt(text, venue, all) })).filter(m => m.at >= 0).sort((a, b) => a.at - b.at)
  for (const [i, mark] of marks.entries()) {
    const segment = text.slice(mark.at, marks[i + 1]?.at ?? text.length)
    const plans = venues.filter(v => v.venue === mark.venue).flatMap(v => v.plans)
    try {
      checkAmounts(segment, plans, false)
    } catch {
      throw new Error('Reply gives a price of another venue')
    }
  }
}

export type Plan = { amount: number; currency: string; cycle: string }
type Offer = { startAt: string; endAt: string; venue: string }

const local = (iso: string) => new Date(Date.parse(iso) + 8 * 3600_000)
const minutesOf = (iso: string) => local(iso).getUTCHours() * 60 + local(iso).getUTCMinutes()
// Which kind of plan a clause names; a date ("12月26日") is not a month.
function kind(clause: string) {
  const text = clause.replace(/\d{1,2}\s*月\s*\d{1,2}/g, '')
  return /报名|注册|regist|daftar|pendaftaran/i.test(text) ? 'registration' : /月|month|bulan/i.test(text) ? 'month'
    : /单堂|一堂|每堂|一节|single|per class|sekali|satu kelas|sekelas/i.test(text) ? 'single' : null
}

/**
 * Every amount must be one of these plans', with the kind of plan its own clause names ("单堂RM40，每月RM140").
 * Throws when the reply states another amount, or none when `required`.
 */
export function checkAmounts(text: string, plans: Plan[], required: boolean) {
  const amounts = readAmounts(text)
  if (required && !amounts.length) throw new Error('Reply leaves out the price')
  // "month (4 classes, RM160 each)": the per-class amount in a plan's own wording may be quoted too.
  const listed = (n: number) => plans.filter(p => p.amount === n)
  const inWording = (n: number) => plans.some(p => [...p.cycle.matchAll(/RM\s*(\d+(?:\.\d+)?)/gi)].some(m => Number(m[1]) === n))
  for (const a of amounts) if (!listed(a.value).length && !inWording(a.value)) throw new Error('Reply states a price not in the list')
  const clauses = plain(text).split(/[\n，,；;。!！?？]/)
  for (const clause of clauses) {
    const here = readAmounts(clause)
    const named = here.length === 1 ? kind(clause) : null
    if (!named || !listed(here[0].value).length) continue
    if (!listed(here[0].value).some(p => kind(p.cycle) === named)) throw new Error('Reply gives a price the wrong billing cycle')
  }
}

// "1. ", "2、", "3)", "（1）", "1\uFE0F\u20E3", "①" at the start of a line; not "9:00" or "9.00 pagi".
const MARKER = /^\s*(?:([1-9])\s*(?:\.(?!\d)|[、)）])|[(（]([1-9])[)）]|([1-9])\uFE0F?\u20E3|([①②③④⑤⑥⑦⑧⑨]))/u

const RELATIVE: [RegExp, number][] = [[/后天|後天|day after tomorrow|\blusa\b/gi, 2], [/明天|明日|tomorrow|\besok\b/gi, 1]]
/** "明天", "tomorrow", "lusa" as days after `today` (YYYY-MM-DD in Malaysia). */
const readRelative = (text: string) => scan<number>(text, RELATIVE.map(([pattern, days]) => [pattern, () => days])).map(f => f.value)

/**
 * The reply must state each offered session as it is: its start time, its venue, and its date or weekday
 * whenever it gives dates or weekdays; "tomorrow" must be an offered day. Choices must come in the order
 * offered, since the customer may answer "2". Every time range it states must be an offered one.
 */
export function checkOffers(text: string, offers: Offer[], today: string, all: string[] = []) {
  const { times, ranges } = readTimes(text)
  const timeAt = (o: Offer) => times.find(t => sameClock(t.value, minutesOf(o.startAt)))?.at ?? -1
  for (const o of offers) {
    if (timeAt(o) < 0) throw new Error('Reply leaves out an offered time')
    if (venueAt(text, o.venue, all) < 0) throw new Error('Reply leaves out an offered venue')
  }
  // shortcut: offers that share both venue and start time are not order-checked; number them if that matters.
  const distinct = (key: (o: Offer) => number) => new Set(offers.map(key)).size === offers.length
  const at = distinct(o => venueAt(text, o.venue, all)) ? (o: Offer) => venueAt(text, o.venue, all) : distinct(timeAt) ? timeAt : null
  checkVenues(text, offers.map(o => o.venue), all)
  if (at && offers.some((o, i) => i > 0 && at(o) < at(offers[i - 1]))) throw new Error('Reply gives the choices out of order')
  for (const days of readRelative(text)) {
    const day = new Date(Date.parse(today + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10)
    if (!offers.some(o => local(o.startAt).toISOString().slice(0, 10) === day)) throw new Error('Reply gives a day not offered')
  }
  for (const [start, end] of ranges) {
    if (!offers.some(o => sameClock(start, minutesOf(o.startAt)) && sameClock(end, minutesOf(o.endAt)))) throw new Error('Reply states a time not offered')
  }
  const dates = readDates(text)
  for (const o of dates.length ? offers : []) {
    const d = local(o.startAt)
    if (!dates.some(x => x.day === d.getUTCDate() && (x.month === undefined || x.month === d.getUTCMonth() + 1))) throw new Error('Reply gives a date not offered')
  }
  const weekdays = readWeekdays(text)
  for (const o of weekdays.length ? offers : []) if (!weekdays.includes(local(o.startAt).getUTCDay())) throw new Error('Reply gives a weekday not offered')

  // Numbered choices: each numbered part names its own offer's venue, and its time if it gives one ("same time" is fine).
  const lines = text.split('\n')
  const parts: { number: number; text: string }[] = []
  for (const line of lines) {
    const m = MARKER.exec(line)
    const number = m && (m[4] ? '①②③④⑤⑥⑦⑧⑨'.indexOf(m[4]) + 1 : Number(m[1] ?? m[2] ?? m[3]))
    if (number) parts.push({ number, text: line })
    else if (parts.length) parts[parts.length - 1].text += '\n' + line
  }
  if (!parts.length) return
  if (parts.map(p => p.number).join() !== offers.map((_, i) => i + 1).join()) throw new Error('Reply numbers the choices out of order')
  for (const [i, part] of parts.entries()) {
    const o = offers[i]
    const stated = readTimes(part.text).times
    if ((stated.length && !stated.some(t => sameClock(t.value, minutesOf(o.startAt)))) || venueAt(part.text, o.venue, all) < 0) {
      throw new Error('Reply numbers the choices out of order')
    }
  }
}

/**
 * A plain reply (no OPTIONS or QUOTE) may state only clock times that some session starts or ends at, or that the
 * conversation or the knowledge base already gives (`said`): a timetable time it made up is refused (SPEC §6.5).
 */
export function checkStatedTimes(text: string, sessions: { startAt: string; endAt?: string }[], said: string) {
  const known = sessions.flatMap(s => [s.startAt, s.endAt].filter(t => t !== undefined).map(minutesOf))
  const told = readTimes(said).times.map(t => t.value)
  for (const { value } of readTimes(text).times) {
    if (known.some(m => sameClock(value, m))) continue
    if (told.some(c => sameClock(value, c.minutes) || sameClock(c, value.minutes))) continue
    throw new Error('Reply states a time no session has')
  }
}
