import { useCallback, useMemo } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { Period, ServiceType } from '../types'
import { DEFAULT_PERIOD, parsePeriod } from './periods'
import { SERVICE_TYPE_VALUES } from './serviceTypes'

/** Edits the query string through one `setSearchParams` call, carrying `location.state`
 *  along. With state present the entry is replaced, so Back can't revive state that
 *  was already consumed; otherwise the change is a new history entry. */
function useParamEditor() {
  const [, setSearchParams] = useSearchParams()
  const { state } = useLocation()
  return useCallback(
    (edit: (params: URLSearchParams) => void) =>
      setSearchParams(
        (params) => {
          edit(params)
          return params
        },
        { state, replace: state !== null },
      ),
    [setSearchParams, state],
  )
}

export function usePeriodParam(): [Period, (period: Period) => void] {
  const [searchParams] = useSearchParams()
  const edit = useParamEditor()
  const period = parsePeriod(searchParams.get('period'))
  const setPeriod = useCallback(
    (next: Period) =>
      edit((params) => {
        if (next === DEFAULT_PERIOD) params.delete('period')
        else params.set('period', next)
      }),
    [edit],
  )
  return [period, setPeriod]
}

export function useServiceTypesParam(): [Set<ServiceType>, (types: Set<ServiceType>) => void] {
  const [searchParams] = useSearchParams()
  const edit = useParamEditor()
  const raw = searchParams.get('type') ?? ''
  const types = useMemo(() => {
    const wanted = new Set(raw.split(','))
    return new Set(SERVICE_TYPE_VALUES.filter((value) => wanted.has(value)))
  }, [raw])
  const setTypes = useCallback(
    (next: Set<ServiceType>) =>
      edit((params) => {
        const ordered = SERVICE_TYPE_VALUES.filter((value) => next.has(value))
        if (ordered.length === 0) params.delete('type')
        else params.set('type', ordered.join(','))
      }),
    [edit],
  )
  return [types, setTypes]
}

/** Resets `period` and `type` together in a single URL update. */
export function useClearLogFilters(): () => void {
  const edit = useParamEditor()
  return useCallback(
    () =>
      edit((params) => {
        params.delete('period')
        params.delete('type')
      }),
    [edit],
  )
}
