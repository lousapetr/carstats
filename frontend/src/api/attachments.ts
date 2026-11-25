import { api } from './client'
import type { Attachment } from '../types'

export function uploadFile(path: string, file: File) {
  const formData = new FormData()
  formData.append('file', file)
  return api.postForm<Attachment>(path, formData)
}

export const attachmentsApi = {
  downloadUrl: (id: number) => `/api/attachments/${id}/download`,
  remove: (id: number) => api.delete(`/api/attachments/${id}`),
}
