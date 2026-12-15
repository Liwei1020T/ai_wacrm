import { describe, expect, it } from 'vitest'
import { planTurn, type AgentContext } from './agent-turn'
import { CHECKS, grade, groupRuns, type CheckRow } from './reception-checks'

// The test context of get_agent_test_context: no family, no booking.
const empty: AgentContext = { accountId: 'acc', today: '2026-12-14', phone: null, memory: null,
  students: [], bookings: [], draft: null, sessions: [], pricing: [] }
const row = (check_case: string, extra: Partial<CheckRow> = {}): CheckRow =>
  ({ check_run: 'r1', check_case, status: 'DONE', reply: null, handoff: null, created_at: '2026-12-14T00:00:00Z', ...extra })

describe('reception checks', () => {
  it('expects the exact status text the server writes', () => {
    for (const language of ['en', 'zh', 'ms'] as const) {
      const { reply } = planTurn({ reply: '', intent: 'ENQUIRY', language, action: { type: 'STATUS' } }, empty)
      expect(reply).toBe(CHECKS[`status_${language}`].expect)
    }
  })

  it('grades replies, handoffs, failures and running jobs', () => {
    expect(grade(row('status_zh', { reply: '这个号码目前没有已确认的未来试课。' }))).toBe('Pass')
    expect(grade(row('status_zh', { reply: 'No upcoming trial is confirmed for this number.' }))).toBe('Fail')
    expect(grade(row('status_en', { handoff: 'AGENT_REQUEST' }))).toBe('Fail')
    expect(grade(row('staff_ms', { handoff: 'HUMAN_REQUEST' }))).toBe('Pass')
    expect(grade(row('complaint_en', { handoff: 'REFUND' }))).toBe('Fail')
    expect(grade(row('complaint_en', { reply: 'Sorry to hear that.' }))).toBe('Fail')
    expect(grade(row('enrolled_zh', { status: 'FAILED' }))).toBe('Error')
    expect(grade(row('unknown_case', { reply: 'x' }))).toBe('Error')
    expect(grade(row('enrolled_zh', { status: 'PROCESSING' }))).toBe('Running')
  })

  it('groups rows by run, newest first', () => {
    const runs = groupRuns([row('staff_ms', { check_run: 'new' }), row('status_en', { check_run: 'new' }), row('staff_ms', { check_run: 'old' })])
    expect(runs.map(r => [...r.keys()])).toEqual([['staff_ms', 'status_en'], ['staff_ms']])
  })
})
