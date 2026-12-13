'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api, FIELD_CLASS, malaysiaTime } from './api'

interface NamedOption { id: string; name: string }
export interface BookingCatalog { venues: NamedOption[]; classes: NamedOption[] }
interface StudentOption extends NamedOption { age: number; parent_name: string | null; contact_phone: string }
interface SessionOption {
  id: string; start_at: string; end_at?: string; venues: { name: string } | null; class_types: { name: string } | null
}

/** all: every scheduled session (coach assignments), not only trial ones. valueLabel names a value set before the picker loaded. */
export function BookingPicker({ kind, label, value, onChange, catalog, all, valueLabel }: {
  kind: 'students' | 'sessions'; label: string; value: string; onChange: (id: string) => void; catalog: BookingCatalog
  all?: boolean; valueLabel?: string
}) {
  const [search, setSearch] = useState('')
  const [date, setDate] = useState('')
  const [venue, setVenue] = useState('')
  const [classType, setClassType] = useState('')
  const [page, setPage] = useState(0)
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState(value && valueLabel ? { id: value, label: valueLabel } : undefined)
  const [result, setResult] = useState<{ query: string; data: { rows: (StudentOption | SessionOption)[]; more: boolean } | null }>()
  const query = new URLSearchParams({ kind, q: search, date, venue, classType, page: String(page), ...(all ? { scope: 'all' } : {}) }).toString()
  const current = result?.query === query ? result : undefined

  useEffect(() => {
    let active = true
    const timer = window.setTimeout(() => {
      void api<{ rows: (StudentOption | SessionOption)[]; more: boolean }>(`/api/bookings/options?${query}`)
        .then(data => { if (active) setResult({ query, data }) })
    }, 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [query, retry])

  const options = (current?.data?.rows ?? []).map(row => ({
    id: row.id,
    label: 'name' in row
      ? [`${row.name} (${row.age})`, row.parent_name, row.contact_phone].filter(Boolean).join(' · ')
      : [malaysiaTime(row.start_at) + (row.end_at ? " – " + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kuala_Lumpur', hour: 'numeric', minute: '2-digit' }).format(new Date(row.end_at)) : ""), row.venues?.name, row.class_types?.name].filter(Boolean).join(' · '),
  }))
  if (selected?.id === value && !options.some(option => option.id === value)) options.unshift(selected)
  function resetSelection() {
    setPage(0)
    setSelected(undefined)
    if (value) onChange('')
  }
  const filtered = page > 0 || (kind === 'students' ? search : date || venue || classType)
  const empty = filtered ? 'No matches' : kind === 'students' ? 'No students yet' : 'No upcoming sessions'

  return (
    <div role="group" aria-label={label} className="@container min-w-0 space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      {kind === 'students' ? (
        <input type="search" aria-label="Search students" placeholder="Search by name or phone" className={FIELD_CLASS} value={search} maxLength={100}
          onChange={e => { setSearch(e.target.value); resetSelection() }} />
      ) : (
        <div className="grid grid-cols-2 gap-1 @md:grid-cols-3">
          <input aria-label={`${label} date`} type="date" className={`${FIELD_CLASS} col-span-2 @md:col-span-1`} value={date} onChange={e => { setDate(e.target.value); resetSelection() }} />
          <select aria-label={`${label} venue`} className={FIELD_CLASS} value={venue} onChange={e => { setVenue(e.target.value); resetSelection() }}>
            <option value="">Any venue</option>
            {catalog.venues.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
          </select>
          <select aria-label={`${label} class`} className={FIELD_CLASS} value={classType} onChange={e => { setClassType(e.target.value); resetSelection() }}>
            <option value="">Any class</option>
            {catalog.classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      )}
      <select aria-label={label} required className={FIELD_CLASS} value={value} onChange={e => {
        const id = e.target.value
        setSelected(options.find(option => option.id === id))
        onChange(id)
      }}>
        <option value="">{!current ? 'Loading…' : current.data?.rows.length === 0 ? empty : `Choose ${label.toLowerCase()}`}</option>
        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
      {value && <p className="break-words text-xs text-muted-foreground">{options.find(option => option.id === value)?.label}</p>}
      {current?.data?.rows.length === 0 && !filtered && (
        <Link href={kind === 'students' ? '/academy?tab=students' : '/academy?tab=class_sessions'} className="inline-block text-xs underline">
          {kind === 'students' ? 'Add students in Academy' : 'Open sessions in Academy'}
        </Link>
      )}
      {current?.data === null && <button type="button" className="text-xs underline" onClick={() => setRetry(n => n + 1)}>Retry loading options</button>}
      {(page > 0 || current?.data?.more) && <div className="flex items-center gap-2 text-xs">
        <Button size="sm" type="button" variant="ghost" disabled={page === 0} onClick={() => setPage(n => n - 1)}>Previous</Button>
        <span>Page {page + 1}</span>
        <Button size="sm" type="button" variant="ghost" disabled={!current?.data?.more} onClick={() => setPage(n => n + 1)}>Next</Button>
      </div>}
    </div>
  )
}
