'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { BookingPicker, type BookingCatalog } from '@/components/academy/booking-picker'
import { api, FIELD_CLASS, malaysiaTime, statusText } from '@/components/academy/api'
import { ActionButton, usePending } from '@/components/academy/action-button'

type Student = {
  id: string
  name: string
  age: number
  preferred_area?: string
  preferred_time?: string
  enrolled: boolean
  trial_bookings: { id: string; reference: string; status: string }[]
}

export function FamilyTrials({ contactId, canBook }: { contactId: string; canBook: boolean }) {
  const [open, setOpen] = useState(false)
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger className="min-h-10 text-xs font-medium underline">Trials</DialogTrigger>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>Students and trials</DialogTitle></DialogHeader>
      {open && <Family contactId={contactId} canBook={canBook} close={() => setOpen(false)} />}
    </DialogContent>
  </Dialog>
}

interface BookedTrial {
  reference: string
  class_sessions: { start_at: string; venues: { name: string } | null; class_types: { name: string } | null } | null
}

function Family({ contactId, canBook, close }: { contactId: string; canBook: boolean; close: () => void }) {
  const [students, setStudents] = useState<Student[] | null>()
  const [selected, setSelected] = useState('')
  const [sessionId, setSession] = useState('')
  const [reason, setReason] = useState('')
  const [catalog, setCatalog] = useState<BookingCatalog>({ venues: [], classes: [] })
  const [pending, run] = usePending()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void createClient().from('students').select('id,name,age,enrolled,preferred_area,preferred_time,trial_bookings(id,reference,status)')
      .eq('contact_id', contactId).order('name').then(({ data, error }) => {
        if (active) setStudents(error ? null : data)
      })
    if (canBook) void api<BookingCatalog>('/api/bookings/options?kind=catalog').then(data => {
      if (active && data) setCatalog(data)
    })
    return () => { active = false }
  }, [contactId, canBook, retry])
  if (students === null) return <button onClick={() => setRetry(n => n + 1)}>Could not load students · Retry</button>
  if (!students) return <p role="status">Loading…</p>
  if (!students.length) return <p>No students linked to this contact. <Link className="underline" href="/academy?tab=students">Open students</Link></p>
  return <div className="space-y-3 text-sm">
    {!canBook && <p className="text-muted-foreground">Ask an admin to book a trial.</p>}
    {students.map(s =>
    <div key={s.id} className="space-y-2 rounded-lg border p-3">
      <p className="font-medium">{s.name} · {s.age}{s.enrolled && ' · Enrolled'}</p>
      {(s.preferred_area || s.preferred_time) && <p className="break-words text-muted-foreground">
        Preferences · {[s.preferred_area, s.preferred_time].filter(Boolean).join(' · ')}</p>}
      {s.trial_bookings.map(b => <Link key={b.id} className="block underline" href={'/trials?booking=' + b.id + '#bookings'}>{b.reference} · {statusText(b.status)}</Link>)}
      {canBook && !s.enrolled && !s.trial_bookings.some(b => ['CONFIRMED', 'COMPLETED'].includes(b.status)) &&
        (selected !== s.id ? <Button variant="outline" disabled={pending} onClick={() => {
          setSelected(s.id); setSession(''); setReason('')
        }}>Choose trial</Button> :
        <form className="space-y-2" onSubmit={e => {
          e.preventDefault()
          void run(async () => {
            const created = await api<{ id: string }>('/api/bookings', 'POST', { studentId: s.id, sessionId, reason })
            if (!created) return
            close()
            // Staff bookings send the parent nothing, so offer the details for the reply.
            const found = await api<{ bookings: BookedTrial[] }>(`/api/bookings?booking=${created.id}`, 'GET', undefined, () => {})
            const b = found?.bookings[0]
            if (!b?.class_sessions) return void toast.success('Trial booked')
            const when = malaysiaTime(b.class_sessions.start_at)
            const text = `${s.name} is booked for a ${b.class_sessions.class_types?.name ?? 'trial'} trial at `
              + `${b.class_sessions.venues?.name ?? 'the venue'}, ${when}. Booking reference ${b.reference}.`
            toast.success(`${b.reference} booked · ${when}`, {
              duration: 15000,
              action: { label: 'Copy for reply', onClick: () => void navigator.clipboard.writeText(text).then(() => toast.success('Copied')) },
            })
          })
        }}>
          <BookingPicker kind="sessions" label="Session" catalog={catalog} value={sessionId} onChange={setSession} />
          <label>Reason / note<input className={FIELD_CLASS} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <ActionButton type="submit" disabled={!sessionId} pending={pending}>Book trial for {s.name}</ActionButton>
        </form>)}
    </div>)}
  </div>
}
