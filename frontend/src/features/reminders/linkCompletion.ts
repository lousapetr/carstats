import type { NavigateFunction } from 'react-router-dom'

/** Router state that makes the maintenance page open its create form pre-filled and link
 *  the saved entry to a reminder completion. */
export interface LinkCompletionState {
  completionId: number
  reminderTitle: string
  date: string
  mileage_km: number | null
}

export function startLinkedServiceEntry(navigate: NavigateFunction, state: LinkCompletionState) {
  navigate('/maintenance', { state: { linkCompletion: state } })
}
