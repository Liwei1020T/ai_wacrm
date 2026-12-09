'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { ArrowDown, ArrowUp, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCan } from '@/hooks/use-can'
import { ENTITIES, toMalaysiaInput, type EntityName, type Field } from '@/lib/academy/entities'
import { toast } from 'sonner'
import { ActionButton } from './action-button'
import { api, FIELD_CLASS, malaysiaTime } from './api'

type Row = Record<string, unknown> & { id: string }
type Options = Record<string, Row[]>

function label(entity: EntityName, row: Row, options: Options): string {
  const nameOf = (target: string, id: unknown) => String(options[target]?.find(r => r.id === id)?.name ?? '')
  if (entity === 'class_sessions') return `${malaysiaTime(String(row.start_at))} · ${nameOf('class_types', row.class_type_id)}`
  if (entity === 'schedules') {
    const day = ENTITIES.schedules.fields.find(f => f.name === 'weekday')!.options![Number(row.weekday)]?.label
    return `${day} ${String(row.start_time).slice(0, 5)} · ${nameOf('class_types', row.class_type_id)} · ${nameOf('venues', row.venue_id)}`
  }
  return String(row[ENTITIES[entity].title] ?? row.id)
}

function show(field: Field, value: unknown, options: Options): string {
  if (value === null || value === undefined || value === '') return '—'
  if (field.type === 'boolean') return value ? 'Yes' : 'No'
  if (field.type === 'money') return RINGGIT.format(Number(value))
  if (field.type === 'time') return String(value).slice(0, 5)
  if (field.type === 'datetime') return malaysiaTime(String(value))
  if (field.type === 'select') return field.options?.find(o => o.value === String(value))?.label ?? String(value)
  if (field.type === 'ref') {
    const row = options[field.ref!]?.find(r => r.id === value)
    return row ? label(field.ref!, row, options) : '—'
  }
  return String(value)
}

const RINGGIT = new Intl.NumberFormat('en-MY', { style: 'currency', currency: 'MYR' })
const NUMERIC = new Set(['number', 'money'])
const sortKey = (field: Field, row: Row, options: Options) =>
  NUMERIC.has(field.type) ? Number(row[field.name] ?? -Infinity)
  : field.type === 'datetime' || field.type === 'select' && field.name === 'weekday' ? String(row[field.name] ?? '')
  : show(field, row[field.name], options)

function Cell({ field, value, options }: { field: Field; value: unknown; options: Options }) {
  const text = show(field, value, options)
  if (field.type !== 'boolean') return text
  return (
    <span className="inline-flex items-center gap-1.5">
      <span aria-hidden className={`size-1.5 rounded-full ${value ? 'bg-primary' : 'bg-muted-foreground/40'}`} />
      <span className={value ? '' : 'text-muted-foreground'}>{text}</span>
    </span>
  )
}

function draftFrom(entity: EntityName, row: Row | null) {
  return Object.fromEntries(ENTITIES[entity].fields.map(field => {
    const value = row?.[field.name]
    if (field.type === 'boolean') return [field.name, row ? Boolean(value) : ['active', 'notify'].includes(field.name)]
    if (value === null || value === undefined) return [field.name, '']
    if (field.type === 'datetime') return [field.name, toMalaysiaInput(String(value))]
    return [field.name, String(value)]
  }))
}

