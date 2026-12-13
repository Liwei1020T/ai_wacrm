import type { AgentContext } from './agent-turn.ts'
import type { ChatMessage } from './types.ts'

export type Evidence = { at: string; words: string }

export function currentQuestion(messages: ChatMessage[]) {
  return messages
    .slice(messages.findLastIndex((m) => m.role !== 'user') + 1)
    .map((m) => m.content)
    .join('\n')
    .slice(-3000)
}

// Advisory only. Retain the original text and never infer a student ID from a family title.
export function familyFacts(history: Evidence[]) {
  const children = new Map<string, Record<string, { value: string; at: string }>>()
  for (const { at, words } of history) {
    for (const clause of words.split(/[，,。;；\n]/)) {
      const subject = clause
        .trim()
        .match(
          /^(?:我家|我的|我)?(哥哥|妹妹|弟弟|姐姐|大儿子|小女儿|(?:adik|abang|kakak|my youngest|my eldest)\b)/i
        )
      if (!subject || /[?？]/.test(clause)) continue
      const rest = clause.trim().slice(subject[0].length)
      if (/哥哥|妹妹|弟弟|姐姐|儿子|女儿|\b(adik|abang|kakak)\b/i.test(rest)) continue
      const key = subject[1].toLowerCase()
      const facts = children.get(key) ?? {}
      const fields = {
        age: /(?:^|\D)([2-9]|[1-9]\d)\s*(?:岁|tahun|years? old)/gi,
        area: /(北海|大山脚|bukit mertajam|butterworth|bukit jambul)/gi,
        time: /((?:星期|周|礼拜)[一二三四五六日天](?:上午|下午|晚上)?|(?:saturday|sunday)(?: morning| afternoon)?|(?:sabtu|ahad)(?: pagi| petang)?)/gi,
        level: /(初学|beginner|pemula)/gi,
      }
      for (const [field, pattern] of Object.entries(fields)) {
        const values = [...rest.matchAll(pattern)]
        if (
          values.length > 1 ||
          (values.length && /不|没空|取消|\b(not|no|tak|tidak|bukan|cannot)\b/i.test(rest))
        )
          delete facts[field]
        else if (values.length === 1) facts[field] = { value: values[0][1], at }
      }
      if (Object.keys(facts).length) children.set(key, facts)
      else children.delete(key)
    }
  }
  return Object.fromEntries(children)
}

const days = [
  '日天|sunday|ahad',
  '一|monday|isnin',
  '二|tuesday|selasa',
  '三|wednesday|rabu',
  '四|thursday|khamis',
  '五|friday|jumaat',
  '六|saturday|sabtu',
]

// Dates are calendar arithmetic on the server's Malaysia business date.
export function selectionHints(q: string, business: Pick<AgentContext, 'sessions' | 'today'>) {
  const start = Date.parse(business.today)
  if (!Number.isFinite(start)) return
  const weekday = new Date(start).getUTCDay()
  const date = (offset: number) => new Date(start + offset * 86400000).toISOString().slice(0, 10)
  const dates = new Set<string>()
  if (/明天|\btomorrow\b|\besok\b/i.test(q)) dates.add(date(1))
  if (/后天|\blusa\b/i.test(q)) dates.add(date(2))
  if (/今天|\btoday\b|hari ini/i.test(q)) dates.add(date(0))
  for (const m of q.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)\b/g)) dates.add(m[0])
  const weekend = /周末|weekend|hujung minggu/i.test(q)
  days.forEach((definition, i) => {
    const [zh, en, ms] = definition.split('|')
    const match = q.match(
      new RegExp(
        '(?:下下|下个?|这(?!周末)个?)?(?:星期|礼拜|周)[' +
          zh +
          ']|\\b(?:next )?' +
          en +
          '\\b|\\b' +
          ms +
          '(?: depan)?\\b',
        'i'
      )
    )
    if (!match) return
    const delta = (i || 7) - (weekday || 7)
    dates.add(
      date(
        /下下/.test(match[0])
          ? delta + 14
          : /下|next|depan/i.test(match[0])
            ? delta + 7
            : delta < 0
              ? delta + 7
              : delta
      )
    )
  })
  const areas = [...new Set(business.sessions.map((s) => s.area).filter(Boolean))].filter(
    (a) =>
      q.toLowerCase().includes(a.toLowerCase()) ||
      (/^bukit mertajam$/i.test(a) && /大山脚|\bbm\b/i.test(q)) ||
      (/^butterworth$/i.test(a) && /北海/.test(q))
  )
  const ages = [...q.matchAll(/(?:^|\D)(\d{1,2})\s*(?:岁|years? old|tahun)/gi)].map((m) => Number(m[1]))
  const period = /下午|afternoon|petang/i.test(q) ? 1 : /早上|上午|morning|pagi/i.test(q) ? 0 : undefined
  const after = q.match(
    /(?:下午|晚上)?(\d{1,2})点(?:以后|之后)|(?:after|selepas)\s*(\d{1,2})\s*(am|pm|petang|pagi)?/i
  )
  const hourValue = Number(after?.[1] ?? after?.[2])
  const threshold =
    after && hourValue <= 23
      ? hourValue + (hourValue < 12 && /下午|晚上|pm|petang/i.test(after[0]) ? 12 : 0)
      : undefined
  const clarify =
    !!(after && hourValue < 12 && !/下午|晚上|pm|petang|am|pagi/i.test(after[0])) ||
    /学校假期|school holiday|cuti sekolah|除了|不行|不要|不能|太远|不可以|\b(except|not|tak|selain|tidak|bj)\b/i.test(
      q
    )
  if (
    !areas.length &&
    !dates.size &&
    !weekend &&
    !ages.length &&
    period === undefined &&
    threshold === undefined &&
    !clarify
  )
    return
  const matches: string[] = []
  if (!clarify)
    business.sessions.forEach((s, index) => {
      const local = new Date(Date.parse(s.startAt) + 8 * 3600000)
      if (!Number.isFinite(+local) || (areas.length && !areas.includes(s.area))) return
      if (dates.size && !dates.has(local.toISOString().slice(0, 10))) return
      if (weekend && ![0, 6].includes(local.getUTCDay())) return
      const hour = local.getUTCHours()
      if (threshold !== undefined && hour < threshold) return
      if (threshold === undefined && period !== undefined && (period ? hour < 12 || hour >= 18 : hour >= 12))
        return
      if (ages.some((age) => age < (s.minAge ?? 0) || age > (s.maxAge ?? 99))) return
      if (matches.length < 3) matches.push('s' + (index + 1))
    })
  return { areas, ages, candidateDates: [...dates], matches, clarify }
}
