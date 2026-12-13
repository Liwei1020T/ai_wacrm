'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useCan } from '@/hooks/use-can'
import { createClient } from '@/lib/supabase/client'
import { buttonVariants } from '@/components/ui/button'

const shortcuts = [
  ['Needs staff', '/inbox?filter=needs_staff'],
  ['Waiting for reply', '/inbox?filter=waiting'],
  ['Record attendance', '/trials?tasks=attendance'],
  ['Manual reminders', '/trials?tasks=reminder'],
  ['Delivery issues', '/trials?tasks=delivery'],
]

export function DailyWork() {
  const admin = useCan('edit-settings')
  const [checks, setChecks] = useState<string[][] | null>()
  const [retry, setRetry] = useState(0)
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
      setChecks([
        [config?.daily_ai_turn_limit === 0 ? 'AI paused' : config?.new_conversation_mode === 'AI' ? 'AI starts new chats' : 'Staff start new chats', 'settings'],
        [config?.coach_group_chat_id ? 'Coach group configured' : coaches.count + ' coaches opted in', 'settings#coach-notices-title'],
        [venues.count + ' venues missing address or map', 'venues'],
        [classes.count + ' classes missing descriptions', 'class_types'],
        [docs.count + ' active AI documents', 'knowledge_base'],
      ])
    })
    return () => { active = false }
  }, [admin, retry])
  return <section aria-label="Daily work" className="space-y-2 rounded-xl border bg-card p-3">
    <div className="flex flex-wrap gap-2">{shortcuts.map(([label, href]) =>
      <Link className={buttonVariants({ className: 'max-sm:min-h-10', variant: 'outline', size: 'sm' })} key={href} href={href}>{label}</Link>)}</div>
    {admin && <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
      {checks === null ? <button onClick={() => setRetry(n => n + 1)}>Setup unavailable · Retry</button>
        : checks?.map(([label, tab]) => <Link className="inline-flex items-center underline underline-offset-4 max-sm:min-h-10" key={tab} href={'/academy?tab=' + tab}>{label}</Link>)}
    </div>}
  </section>
}
