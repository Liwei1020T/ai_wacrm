import { Button } from '@/components/ui/button'

/** A failed load, with the server's reason when there is one, and a way to try again. */
export function LoadError({ message, onRetry }: { message?: string | null; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
      <span>Could not load{message ? `: ${message}` : '.'}</span>
      <Button size="sm" variant="outline" className="max-sm:min-h-10" onClick={onRetry}>Retry</Button>
    </div>
  )
}

/** Something an admin still has to fill in, with the way to do it. */
export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
      {children}
    </div>
  )
}