export function EntityPanel({ entity }: { entity: EntityName }) {
  const config = ENTITIES[entity]
  const canEdit = useCan('edit-settings')
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [options, setOptions] = useState<Options>({})
  const [filter, setFilter] = useState('')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [editing, setEditing] = useState<{ row: Row | null; values: Record<string, string | boolean> } | null>(null)
  const [busy, setBusy] = useState(false)
  const [sort, setSort] = useState<{ field: string; desc: boolean } | null>(null)

  const load = useCallback(async () => {
    const refs = new Set(config.fields.flatMap(f => f.ref ? [f.ref] : []))
    // Session and schedule labels need class and venue names.
    if (refs.has('schedules') || refs.has('class_sessions')) { refs.add('class_types'); refs.add('venues') }
    const [main, ...others] = await Promise.all(
      [entity, ...refs].map((name, i) => api<{ rows: Row[]; total: number }>(`/api/academy/${name}?page=${i ? 0 : page}`)),
    )
    setFailed(!main)
    setRows(main?.rows ?? [])
    setTotal(main?.total ?? 0)
    setOptions(Object.fromEntries([...refs].map((name, i) => [name, others[i]?.rows ?? []])))
  }, [config, entity, page])

  useEffect(() => { void Promise.resolve().then(load) }, [load])
  // Entity names are table names; referenced tables refresh the option labels too.
  const liveTables = useMemo(() => [entity, ...new Set(config.fields.flatMap(f => f.ref ? [f.ref] : []))], [entity, config])
  useTableRefresh(liveTables, load)

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return
    setBusy(true)
    const saved = await api(`/api/academy/${entity}`, editing.row ? 'PATCH' : 'POST',
      editing.row ? { ...editing.values, id: editing.row.id } : editing.values)
    setBusy(false)
    if (saved) { toast.success(editing.row ? 'Saved' : 'Added'); setEditing(null); await load() }
  }

  const filtered = rows?.filter(row => !filter
    || config.fields.some(f => show(f, row[f.name], options).toLowerCase().includes(filter.toLowerCase())))
  // shortcut: sorts the loaded page only (200 rows); move to server-side order if a list outgrows one page.
  const sortField = config.fields.find(f => f.name === sort?.field)
  const visible = filtered && sortField ? [...filtered].sort((a, b) => {
    const x = sortKey(sortField, a, options), y = sortKey(sortField, b, options)
    const order = typeof x === 'number' && typeof y === 'number' ? x - y
      : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' })
    return sort!.desc ? -order : order
  }) : filtered
  const toggleSort = (name: string) =>
    setSort(sort?.field === name ? (sort.desc ? null : { field: name, desc: true }) : { field: name, desc: false })

  return (
    <section aria-label={config.label} className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label={`Filter ${config.label}`} placeholder="Filter…" value={filter}
            onChange={e => setFilter(e.target.value)} className={`${FIELD_CLASS} pl-8`} />
        </div>
        {visible && !failed && (
          <span role="status" className="text-sm text-muted-foreground tabular-nums">
            {filter ? `${visible.length} of ${rows!.length}` : total > rows!.length ? `${rows!.length} of ${total}` : rows!.length} rows
          </span>
        )}
        <div className="flex-1" />
        {entity === 'class_sessions' && canEdit && (
          <ActionButton variant="outline" onClick={async () => {
            if (await api('/api/academy/class_sessions', 'POST', { generate: true })) toast.success('Sessions generated')
            await load()
          }}>Generate next 60 days</ActionButton>
        )}
        {canEdit && <Button onClick={() => setEditing({ row: null, values: draftFrom(entity, null) })}>Add</Button>}
      </div>

      {!visible ? (
          <div role="status" aria-label="Loading" className="space-y-2 rounded-lg border border-border p-3">
            {[0, 1, 2, 3, 4].map(i => <div key={i} className="h-5 rounded bg-muted motion-safe:animate-pulse" />)}
          </div>
        )
        : failed ? <p role="alert" className="text-sm text-destructive">Could not load. <button className="underline" onClick={() => void load()}>Retry</button></p>
        : visible.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            {filter ? 'No rows match this filter.' : `No ${config.label.toLowerCase()} yet.`}
          </p>
        )
        : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  {config.fields.map(f => (
                    <TableHead key={f.name} className={NUMERIC.has(f.type) ? 'text-right' : undefined}
                      aria-sort={sort?.field === f.name ? (sort.desc ? 'descending' : 'ascending') : undefined}>
                      <button type="button" onClick={() => toggleSort(f.name)}
                        className="inline-flex items-center gap-1 rounded hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {f.label}
                        {sort?.field === f.name && (sort.desc ? <ArrowDown aria-hidden className="size-3" /> : <ArrowUp aria-hidden className="size-3" />)}
                      </button>
                    </TableHead>
                  ))}
                  {canEdit && <TableHead><span className="sr-only">Actions</span></TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visible.map(row => (
                  <TableRow key={row.id}>
                    {config.fields.map(f => (
                      <TableCell key={f.name} title={show(f, row[f.name], options)}
                        className={NUMERIC.has(f.type) ? 'text-right tabular-nums' : 'max-w-56 truncate'}>
                        <Cell field={f} value={row[f.name]} options={options} />
                      </TableCell>
                    ))}
                    {canEdit && (
                      <TableCell className="text-right whitespace-nowrap">
                        <Button size="sm" variant="ghost" onClick={() => setEditing({ row, values: draftFrom(entity, row) })}>Edit</Button>
                        {config.deletable && (
                          <ActionButton size="sm" variant="ghost" onClick={async () => {
                            if (window.confirm('Remove this record?') && await api(`/api/academy/${entity}`, 'DELETE', { id: row.id })) await load()
                          }}>Remove</ActionButton>
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      {total > 200 && (
        <div className="flex items-center gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page + 1} of {Math.ceil(total / 200)}</span>
          <Button size="sm" variant="outline" disabled={(page + 1) * 200 >= total} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      <Dialog open={editing !== null} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>{editing?.row ? 'Edit' : 'Add'} · {config.label}</DialogTitle></DialogHeader>
          {editing && (
            <form onSubmit={save} className="space-y-3">
              {config.fields.map(field => {
                const id = `${entity}-${field.name}`
                const value = editing.values[field.name]
                const set = (next: string | boolean) =>
                  setEditing({ ...editing, values: { ...editing.values, [field.name]: next } })
                if (field.type === 'boolean') {
                  return (
                    <label key={field.name} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" checked={Boolean(value)} onChange={e => set(e.target.checked)} />
                      {field.label}
                    </label>
                  )
                }
                const choices = field.type === 'ref'
                  ? (options[field.ref!] ?? []).map(r => ({ value: r.id, label: label(field.ref!, r, options) }))
                  : field.options
                return (
                  <div key={field.name} className="space-y-1">
                    <label htmlFor={id} className="text-sm font-medium">{field.label}{field.required ? ' *' : ''}</label>
                    {choices ? (
                      <select id={id} required={field.required} value={String(value)} onChange={e => set(e.target.value)} className={FIELD_CLASS}>
                        <option value="">—</option>
                        {choices.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    ) : field.type === 'longtext' ? (
                      <textarea id={id} rows={3} value={String(value)} onChange={e => set(e.target.value)} className={`${FIELD_CLASS} h-auto py-2`} />
                    ) : (
                      <input id={id} name={field.name} required={field.required} value={String(value)} onChange={e => set(e.target.value)} className={FIELD_CLASS}
                        autoComplete="off" spellCheck={!/phone|url|code/.test(field.name)}
                        type={field.name.includes('phone') ? 'tel' : { date: 'date', time: 'time', datetime: 'datetime-local', number: 'number' }[field.type as string] ?? 'text'}
                        inputMode={field.type === 'money' ? 'decimal' : undefined} />
                    )}
                  </div>
                )
              })}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                <ActionButton type="submit" pending={busy}>Save</ActionButton>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
