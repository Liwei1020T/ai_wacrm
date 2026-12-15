import { describe, expect, it } from 'vitest'
import { checkAmounts, checkOffers as check, checkStatedTimes, checkVenuePrices, checkVenues, venueAt, readAmounts, readDates, readTimes, readWeekdays, statesFacts } from './reply-facts'

const at = (time: string) => `2026-12-15T${time}:00+08:00` // a Tuesday
const offer = (start: string, end: string, venue: string, day = at) => ({ startAt: day(start), endAt: day(end), venue })
const chk = offer('19:00', '21:00', 'CHK Arena, Bukit Mertajam')
const kota = offer('19:00', '21:00', 'Kota Permai MBSP Badminton Court')
const fuza = offer('09:00', '11:00', 'Fuza Sports Arena', t => `2026-12-26T${t}:00+08:00`) // a Saturday

const minutes = (text: string) => readTimes(text).times.map(t => t.value.minutes)
describe('reading times', () => {
  it.each([
    ['9am-11am', [540, 660]], ['9-11am', [540, 660]], ['11-1pm', [660, 780]], ['12-2pm', [720, 840]],
    ['早上9点到11点', [540, 660]], ['下午3点到5点', [900, 300]], ['下午3到5点', [900, 1020]], ['7点半', [450]],
    ['pukul 9 hingga 11 pagi', [540, 660]], ['3 petang', [900]], ['9.00 pagi', [540]], ['19:00-21:00', [1140, 1260]],
  ])('%s', (text, expected) => expect(minutes(text)).toEqual(expected))
  it('pairs ranges and ignores counts', () => {
    expect(readTimes('早上9点到11点，或者 3-5pm').ranges).toHaveLength(2)
    expect(minutes('每月4堂课，每堂2小时，8岁可以，kelas 2 jam')).toEqual([])
  })
})

describe('reading dates and weekdays', () => {
  it.each([
    ['12月26日', [{ month: 12, day: 26 }]], ['12月26号星期六', [{ month: 12, day: 26 }]], ['26号', [{ day: 26 }]],
    ['Saturday, 26 Dec', [{ month: 12, day: 26 }]], ['Dec 26th', [{ month: 12, day: 26 }]], ['Sabtu, 19 Dis', [{ month: 12, day: 19 }]],
    ['2027-01-02', [{ month: 1, day: 2 }]], ['19 hb', [{ day: 19 }]],
    ['家长电话号码', []], ['3号场', []], ['Maybe later', []], ['每月4堂', []],
  ])('%s', (text, expected) => expect(readDates(text)).toEqual(expected))
  it('reads weekdays but not "once a week"', () => {
    expect(readWeekdays('星期六、周日、Monday、Sabtu')).toEqual([6, 0, 1, 6])
    expect(readWeekdays('每周一次，一周一堂')).toEqual([])
  })
})

const checkOffers = (text: string, offers: Parameters<typeof check>[1]) => check(text, offers, '2026-12-13')
it('finds a venue by its own words', () => {
  expect(venueAt('Kota Permai MBSP 球场 7pm-9pm', kota.venue)).toBe(0)
  expect(venueAt('在 MBSP 那边', kota.venue)).toBe(1)
  expect(venueAt('CHK 那间', kota.venue)).toBe(-1)
  expect(venueAt('the badminton court', kota.venue)).toBe(-1)
})

describe('checking offered sessions', () => {
  it.each([
    '有喔～后天12月15号星期二，大山脚有两班：\n1. CHK Arena 7pm-9pm\n2. Kota Permai MBSP 也是晚上7点到9点\n你看哪间方便？',
    '1️⃣ CHK Arena, Tuesday 15 Dec, 7-9pm\n2️⃣ Kota Permai, same time\nWhich one suits you?',
    'Two classes on Tuesday 7pm-9pm, at CHK Arena and Kota Permai MBSP.',
  ])('accepts %s', text => expect(() => checkOffers(text, [chk, kota])).not.toThrow())
  it.each([
    ['1. CHK Arena 7pm-9pm', /offered venue/],
    ['1. CHK Arena 7pm-9pm\n2. Kota Permai 8pm-10pm', /time not offered|offered time/],
    ['1. Kota Permai 7pm-9pm\n2. CHK Arena 7pm-9pm', /out of order/],
    ['12月16号：\n1. CHK Arena 7pm-9pm\n2. Kota Permai 7pm-9pm', /date not offered/],
    ['星期三：\n1. CHK Arena 7pm-9pm\n2. Kota Permai 7pm-9pm', /weekday not offered/],
    ['1. CHK Arena 7pm-9pm\n2. Kota Permai 7pm-9pm\n3. Fuza 9am-11am', /time not offered/],
    ['1. CHK Arena 7pm-9pm\n2. Kota Permai 7pm-9pm\n3. CHK again', /out of order/],
  ])('refuses %s', (text, error) => expect(() => checkOffers(text, [chk, kota])).toThrow(error))
  it('checks the order of choices in prose and "tomorrow"', () => {
    expect(() => checkOffers('Kota Permai or CHK Arena, both Tuesday 7-9pm', [chk, kota])).toThrow(/out of order/)
    expect(() => checkOffers('明天晚上7点到9点，CHK 或 Kota Permai 都可以', [chk, kota])).toThrow(/day not offered/)
    expect(() => checkOffers('后天晚上7点到9点，CHK 或 Kota Permai 都可以', [chk, kota])).not.toThrow()
    const morning = { ...chk, startAt: at('09:00'), endAt: at('11:00') }
    expect(() => checkOffers('CHK 早上9点到11点，或者晚上7点到9点', [morning, chk])).not.toThrow()
    expect(() => checkOffers('CHK 晚上7点到9点，或者早上9点到11点', [morning, chk])).toThrow(/out of order/)
  })
  it('catches a date a week off and a wrong weekday', () => {
    expect(() => checkOffers('1月2日星期六 Fuza 早上9点到11点', [fuza])).toThrow(/date not offered/)
    expect(() => checkOffers('12月26日星期日 Fuza 早上9点到11点', [fuza])).toThrow(/weekday not offered/)
    expect(() => checkOffers('12月26日星期六 Fuza 早上9点到11点', [fuza])).not.toThrow()
  })
})

