import { expect, it } from 'vitest'
import { sections, settingsFields } from './settings-sections'

it('never writes the reply mode with coach or template settings', () => {
  const form = { new_conversation_mode: 'AI', trial_reminder_template: { en: 'Reminder' } }
  expect(settingsFields('reminder', form)).toEqual({ trial_reminder_template: form.trial_reminder_template })
  const fields = Object.values(sections).flat()
  expect(new Set(fields).size).toBe(fields.length)
})
