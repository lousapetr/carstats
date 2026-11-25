import type { Reminder } from '../../types'

export function toFormValues(reminder: Reminder) {
  return {
    title: reminder.title,
    due_date: reminder.due_date ?? undefined,
    due_mileage_km: reminder.due_mileage_km ?? undefined,
    recurrence_days: reminder.recurrence_days ?? undefined,
    recurrence_km: reminder.recurrence_km ?? undefined,
    notes: reminder.notes ?? undefined,
  }
}
