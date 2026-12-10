'use client'

import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { ActionButton, usePending } from './action-button'
import { api, FIELD_CLASS, malaysiaTime } from './api'
import {
  DEFAULT_REMINDERS, DEFAULT_TEMPLATES, MAX_TEMPLATE_LENGTH, PLACEHOLDERS, REMINDER_PLACEHOLDERS, templateError, type TemplateLanguage,
} from '@/lib/ai/confirmation-template'

const muted = 'text-sm text-muted-foreground'
const card = 'rounded-lg border border-border p-4'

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
    <div className="space-y-3">
      {!data.configured && <p role="alert" className="text-sm">Notion is not connected. The server needs NOTION_TOKEN, NOTION_ROOT_PAGE_ID and ARTSPORT_ACCOUNT_ID.</p>}
      <Button disabled={busy || !data.configured} onClick={() => run('POST')}>{busy ? 'Working…' : 'Sync from Notion'}</Button>
      {data.documents.length === 0 && <p className={muted}>No synced pages yet.</p>}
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

interface Connection { session_name: string; enabled: boolean; purpose: string; phone: string | null; status: string }

export function ConnectionsPanel() {
  const [rows, setRows] = useState<Connection[] | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [form, setForm] = useState({ session: 'default', purpose: 'CUSTOMER_SUPPORT', phone: '', enabled: true })
  const [saving, runSave] = usePending()
  const load = useCallback(async () => {
    const data = await api<{ connections: Connection[] }>('/api/connections/waha')
    setRows(data?.connections ?? [])
  }, [])
  useEffect(() => { void Promise.resolve().then(load) }, [load])
  const send = async (method: string, body: unknown) => {
    if (!await api('/api/connections/waha', method, body)) return false
    await load()
    return true
  }
  return (
    <div className="space-y-4">
      <p className={muted}>The official Meta number is configured under Settings → WhatsApp. WAHA is unofficial: use a separate test number.</p>
      <form className={`${card} grid gap-2 sm:grid-cols-4`} onSubmit={e => { e.preventDefault(); void runSave(async () => { if (await send('PUT', form)) toast.success('Connection saved') }) }}>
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
      {!rows ? <p role="status" className={muted}>Loading…</p> : rows.length === 0 ? <p className={muted}>No WAHA sessions bound.</p>
        : rows.map(row => (
          <div key={row.session_name} className={`${card} flex flex-wrap items-center gap-2`}>
            <span className="font-medium">{row.session_name}</span>
            <Badge variant="outline" className={row.status === 'WORKING' ? 'border-primary/40 bg-primary-soft text-foreground' : row.status === 'FAILED' ? 'border-destructive/50 text-destructive' : undefined}>{row.status}</Badge>
            <span className={muted}>{row.purpose} · {row.phone ?? 'no number'} · {row.enabled ? 'enabled' : 'disabled'}</span>
            <div className="flex-1" />
            <ActionButton size="sm" variant="outline" onClick={() => send('POST', { session: row.session_name, action: 'start' })}>Start</ActionButton>
            <ActionButton size="sm" variant="outline" onClick={async () => {
              // Stopping drops the live WhatsApp link until someone restarts it.
              if (window.confirm(`Stop WhatsApp session "${row.session_name}"? Customers will get no replies until it is started again.`)) {
                await send('POST', { session: row.session_name, action: 'stop' })
              }
            }}>Stop</ActionButton>
            <ActionButton size="sm" variant="outline" onClick={async () => {
              const data = await api<{ qr: string }>(`/api/connections/waha?qr=${encodeURIComponent(row.session_name)}`)
              setQr(data?.qr ?? null)
            }}>Show QR</ActionButton>
          </div>
        ))}
      {qr && (
        <div className={card}>
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived data URL */}
          <img src={qr} alt="WhatsApp pairing QR code" width={256} height={256} className="size-64 bg-white p-2" />
          <Button size="sm" variant="ghost" onClick={() => setQr(null)}>Hide</Button>
        </div>
      )}
    </div>
  )
}

interface Settings {
  new_conversation_mode: string; daily_ai_turn_limit: number; coach_template_name: string | null; coach_template_language: string; coach_group_chat_id: string | null
  agent_provider: string | null; agent_model: string | null
  trial_confirmation_template: Record<TemplateLanguage, string>
  trial_reminder_template: Record<TemplateLanguage, string>
}
const TEMPLATE_LANGUAGES: [TemplateLanguage, string][] = [['en', 'English'], ['zh', '中文'], ['ms', 'Bahasa Melayu']]

