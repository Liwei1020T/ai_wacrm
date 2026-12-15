'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Search } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useCan } from '@/hooks/use-can'
import { useTableRefresh } from '@/hooks/use-table-refresh'
import { KNOWLEDGE_CATEGORIES, KNOWLEDGE_LANGUAGES } from '@/lib/ai/knowledge-meta'
import { WHOLE_KNOWLEDGE_CHARS } from '@/lib/ai/knowledge-search'
import { isBlankTemplate } from '@/lib/academy/views'
import { cn } from '@/lib/utils'
import { handoffReasonText } from '@/lib/inbox/handoff-reason'
import { ActionButton } from './action-button'
import { api, FIELD_CLASS, malaysiaTime } from './api'
import { LoadError, Notice } from './notice'

type Doc = { id: string; title: string; content: string; category: string; language: string | null; enabled: boolean; updated_at: string; index_state: string }
type Test = { simulate_booking: boolean; id: string; question: string; status: string; reply: string | null; handoff: string | null; sources: { title: string }[]; created_at: string }
type Draft = { id: string | null; title: string; content: string; category: string; language: string; enabled: boolean }

const CATEGORY: Record<string, string> = { FAQ: 'FAQ', POLICY: 'Policy', CLASS: 'Class info', GENERAL: 'General' }
const INDEX_LABEL: Record<string, string> = { PENDING: 'Index pending', KEYWORD_ONLY: 'Keywords only', FAILED: 'Index failed' }
const LANGUAGE: Record<string, string> = { en: 'English', zh: '中文', ms: 'Bahasa Melayu' }
const LIVE_TABLES = ['ai_knowledge_documents', 'ai_test_questions'] as const
const EMPTY: Draft = { id: null, title: '', content: '', category: 'FAQ', language: '', enabled: false }

