// One definition drives both the admin forms and the server-side validation.
export type FieldType = 'text' | 'longtext' | 'number' | 'money' | 'date' | 'time' | 'datetime' | 'boolean' | 'select' | 'ref'

export interface Field {
  name: string
  label: string
  type: FieldType
  required?: boolean
  options?: { value: string; label: string }[]
  ref?: EntityName
  /** false: in the form only, not a table column. */
  list?: false
}

export interface Entity {
  label: string
  /** Column shown when another entity references this one. */
  title: string
  order: string
  fields: Field[]
  /** Rows are deactivated, not deleted, unless this is set. */
  deletable?: boolean
  /** Shown under “No … yet”: what to do next. */
  hint: string
}

const active: Field = { name: 'active', label: 'Active', type: 'boolean' }
const name: Field = { name: 'name', label: 'Name', type: 'text', required: true }
const ref = (field: string, label: string, target: EntityName, required = true): Field =>
  ({ name: field, label, type: 'ref', ref: target, required })
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
  .map((label, i) => ({ value: String(i), label }))

export type EntityName =
  | 'areas' | 'venues' | 'class_types' | 'pricing_plans' | 'schedules' | 'class_sessions'
  | 'coaches' | 'coach_assignments' | 'students'

export const ENTITIES: Record<EntityName, Entity> = {
  areas: { hint: 'Add an area first: every venue belongs to one.', label: 'Areas', title: 'name', order: 'name', fields: [{ name: 'code', label: 'Code (made from the name)', type: 'text', list: false }, name, active] },
  venues: { hint: 'Add the places where classes are held. Schedules need a venue.', label: 'Venues', title: 'name', order: 'name', fields: [ref('area_id', 'Area', 'areas'), name,
    { name: 'address', label: 'Address', type: 'longtext' }, { name: 'maps_url', label: 'Maps link (https)', type: 'text' }, active] },
  class_types: { hint: 'Add the classes you teach. Schedules and prices refer to them.', label: 'Classes', title: 'name', order: 'name', fields: [name,
    { name: 'description', label: 'Description', type: 'longtext' }, { name: 'min_age', label: 'Min age', type: 'number' },
    { name: 'max_age', label: 'Max age', type: 'number' }, active] },
  pricing_plans: { hint: 'Add your fees. The AI quotes prices only from these records.', label: 'Pricing', title: 'billing_cycle', order: 'effective_from', fields: [
    ref('class_type_id', 'Class', 'class_types'), ref('venue_id', 'Venue (blank = all)', 'venues', false),
    { name: 'amount', label: 'Amount (MYR)', type: 'money', required: true },
    { name: 'billing_cycle', label: 'Billing cycle', type: 'text', required: true },
    { name: 'effective_from', label: 'Effective from', type: 'date', required: true },
    { name: 'effective_to', label: 'Effective to', type: 'date' }, active] },
  schedules: { hint: 'Add the weekly timetable, then generate sessions from it.', label: 'Schedules', title: 'start_time', order: 'weekday', fields: [
    ref('venue_id', 'Venue', 'venues'), ref('class_type_id', 'Class', 'class_types'),
    { name: 'weekday', label: 'Weekday', type: 'select', required: true, options: WEEKDAYS },
    { name: 'start_time', label: 'Start', type: 'time', required: true },
    { name: 'end_time', label: 'End', type: 'time', required: true },
    { name: 'trial_available', label: 'Trial available', type: 'boolean' },
    { name: 'effective_from', label: 'Effective from', type: 'date' },
    { name: 'effective_to', label: 'Effective to', type: 'date' }, active] },
  class_sessions: { hint: 'Add a schedule first, then use “Generate next 60 days”.', label: 'Sessions', title: 'start_at', order: 'start_at', fields: [
    ref('class_type_id', 'Class', 'class_types'), ref('venue_id', 'Venue', 'venues'),
    { name: 'local_date', label: 'Date', type: 'date', required: true, list: false },
    { name: 'start_at', label: 'Starts (Malaysia time)', type: 'datetime', required: true },
    { name: 'end_at', label: 'Ends (Malaysia time)', type: 'datetime', required: true },
    { name: 'status', label: 'Status', type: 'select', options: [{ value: 'SCHEDULED', label: 'Scheduled' }, { value: 'CANCELLED', label: 'Cancelled' }] },
    { name: 'trial_available', label: 'Trial available', type: 'boolean' },
    { name: 'exception_reason', label: 'Change reason', type: 'text' }] },
  coaches: { hint: 'Add coaches so they can be assigned to classes.', label: 'Coaches', title: 'name', order: 'name', fields: [name,
    { name: 'phone', label: 'WhatsApp (+60…)', type: 'text', required: true },
    { name: 'notify_opt_in', label: 'Agreed to notifications', type: 'boolean' }, active] },
  coach_assignments: { hint: 'Link a coach to a class so trial notices reach them.', label: 'Coach assignments', title: 'priority', order: 'priority', deletable: true, fields: [
    ref('coach_id', 'Coach', 'coaches'), ref('schedule_id', 'Schedule', 'schedules', false),
    ref('session_id', 'Or single session', 'class_sessions', false),
    { name: 'notify', label: 'Notify', type: 'boolean' }, { name: 'priority', label: 'Priority', type: 'number' }] },
  students: { hint: 'Add a student before booking a trial for them.', label: 'Students', title: 'name', order: 'name', fields: [name,
    { name: 'age', label: 'Age', type: 'number', required: true },
    { name: 'parent_name', label: 'Parent / guardian', type: 'text' },
    { name: 'contact_phone', label: 'Contact phone', type: 'text', required: true },
    { name: 'level', label: 'Level', type: 'text' }, { name: 'notes', label: 'Notes', type: 'longtext' },
    { name: 'preferred_area', label: 'Preferred area (shared with AI)', type: 'text' },
    { name: 'preferred_time', label: 'Preferred days and times (shared with AI)', type: 'text' },
    { name: 'enrolled', label: 'Enrolled student', type: 'boolean' }] },
}

