import { useQuery } from '@tanstack/react-query'
import { currencyApi } from '../api/currency'
import type { Currency } from '../types'

export interface SavedRate {
  date: string | null
  currency: Currency
  exchange_rate: number
}

/** The CZK rate saving the form will store: the edited entry's own one while its date and
 *  currency stay unchanged, otherwise the rate for `date` (the current one without a date). */
export function useExchangeRate(
  currency: Currency,
  date: string,
  saved?: SavedRate,
): number | undefined {
  const keepsSaved =
    saved !== undefined && saved.currency === currency && (saved.date ?? '') === date
  const { data: rates } = useQuery({
    queryKey: ['currency-rates', date],
    queryFn: () => currencyApi.list(date),
    enabled: currency !== 'CZK' && !keepsSaved,
  })
  if (keepsSaved) return saved.exchange_rate
  return rates?.find((r) => r.currency === currency)?.rate_to_czk
}
