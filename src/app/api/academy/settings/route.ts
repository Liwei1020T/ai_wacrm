import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import {
  DEFAULT_REMINDERS, DEFAULT_TEMPLATES, REMINDER_PLACEHOLDERS, templateError, type TemplateLanguage,
} from '@/lib/ai/confirmation-template'

import { REPLY_MODELS } from '@/lib/academy/reply-models'
import { DEFAULT_REPLY_MODEL } from '@/lib/ai/defaults'
import { sections, settingsFields, type Section } from '@/lib/academy/settings-sections'

const DEFAULTS = { new_conversation_mode: 'HUMAN', daily_ai_turn_limit: null, coach_template_name: null, coach_template_language: 'en_US', coach_group_chat_id: null, agent_provider: null, fallback_model: null, agent_model: null, agent_instructions: null }
const LANGUAGES: TemplateLanguage[] = ['en', 'zh', 'ms']

/** The templates to store, or an error message. Unchanged defaults stay unsaved, so later improvements reach this account. */
function savedTemplates(input: unknown, defaults: Record<TemplateLanguage, string>, fields?: readonly string[]) {
  const templates: Partial<Record<TemplateLanguage, string>> = {}
  for (const l of LANGUAGES) {
    const text = (input as Record<string, unknown> | undefined)?.[l]
    if (text === undefined || text === null) continue
    const problem = typeof text === 'string' ? templateError(text, fields) : 'Template must be text'
    if (problem) return `${l}: ${problem}`
    if (text !== defaults[l]) templates[l] = text as string
  }
  return templates
}

export async function GET() {
  try {
    const { supabase } = await getCurrentAccount()
    const { data, error } = await supabase.from('business_settings').select('*').maybeSingle()
    if (error) return databaseError(error)
    const settings = data ?? DEFAULTS
    // The form shows the text that is actually sent: the saved template, else the built-in one.
    const shown = (saved: unknown, defaults: Record<TemplateLanguage, string>) =>
      Object.fromEntries(LANGUAGES.map(l => [l, (saved as Partial<Record<TemplateLanguage, string>> | undefined)?.[l] || defaults[l]]))
    return NextResponse.json({ settings: { ...settings,
      trial_confirmation_template: shown(data?.trial_confirmation_template, DEFAULT_TEMPLATES),
      trial_reminder_template: shown(data?.trial_reminder_template, DEFAULT_REMINDERS),
    } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, limited } = await requireAdminWrite()
    if (limited) return limited
    const input = await request.json().catch(() => null)
    const section = input?.section as Section | undefined
    if (section !== undefined && (typeof section !== 'string' || !Object.hasOwn(sections, section)
      || !Number.isSafeInteger(input.version) || sections[section].some(key => !Object.hasOwn(input, key)))) {
      return NextResponse.json({ error: 'Invalid settings section' }, { status: 400 })
    }
    const body = section ? { ...DEFAULTS, ...settingsFields(section, input) } : input
    // Empty = no daily limit (never read it as 0, which pauses the AI).
    const rawLimit = body?.daily_ai_turn_limit
    const limit = rawLimit === null || rawLimit === undefined || rawLimit === '' ? null : Number(rawLimit)
    const template = String(body?.coach_template_name ?? '').trim()
    const language = String(body?.coach_template_language ?? 'en_US')
    const group = String(body?.coach_group_chat_id ?? '').trim()
    const model = String(body?.agent_model ?? '').trim()
    const fallback = String(body?.fallback_model ?? '').trim()
    if (fallback && (!REPLY_MODELS.includes(fallback) || fallback === (model || DEFAULT_REPLY_MODEL))) {
      return NextResponse.json({ error: 'Select a different approved fallback model' }, { status: 400 })
    }
    const provider = model ? String(body?.agent_provider ?? '') : ''
    const instructions = String(body?.agent_instructions ?? '').trim()
    if (instructions.length > 4000) {
      return NextResponse.json({ error: 'AI instructions are limited to 4000 characters' }, { status: 400 })
    }
    // The worker sends every model to OpenCode Go (src/lib/ai/reply-model.ts).
    if (model && (provider !== 'opencode-go' || !/^[A-Za-z0-9._:/-]{1,100}$/.test(model))) {
      return NextResponse.json({ error: 'Choose a provider and a valid model id' }, { status: 400 })
    }
    if (!['AI', 'HUMAN'].includes(body?.new_conversation_mode) || (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 100000))
      || (template && !/^[a-z0-9_]{1,512}$/.test(template)) || (group && !/^\d+(-\d+)?@g\.us$/.test(group)) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) {
      return NextResponse.json({ error: 'Invalid settings' }, { status: 400 })
    }
    const templates = savedTemplates(body?.trial_confirmation_template, DEFAULT_TEMPLATES)
    const reminders = savedTemplates(body?.trial_reminder_template, DEFAULT_REMINDERS, REMINDER_PLACEHOLDERS)
    const problem = typeof templates === 'string' ? templates : typeof reminders === 'string' ? reminders : null
    if (problem) return NextResponse.json({ error: problem }, { status: 400 })
    const values = {
      account_id: accountId, new_conversation_mode: body.new_conversation_mode, daily_ai_turn_limit: limit,
      coach_template_name: template || null, coach_template_language: language, coach_group_chat_id: group || null, trial_confirmation_template: templates, trial_reminder_template: reminders,
      fallback_model: fallback || null, agent_provider: provider || null, agent_model: model || null, agent_instructions: instructions || null,
    }
    const table = supabaseAdmin().from('business_settings')
    const current = await table.select('edit_version').eq('account_id', accountId).maybeSingle()
    if (current.error) return databaseError(current.error)
    const expected = section ? input.version : current.data?.edit_version ?? 0
    const conflict = () => NextResponse.json({ error: 'Settings changed. Reload before saving again.' }, { status: 409 })
    if (expected !== (current.data?.edit_version ?? 0)) return conflict()
    const patch = { ...(section ? settingsFields(section, values) : values), edit_version: expected + 1 }
    const result = current.data
      ? await table.update(patch).eq('account_id', accountId).eq('edit_version', expected).select('edit_version').maybeSingle()
      : await table.insert({ account_id: accountId, ...patch }).select('edit_version').maybeSingle()
    if (result.error) return result.error.code === '23505' ? conflict() : databaseError(result.error)
    return result.data ? NextResponse.json({ ok: true, version: result.data.edit_version }) : conflict()
  } catch (error) {
    return toErrorResponse(error)
  }
}
