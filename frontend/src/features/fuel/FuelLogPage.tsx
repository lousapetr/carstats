import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { fuelApi } from '../../api/fuel'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { Card } from '../../components/ui/Card'
import { ErrorState } from '../../components/ui/ErrorState'
import { FilterSummary } from '../../components/ui/FilterSummary'
import { LoadingState } from '../../components/ui/LoadingState'
import { PeriodSelector } from '../../components/ui/PeriodSelector'
import { confirmDialog } from '../../lib/confirmBus'
import { formatDate, todayIso } from '../../lib/dates'
import {
  formatConsumption,
  formatCzk,
  formatKm,
  formatLiters,
  formatMoney,
  formatMoneyPerLiter,
} from '../../lib/format'
import { DEFAULT_PERIOD, entryYears, inWindow, periodWindow } from '../../lib/periods'
import { submitConfirmingDuplicate } from '../../lib/submitConfirmingDuplicate'
import { scrollIntoView } from '../../lib/scrollIntoView'
import { useEditParam } from '../../lib/useEditParam'
import { useClearLogFilters, usePeriodParam } from '../../lib/useLogFilters'
import type { FuelEntry, FuelEntryInput } from '../../types'
import { FuelForm } from './FuelForm'

function toFormValues(entry: FuelEntry) {
  return {
    date: entry.date ?? '',
    mileage_km: entry.mileage_km ?? '',
    liters: entry.liters ?? '',
    price_per_liter: entry.price_per_liter ?? '',
    currency: entry.currency,
    full_tank: entry.full_tank,
    notes: entry.notes ?? undefined,
  }
}

const DASH = '–'

export function FuelLogPage() {
  const queryClient = useQueryClient()
  const [editingEntry, setEditingEntry] = useState<FuelEntry | null>(null)
  const formRef = useRef<HTMLDivElement>(null)

  const entriesQuery = useQuery({ queryKey: ['fuel-entries'], queryFn: fuelApi.list })
  const { data: entries, isPending, isError, refetch } = entriesQuery

  const startEditing = (entry: FuelEntry) => {
    setEditingEntry(entry)
    scrollIntoView(formRef.current)
  }

  useEditParam(entriesQuery, startEditing)

  const [period, setPeriod] = usePeriodParam()
  const clearFilters = useClearLogFilters()
  const today = todayIso()
  const dateWindow = useMemo(() => periodWindow(period, today), [period, today])
  // Drafts are never filtered; counts cover completed entries only.
  const { visible, completedCount, shownCount, years } = useMemo(() => {
    const all = entries ?? []
    const visible = all.filter((e) => e.is_draft || (e.date !== null && inWindow(e.date, dateWindow)))
    const completed = all.filter((e) => !e.is_draft)
    return {
      visible,
      completedCount: completed.length,
      shownCount: visible.filter((e) => !e.is_draft).length,
      years: entryYears(completed),
    }
  }, [entries, dateWindow])
  const filterActive = period !== DEFAULT_PERIOD

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['fuel-entries'] })
    queryClient.invalidateQueries({ queryKey: ['car'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  const createMutation = useMutation({
    mutationFn: ({ data, force }: { data: FuelEntryInput; force: boolean }) =>
      fuelApi.create(data, force),
    onSuccess: invalidate,
    meta: {
      successMessage: (entry) =>
        (entry as FuelEntry).is_draft ? 'Uloženo jako koncept.' : 'Tankování uloženo.',
      confirmsDuplicate: true,
    },
  })

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      data,
      force,
    }: {
      id: number
      data: FuelEntryInput
      force: boolean
    }) => fuelApi.update(id, data, force),
    onSuccess: () => {
      invalidate()
      setEditingEntry(null)
    },
    meta: {
      successMessage: (entry) =>
        (entry as FuelEntry).is_draft ? 'Uloženo jako koncept.' : 'Změny uloženy.',
      confirmsDuplicate: true,
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => fuelApi.remove(id),
    onSuccess: invalidate,
  })

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Tankování</h1>

      <div ref={formRef}>
        <Card>
          <FuelForm
            key={editingEntry?.id ?? 'new'}
            defaultValues={editingEntry ? toFormValues(editingEntry) : undefined}
            savedRate={editingEntry ?? undefined}
            submitLabel={
              editingEntry ? (editingEntry.is_draft ? 'Dokončit' : 'Uložit změny') : undefined
            }
            onCancel={editingEntry ? () => setEditingEntry(null) : undefined}
            onSubmit={(values, { draft }) =>
              submitConfirmingDuplicate((force) =>
                editingEntry
                  ? updateMutation.mutateAsync({
                      id: editingEntry.id,
                      data: { ...values, is_draft: draft },
                      force,
                    })
                  : createMutation.mutateAsync({ data: { ...values, is_draft: draft }, force }),
              )
            }
            isSubmitting={createMutation.isPending || updateMutation.isPending}
          />
        </Card>
      </div>

      {isPending && <LoadingState />}
      {isError && (
        <ErrorState message="Tankování se nepodařilo načíst." onRetry={() => void refetch()} />
      )}

      {completedCount > 0 && (
        <>
          <PeriodSelector value={period} years={years} bounds={dateWindow} onChange={setPeriod} />
          {filterActive && (
            <FilterSummary shown={shownCount} total={completedCount} onClear={clearFilters} />
          )}
        </>
      )}

      <div className="flex flex-col gap-2">
        {visible.map((entry) => (
          <Card key={entry.id} className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                {entry.date ? formatDate(entry.date) : DASH} ·{' '}
                {entry.mileage_km !== null ? formatKm(entry.mileage_km) : DASH}
                {entry.is_draft && (
                  <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs font-normal text-sky-800 dark:bg-sky-900 dark:text-sky-200">
                    koncept
                  </span>
                )}
                {!entry.full_tank && (
                  <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-normal text-amber-800 dark:bg-amber-900 dark:text-amber-200">
                    částečné tankování
                  </span>
                )}
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {entry.liters !== null ? formatLiters(entry.liters) : DASH} ·{' '}
                {entry.price_per_liter !== null
                  ? formatMoneyPerLiter(entry.price_per_liter, entry.currency)
                  : DASH}{' '}
                ·{' '}
                {entry.price_total !== null
                  ? formatMoney(entry.price_total, entry.currency)
                  : DASH}
                {entry.currency !== 'CZK' &&
                  entry.price_total_czk !== null &&
                  ` (${formatCzk(entry.price_total_czk)})`}
                {entry.full_tank &&
                  !entry.is_draft &&
                  (entry.consumption_l_per_100km !== null
                    ? ` · ${formatConsumption(entry.consumption_l_per_100km)}`
                    : ' · spotřeba: –')}
              </div>
              {entry.notes && (
                <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{entry.notes}</div>
              )}
            </div>
            <ActionMenu
              actions={[
                { label: 'Upravit', onClick: () => startEditing(entry) },
                {
                  label: 'Smazat',
                  danger: true,
                  onClick: async () => {
                    if (await confirmDialog('Opravdu smazat toto tankování?')) {
                      deleteMutation.mutate(entry.id)
                    }
                  },
                },
              ]}
            />
          </Card>
        ))}
        {entries?.length === 0 && (
          <p className="text-sm text-gray-500 dark:text-gray-400">Zatím žádná tankování.</p>
        )}
      </div>
    </div>
  )
}
