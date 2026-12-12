import { isUuid } from '@/lib/api/v1/pagination'

export const BOOKING_STATUSES = ['CONFIRMED', 'COMPLETED', 'CANCELLED', 'NO_SHOW']

export function bookingFilters(params: URLSearchParams) {
  const status = params.get('status') || ''
  const date = params.get('date') || ''
  const venue = params.get('venue') || ''
  const reference = params.get('reference')?.trim() ?? ''
  const classType = params.get('classType') || ''
  const iso = new Date(date + 'T00:00:00Z')
  if ((status && !BOOKING_STATUSES.includes(status))
    || (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000-') || !Number.isFinite(iso.getTime()) || iso.toISOString().slice(0, 10) !== date))
    || (venue && !isUuid(venue)) || (classType && !isUuid(classType))
    || (reference && !/^[a-z0-9-]{1,40}$/i.test(reference))) return null
  return { status, date, venue, reference, classType }
}
