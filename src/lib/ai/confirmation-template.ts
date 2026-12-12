// The trial confirmation the parent receives once a booking commits. Admins edit it in Academy →
// Settings; these defaults are the owner's Notion template (Trial Students → Quote Message).
// Imported by the worker under node --experimental-strip-types, so keep it dependency-free.

export type TemplateLanguage = 'en' | 'zh' | 'ms'
export const PLACEHOLDERS = ['student', 'age', 'parent', 'date', 'time', 'venue', 'address', 'maps', 'area', 'class', 'coach', 'fee', 'registration_fee'] as const
export const MAX_TEMPLATE_LENGTH = 3000

const BRING_EN = `*What to Bring for Your Free Trial Class*
1. Badminton racket – Bring one if you have one. If you don't, you can borrow a racket from our coach for the trial class. Players only need their own racket once they officially enrol.
2. Sports attire
3. Covered sports shoes
4. Enough drinking water

🎁 Special Offer for Siblings & Pairs
When two children officially enrol together, each child gets a FREE badminton racket, complete with strings and a grip! That means both children are ready to start training without parents having to buy rackets separately. While stocks last. Register together to claim your free rackets!

See you there! Let us know if you need to change the date.`

export const DEFAULT_TEMPLATES: Record<TemplateLanguage, string> = {
  en: `Hi! Your trial class is booked 🏸
👤 Student: {student}
🎂 Age: {age}
👪 Parent: {parent}
📅 Date: {date}
⏰ Time: {time}
📍 Venue: {venue}
🏠 Address: {address}
🧭 Map: {maps}
🗺️ Area: {area}
📚 Class: {class}
📞 Coach: {coach}

🆓 The trial class is free. If you decide to join after the trial:
💰 Fee: {fee}
📝 Registration fee: {registration_fee}

${BRING_EN}`,
  zh: `您好！试课已预约成功 🏸
👤 学生：{student}
🎂 年龄：{age}
👪 家长：{parent}
📅 日期：{date}
⏰ 时间：{time}
📍 场馆：{venue}
🏠 地址：{address}
🧭 地图：{maps}
🗺️ 地区：{area}
📚 班别：{class}
📞 教练：{coach}

🆓 试课免费。试课后如决定报名：
💰 收费：{fee}
📝 报名费：{registration_fee}

*免费试课需要带什么*
1. 羽毛球拍：有的话请带来；没有的话，试课时可以向教练借。正式报名后才需要自备球拍。
2. 运动服
3. 包头运动鞋
4. 足够的饮用水

🎁 兄弟姐妹与结伴优惠
两位小朋友一起正式报名，每人免费获得一支羽毛球拍（含线和手胶），家长不必另外买拍。送完为止，一起报名即可领取！

到时见！如需更改日期，请告诉我们。`,
  ms: `Hai! Kelas percubaan telah ditempah 🏸
👤 Pelajar: {student}
🎂 Umur: {age}
👪 Ibu bapa: {parent}
📅 Tarikh: {date}
⏰ Masa: {time}
📍 Tempat: {venue}
🏠 Alamat: {address}
🧭 Peta: {maps}
🗺️ Kawasan: {area}
📚 Kelas: {class}
📞 Jurulatih: {coach}

🆓 Kelas percubaan adalah percuma. Jika mahu menyertai selepas percubaan:
💰 Yuran: {fee}
📝 Yuran pendaftaran: {registration_fee}

*Apa Perlu Dibawa untuk Kelas Percubaan Percuma*
1. Raket badminton – Bawa jika ada. Jika tiada, boleh pinjam raket daripada jurulatih untuk kelas percubaan. Raket sendiri hanya perlu selepas mendaftar secara rasmi.
2. Pakaian sukan
3. Kasut sukan bertutup
4. Air minuman yang cukup

🎁 Tawaran Istimewa Adik-Beradik & Berpasangan
Apabila dua kanak-kanak mendaftar bersama secara rasmi, setiap seorang mendapat raket badminton PERCUMA lengkap dengan tali dan grip! Selagi stok ada. Daftar bersama untuk menuntut raket percuma!

Jumpa nanti! Beritahu kami jika perlu menukar tarikh.`,
}

/** Returns an error message, or null when the template is usable. */
export function templateError(template: string, fields: readonly string[] = PLACEHOLDERS): string | null {
  if (!template.trim()) return 'Template is empty'
  if (template.length > MAX_TEMPLATE_LENGTH) return `Template is longer than ${MAX_TEMPLATE_LENGTH} characters`
  const unknown = [...template.matchAll(/\{([^{}\s]*)\}/g)].map(m => m[1]).filter(k => !fields.includes(k))
  return unknown.length ? `Unknown field {${unknown[0]}}` : null
}

/** Fills the fields; a line whose field is empty is left out, so missing data never shows as a blank. */
export function renderTemplate(template: string, values: Partial<Record<(typeof PLACEHOLDERS)[number], string>>): string {
  return template.split('\n')
    .filter(line => [...line.matchAll(/\{([a-z_]+)\}/g)].every(m => values[m[1] as keyof typeof values]))
    .map(line => line.replace(/\{([a-z_]+)\}/g, (_, k: string) => values[k as keyof typeof values] ?? ''))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

// Day-before reminder (migration 103). The database fills the fields, so every field is always present:
// {name} is the parent, or the student when the student is an adult. A line whose {address}, {maps} or
// {reference} is empty is left out (migration 115).
export const REMINDER_PLACEHOLDERS = ['name', 'student', 'date', 'time', 'venue', 'address', 'maps', 'class', 'reference'] as const

export const DEFAULT_REMINDERS: Record<TemplateLanguage, string> = {
  en: `Hi {name}! A friendly reminder: the free trial class for {student} is tomorrow 🏸
📅 {date}
⏰ {time}
📍 {venue}
🏠 {address}
🧭 {maps}
📚 {class}
🔖 Ref: {reference}

Please wear sports attire and covered sports shoes, and bring enough water and a racket if you have one. Need to change or cancel? Just reply here. See you tomorrow!`,
  zh: `您好 {name}！温馨提醒：{student} 的免费试课就在明天 🏸
📅 {date}
⏰ {time}
📍 {venue}
🏠 {address}
🧭 {maps}
📚 {class}
🔖 预约编号：{reference}

请穿运动服和包头运动鞋，带足饮用水；有球拍的话请带来。需要更改或取消，直接回复这里即可。明天见！`,
  ms: `Hai {name}! Peringatan: kelas percubaan percuma untuk {student} adalah esok 🏸
📅 {date}
⏰ {time}
📍 {venue}
🏠 {address}
🧭 {maps}
📚 {class}
🔖 Rujukan: {reference}

Sila pakai pakaian sukan dan kasut sukan bertutup, bawa air minuman yang cukup dan raket jika ada. Perlu tukar atau batal? Balas sahaja di sini. Jumpa esok!`,
}
