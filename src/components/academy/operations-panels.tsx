'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { sections, settingsFields, type Section } from '@/lib/academy/settings-sections'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { META_ENABLED } from '@/lib/features'
import { DEFAULT_REPLY_MODEL } from '@/lib/ai/defaults'
import { ActionButton, usePending } from './action-button'
import { api, FIELD_CLASS, malaysiaTime } from './api'
import {
  DEFAULT_REMINDERS, DEFAULT_TEMPLATES, MAX_TEMPLATE_LENGTH, PLACEHOLDERS, REMINDER_PLACEHOLDERS, templateError, type TemplateLanguage,
} from '@/lib/ai/confirmation-template'

const muted = 'text-sm text-muted-foreground'
const card = 'rounded-lg border border-border p-4'
const help = 'mt-1 text-sm text-muted-foreground'

interface NotionDoc { id: string; title: string; content: string; status: string; content_hash: string; published_version: number; fetched_at: string }

export function KnowledgePanel() {
  const [data, setData] = useState<{ configured: boolean; documents: NotionDoc[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => setData(await api('/api/knowledge/notion')), [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  async function run(method: string, body?: unknown) {
    setBusy(true)
    await api('/api/knowledge/notion', method, body)
    setBusy(false)
    await load()
  }
  if (!data) return <p role="status" className={muted}>Loading…</p>
  return (
    <div className="max-w-2xl space-y-3">
      <section className={`${card} space-y-3`}>
        <div>
          <h2 className="text-sm font-medium">Import from Notion</h2>
          <p className={muted}>Pull pages from the Art Sport Notion workspace, then publish the ones the AI may use.</p>
        </div>
        {data.configured
          ? <Button disabled={busy} onClick={() => run('POST')}>{busy ? 'Working…' : 'Sync from Notion'}</Button>
          : <p role="status" className="text-sm">Notion is not connected yet. Ask your developer to set it up.</p>}
      </section>
      {data.configured && data.documents.length === 0 && <p className={muted}>No synced pages yet.</p>}
      {data.documents.map(doc => (
        <article key={doc.id} className={card}>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{doc.title}</h3>
            <Badge variant="outline">{doc.status}</Badge>
            <span className={muted}>v{doc.published_version} · fetched {malaysiaTime(doc.fetched_at)}</span>
          </div>
          <details className="mt-2">
            <summary className="cursor-pointer text-sm">Preview</summary>
            <pre className="mt-2 max-h-64 overflow-auto text-xs whitespace-pre-wrap">{doc.content}</pre>
          </details>
          <div className="mt-2 flex gap-2">
            <Button size="sm" disabled={busy || doc.status === 'PUBLISHED'}
              onClick={() => run('PATCH', { id: doc.id, decision: 'PUBLISH', contentHash: doc.content_hash })}>Publish</Button>
            <Button size="sm" variant="outline" disabled={busy || doc.status === 'REJECTED'}
              onClick={() => run('PATCH', { id: doc.id, decision: 'REJECT', contentHash: doc.content_hash })}>Reject / unpublish</Button>
          </div>
        </article>
      ))}
    </div>
  )
}

interface Connection {
  session_name: string; enabled: boolean; purpose: string; phone: string | null; status: string
  linked: { number: string; name: string | null } | null
}

const SESSION_STATUS: Record<string, string> = {
  WORKING: 'Connected', SCAN_QR_CODE: 'Waiting for QR scan', STARTING: 'Starting…', STOPPED: 'Stopped',
  FAILED: 'Failed', NOT_CREATED: 'Not set up yet', UNREACHABLE: 'WAHA server not reachable',
}
const PURPOSE: Record<string, string> = { CUSTOMER_SUPPORT: 'Customer support', COACH_NOTIFICATION: 'Coach notifications', BOTH: 'Customer support and coach notifications' }

export function ConnectionsPanel() {
  const [rows, setRows] = useState<Connection[] | null>(null)
  const [qr, setQr] = useState<Record<string, string>>({})
  const [form, setForm] = useState({ session: 'default', purpose: 'CUSTOMER_SUPPORT', phone: '', enabled: true })
  const [saving, runSave] = usePending()
  const load = useCallback(async () => {
    const data = await api<{ connections: Connection[] }>('/api/connections/waha')
    const connections = data?.connections ?? []
    setRows(connections)
    // A pairing code lasts well under a minute, so it is fetched again with every refresh.
    const codes = await Promise.all(connections.filter(row => row.status === 'SCAN_QR_CODE').map(async row =>
      [row.session_name, (await api<{ qr: string }>(`/api/connections/waha?qr=${encodeURIComponent(row.session_name)}`))?.qr ?? ''] as const))
    setQr(Object.fromEntries(codes))
  }, [])
  // The phone connects, drops and scans on its own time, so the status is re-read while the page is open.
  useEffect(() => {
    void Promise.resolve().then(load)
    const timer = setInterval(() => { if (!document.hidden) void load() }, 5_000)
    return () => clearInterval(timer)
  }, [load])
  const send = async (method: string, body: unknown) => {
    if (!await api('/api/connections/waha', method, body)) return false
    await load()
    return true
  }
  const command = (session: string, action: string, warning?: string) => async () => {
    if (!warning || window.confirm(warning)) await send('POST', { session, action })
  }
  return (
    <div className="space-y-4">
      <p className={muted}>This links the CRM to WhatsApp like WhatsApp Web (WAHA). It is unofficial: WhatsApp can restrict a number that uses it.</p>
      {!rows ? <p role="status" className={muted}>Loading…</p> : rows.length === 0 ? <p className={muted}>No WhatsApp session yet. Save one below, then press Start.</p>
        : rows.map(row => {
          const off = ['STOPPED', 'NOT_CREATED', 'FAILED'].includes(row.status)
          return (
            <section key={row.session_name} aria-label={`WhatsApp session ${row.session_name}`} className={`${card} space-y-3`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{row.session_name}</span>
                <Badge role="status" variant="outline" className={row.status === 'WORKING' ? 'border-primary/40 bg-primary-soft text-foreground' : row.status === 'FAILED' || row.status === 'UNREACHABLE' ? 'border-destructive/50 text-destructive' : undefined}>
                  {SESSION_STATUS[row.status] ?? row.status}
                </Badge>
                {!row.enabled && <Badge variant="outline">Disabled</Badge>}
              </div>
              <p className={muted}>
                {row.linked ? `${row.linked.number}${row.linked.name ? ` (${row.linked.name})` : ''}` : row.phone ?? 'No number yet'} · {PURPOSE[row.purpose] ?? row.purpose}
              </p>
              {row.status === 'SCAN_QR_CODE' && qr[row.session_name] && (
                <div className="space-y-2">
                  {/* eslint-disable-next-line @next/next/no-img-element -- short-lived data URL */}
                  <img src={qr[row.session_name]} alt="WhatsApp pairing QR code" width={256} height={256} className="size-64 bg-white p-2" />
                  <p className={muted}>On the phone: WhatsApp → Linked devices → Link a device, then scan this code.</p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {off && <ActionButton size="sm" onClick={command(row.session_name, 'start')}>Start</ActionButton>}
                {!off && <ActionButton size="sm" variant="outline" onClick={command(row.session_name, 'restart')}>Restart</ActionButton>}
                {!off && <ActionButton size="sm" variant="outline" onClick={command(row.session_name, 'stop',
                  `Stop WhatsApp session "${row.session_name}"? Customers will get no replies until it is started again.`)}>Stop</ActionButton>}
                {row.status === 'WORKING' && <ActionButton size="sm" variant="outline" className="text-destructive" onClick={command(row.session_name, 'logout',
                  'Log out of WhatsApp? The phone is unlinked and no replies are sent until someone scans a new QR code.')}>Log out</ActionButton>}
              </div>
            </section>
          )
        })}
      <details open={rows?.length === 0}>
        <summary className="cursor-pointer text-sm font-medium">Session settings</summary>
        <form className={`${card} mt-2 grid gap-2 sm:grid-cols-4`} onSubmit={e => { e.preventDefault(); void runSave(async () => { if (await send('PUT', form)) toast.success('Connection saved') }) }}>
          <label className="text-sm">Session<input required className={FIELD_CLASS} value={form.session} onChange={e => setForm({ ...form, session: e.target.value })} /></label>
          <label className="text-sm">Purpose
            <select className={FIELD_CLASS} value={form.purpose} onChange={e => setForm({ ...form, purpose: e.target.value })}>
              <option value="CUSTOMER_SUPPORT">Customer support</option>
              <option value="COACH_NOTIFICATION">Coach notifications</option>
              <option value="BOTH">Both</option>
            </select>
          </label>
          <label className="text-sm">Number (+60…)<input type="tel" name="phone" autoComplete="off" spellCheck={false} placeholder="+60123456789" className={FIELD_CLASS} value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></label>
          <div className="flex items-end gap-3">
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={form.enabled} onChange={e => setForm({ ...form, enabled: e.target.checked })} />Enabled</label>
            <ActionButton type="submit" pending={saving}>Save</ActionButton>
          </div>
        </form>
      </details>
    </div>
  )
}

interface Settings {
  edit_version?: number
  new_conversation_mode: string; daily_ai_turn_limit: number | null; coach_template_name: string | null; coach_template_language: string; coach_group_chat_id: string | null
  fallback_model: string | null; agent_provider: string | null; agent_model: string | null; agent_instructions: string | null
  trial_confirmation_template: Record<TemplateLanguage, string>
  trial_reminder_template: Record<TemplateLanguage, string>
}
const TEMPLATE_LANGUAGES: [TemplateLanguage, string][] = [['en', 'English'], ['zh', '中文'], ['ms', 'Bahasa Melayu']]

export function SettingsPanel() {
  const [form, setForm] = useState<Settings | null>(null)
  const [saving, runSave] = usePending()
  const [saved, setSaved] = useState<Settings | null>(null)
  const [failed, setFailed] = useState(false)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void api<{ settings: Settings }>('/api/academy/settings').then(d => {
      if (!active) return
      setFailed(!d)
      if (d) { setForm(d.settings); setSaved(d.settings) }
    })
    return () => { active = false }
  }, [retry])
  const dirty = form && saved ? (Object.keys(sections) as Section[]).filter(k =>
    JSON.stringify(settingsFields(k, form)) !== JSON.stringify(settingsFields(k, saved))) : []
  useEffect(() => {
    if (!dirty.length) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true }
    const leave = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('a[href], nav button') && !window.confirm('Discard unsaved settings?')) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', leave, true)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', leave, true) }
  }, [dirty.length])
  const [models, setModels] = useState<string[]>([])
  useEffect(() => { void api<{ models: string[] }>('/api/academy/models').then(d => d && setModels(d.models)) }, [])
  if (failed) return <p role="alert">Settings unavailable. <Button onClick={() => setRetry(n => n + 1)}>Retry</Button></p>
  if (!form || !saved) return (
    <div role="status" aria-label="Loading AI settings" className="max-w-2xl space-y-3 rounded-lg border border-border p-4">
      {[0, 1, 2, 3].map(i => <div key={i} className="h-9 rounded bg-muted motion-safe:animate-pulse" />)}
    </div>
  )
  const primary = form.agent_model || DEFAULT_REPLY_MODEL
  const duplicate = form.fallback_model === primary
  const save = (section: Section) => runSave(async () => {
    if (section === 'replies' && duplicate) return
    if (section === 'replies' && form.new_conversation_mode === 'AI' && saved.new_conversation_mode !== 'AI'
      && !window.confirm('Enable automatic AI replies for new conversations?')) return
    const fields = settingsFields(section, form)
    const result = await api<{ version: number }>('/api/academy/settings', 'PUT', { section, version: saved.edit_version ?? 0, ...fields })
    if (result) {
      setSaved({ ...saved, ...fields, edit_version: result.version })
      toast.success('Saved ' + section + ' settings')
    }
  })
  return (
    <div className="max-w-2xl space-y-4">
    {dirty.length > 0 && <p role="status" className="sticky top-0 z-10 rounded-lg border bg-card p-2 text-sm">Unsaved changes · {dirty.join(', ')}</p>}
    <form onSubmit={e => { e.preventDefault(); void save('replies') }}>
      <section aria-labelledby="ai-replies-title" className={`${card} space-y-4`}>
        <div>
          <h2 id="ai-replies-title" className="text-sm font-medium">WhatsApp AI replies</h2>
          <p className={help}>Applies to automatic replies and Inbox drafts. Test a question in <Link href="/academy?tab=knowledge_base" className="underline">Knowledge base</Link> or check replies and token usage in <Link href="/academy?tab=activity" className="underline">AI activity</Link>.</p>
        </div>
        <div>
          <label className="block text-sm">Extra instructions (optional)
            <textarea className={`${FIELD_CLASS} min-h-40`} maxLength={4000} aria-describedby="agent-instructions-help"
              value={form.agent_instructions ?? ''} placeholder="e.g. Be warm, like a real staff member. Keep replies short and ask one thing at a time. You can write this in 中文."
              onChange={e => setForm({ ...form, agent_instructions: e.target.value })} />
          </label>
          <p id="agent-instructions-help" className={help}>The AI already follows built-in rules for tone, booking, prices and handing over to staff. Add only what else you want; empty is fine.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm">New chats start with
            <select className={FIELD_CLASS} value={form.new_conversation_mode} onChange={e => setForm({ ...form, new_conversation_mode: e.target.value })}>
              <option value="HUMAN">Staff (safe during rollout)</option>
              <option value="AI">AI assistant</option>
            </select>
          </label>
          <div>
            <label className="block text-sm">Daily AI reply limit
              <input type="number" min={0} placeholder="No limit" aria-describedby="ai-limit-help" className={FIELD_CLASS} value={form.daily_ai_turn_limit ?? ''} onChange={e => setForm({ ...form, daily_ai_turn_limit: e.target.value === '' ? null : Number(e.target.value) })} />
            </label>
            <p id="ai-limit-help" className={help}>Empty means no limit. 0 turns the AI off.</p>
          </div>
        </div>
        <div>
          <label className="block text-sm">Reply model
            <select aria-describedby="ai-model-help" className={FIELD_CLASS} value={form.agent_model ?? ''}
              onChange={e => setForm({ ...form, agent_model: e.target.value || null, agent_provider: e.target.value ? 'opencode-go' : null })}>
              <option value="">Default ({DEFAULT_REPLY_MODEL})</option>
              {form.agent_model && !models.includes(form.agent_model) && <option value={form.agent_model}>{form.agent_model}</option>}
              {models.map(m => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="mt-3 block text-sm">Fallback model · OpenCode Go
            <select className={FIELD_CLASS} value={form.fallback_model ?? ''} aria-invalid={duplicate}
              aria-describedby="fallback-help" onChange={e => setForm({ ...form, fallback_model: e.target.value || null })}>
              <option value="">Off</option>
              {form.fallback_model && !models.includes(form.fallback_model) && <option value={form.fallback_model}>{form.fallback_model}</option>}
              {models.map(m => <option key={m} disabled={m === primary}>{m}</option>)}
            </select>
          </label>
          {duplicate
            ? <p id="fallback-help" role="alert" className="mt-1 text-sm text-destructive">This is now your reply model. Choose another fallback or select Off.</p>
            : <p id="fallback-help" className={help}>One alternate attempt on rate limits or service errors. Shares the same provider quota.</p>}
          <p id="ai-model-help"  className={help}>Only OpenCode Go models that passed a test here, pictures included, are listed. After saving, try a question in the knowledge base.</p>
        </div>
        <ActionButton type="submit" disabled={duplicate} pending={saving}>Save</ActionButton>
      </section>
    </form>
    <form onSubmit={e => { e.preventDefault(); void save('coaches') }}>
      <section aria-labelledby="coach-notices-title"  className={`${card} space-y-4`}>
        <h2 id="coach-notices-title" className="text-sm font-medium">Trial notices to coaches</h2>
        <div>
          <label className="block text-sm">Coach WhatsApp group id
            <input className={FIELD_CLASS} aria-describedby="coach-group-help" value={form.coach_group_chat_id ?? ''} placeholder="120363…@g.us"
              onChange={e => setForm({ ...form, coach_group_chat_id: e.target.value })} />
          </label>
          <p id="coach-group-help" className={help}>Group delivery needs a WAHA coach or shared connection and an allow-listed group ID. No individual assignment is required. Without a group, only opted-in coaches receive notices.</p>
        </div>
        {META_ENABLED && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-sm">Meta template name
                <input className={FIELD_CLASS} aria-describedby="coach-template-help" value={form.coach_template_name ?? ''} onChange={e => setForm({ ...form, coach_template_name: e.target.value })} />
              </label>
              <p id="coach-template-help" className={help}>Approved template with 6 body variables.</p>
            </div>
            <label className="block text-sm">Template language
              <input className={FIELD_CLASS} value={form.coach_template_language} onChange={e => setForm({ ...form, coach_template_language: e.target.value })} />
            </label>
          </div>
        )}
        <ActionButton type="submit" pending={saving}>Save</ActionButton>
      </section>
    </form>
    <TemplateEditor id="trial-template" title="Trial confirmation message" fields={PLACEHOLDERS}
      intro="Sent to the parent once a trial is confirmed. Fields in braces are filled in for each booking; a line whose field is empty is left out."
      value={form.trial_confirmation_template} defaults={DEFAULT_TEMPLATES} saving={saving} onSave={() => save('confirmation')}
      onChange={value => setForm({ ...form, trial_confirmation_template: value })} />
    <TemplateEditor id="reminder-template" title="Day-before reminder" fields={REMINDER_PLACEHOLDERS}
      intro={`Sent from 10:00 the day before each trial, in the parent's language, unless the chat is owned by staff or WhatsApp is unavailable.${META_ENABLED ? ' Meta chats outside the service window go to the trial workbench for manual follow-up.' : ''}`}
      value={form.trial_reminder_template} defaults={DEFAULT_REMINDERS} saving={saving} onSave={() => save('reminder')}
      onChange={value => setForm({ ...form, trial_reminder_template: value })} />
    </div>
  )
}

function TemplateEditor({ id, title, intro, fields, value, defaults, saving, onSave, onChange }: {
  id: string; title: string; intro: string; fields: readonly string[]
  value: Record<TemplateLanguage, string>; defaults: Record<TemplateLanguage, string>
  saving: boolean; onSave: () => void; onChange: (value: Record<TemplateLanguage, string>) => void
}) {
  const [language, setLanguage] = useState<TemplateLanguage>('en')
  const template = value[language]
  const setTemplate = (text: string) => onChange({ ...value, [language]: text })
  const problem = templateError(template, fields)
  return (
    <form className={`${card} max-w-2xl space-y-3`} aria-labelledby={`${id}-title`}
      onSubmit={e => { e.preventDefault(); if (!problem) onSave() }}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`${id}-title`} className="text-sm font-medium">{title}</h3>
        <div role="tablist" aria-label="Message language" className="flex gap-1">
          {TEMPLATE_LANGUAGES.map(([code, name]) => (
            <Button key={code} type="button" role="tab" aria-selected={language === code} size="sm"
              variant={language === code ? 'secondary' : 'ghost'} onClick={() => setLanguage(code)}>{name}</Button>
          ))}
        </div>
      </div>
      <p className={muted}>{intro} Fields: {fields.map(f => `{${f}}`).join(' ')}</p>
      <textarea aria-label={`${title}, ${TEMPLATE_LANGUAGES.find(([c]) => c === language)?.[1]}`}
        aria-invalid={Boolean(problem)} aria-describedby={`${id}-status`}
        className={`${FIELD_CLASS} ${id === 'trial-template' ? 'min-h-96' : 'min-h-56'} font-mono text-[13px] leading-relaxed`} maxLength={MAX_TEMPLATE_LENGTH}
        value={template} onChange={e => setTemplate(e.target.value)} />
      <p id={`${id}-status`} className={problem ? 'text-sm text-destructive' : muted} aria-live="polite">
        {problem ?? `${template.length} / ${MAX_TEMPLATE_LENGTH}`}
      </p>
      {id === 'reminder-template' && !problem && <details className="rounded-md border border-border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Preview with sample details</summary>
        <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{template.replace(/\{(\w+)\}/g, (token, key: string) =>
          ({ name: 'Parent', student: 'Student', date: '12 Dec', time: '4:00 PM', venue: 'Sample court', class: 'Sample class' } as Record<string, string>)[key] ?? token)}</p>
      </details>}
      <div className="flex gap-2">
        <ActionButton type="submit" pending={saving} disabled={Boolean(problem)}>Save</ActionButton>
        <Button type="button" variant="ghost" disabled={template === defaults[language]}
          onClick={() => setTemplate(defaults[language])}>Restore default</Button>
      </div>
    </form>
  )
}
