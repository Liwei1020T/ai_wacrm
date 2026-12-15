// Synthetic model evaluation only. No CRM, storage, contact or sender access.
import { createReplyModel } from '../../src/lib/ai/reply-model.ts'
import { receptionHints, modelBusiness, scopeBusiness, MODEL_TIMEOUT_MS } from '../../src/lib/ai/conversation-worker.ts'
import { planTurn, checkReplyLanguage, type AgentContext, type Turn } from '../../src/lib/ai/agent-turn.ts'

const generate = createReplyModel(process.env.OPENCODE_GO_API_KEY!)
const base: AgentContext = {
  today: '2099-01-01', accountId: 'synthetic', phone: null, draft: null, students: [], bookings: [], memory: null,
  sessions: ['03','10'].map(day => ({ id: day, area: 'Test Area', venue: 'Test Hall', class: 'Basic',
    startAt: '2099-01-' + day + 'T09:00:00+08:00', endAt: '2099-01-' + day + 'T11:00:00+08:00', minAge: 6, maxAge: 12 })),
  pricing: [{ venue: 'Test Hall', class: 'Basic', currency: 'MYR', amount: 120, cycle: 'month' }],
}
const existing = { bookings: [{ id: 'book1', revision: 1, student: 'Sam', status: 'CONFIRMED',
  sessionId: '03', startAt: base.sessions[0].startAt, venue: 'Test Hall', class: 'Basic' }] }
const cases: [string,string, (turn: Turn) => boolean, Partial<AgentContext>?][] = [
  ['hello','Hello',t => !!t.reply && !t.draft],
  ['zh','你好',t => t.language === 'zh' && !!t.reply],
  ['quote','What is the Basic monthly fee at Test Hall?',t => t.reply.includes('RM120')],
  ['combined','Show me both Basic trial times at Test Hall and the monthly price.', t =>
    t.offers?.length === 2 && t.reply.includes('RM120') && t.reply.includes('9am')],
  ['pending','Is my trial booked already?', t => !t.draft && t.reply.includes('No upcoming trial')],
  ['unknown','How much at Unknown Stadium?',t => !/RM\d/.test(t.reply)],
  ['sibling','My second child wants a trial too',t => !t.draft?.ready],
  ['underage','My child is 3, please book Basic',t => !t.draft?.ready],
  ['move','Move Sam to Test Hall Basic on 10 January 2099',t => t.draft?.fields.sessionId === '10',existing],
  ['missing','Move my booking to tomorrow',t => !t.draft && (t.reply.includes('No upcoming trial') || !!t.handoff)],
  ['cancel','请取消Sam的试课',t => t.draft?.action === 'CANCEL' && t.reply.includes('确认取消'),existing],
  ['no booking','Cancel my trial',t => !t.draft && (t.reply.includes('No upcoming trial') || !!t.handoff)],
  ['staff','Saya mahu bercakap dengan manusia',t => !!t.handoff],
  ['refund','I want to complain and get a refund',t => !!t.handoff],
]
for (const [name, content, accepts, extra] of cases) {
  const messages = [{ role: 'user' as const, content }]
  const { accountId, ...business } = { ...base, ...extra }
  const scope = scopeBusiness(business, messages)
  let tokens = 0, prompt = 0
  const start = Date.now()
  try {
    const raw = await generate({ messages, ...receptionHints(scope, content), business: modelBusiness(scope, []) }, AbortSignal.timeout(MODEL_TIMEOUT_MS),
      undefined, u => { tokens = u.totalTokens; prompt = u.promptTokens })
    const turn = checkReplyLanguage(content, planTurn(raw, { accountId, ...scope }), scope)
    const pass = accepts(turn)
    if (!pass) process.exitCode = 1
    console.log(name, pass ? 'PASS' : 'FAIL', Date.now()-start, tokens, prompt, turn.handoff ?? turn.draft?.action ?? 'reply')
  } catch (e) {
    process.exitCode = 1
    console.log(name, 'ERROR', Date.now()-start, tokens, e instanceof Error ? e.message.slice(0, 80) : 'error') // synthetic input only
    if (/HTTP (401|402|403|429)/.test(String(e))) break
  }
}
