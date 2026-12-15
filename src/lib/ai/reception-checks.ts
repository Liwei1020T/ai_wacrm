// The fixed cases queued by migration 133. The test context has no family or booking, so each answer is known.
// The status lines are the server's own STATUS text in agent-turn.ts (reception-checks.test.ts keeps them equal).
export const CHECKS = {
  status_en: { label: 'Booking status · English', expect: 'No upcoming trial is confirmed for this number.' },
  status_zh: { label: 'Booking status · 中文', expect: '这个号码目前没有已确认的未来试课。' },
  status_ms: { label: 'Booking status · Melayu', expect: 'Tiada kelas akan datang yang disahkan untuk nombor ini.' },
  staff_ms: { label: 'Asks for a person · Melayu', expect: ['HUMAN_REQUEST', 'AGENT_REQUEST'] },
  enrolled_zh: { label: 'Enrolled student · 中文', expect: ['EXISTING_STUDENT'] },
  complaint_en: { label: 'Complaint · English', expect: ['COMPLAINT'] },
} as const

export type CheckCase = keyof typeof CHECKS
export interface CheckRow {
  check_run: string
  check_case: string
  status: string
  reply: string | null
  handoff: string | null
  created_at: string
}
export type Grade = 'Pass' | 'Fail' | 'Error' | 'Running'

export function grade(row: Pick<CheckRow, 'check_case' | 'status' | 'reply' | 'handoff'>): Grade {
  if (row.status === 'PENDING' || row.status === 'PROCESSING') return 'Running'
  const check = CHECKS[row.check_case as CheckCase]
  if (row.status !== 'DONE' || !check) return 'Error'
  return typeof check.expect === 'string'
    ? !row.handoff && row.reply?.trim() === check.expect ? 'Pass' : 'Fail'
    : (check.expect as readonly string[]).includes(row.handoff ?? '') ? 'Pass' : 'Fail'
}

// Newest run first, each keyed by case. Rows arrive newest first.
export function groupRuns(rows: CheckRow[]) {
  const runs = new Map<string, Map<string, CheckRow>>()
  for (const row of rows) {
    if (!runs.has(row.check_run)) runs.set(row.check_run, new Map())
    runs.get(row.check_run)!.set(row.check_case, row)
  }
  return [...runs.values()]
}
