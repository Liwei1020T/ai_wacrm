'use client'

import Link from 'next/link'
import { AlertTriangle, CalendarCheck } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'

import { buttonVariants } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { TrialStats } from '@/lib/dashboard/trials'
import { EmptyState } from './empty-state'
import { Skeleton } from './skeleton'

export function TrialsCard({ stats }: { stats: TrialStats | null }) {
  const t = useTranslations('Dashboard.overview.trials')
  const locale = useLocale()
  const when = new Intl.DateTimeFormat(locale, {
    weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kuala_Lumpur',
  })

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
        <CardDescription>{t('description')}</CardDescription>
        <CardAction>
          <Link href="/trials" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            {t('link')}
          </Link>
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {!stats ? (
          <Skeleton className="h-44 w-full" />
        ) : (
          <>
            {stats.needCoach > 0 && (
              <Link href="/trials?tasks=coach" className="flex items-center gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <AlertTriangle className="size-4 shrink-0" aria-hidden />
                {t('needCoach', { count: stats.needCoach })}
              </Link>
            )}
            {stats.upcoming.length === 0 ? (
              <EmptyState icon={CalendarCheck} title={t('empty')} hint={t('emptyHint')} className="flex-1" />
            ) : (
              <ul className="divide-y divide-border text-sm">
                {stats.upcoming.map((trial) => (
                  <li key={trial.id} className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 py-2">
                    <span className="tabular-nums text-muted-foreground">{when.format(new Date(trial.startAt))}</span>
                    <span className="min-w-0">
                      <Link href={`/trials?booking=${trial.id}#bookings`} className="block truncate text-foreground underline">
                        {trial.student}
                        {trial.age != null && <span className="text-muted-foreground"> · {trial.age}</span>}
                      </Link>
                      <span className="block truncate text-xs text-muted-foreground">
                        {[trial.className, trial.venue].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {stats.upcomingTotal > stats.upcoming.length && (
              <p className="text-xs text-muted-foreground">{t('more', { count: stats.upcomingTotal - stats.upcoming.length })}</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
