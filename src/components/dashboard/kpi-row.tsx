'use client'

import { useFormatter, useTranslations } from 'next-intl'

import {
  compare,
  ratio,
  seriesValues,
  type DashboardOverview,
} from '@/lib/dashboard/overview'
import type { TrialStats } from '@/lib/dashboard/trials'
import { KpiTile, KpiTileSkeleton, TargetBar } from './kpi-tile'
import { Sparkline } from './sparkline'
import { useFormatDuration } from './use-format-duration'

export function KpiRow({
  data,
  trials,
}: {
  data: DashboardOverview | null
  trials: TrialStats | null
}) {
  const t = useTranslations('Dashboard.overview.kpi')
  const format = useFormatter()
  const formatDuration = useFormatDuration()

  if (!data) {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }).map((_, i) => (
          <KpiTileSkeleton key={i} />
        ))}
      </div>
    )
  }

  const { kpis, replies, volume } = data
  const comparisonLabel = t(`vsPrevious.${data.days}`)
  const noShowRate = trials ? ratio(trials.noShow, trials.finished) : null
  const percent = (v: number) => format.number(v, { style: 'percent', maximumFractionDigits: 0 })

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <KpiTile
        title={t('newConversations')}
        info={t('newConversationsInfo')}
        value={format.number(kpis.newConversations)}
        change={compare(kpis.newConversations, kpis.newConversationsPrevious)}
        comparisonLabel={comparisonLabel}
        footer={<Sparkline values={seriesValues(volume.series, 'newConversations')} />}
      />
      <KpiTile
        title={t('medianReply')}
        info={t('medianReplyInfo')}
        value={replies.medianHuman == null ? t('none') : formatDuration(replies.medianHuman)}
        change={compare(replies.medianHuman, replies.medianHumanPrevious, true)}
        comparisonLabel={comparisonLabel}
        footer={<TargetBar value={replies.medianHuman} target={data.replyTargetMinutes} />}
      />
      <KpiTile
        title={t('resolved')}
        info={t('resolvedInfo')}
        value={format.number(kpis.resolved)}
        change={compare(kpis.resolved, kpis.resolvedPrevious)}
        comparisonLabel={comparisonLabel}
        footer={<Sparkline values={seriesValues(volume.series, 'resolved')} />}
      />
      <KpiTile
        title={t('trialsBooked')}
        info={t('trialsBookedInfo')}
        value={trials ? format.number(trials.booked) : t('none')}
        change={compare(trials?.booked ?? null, trials?.bookedPrevious ?? null)}
        comparisonLabel={comparisonLabel}
        footer={null}
      />
      <KpiTile
        title={t('noShowRate')}
        info={t('noShowRateInfo')}
        value={noShowRate == null ? t('none') : percent(noShowRate)}
        change={compare(null, null)}
        comparisonLabel={comparisonLabel}
        footer={
          <p className="pt-3 text-xs text-muted-foreground tabular-nums">
            {trials?.finished
              ? t('noShowOfFinished', { noShow: format.number(trials.noShow), finished: format.number(trials.finished) })
              : t('noFinishedTrials')}
          </p>
        }
      />
    </div>
  )
}