export const isEntity = (value: string): value is EntityName => Object.hasOwn(ENTITIES, value)

/** Datetimes are entered and shown as Malaysia wall-clock time (UTC+8, no DST). */
export const toMalaysiaInstant = (local: string) => `${local}:00+08:00`
export const toMalaysiaInput = (iso: string) => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 16)

/** Returns the row to write, or the first validation error. */
export function parseRow(entity: EntityName, body: Record<string, unknown>, partial: boolean):
  { row: Record<string, unknown> } | { error: string } {
  const row: Record<string, unknown> = {}
  for (const field of ENTITIES[entity].fields) {
    const raw = body[field.name]
    if (raw === undefined) {
      if (!partial && field.required) return { error: `${field.label} is required` }
      continue
    }
    if (raw === null || raw === '') {
      if (field.required) return { error: `${field.label} is required` }
      if (field.type !== 'boolean') row[field.name] = null
      continue
    }
    const invalid = { error: `${field.label} is invalid` }
    if (field.type === 'boolean') {
      if (typeof raw !== 'boolean') return invalid
      row[field.name] = raw
      continue
    }
    const value = String(raw).trim()
    if (value.length > (field.type === 'longtext' ? 4000 : 200)) return invalid
    if (field.type === 'number') {
      if (!/^-?\d{1,6}$/.test(value)) return invalid
      row[field.name] = Number(value)
    } else if (field.type === 'money') {
      if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return invalid
      row[field.name] = value
    } else if (field.type === 'date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return invalid
      row[field.name] = value
    } else if (field.type === 'time') {
      if (!/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(value)) return invalid
      row[field.name] = value
    } else if (field.type === 'datetime') {
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return invalid
      row[field.name] = toMalaysiaInstant(value)
    } else if (field.type === 'ref') {
      if (!/^[0-9a-f-]{36}$/i.test(value)) return invalid
      row[field.name] = value
    } else if (field.type === 'select') {
      if (!field.options!.some(o => o.value === value)) return invalid
      row[field.name] = value
    } else {
      if (!value) return invalid
      row[field.name] = value
    }
  }
  return Object.keys(row).length ? { row } : { error: 'Nothing to save' }
}
