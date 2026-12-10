import { NextResponse } from 'next/server'
import { databaseError, requireAdminWrite } from '@/lib/academy/http'
import { getCurrentAccount, toErrorResponse } from '@/lib/auth/account'
import { supabaseAdmin } from '@/lib/flows/admin-client'
import { DEFAULT_TEMPLATES, templateError, type TemplateLanguage } from '@/lib/ai/confirmation-template'

const DEFAULTS = { new_conversation_mode: 'HUMAN', daily_ai_turn_limit: 200, coach_template_name: null, coach_template_language: 'en_US', coach_group_chat_id: null, agent_provider: null, agent_model: null }
const LANGUAGES: TemplateLanguage[] = ['en', 'zh', 'ms']

export async function GET() {
  try {
    const { supabase } = await getCurrentAccount()
    const { data, error } = await supabase.from('business_settings').select('*').maybeSingle()
    if (error) return databaseError(error)
    const settings = data ?? DEFAULTS
    // The form shows the text that is actually sent: the saved template, else the built-in one.
    const saved = (data?.trial_confirmation_template ?? {}) as Partial<Record<TemplateLanguage, string>>
    const trial_confirmation_template = Object.fromEntries(LANGUAGES.map(l => [l, saved[l] || DEFAULT_TEMPLATES[l]]))
    return NextResponse.json({ settings: { ...settings, trial_confirmation_template } })
  } catch (error) {
    return toErrorResponse(error)
  }
}

export async function PUT(request: Request) {
  try {
    const { accountId, limited } = await requireAdminWrite()
    if (limited) return limited
    const body = await request.json().catch(() => null)
    const limit = Number(body?.daily_ai_turn_limit)
    const template = String(body?.coach_template_name ?? '').trim()
    const language = String(body?.coach_template_language ?? 'en_US')
    const group = String(body?.coach_group_chat_id ?? '').trim()
    const model = String(body?.agent_model ?? '').trim()
    const provider = model ? String(body?.agent_provider ?? '') : ''
    if (model && (!['deepseek', 'opencode-go'].includes(provider) || !/^[A-Za-z0-9._:/-]{1,100}$/.test(model))) {
      return NextResponse.json({ error: 'Choose a provider and a valid model id' }, { status: 400 })
    }
    if (!['AI', 'HUMAN'].includes(body?.new_conversation_mode) || !Number.isInteger(limit) || limit < 0 || limit > 100000
      || (template && !/^[a-z0-9_]{1,512}$/.test(template)) || (group && !/^\d+(-\d+)?@g\.us$/.test(group)) || !/^[a-z]{2}(_[A-Z]{2})?$/.test(language)) {
      return NextResponse.json({ error: 'Invalid settings' }, { status: 400 })
    }
    const templates: Partial<Record<TemplateLanguage, string>> = {}
    for (const l of LANGUAGES) {
      const text = body?.trial_confirmation_template?.[l]
      if (text === undefined || text === null) continue
      const problem = typeof text === 'string' ? templateError(text) : 'Template must be text'
      if (problem) return NextResponse.json({ error: `${l}: ${problem}` }, { status: 400 })
      // Unchanged defaults stay unsaved, so later improvements to the default still reach this account.
      if (text !== DEFAULT_TEMPLATES[l]) templates[l] = text
    }
    const { error } = await supabaseAdmin().from('business_settings').upsert({
      account_id: accountId, new_conversation_mode: body.new_conversation_mode, daily_ai_turn_limit: limit,
      coach_template_name: template || null, coach_template_language: language, coach_group_chat_id: group || null, trial_confirmation_template: templates,
      agent_provider: provider || null, agent_model: model || null,
    })
    return error ? databaseError(error) : NextResponse.json({ ok: true })
  } catch (error) {
    return toErrorResponse(error)
  }
}
