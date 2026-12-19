import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { maintenanceApi } from '../../api/maintenance'
import { completionsApi } from '../../api/reminders'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ErrorState } from '../../components/ui/ErrorState'
import { FilterSummary } from '../../components/ui/FilterSummary'
import { LoadingState } from '../../components/ui/LoadingState'
import { MultiSelect } from '../../components/ui/MultiSelect'
import { PeriodSelector } from '../../components/ui/PeriodSelector'
import { confirmDialog } from '../../lib/confirmBus'
import { formatDate, todayIso } from '../../lib/dates'
import { formatCzk, formatKm, formatMoney } from '../../lib/format'
import { DEFAULT_PERIOD, entryYears, inWindow, periodWindow } from '../../lib/periods'
import { SERVICE_TYPE_LABELS, SERVICE_TYPES } from '../../lib/serviceTypes'
import { submitConfirmingDuplicate } from '../../lib/submitConfirmingDuplicate'
import { scrollIntoView } from '../../lib/scrollIntoView'
import { useEditParam } from '../../lib/useEditParam'
import {
  useClearLogFilters,
  usePeriodParam,
  useServiceTypesParam,
} from '../../lib/useLogFilters'
import type { ServiceEntry, ServiceEntryInput } from '../../types'
import { AttachmentUploader } from '../attachments/AttachmentUploader'
import type { LinkCompletionState } from '../reminders/linkCompletion'
import { MaintenanceForm } from './MaintenanceForm'

function toFormValues(entry: ServiceEntry) {
  return {
    date: entry.date ?? '',
    mileage_km: entry.mileage_km ?? '',
    type: entry.type,
    description: entry.description ?? undefined,
    cost: entry.cost ?? '',
    currency: entry.currency,
    notes: entry.notes ?? undefined,
  }
}

function linkPrefill(link: LinkCompletionState) {
  return {
    date: link.date,
    mileage_km: link.mileage_km ?? '',
    type: 'other' as const,
    description: link.reminderTitle,
    cost: '',
    currency: 'CZK' as const,
    notes: '',
  }
}

const DASH = '–'

