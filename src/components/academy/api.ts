import { toast } from 'sonner'

/** JSON request that surfaces the server's message; resolves null on failure. */
export async function api<T = Record<string, unknown>>(url: string, method = 'GET', body?: unknown): Promise<T | null> {
  try {
    const response = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
      toast.error(data.error ?? 'Request failed')
      return null
    }
    return data as T
  } catch {
    toast.error('Network error')
    return null
  }
}

export const FIELD_CLASS =
  'h-9 w-full rounded-lg border border-border bg-muted px-2.5 text-sm text-foreground outline-none focus-visible:border-primary focus-visible:ring-1 focus-visible:ring-primary'

export const malaysiaTime = (iso: string) => new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kuala_Lumpur', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
}).format(new Date(iso))