describe('checking amounts', () => {
  const plans = [{ amount: 40, currency: 'MYR', cycle: 'single class' }, { amount: 140, currency: 'MYR', cycle: 'month (4 weeks)' },
    { amount: 80, currency: 'MYR', cycle: 'registration fee (one-time)' }, { amount: 640, currency: 'MYR', cycle: 'month (4 classes, RM160 each)' }]
  it.each(['单堂RM40，每月RM140（4周），报名费RM80', 'RM40 per class or RM140 a month, plus RM80 registration',
    'Yuran RM40 sekali kelas, RM140 sebulan', '一个月4堂课 RM140', '每堂 RM160', '12月26日单堂RM40'])('accepts %s', text =>
    expect(() => checkAmounts(text, plans, true)).not.toThrow())
  it.each([['每月RM150', /not in the list/], ['RM40 一个月', /wrong billing cycle/], ['报名费RM140', /wrong billing cycle/],
    ['单堂收费请看下面', /leaves out the price/]])('refuses %s', (text, error) => expect(() => checkAmounts(text, plans, true)).toThrow(error))
})

it('knows a fact-free lead line', () => {
  expect(statesFacts('好的，帮 Aiden 安排一下 😊')).toBe(false)
  expect(statesFacts('Aiden 8岁刚好可以上')).toBe(false)
  expect(statesFacts('星期二晚上7点见')).toBe(true)
})

it('reads an amount followed by a comma, but not part of a thousands figure', () => {
  // A live quote "Single class is RM40, plus a one-time RM80 registration fee" was refused twice (14 December 2026).
  expect(readAmounts('Single class is RM40, plus a one-time RM80 registration fee.').map(a => a.value)).toEqual([40, 80])
  expect(readAmounts('RM1,200 a year')).toEqual([])
})

describe('venues that share words', () => {
  const jambul = 'Bukit Jambul Sports Complex'
  const all = [chk.venue, kota.venue, jambul]
  it('counts only the words that name one venue', () => {
    expect(venueAt('Bukit Jambul 那边', jambul, all)).toBe(5)
    expect(venueAt('Bukit Jambul 那边', chk.venue, all)).toBe(-1)
    expect(venueAt('在 Mertajam', chk.venue, all)).toBe(1)
    expect(venueAt('Bukit 那边', jambul, all)).toBe(-1)
    expect(venueAt('Bukit Jambul Sports Complex', jambul, all)).toBe(0)
  })
  it('refuses an offer or quote that names another venue', () => {
    expect(() => check('CHK Arena 晚上7点到9点，或者 Bukit Jambul', [chk], '2026-12-13', all)).toThrow(/venue not offered/)
    expect(() => check('CHK Arena, Bukit Mertajam 晚上7点到9点', [chk], '2026-12-13', all)).not.toThrow()
    expect(() => checkVenues('Kota Permai is RM40', [kota.venue], all)).not.toThrow()
    expect(() => checkVenues('Kota Permai is RM40, Jambul RM50', [kota.venue], all)).toThrow(/venue not offered/)
  })
  it('checks each price against the venue it follows', () => {
    const rm = (amount: number) => [{ amount, currency: 'MYR', cycle: 'single class' }]
    const venues = [{ venue: chk.venue, plans: rm(40) }, { venue: kota.venue, plans: rm(50) }]
    expect(() => checkVenuePrices('CHK RM40 一堂；Kota Permai RM50 一堂', venues, all)).not.toThrow()
    expect(() => checkVenuePrices('CHK RM50 一堂；Kota Permai RM40 一堂', venues, all)).toThrow(/price of another venue/)
  })
})

describe('times in a plain reply', () => {
  const sessions = [chk, fuza]
  it.each(['CHK 每个星期二晚上7点到9点', 'Fuza 早上9点开始', 'Classes run 7-9pm', '大概一个小时左右，请准时到'])(
    'accepts %s', text => expect(() => checkStatedTimes(text, sessions, '')).not.toThrow())
  it('refuses a time no session has, unless the chat or knowledge gave it', () => {
    expect(() => checkStatedTimes('CHK 晚上8点开始', sessions, '')).toThrow(/time no session has/)
    expect(() => checkStatedTimes('Office opens at 10am', sessions, '')).toThrow(/time no session has/)
    expect(() => checkStatedTimes('Office opens at 10am', sessions, 'Office hours: 10am to 6pm')).not.toThrow()
    expect(() => checkStatedTimes('好的，8点我们会联系你', sessions, '我晚上8点后才方便')).not.toThrow()
  })
})
