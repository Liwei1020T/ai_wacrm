'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useAuth } from '@/hooks/use-auth'
import { useCan } from '@/hooks/use-can'
import { createClient } from '@/lib/supabase/client'
import { buttonVariants } from '@/components/ui/button'
import { useWorkerHealth, workerSummary } from '@/components/agents/worker-status'
import { workerAlerts } from '@/lib/ai/worker-health'
import { cn } from '@/lib/utils'
import { api } from '@/components/academy/api'

// Needs staff and Waiting are the attention tiles right below; these are the trial tasks without a tile.
const shortcuts = [
  ['Record attendance', 'attendance'],
  ['Manual reminders', 'reminder'],
  ['Delivery issues', 'delivery'],
] as const
type OpenTasks = { tasks: { category: string }[]; more: boolean }

type Tone = 'good' | 'warn' | 'bad' | 'off'
type Check = { label: string; href: string; tone: Tone }
const DOT: Record<Tone, string> = {
  good: 'bg-status-good',
  warn: 'bg-status-warning',
  bad: 'bg-status-critical',
  off: 'bg-muted-foreground/60',
}

export function DailyWork() {
  const admin = useCan('edit-settings')
  const [checks, setChecks] = useState<Check[] | null>()
  const [retry, setRetry] = useState(0)
  const { accountId } = useAuth()
  const health = useWorkerHealth(admin ? accountId : null, retry)
  const [open, setOpen] = useState<OpenTasks | null>(null)
  useEffect(() => {
    let active = true
    // Same first page the Trials workbench counts from; no toast if it fails, the buttons just show no count.
    void api<OpenTasks>('/api/bookings/tasks?category=all&page=0', 'GET', undefined, () => {}).then(data => { if (active) setOpen(data) })
    return () => { active = false }
  }, [retry])
  const countOf = (category: string) => {
    const n = open?.tasks.filter(t => t.category === category).length ?? 0
    return n === 0 ? null : open?.more ? `${n}+` : String(n)
  }
  useEffect(() => {
    if (!admin) return
    let active = true
    const db = createClient()
    const count = { count: 'exact' as const, head: true }
    void Promise.all([
      db.from('venues').select('id', count).eq('active', true).or('address.is.null,address.eq.,maps_url.is.null'),
      db.from('class_types').select('id', count).eq('active', true).or('description.is.null,description.eq.'),
      db.from('coaches').select('id', count).eq('active', true).eq('notify_opt_in', true),
      db.from('business_settings').select('coach_group_chat_id,new_conversation_mode,daily_ai_turn_limit').maybeSingle(),
      db.from('ai_knowledge_documents').select('id', count).eq('enabled', true),
    ]).then(([venues, classes, coaches, settings, docs]) => {
      if (!active) return
      if ([venues, classes, coaches, settings, docs].some(r => r.error)) return setChecks(null)
      const config = settings.data
      const tab = (name: string) => '/academy?tab=' + name
      setChecks([
        config?.daily_ai_turn_limit === 0 ? { label: 'AI paused', href: tab('settings'), tone: 'warn' }
          : config?.new_conversation_mode === 'AI' ? { label: 'AI starts new chats', href: tab('settings'), tone: 'good' }
          : { label: 'Staff start new chats', href: tab('settings'), tone: 'off' },
        config?.coach_group_chat_id ? { label: 'Coach group configured', href: tab('settings#coach-notices-title'), tone: 'good' }
          : { label: coaches.count ? coaches.count + ' coaches get notices' : 'No coach notices set up', href: tab('settings#coach-notices-title'), tone: coaches.count ? 'good' : 'warn' },
        { label: venues.count ? venues.count + ' venues missing address or map' : 'Venue addresses complete', href: tab('venues'), tone: venues.count ? 'warn' : 'good' },
        { label: classes.count ? classes.count + ' classes missing descriptions' : 'Class descriptions complete', href: tab('class_types'), tone: classes.count ? 'warn' : 'good' },
        { label: docs.count ? docs.count + ' active AI documents' : 'No active AI documents', href: tab('knowledge_base'), tone: docs.count ? 'good' : 'warn' },
      ])
    })
    return () => { active = false }
  }, [admin, retry])

  const worker: Check[] = health === undefined ? []
    : [{ label: health ? workerSummary(health) : 'Worker status unavailable', href: '/academy?tab=activity', tone: !health || workerAlerts(health).length ? 'bad' : 'good' }]
  return <section aria-label="Daily work" className="rounded-xl border bg-card">
    <div className="flex flex-wrap items-center gap-2 p-3">
      <span className="mr-1 text-xs font-medium text-muted-foreground max-sm:basis-full">Trial tasks</span>
      {shortcuts.map(([label, category]) => {
        const count = countOf(category)
        return <Link className={buttonVariants({ className: 'max-sm:min-h-10 max-sm:flex-1', variant: 'outline', size: 'sm' })} key={category} href={'/trials?tasks=' + category}>
          {label}
          {count && <span className={cn('tabular-nums', category === 'delivery' ? 'font-semibold text-destructive' : 'text-muted-foreground')}>{count}</span>}
        </Link>
      })}
    </div>
    {admin && <ul aria-label="Setup and AI status" className="grid border-t px-1.5 py-1.5 text-sm sm:grid-cols-2 xl:grid-cols-3">
      {[...worker, ...(checks ?? [])].map(c => <li key={c.href}>
        <Link href={c.href} className={cn(
          'flex min-h-9 items-center gap-2 rounded-md px-1.5 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none max-sm:min-h-10',
          c.tone === 'bad' ? 'font-medium text-destructive' : c.tone === 'warn' ? 'text-foreground' : 'text-muted-foreground',
        )}>
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT[c.tone])} />
          {c.label}
        </Link>
      </li>)}
      {checks === null && <li>
        <button type="button" onClick={() => setRetry(n => n + 1)}
          className="flex min-h-9 items-center gap-2 rounded-md px-1.5 text-destructive hover:bg-muted max-sm:min-h-10">
          <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DOT.bad)} />Setup unavailable · Retry
        </button>
      </li>}
    </ul>}
  </section>
}
