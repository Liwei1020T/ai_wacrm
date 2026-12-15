'use client'

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'

import { createClient } from '@/lib/supabase/client'
import { useRealtime } from '@/hooks/use-realtime'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { Button } from '@/components/ui/button'
import { loadActivity } from '@/lib/dashboard/queries'
import type { ActivityItem } from '@/lib/dashboard/types'
import {

  loadOverview,
  needsSetup,
  parseOverviewRange,
  type DashboardOverview,
  type OverviewRange,
} from '@/lib/dashboard/overview'
import { derivePresence } from '@/lib/presence'
import { loadTrialStats, type TrialStats } from '@/lib/dashboard/trials'

import { DailyWork } from '@/components/dashboard/daily-work'
import { ActivityFeed } from '@/components/dashboard/activity-feed'
import { AttentionRow } from '@/components/dashboard/attention-row'
import { KpiRow } from '@/components/dashboard/kpi-row'
import { MessageVolumeCard } from '@/components/dashboard/message-volume-card'
import { OverviewHeader } from '@/components/dashboard/overview-header'
import { ReplyQueueCard } from '@/components/dashboard/reply-queue-card'
import { SetupChecklist } from '@/components/dashboard/setup-checklist'
import { TeamCard } from '@/components/dashboard/team-card'
import { TrialsCard } from '@/components/dashboard/trials-card'

const POLL_MS = 60_000
const REALTIME_DEBOUNCE_MS = 2_000
const TRIAL_TABLES = ['trial_bookings', 'action_items', 'class_sessions'] as const

export default function DashboardPage() {
  return (
    <Suspense fallback={null}>
      <DashboardPageInner />
    </Suspense>
  )
}

function DashboardPageInner() {
  const t = useTranslations('Dashboard.overview')
  const router = useRouter()
  const searchParams = useSearchParams()
  const range = parseOverviewRange(searchParams.get('range'))

  const [overview, setOverview] = useState<DashboardOverview | null>(null)
  const [trialFailure, setTrialFailure] = useState(false)
  const [trials, setTrials] = useState<{ days: OverviewRange; stats: TrialStats } | null>(null)
  const [failed, setFailed] = useState(false)
  const [activity, setActivity] = useState<ActivityItem[] | null>(null)
  const [activityLoading, setActivityLoading] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  const requestRef = useRef(0)
  const trialRequestRef = useRef(0)
  const debounceRef = useRef<number | null>(null)

  const refresh = useCallback((days: OverviewRange) => {
    const request = ++requestRef.current
    loadOverview(createClient(), days, 'Asia/Kuala_Lumpur')
      .then((data) => {
        if (request !== requestRef.current) return
        setOverview(data)
        setFailed(false)
        setNow(Date.now())
      })
      .catch((err) => {
        if (request !== requestRef.current) return
        console.error('[dashboard] overview failed:', err)
        setFailed(true)
      })
  }, [])

  const refreshTrials = useCallback(async () => {
    const request = ++trialRequestRef.current
    try {
      const stats = await loadTrialStats(createClient(), range)
      if (request !== trialRequestRef.current) return
      setTrialFailure(false)
      setTrials({ days: range, stats })
    } catch (err) {
      if (request === trialRequestRef.current) setTrialFailure(true)
      console.error('[dashboard] trials failed:', err)
    }
  }, [range])

  useEffect(() => {
    refresh(range)
    void Promise.resolve().then(refreshTrials)
  }, [range, refresh, refreshTrials])

  const [activityFailed, setActivityFailed] = useState(false)
  const [activityRetry, setActivityRetry] = useState(0)
  useEffect(() => {
    loadActivity(createClient(), 50)
      .then((items) => { setActivity(items); setActivityFailed(false) })
      .catch((err) => { console.error('[dashboard] activity failed:', err); setActivityFailed(true) })
      .finally(() => setActivityLoading(false))
  }, [activityRetry])

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNow(Date.now())
      if (document.visibilityState === 'visible') {
        refresh(range)
        void refreshTrials()
      }
    }, POLL_MS)
    return () => window.clearInterval(tick)
  }, [range, refresh, refreshTrials])

  useEffect(
    () => () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current)
    },
    [],
  )

  const scheduleRefresh = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current)
    debounceRef.current = window.setTimeout(() => refresh(range), REALTIME_DEBOUNCE_MS)
  }, [range, refresh])

  useRealtime({
    channelName: 'dashboard-overview',
    onMessageEvent: scheduleRefresh,
    onConversationEvent: scheduleRefresh,
  })
  useTableRefresh(TRIAL_TABLES, refreshTrials)

  const handleRangeChange = useCallback(
    (next: OverviewRange) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('range', String(next))
      setFailed(false)
      router.replace(`/dashboard?${params.toString()}`, { scroll: false })
    },
    [router, searchParams],
  )

  const data = overview?.days === range ? overview : null
  const trialStats = trials?.days === range ? trials.stats : null

  const onlineCount = useMemo(
    () =>
      (overview?.replies.team ?? []).filter(
        (m) => derivePresence(m.presence ?? undefined, m.lastSeenAt, now) === 'online',
      ).length,
    [overview, now],
  )

  if (failed && !data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <p className="text-sm text-muted-foreground">{t('loadFailed')}</p>
        <Button variant="outline" size="sm" onClick={() => refresh(range)}>
          {t('retry')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <OverviewHeader
        data={data}
        now={now}
        range={range}
        onRangeChange={handleRangeChange}
      />

      {failed && <p role="alert">Overview may be outdated. <Button onClick={() => refresh(range)}>Retry</Button></p>}
      {trialFailure && <p role="alert">Trial statistics unavailable. <Button onClick={refreshTrials}>Retry</Button></p>}
      <DailyWork />
      {data && needsSetup(data.setup) ? (
        <>
          <SetupChecklist setup={data.setup} />
          {!trialFailure && <TrialsCard stats={trialStats} />}
        </>
      ) : (
        <>
          <AttentionRow data={data} now={now} onlineCount={onlineCount} />
          <KpiRow data={data} trials={trialStats} />

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
            <MessageVolumeCard data={data} />
            <ReplyQueueCard data={data} now={now} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {!trialFailure && <TrialsCard stats={trialStats} />}
            <TeamCard data={data} now={now} />
          </div>

          <ActivityFeed items={activity} loading={activityLoading} failed={activityFailed} onRetry={() => setActivityRetry((n) => n + 1)} />
        </>
      )}
    </div>
  )
}
