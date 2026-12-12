export const TRIAL_TASK_OUTCOMES = {
  CONTACTED: 'Contacted',
  DELIVERED: 'Delivery confirmed',
  FOLLOW_UP: 'Needs follow-up',
} as const

export type TrialTaskOutcome = keyof typeof TRIAL_TASK_OUTCOMES

export function isTrialTaskOutcome(value: unknown): value is TrialTaskOutcome {
  return typeof value === 'string' && Object.hasOwn(TRIAL_TASK_OUTCOMES, value)
}