export function SettingsPanel() {
  const [form, setForm] = useState<Settings | null>(null)
  const [saving, runSave] = usePending()
  useEffect(() => { void api<{ settings: Settings }>('/api/academy/settings').then(d => d && setForm(d.settings)) }, [])
  const [models, setModels] = useState<string[]>([])
  useEffect(() => { void api<{ models: string[] }>('/api/academy/models').then(d => d && setModels(d.models)) }, [])
  if (!form) return <p role="status" className={muted}>Loading…</p>
  const save = () => runSave(async () => { if (await api('/api/academy/settings', 'PUT', form)) toast.success('Saved') })
  return (
    <div className="space-y-4">
    <form className={`${card} max-w-md space-y-3`} onSubmit={e => { e.preventDefault(); void save() }}>
      <label className="block text-sm">New conversations start with
        <select className={FIELD_CLASS} value={form.new_conversation_mode} onChange={e => setForm({ ...form, new_conversation_mode: e.target.value })}>
          <option value="HUMAN">Human (safe during rollout)</option>
          <option value="AI">AI assistant</option>
        </select>
      </label>
      <label className="block text-sm">AI turns per day (0 disables AI)
        <input type="number" min={0} className={FIELD_CLASS} value={form.daily_ai_turn_limit} onChange={e => setForm({ ...form, daily_ai_turn_limit: Number(e.target.value) })} />
      </label>
      <fieldset className="space-y-2">
        <legend className="text-sm">AI reply model</legend>
        <select aria-label="Model provider" className={FIELD_CLASS} value={form.agent_provider ?? ''}
          onChange={e => setForm({ ...form, agent_provider: e.target.value || null, agent_model: e.target.value ? form.agent_model : null })}>
          <option value="">Default (Hermes configuration)</option>
          <option value="opencode-go">OpenCode Go</option>
          <option value="deepseek">DeepSeek</option>
        </select>
        {form.agent_provider && (
          <>
            <input aria-label="Model id" list="agent-models" required className={FIELD_CLASS} placeholder="e.g. deepseek-v4.1-flash"
              value={form.agent_model ?? ''} onChange={e => setForm({ ...form, agent_model: e.target.value })} />
            {form.agent_provider === 'opencode-go' && <datalist id="agent-models">{models.map(m => <option key={m} value={m} />)}</datalist>}
          </>
        )}
        <p className={muted}>Used for WhatsApp replies and the knowledge base test box. After saving, try a question there; if the provider has no key, the AI hands every chat to staff.</p>
      </fieldset>
      <label className="block text-sm">Coach WhatsApp group for trial notices (WAHA group id, e.g. 120363…@g.us)
        <input className={FIELD_CLASS} value={form.coach_group_chat_id ?? ''} placeholder="Not set: notices go to opted-in coaches"
          onChange={e => setForm({ ...form, coach_group_chat_id: e.target.value })} />
      </label>
      <label className="block text-sm">Approved Meta template for coach notices (6 body variables)
        <input className={FIELD_CLASS} value={form.coach_template_name ?? ''} onChange={e => setForm({ ...form, coach_template_name: e.target.value })} />
      </label>
      <label className="block text-sm">Template language
        <input className={FIELD_CLASS} value={form.coach_template_language} onChange={e => setForm({ ...form, coach_template_language: e.target.value })} />
      </label>
      <ActionButton type="submit" pending={saving}>Save</ActionButton>
    </form>
    <TemplateEditor id="trial-template" title="Trial confirmation message" fields={PLACEHOLDERS}
      intro="Sent to the parent once a trial is confirmed. Fields in braces are filled in for each booking; a line whose field is empty is left out."
      value={form.trial_confirmation_template} defaults={DEFAULT_TEMPLATES} saving={saving} onSave={save}
      onChange={value => setForm({ ...form, trial_confirmation_template: value })} />
    <TemplateEditor id="reminder-template" title="Day-before reminder" fields={REMINDER_PLACEHOLDERS}
      intro="Sent from 10:00 the day before each trial, in the parent's language, unless an admin has taken over the chat. {name} is the parent, or the student when the student is an adult."
      value={form.trial_reminder_template} defaults={DEFAULT_REMINDERS} saving={saving} onSave={save}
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
      <div className="flex gap-2">
        <ActionButton type="submit" pending={saving} disabled={Boolean(problem)}>Save</ActionButton>
        <Button type="button" variant="ghost" disabled={template === defaults[language]}
          onClick={() => setTemplate(defaults[language])}>Restore default</Button>
      </div>
    </form>
  )
}
