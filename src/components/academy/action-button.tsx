'use client'

import { useState, type ComponentProps } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Props = Omit<ComponentProps<typeof Button>, 'onClick'> & { onClick?: () => unknown; pending?: boolean }

/** Blocks repeat clicks and shows progress while its action (or the owning form) is running. */
export function ActionButton({ onClick, pending = false, disabled, children, ...props }: Props) {
  const [running, setRunning] = useState(false)
  const busy = pending || running
  return (
    <Button {...props} disabled={disabled || busy} aria-busy={busy || undefined}
      onClick={onClick && (async () => {
        setRunning(true)
        try { await onClick() } finally { setRunning(false) }
      })}>
      {busy && <Loader2 aria-hidden className="size-3.5 motion-safe:animate-spin" />}
      {children}
    </Button>
  )
}

/** Runs one form submission at a time; pair `pending` with an ActionButton of type submit. */
export function usePending() {
  const [pending, setPending] = useState(false)
  const run = async (action: () => Promise<unknown>) => {
    if (pending) return
    setPending(true)
    try { await action() } finally { setPending(false) }
  }
  return [pending, run] as const
}
