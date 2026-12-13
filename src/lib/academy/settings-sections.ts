export const sections = {
  replies: ['new_conversation_mode', 'daily_ai_turn_limit', 'agent_provider', 'fallback_model', 'agent_model', 'agent_instructions'],
  coaches: ['coach_group_chat_id', 'coach_template_name', 'coach_template_language'],
  confirmation: ['trial_confirmation_template'],
  reminder: ['trial_reminder_template'],
} as const

export type Section = keyof typeof sections
export function settingsFields(section: Section, values: object) {
  return Object.fromEntries(sections[section].map(key => [key, Reflect.get(values, key)]))
}