export function KnowledgeBasePanel() {
  const canEdit = useCan('edit-settings')
  const [docs, setDocs] = useState<Doc[] | null>(null)
  const [tests, setTests] = useState<Test[]>([])
  const [failed, setFailed] = useState<string | null>(null)
  const [filter, setFilter] = useState('')
  const [category, setCategory] = useState('')
  const [compare, setCompare] = useState<Test[]>([])
  const [previous, setPrevious] = useState<Test | null>(null)
  const [simulate, setSimulate] = useState(false)
  const [asking, setAsking] = useState(false)
  const [question, setQuestion] = useState('')
  const [editing, setEditing] = useState<Draft | null>(null)
  const [busy, setBusy] = useState(false)
  const [semantic, setSemantic] = useState<boolean | null>(null)
  const [embeddingsKey, setEmbeddingsKey] = useState('')

  const load = useCallback(async () => {
    let reason = ''
    const [list, recent] = await Promise.all([
      api<{ documents: Doc[] }>('/api/ai/knowledge', 'GET', undefined, m => { reason = m }),
      api<{ questions: Test[] }>('/api/ai/knowledge/test'),
    ])
    setFailed(list ? null : reason)
    if (list) setDocs(list.documents)
    if (recent) setTests(recent.questions)
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  useTableRefresh(LIVE_TABLES, load)
  useEffect(() => {
    if (!canEdit) return
    void api<{ configured: boolean }>('/api/ai/knowledge/embeddings-key').then(r => setSemantic(r ? r.configured : null))
  }, [canEdit])

  async function setKey(key: string | null) {
    const saved = await api<{ configured: boolean }>('/api/ai/knowledge/embeddings-key', 'PUT', { key })
    if (!saved) return
    setSemantic(saved.configured)
    setEmbeddingsKey('')
    if (!saved.configured) { toast.success('Search by meaning is off'); return }
    const done = await api<{ reindexed?: number }>('/api/ai/knowledge/reindex', 'POST')
    toast.success(`Search by meaning is on${done?.reindexed !== undefined ? `; ${done.reindexed} documents re-indexed` : ''}`)
  }

  const sendsAll = docs !== null && docs.filter(d => d.enabled).reduce((total, d) => total + d.content.length, 0) <= WHOLE_KNOWLEDGE_CHARS
  const needle = filter.trim().toLowerCase()
  const visible = docs?.filter(d => (!category || d.category === category)
    && (!needle || d.title.toLowerCase().includes(needle) || d.content.toLowerCase().includes(needle)))

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!editing) return
    setBusy(true)
    const body = { title: editing.title, content: editing.content, category: editing.category, language: editing.language || null, enabled: editing.enabled }
    const result = await api<{ warning?: string }>(editing.id ? `/api/ai/knowledge/${editing.id}` : '/api/ai/knowledge', editing.id ? 'PATCH' : 'POST', body)
    setBusy(false)
    if (!result) return
    if (result.warning) toast.warning(result.warning)
    else toast.success('Saved')
    setEditing(null)
    await load()
  }

  const blank = docs?.filter(d => isBlankTemplate(d.content)) ?? []

  return (
    <section aria-label="Knowledge base" className="space-y-6">
      {canEdit && blank.length > 0 && (
        <Notice>
          <p className="w-full">{blank.length === 1 ? '1 document still has' : `${blank.length} documents still have`} unanswered questions, so the AI cannot answer them. Fill in the answers and tick “AI uses it”.</p>
          <div className="flex flex-wrap gap-1">
            {blank.map(d => <Button key={d.id} size="sm" variant="outline" onClick={() => setEditing({ ...d, language: d.language ?? '' })}>{d.title}</Button>)}
          </div>
        </Notice>
      )}
      {canEdit && <p className="text-sm text-muted-foreground">Bringing pages over from Notion? <Link href="/academy?tab=knowledge" className="underline">Open Notion import</Link>.</p>}
      <div className="space-y-3 rounded-lg border border-border p-4">
        <div>
          <h2 className="text-sm font-medium">Test a conversation</h2>
          <p className="text-sm text-muted-foreground">
            Ask what a parent might ask. The real AI answers with today&apos;s classes, prices and the enabled documents below. Use example details only. Up to five previous exchanges are included. No WhatsApp sends or bookings.
          </p>
        </div>
        {canEdit && !previous && <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={simulate} onChange={e => setSimulate(e.target.checked)} />
          Simulate an existing booking for Test Student in the first available session
        </label>}
        {previous && <div className="rounded-md bg-muted p-2 text-sm">Continuing · {previous.question}
          <Button variant="ghost" size="sm" onClick={() => setPrevious(null)}>Start over</Button></div>}
        {canEdit && (
          <form className="flex gap-2" onSubmit={async e => {
            e.preventDefault()
            if (asking) return
            setAsking(true)
            if (await api('/api/ai/knowledge/test', 'POST', { question, simulate, previousId: previous?.id })) {
              setQuestion(''); setPrevious(null); await load()
            }
            setAsking(false)
          }}>
            <input aria-label="Test question" placeholder="e.g. 试课要带什么？" maxLength={500} required value={question}
              onChange={e => setQuestion(e.target.value)} className={FIELD_CLASS} />
            <Button type="submit" disabled={asking || !question.trim()}>Ask</Button>
          </form>
        )}
        {compare.length > 0 && <div className="space-y-2">
          <div className="flex items-center justify-between"><h3>Compare answers</h3>
            <Button size="sm" variant="ghost" onClick={() => setCompare([])}>Clear comparison</Button></div>
          <div className="grid gap-2 sm:grid-cols-2">{compare.map(test => <div key={test.id} className="rounded-lg border p-3 text-sm">
            <p className="text-xs text-muted-foreground">{malaysiaTime(test.created_at)}</p>
            <strong>{test.question}</strong><p className="whitespace-pre-wrap break-words">{test.reply || handoffReasonText(test.handoff ?? '')}</p>
          </div>)}</div>
        </div>}
        {tests.length > 0 && (
          <ul className="space-y-2">
            {tests.map((t, index) => (
              <li key={t.id} className="rounded-md bg-muted/50 p-3 text-sm">
                <details open={index === 0}>
                <summary className="cursor-pointer font-medium">{t.simulate_booking && "Trial simulation · "}{t.question}</summary>
                <div className="max-w-prose">
                {t.status === 'PENDING' || t.status === 'PROCESSING'
                  ? <p role="status" className="text-muted-foreground motion-safe:animate-pulse">AI is answering…</p>
                  : t.status === 'FAILED'
                    ? <p className="text-destructive">No answer (the model failed or timed out). Try again.</p>
                    : (
                      <>
                        {t.reply && <p className="mt-1 whitespace-pre-wrap">{t.reply}</p>}
                        {t.handoff && <p className="mt-1 text-amber-600 dark:text-amber-400">Would hand this chat to staff ({handoffReasonText(t.handoff)}).</p>}
                      </>
                    )}
                {t.status === 'DONE' && <Button size="sm" variant="ghost"
                  onClick={() => setCompare(prev => [...prev.filter(x => x.id !== t.id), t].slice(-2))}>Compare</Button>}
                {canEdit && t.handoff === 'MISSING_INFO' && <Button size="sm" variant="outline"
                  onClick={() => setEditing({ ...EMPTY, title: t.question.slice(0, 200) })}>Draft missing FAQ</Button>}
                {canEdit && t.reply && <Button size="sm" variant="outline" onClick={() => {
                  setPrevious(t)
                  document.querySelector<HTMLInputElement>('[aria-label="Test question"]')?.focus()
                }}>Ask a follow-up</Button>}
                {t.status === 'DONE' && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t.sources.length ? `Provided to AI: ${[...new Set(t.sources.map(s => s.title))].join(' · ')}` : 'No knowledge document matched.'}
                  </p>
                )}
                </div>
                </details>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canEdit && semantic !== null && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border p-3 text-sm">
          <span className="font-medium">Document search</span>
          <span className="text-muted-foreground">
            {sendsAll
              ? `not needed: every reply gets all documents, up to ${WHOLE_KNOWLEDGE_CHARS.toLocaleString('en')} characters`
              : semantic ? 'by meaning and keywords' : 'keywords only'}
          </span>
          <div className="flex-1" />
          {semantic ? (
            <ActionButton size="sm" variant="ghost" onClick={async () => {
              if (window.confirm('Turn off search by meaning? The AI falls back to keyword search.')) await setKey(null)
            }}>Turn off</ActionButton>
          ) : !sendsAll && (
            <form className="flex w-full gap-2 sm:w-auto" onSubmit={async e => { e.preventDefault(); await setKey(embeddingsKey) }}>
              <input type="password" autoComplete="off" aria-label="OpenCode Go key for search by meaning" placeholder="OpenCode Go key"
                value={embeddingsKey} onChange={e => setEmbeddingsKey(e.target.value)} className={cn(FIELD_CLASS, 'sm:w-64')} />
              <Button type="submit" variant="outline" disabled={!embeddingsKey.trim()}>Turn on</Button>
            </form>
          )}
        </div>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <input aria-label="Search knowledge" placeholder="Search…" value={filter} onChange={e => setFilter(e.target.value)} className={`${FIELD_CLASS} pl-8`} />
          </div>
          <select aria-label="Category" value={category} onChange={e => setCategory(e.target.value)} className={cn(FIELD_CLASS, 'w-auto')}>
            <option value="">All categories</option>
            {KNOWLEDGE_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY[c]}</option>)}
          </select>
          {visible && <span role="status" className="text-sm text-muted-foreground tabular-nums">{visible.length} {visible.length === 1 ? 'document' : 'documents'}</span>}
          <div className="flex-1" />
          {canEdit && <Button onClick={() => setEditing(EMPTY)}>Add document</Button>}
        </div>

        {failed !== null ? <LoadError message={failed} onRetry={() => void load()} />
          : !visible ? <div role="status" aria-label="Loading" className="h-24 rounded-lg bg-muted motion-safe:animate-pulse" />
          : visible.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              {docs!.length ? 'No documents match.' : 'No documents yet. Add FAQs, rules and class descriptions the AI may use. Prices and timetables come from Academy records, not from here.'}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title</TableHead><TableHead className="hidden sm:table-cell">Category</TableHead><TableHead className="hidden sm:table-cell">Language</TableHead>
                    <TableHead>AI uses it</TableHead><TableHead className="hidden sm:table-cell">Updated</TableHead>
                    {canEdit && <TableHead><span className="sr-only">Actions</span></TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visible.map(d => (
                    <TableRow key={d.id} className={d.enabled ? undefined : 'text-muted-foreground'}>
                      <TableCell className="max-w-40 truncate sm:max-w-72" title={d.title}>{d.title}{d.enabled && INDEX_LABEL[d.index_state] && <span className="ml-2 text-xs text-muted-foreground">{INDEX_LABEL[d.index_state]}</span>}</TableCell>
                      <TableCell className="hidden sm:table-cell">{CATEGORY[d.category] ?? d.category}</TableCell>
                      <TableCell className="hidden sm:table-cell">{d.language ? LANGUAGE[d.language] : 'Any'}</TableCell>
                      <TableCell>
                        <input type="checkbox" aria-label={`AI uses ${d.title}`} checked={d.enabled} disabled={!canEdit}
                          onChange={async e => { if (await api(`/api/ai/knowledge/${d.id}`, 'PATCH', { enabled: e.target.checked })) await load() }} />
                      </TableCell>
                      <TableCell className="hidden sm:table-cell whitespace-nowrap">{malaysiaTime(d.updated_at)}</TableCell>
                      {canEdit && (
                        <TableCell className="text-right whitespace-nowrap">
                          <Button size="sm" variant="ghost" aria-label={`Edit ${d.title}`} onClick={() => setEditing({ ...d, language: d.language ?? '' })}>Edit</Button>
                          <ActionButton size="sm" variant="ghost" aria-label={`Delete ${d.title}`} onClick={async () => {
                            if (window.confirm(`Delete "${d.title}"?`) && await api(`/api/ai/knowledge/${d.id}`, 'DELETE')) await load()
                          }}>Delete</ActionButton>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
      </div>

      <Dialog open={editing !== null} onOpenChange={open => !open && setEditing(null)}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader><DialogTitle>{editing?.id ? 'Edit document' : 'Add document'}</DialogTitle></DialogHeader>
          {editing && (
            <form onSubmit={save} className="space-y-3">
              <div className="space-y-1">
                <label htmlFor="kb-title" className="text-sm font-medium">Title *</label>
                <input id="kb-title" required maxLength={200} value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} className={FIELD_CLASS} />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor="kb-category" className="text-sm font-medium">Category</label>
                  <select id="kb-category" value={editing.category} onChange={e => setEditing({ ...editing, category: e.target.value })} className={FIELD_CLASS}>
                    {KNOWLEDGE_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY[c]}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="kb-language" className="text-sm font-medium">Language</label>
                  <select id="kb-language" value={editing.language} onChange={e => setEditing({ ...editing, language: e.target.value })} className={FIELD_CLASS}>
                    <option value="">Any / mixed</option>
                    {KNOWLEDGE_LANGUAGES.map(l => <option key={l} value={l}>{LANGUAGE[l]}</option>)}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="kb-content" className="text-sm font-medium">Content *</label>
                <textarea id="kb-content" required rows={12} value={editing.content} onChange={e => setEditing({ ...editing, content: e.target.value })}
                  className={`${FIELD_CLASS} h-auto py-2`} />
                <p className="text-xs text-muted-foreground">Write it the way you would explain it to a parent. Do not put prices or class times here; the AI takes them from Academy.</p>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={editing.enabled} onChange={e => setEditing({ ...editing, enabled: e.target.checked })} />
                AI uses this document
              </label>
              <details className="rounded-lg border p-3">
                <summary className="cursor-pointer">Preview document before publishing</summary>
                <h3 className="mt-2 font-medium">{editing.title}</h3>
                <p className="whitespace-pre-wrap break-words">{editing.content}</p>
              </details>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
                <Button type="submit" disabled={busy}>{busy ? 'Saving…' : editing.enabled ? 'Save and enable for AI' : 'Save as draft'}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  )
}
