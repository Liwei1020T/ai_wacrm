'use client'
import { useState } from 'react'
import { useAuth } from '@/hooks/use-auth'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { malaysiaTime } from '@/components/academy/api'
import { handoffReasonText } from '@/lib/inbox/handoff-reason'
import type { AgentContext } from '@/lib/ai/agent-turn'
import { penalties, type Category } from '@/lib/ai/review'
import { familyFacts } from '@/lib/ai/reception'

type Detail = Pick<AgentContext, 'students' | 'bookings' | 'memory' | 'draft' | 'familyHistory'> & {
  brief: string | null
  reason: string | null
  attempt: number | null
  notes: string[] | null
  reply: string | null
  messages: { id: string; at: string; words: string; actor: string }[] | null
}
export function ReceptionDetail({
  conversation,
  attempt,
  onSaved,
}: {
  conversation: string
  attempt?: number
  onSaved?: () => void
}) {
  const { accountId } = useAuth()
  const [open, setOpen] = useState(false)
  const [data, setData] = useState<Detail | null>()
  const [category, choose] = useState<Category>('Correct')
  const [note, edit] = useState('')
  const [example, setExample] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  async function load() {
    setOpen(true)
    setData(undefined)
    setStatus('')
    const result = await createClient().rpc('reception_detail', {
      p_conversation: conversation,
      p_attempt: attempt ?? null,
    })
    setData(result.error ? null : result.data)
  }
  async function save() {
    if (!data?.attempt || busy) return
    setBusy(true)
    const { error } = await createClient()
      .from('reply_reviews')
      .insert({
        account_id: accountId,
        attempt_id: data.attempt,
        category: attempt ? category : 'Handoff',
        correction: note.trim(),
        example_question: attempt && category !== 'Correct' ? example.trim() || null : null,
      })
    setBusy(false)
    if (error) {
      setStatus('Could not save. Please retry.')
      return
    }
    setStatus('Saved for staff only.')
    edit('')
    setExample('')
    if (!attempt) setData({ ...data, notes: [note.trim(), ...(data.notes ?? [])] })
    onSaved?.()
  }
  const messages = data?.messages ?? []
  const request = messages.findLast((m) => m.actor === 'customer')
  const answer = messages.findLast((m) => m.actor !== 'customer')
  return (
    <>
      <Button variant="outline" size="sm" onClick={load}>
        {attempt ? 'Review reply' : 'Handoff brief'}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85dvh] overflow-y-auto text-sm">
          <DialogHeader>
            <DialogTitle>{attempt ? 'Review reply' : 'Handoff brief'}</DialogTitle>
            <DialogDescription>
              {attempt
                ? 'Conversation at send time · current records below'
                : 'Current records and public conversation · staff only'}
            </DialogDescription>
          </DialogHeader>
          {data === undefined ? (
            'Loading…'
          ) : !data ? (
            <Button onClick={load}>Unavailable · retry</Button>
          ) : (
            <>
              {!attempt && (
                <p className="font-medium">
                  {data.reason ? handoffReasonText(data.reason) : 'Staff takeover'} ·{' '}
                  {data.memory?.language ?? 'Language unknown'}
                </p>
              )}
              <div className="bg-muted space-y-2 rounded-md p-3 break-words">
                {data.brief && (
                  <p>
                    <b>AI brief · verify with original messages</b> {data.brief}
                  </p>
                )}
                <p>
                  <b>Latest request</b> {request?.words || 'Check attachments in chat'}
                </p>
                <p>
                  <b>{attempt ? 'Reply text' : 'Last public reply'}</b>{' '}
                  {attempt ? data.reply : answer?.words || 'None recorded'}
                </p>
              </div>
              <section>
                <b>Family and trials · current</b>
                {data.students.map((s) => (
                  <p key={s.id}>
                    {s.name} · {s.age} {s.enrolled ? '· Enrolled' : ''} {s.preferredArea} {s.preferredTime}
                  </p>
                ))}
                {data.bookings.map((b) => (
                  <p key={b.id}>
                    {b.student} · {b.status} · {b.class} · {b.venue} · {malaysiaTime(b.startAt)}
                  </p>
                ))}
                {!data.bookings.length && <p>No trial on record</p>}
                {data.memory?.interest && <p>Interest · {data.memory.interest}</p>}
                {Object.entries(familyFacts(data.familyHistory ?? [])).map(([name, facts]) => (
                  <p key={name}>
                    Reported · {name} ·{' '}
                    {Object.entries(facts)
                      .map(([field, v]) => field + ' ' + v.value + ' (' + malaysiaTime(v.at) + ')')
                      .join(' · ')}
                  </p>
                ))}
                {data.draft && (
                  <p>
                    Unconfirmed · {data.draft.action} · {data.draft.status}{' '}
                    {String(data.draft.fields.studentName ?? '')}
                  </p>
                )}
                {!attempt && (
                  <p className="mt-2 font-medium">
                    {data.draft
                      ? 'Verify student and requested change before confirming.'
                      : 'Check the latest request against the records and reply in chat.'}
                  </p>
                )}
              </section>
              <details>
                <summary className="min-h-10 cursor-pointer rounded-sm py-2 focus-visible:outline-2 focus-visible:outline-ring">Recent text messages ({messages.length})</summary>
                {messages.map((m) => (
                  <p key={m.id} className="my-2 break-words">
                    {attempt ? <span className="text-muted-foreground">{malaysiaTime(m.at)} · {m.actor}</span> : <button
                      className="min-h-10 underline"
                      onClick={() => {
                        const el = document.getElementById('chat-message-' + m.id)
                        if (!el) {
                          setStatus('Original message is not loaded in this view.')
                          return
                        }
                        setOpen(false)
                        setTimeout(() => el.scrollIntoView({ block: 'center' }), 200)
                      }}
                    >
                      {malaysiaTime(m.at)} · {m.actor}
                    </button>}{' '}
                    {m.words}
                  </p>
                ))}
              </details>
              {data.notes?.map((n, i) => (
                <p className="break-words" key={i}>
                  Staff · {n}
                </p>
              ))}
              {data.attempt && (
                <>
                  {attempt && (
                    <label className="flex flex-wrap items-center gap-2">
                      Primary finding · {100 - penalties[category]}/100
                      <select
                        className="bg-background rounded border p-1"
                        value={category}
                        onChange={(e) => choose(e.target.value as Category)}
                      >
                        {Object.keys(penalties).map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {attempt && (
                    <p className="text-muted-foreground text-xs">
                      Mark wrong student, price, consent, privacy or false success as Critical. Use anonymous
                      examples only.
                    </p>
                  )}
                  {attempt && category !== 'Correct' && (
                    <input
                      className="rounded border p-2"
                      aria-label="Anonymous test question"
                      maxLength={500}
                      value={example}
                      onChange={(e) => setExample(e.target.value)}
                      placeholder="Optional synthetic question for replay"
                    />
                  )}
                  <textarea
                    className="bg-background rounded border p-2"
                    aria-label="Staff correction"
                    value={note}
                    maxLength={600}
                    placeholder={attempt ? 'Expected answer or correction' : 'Add a correction to the brief'}
                    onChange={(e) => edit(e.target.value)}
                  />
                  <Button
                    disabled={busy || ((!attempt || category !== 'Correct') && !note.trim())}
                    onClick={save}
                  >
                    {attempt ? 'Save review' : 'Add staff note'}
                  </Button>
                </>
              )}
              <p role="status">{status}</p>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
