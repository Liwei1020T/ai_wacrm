import { TrialsView } from '@/components/academy/trials-view'
import { isUuid } from '@/lib/api/v1/pagination'

export default async function TrialsPage({ searchParams }: { searchParams: Promise<{ booking?: string; result?: string; tasks?: string }> }) {
  const { booking, result, tasks } = await searchParams
  const bookingId = typeof booking === 'string' && isUuid(booking) ? booking : undefined
  const openResult = Boolean(bookingId && result === '1')
  return <TrialsView key={`${bookingId ?? ''}:${openResult}`} bookingId={bookingId} openResult={openResult} task={tasks} />
}
