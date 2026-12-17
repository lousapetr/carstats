import { api } from './client'
import type { CurrencyRate } from '../types'

export const currencyApi = {
  /** Rates an entry of `date` would be saved with; the current ones without a date. */
  list: (date?: string) =>
    api.get<CurrencyRate[]>(`/api/currency-rates${date ? `?date=${date}` : ''}`),
}
