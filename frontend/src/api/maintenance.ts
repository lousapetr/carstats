import { uploadFile } from './attachments'
import { api } from './client'
import type { ServiceEntry, ServiceEntryInput } from '../types'

export const maintenanceApi = {
  list: () => api.get<ServiceEntry[]>('/api/service-entries'),
  create: (data: ServiceEntryInput, force = false) =>
    api.post<ServiceEntry>(`/api/service-entries${force ? '?force=true' : ''}`, data),
  update: (id: number, data: ServiceEntryInput, force = false) =>
    api.put<ServiceEntry>(`/api/service-entries/${id}${force ? '?force=true' : ''}`, data),
  remove: (id: number) => api.delete(`/api/service-entries/${id}`),
  uploadAttachment: (entryId: number, file: File) =>
    uploadFile(`/api/service-entries/${entryId}/attachments`, file),
}
