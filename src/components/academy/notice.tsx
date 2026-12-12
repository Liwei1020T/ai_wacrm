/** Something an admin still has to fill in, with the way to do it. */
export function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
      {children}
    </div>
  )
}