export function MaintenanceLogPage() {
  const queryClient = useQueryClient()
  const [editingEntry, setEditingEntry] = useState<ServiceEntry | null>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const location = useLocation()
  const navigate = useNavigate()

  // Set by the reminder completion flow; editing an entry takes precedence over it.
  const stateLink =
    (location.state as { linkCompletion?: LinkCompletionState } | null)?.linkCompletion ?? null
  const link = editingEntry ? null : stateLink
  const clearLink = () =>
    navigate({ pathname: location.pathname, search: location.search }, { replace: true, state: null })

  const entriesQuery = useQuery({ queryKey: ['service-entries'], queryFn: maintenanceApi.list })
  const { data: entries, isPending, isError, refetch } = entriesQuery

  const startEditing = (entry: ServiceEntry) => {
    setEditingEntry(entry)
    scrollIntoView(formRef.current)
  }

  useEditParam(entriesQuery, startEditing)

  const [period, setPeriod] = usePeriodParam()
  const [types, setTypes] = useServiceTypesParam()
  const clearFilters = useClearLogFilters()
  const today = todayIso()
  const dateWindow = useMemo(() => periodWindow(period, today), [period, today])
  // Drafts are never filtered; counts cover completed entries only. Category counts
  // ignore the category filter so unselected categories don't read 0.
  const { visible, completedCount, shownCount, years, typeCounts } = useMemo(() => {
    const all = entries ?? []
    const completed = all.filter((e) => !e.is_draft)
    const inPeriod = completed.filter((e) => e.date !== null && inWindow(e.date, dateWindow))
    const typeCounts = new Map<string, number>()
    for (const e of inPeriod) typeCounts.set(e.type, (typeCounts.get(e.type) ?? 0) + 1)
    const shown = new Set(inPeriod.filter((e) => types.size === 0 || types.has(e.type)))
    return {
      visible: all.filter((e) => e.is_draft || shown.has(e)),
      completedCount: completed.length,
      shownCount: shown.size,
      years: entryYears(completed),
      typeCounts,
    }
  }, [entries, dateWindow, types])
  const filterActive = period !== DEFAULT_PERIOD || types.size > 0

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['service-entries'] })
    queryClient.invalidateQueries({ queryKey: ['car'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    // Reminder history shows a summary of its linked service entries.
    queryClient.invalidateQueries({ queryKey: ['reminders'] })
  }

  const createMutation = useMutation({
    mutationFn: ({ data, force }: { data: ServiceEntryInput; force: boolean }) =>
      maintenanceApi.create(data, force),
    onSuccess: invalidate,
    meta: {
      successMessage: (entry) =>
        (entry as ServiceEntry).is_draft ? 'Uloženo jako koncept.' : 'Servisní záznam uložen.',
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
      data: ServiceEntryInput
      force: boolean
    }) =>
      maintenanceApi.update(id, data, force),
    onSuccess: () => {
      invalidate()
      setEditingEntry(null)
    },
    meta: {
      successMessage: (entry) =>
        (entry as ServiceEntry).is_draft ? 'Uloženo jako koncept.' : 'Změny uloženy.',
      confirmsDuplicate: true,
    },
  })

  const linkMutation = useMutation({
    mutationFn: ({ completionId, entryId }: { completionId: number; entryId: number }) =>
      completionsApi.link(completionId, entryId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reminders'] })
      queryClient.invalidateQueries({ queryKey: ['service-entries'] })
    },
  })

  const submitCreate = async (data: ServiceEntryInput) => {
    const entry = await submitConfirmingDuplicate((force) =>
      createMutation.mutateAsync({ data, force }),
    )
    if (link) {
      // The entry is saved by now; a failed link toasts and must not re-trigger the create.
      try {
        await linkMutation.mutateAsync({ completionId: link.completionId, entryId: entry.id })
      } catch {
        // reported by the global mutation error handler
      }
      clearLink()
    }
    return entry
  }

  const deleteMutation = useMutation({
    mutationFn: (id: number) => maintenanceApi.remove(id),
    onSuccess: invalidate,
  })

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Servis a údržba</h1>

      <div ref={formRef}>
        <Card>
          {link && (
            <div className="mb-3 flex items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900 dark:bg-sky-900/30 dark:text-sky-200">
              <span>Záznam bude propojen se splněním připomínky „{link.reminderTitle}“.</span>
              <Button
                type="button"
                variant="secondary"
                className="shrink-0 px-2.5 py-1 text-xs"
                onClick={clearLink}
              >
                Nepropojovat
              </Button>
            </div>
          )}
          <MaintenanceForm
            key={editingEntry ? editingEntry.id : link ? `link-${link.completionId}` : 'new'}
            defaultValues={
              editingEntry ? toFormValues(editingEntry) : link ? linkPrefill(link) : undefined
            }
            savedRate={editingEntry ?? undefined}
            submitLabel={
              editingEntry ? (editingEntry.is_draft ? 'Dokončit' : 'Uložit změny') : undefined
            }
            onCancel={editingEntry ? () => setEditingEntry(null) : link ? clearLink : undefined}
            onSubmit={(values, { draft }) => {
              const data = { ...values, is_draft: draft }
              return editingEntry
                ? submitConfirmingDuplicate((force) =>
                    updateMutation.mutateAsync({ id: editingEntry.id, data, force }),
                  )
                : submitCreate(data)
            }}
            isSubmitting={createMutation.isPending || updateMutation.isPending}
          />
        </Card>
      </div>

      {isPending && <LoadingState />}
      {isError && (
        <ErrorState message="Servisní záznamy se nepodařilo načíst." onRetry={() => void refetch()} />
      )}

      {completedCount > 0 && (
        <>
          <div className="flex flex-col gap-2">
            <PeriodSelector value={period} years={years} bounds={dateWindow} onChange={setPeriod} />
            <div>
              <MultiSelect
                label="Kategorie"
                options={SERVICE_TYPES.map(({ value, label }) => ({
                  value,
                  label,
                  count: typeCounts.get(value) ?? 0,
                }))}
                value={types}
                onChange={setTypes}
                allLabel="Všechny kategorie"
              />
            </div>
          </div>
          {filterActive && (
            <FilterSummary shown={shownCount} total={completedCount} onClear={clearFilters} />
          )}
        </>
      )}

      <div className="flex flex-col gap-2">
        {visible.map((entry) => (
          <Card key={entry.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-gray-900 dark:text-gray-100">
                  {SERVICE_TYPE_LABELS[entry.type]} · {entry.date ? formatDate(entry.date) : DASH}
                  {entry.is_draft && (
                    <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs font-normal text-sky-800 dark:bg-sky-900 dark:text-sky-200">
                      koncept
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-500 dark:text-gray-400">
                  {entry.mileage_km !== null ? formatKm(entry.mileage_km) : DASH} ·{' '}
                  {entry.cost !== null ? formatMoney(entry.cost, entry.currency) : DASH}
                  {entry.currency !== 'CZK' &&
                    entry.cost_czk !== null &&
                    ` (${formatCzk(entry.cost_czk)})`}
                </div>
                {entry.description && (
                  <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {entry.description}
                  </div>
                )}
                {entry.completions.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {entry.completions.map((c) => (
                      <Link
                        key={c.id}
                        to={`/reminders/${c.reminder_id}`}
                        className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-700 underline-offset-2 hover:underline dark:bg-gray-800 dark:text-gray-300"
                      >
                        Splněno: {c.reminder_title}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
              <ActionMenu
                actions={[
                  { label: 'Upravit', onClick: () => startEditing(entry) },
                  {
                    label: 'Smazat',
                    danger: true,
                    onClick: async () => {
                      if (await confirmDialog('Opravdu smazat tento záznam servisu?')) {
                        deleteMutation.mutate(entry.id)
                      }
                    },
                  },
                ]}
              />
            </div>
            <AttachmentUploader
              attachments={entry.attachments}
              upload={(file) => maintenanceApi.uploadAttachment(entry.id, file)}
              invalidateKey={['service-entries']}
            />
          </Card>
        ))}
        {entries?.length === 0 && (
          <p className="text-sm text-gray-500 dark:text-gray-400">Zatím žádné záznamy servisu.</p>
        )}
      </div>
    </div>
  )
}
