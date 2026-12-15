'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { malaysiaTime } from '@/components/academy/api'
import { useAuth } from '@/hooks/use-auth'
import { cn } from '@/lib/utils'
import { CHECKS, grade, groupRuns, type CheckCase, type CheckRow, type Grade } from '@/lib/ai/reception-checks'
import { handoffReasonText } from '@/lib/inbox/handoff-reason'

type Row = CheckRow & { agent_attempts: { tokens: number | null; policy: string }[] }
const cases = Object.keys(CHECKS) as CheckCase[]
const tone: Record<Grade, string> = { Pass: 'text-emerald-700', Fail: 'text-destructive', Error: 'text-destructive', Running: 'text-muted-foreground' }

export function ReceptionChecks() {
  const { accountId } = useAuth()
  return accountId ? <Checks key={accountId} account={accountId} /> : null
}

function Checks({ account }: { account: string }) {
  const [rows, setRows] = useState<Row[] | null>()
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const runs = rows ? groupRuns(rows) : []
  const [latest, previous] = runs as Map<string, Row>[]
  const running = !!latest && [...latest.values()].some((r) => grade(r) === 'Running')

  useEffect(() => {
    let active = true
    void createClient()
      .from('ai_test_questions')
      .select('check_run,check_case,status,reply,handoff,created_at,agent_attempts(tokens,policy)')
      .eq('account_id', account)
      .not('check_run', 'is', null)
      .order('created_at', { ascending: false })
      .limit(cases.length * 2)
      .then(({ data, error }) => active && setRows(error ? null : (data as Row[])))
    return () => {
      active = false
    }
  }, [account, revision])

  // The worker answers one test every two seconds or so; poll until this run settles.
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => setRevision((n) => n + 1), 5_000)
    return () => clearTimeout(timer)
  }, [running, rows])

  async function run() {
    setBusy(true)
    setMessage('')
    const { error } = await createClient().rpc('queue_reception_checks', { p_account: account, p_run: crypto.randomUUID() })
    setBusy(false)
    if (error) setMessage(error.message === 'Admin required' ? 'Only admins can run checks.' : error.message + '.')
    setRevision((n) => n + 1)
  }

  const attempts = latest ? [...latest.values()].flatMap((r) => r.agent_attempts ?? []) : []
  const tokens = attempts.reduce((sum, a) => sum + (a.tokens ?? 0), 0)
  const passed = latest ? [...latest.values()].filter((r) => grade(r) === 'Pass').length : 0
  return (
    <section className="bg-card rounded-lg border text-sm" aria-labelledby="checks-title" aria-busy={running}>
      <header className="flex flex-wrap items-start justify-between gap-2 p-4">
        <div>
          <h2 id="checks-title" className="text-base font-semibold">Reception checks</h2>
          <p className="text-muted-foreground text-xs">
            Six fixed questions in English, 中文 and Melayu against the live model, without any family or booking.
            Uses six of the 100 daily test questions. Nothing is sent or booked.
          </p>
        </div>
        <Button size="sm" onClick={run} disabled={busy || running || rows === undefined}>
          {running ? 'Running…' : busy ? 'Queueing…' : 'Run checks'}
        </Button>
      </header>
      {message && <p role="alert" className="text-destructive px-4 pb-3">{message}</p>}
      {rows === undefined ? (
        <p className="px-4 pb-4" role="status">Loading checks…</p>
      ) : rows === null ? (
        <p className="px-4 pb-4" role="alert">
          Checks unavailable.{' '}
          <button className="min-h-10 underline" onClick={() => setRevision((n) => n + 1)}>Retry</button>
        </p>
      ) : !latest ? (
        <p className="px-4 pb-4">No checks yet. A run takes about a minute.</p>
      ) : (
        <>
          <p className="px-4 pb-2" role="status">
            {running ? 'Running' : passed + ' of ' + cases.length + ' passed'} · {malaysiaTime([...latest.values()][0].created_at)}
            {tokens > 0 && ' · ' + tokens + ' tokens'}
            {attempts.some((a) => a.policy.endsWith('-retry')) && ' · includes retries'}
            {previous && ' · compared with ' + malaysiaTime([...previous.values()][0].created_at)}
          </p>
          <ul className="divide-y border-t">
            {cases.map((key) => {
              const now = latest.get(key)
              const before = previous?.get(key)
              const result = now ? grade(now) : 'Error'
              const last = before && grade(before)
              return (
                <li key={key} className="grid gap-x-3 px-4 py-2 sm:grid-cols-[14rem_1fr]">
                  <span className="font-medium">{CHECKS[key].label}</span>
                  <span className="min-w-0 wrap-anywhere">
                    <span className={cn('font-medium', tone[result])}>{result}</span>
                    {last && last !== result && last !== 'Running' && (
                      <span className="text-muted-foreground"> · was {last}</span>
                    )}
                    {now?.handoff && <span className="text-muted-foreground"> · Staff: {handoffReasonText(now.handoff)}</span>}
                    {now?.reply && <span className="text-muted-foreground block text-xs">{now.reply.slice(0, 160)}</span>}
                  </span>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </section>
  )
}
