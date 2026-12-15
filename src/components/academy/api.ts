import { toast } from 'sonner'

/** JSON request that surfaces the server's message; resolves null on failure. */
/** onError replaces the toast, for forms that show the message next to their fields. */
export async function api<T = Record<string, unknown>>(url: string, method = 'GET', body?: unknown,
  onError: (message: string) => void = message => toast.error(message)): Promise<T | null> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      onError(data.error ?? 'Request failed')
      return null
    }
    return data as T
  } catch {
    onError('Network error')
    return null
  }
}

/** One look for every block on the Trials page: a card with a titled header strip. */
export const PANEL_CLASS = 'rounded-lg border border-border bg-card'
export const PANEL_HEADER_CLASS = 'flex flex-wrap items-center gap-2 border-b border-border px-4 py-3'

export const FIELD_CLASS =
  'h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-foreground outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary'

const malaysiaClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
})
export const malaysiaTime = (iso: string) => malaysiaClock.format(new Date(iso))
// Business dates and clock times are Kuala Lumpur's, whatever the computer's time zone is.
const malaysiaDayKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })
/** YYYY-MM-DD in Kuala Lumpur. */
export const malaysiaDay = (when: string | number | Date) => malaysiaDayKey.format(new Date(when))
const malaysiaHm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** HH:mm in Kuala Lumpur. */
export const malaysiaHourMinute = (iso: string) => malaysiaHm.format(new Date(iso))
/** CONFIRMED → Confirmed, NO_SHOW → No show */
export const statusText = (value: string) => value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ')
export const RINGGIT = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' })
