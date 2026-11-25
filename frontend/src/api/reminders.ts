import { uploadFile } from './attachments'
import { api } from './client'
import type {
  Reminder,
  ReminderCompleteResult,
  ReminderCompletion,
  ReminderCompletionInput,
  ReminderDetail,
  ReminderInput,
} from '../types'

export const remindersApi = {
  list: (completed = false) => api.get<Reminder[]>(`/api/reminders?completed=${completed}`),
  get: (id: number) => api.get<ReminderDetail>(`/api/reminders/${id}`),
  create: (data: ReminderInput, force = false) =>
    api.post<Reminder>(`/api/reminders${force ? '?force=true' : ''}`, data),
  update: (id: number, data: ReminderInput, force = false) =>
    api.put<Reminder>(`/api/reminders/${id}${force ? '?force=true' : ''}`, data),
  complete: (id: number, data?: ReminderCompletionInput) =>
    api.post<ReminderCompleteResult>(`/api/reminders/${id}/complete`, data),
  reopen: (id: number, force = false) =>
    api.post<Reminder>(`/api/reminders/${id}/reopen${force ? '?force=true' : ''}`),
  remove: (id: number) => api.delete(`/api/reminders/${id}`),
  uploadAttachment: (id: number, file: File) =>
    uploadFile(`/api/reminders/${id}/attachments`, file),
}

export const completionsApi = {
  update: (id: number, data: ReminderCompletionInput) =>
    api.put<ReminderCompletion>(`/api/reminder-completions/${id}`, data),
  link: (id: number, serviceEntryId: number | null) =>
    api.put<ReminderCompletion>(`/api/reminder-completions/${id}/service-entry`, {
      service_entry_id: serviceEntryId,
    }),
  remove: (id: number) => api.delete(`/api/reminder-completions/${id}`),
  uploadAttachment: (id: number, file: File) =>
    uploadFile(`/api/reminder-completions/${id}/attachments`, file),
}
