import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { remindersApi } from '../../api/reminders'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { confirmDialog } from '../../lib/confirmBus'
import { formatDate } from '../../lib/dates'
import { formatKm } from '../../lib/format'
import { submitConfirmingDuplicate } from '../../lib/submitConfirmingDuplicate'
import type { Reminder, ReminderInput } from '../../types'
import { CompleteReminderDialog } from './CompleteReminderDialog'
import { ReminderForm } from './ReminderForm'
import { toFormValues } from './reminderFormValues'

export function RemindersPage() {
  const queryClient = useQueryClient()
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null)
  const [completing, setCompleting] = useState<Reminder | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const view = searchParams.get('view') === 'done' ? 'done' : 'active'

  const selectView = (next: 'active' | 'done') => {
    setEditingReminder(null)
    setSearchParams(next === 'done' ? { view: 'done' } : {}, { replace: true })
  }

  const { data: reminders, isPending, isError, refetch } = useQuery({
    queryKey: ['reminders', 'list', view],
    queryFn: () => remindersApi.list(view === 'done'),
  })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['reminders'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  const createMutation = useMutation({
    mutationFn: ({ data, force }: { data: ReminderInput; force: boolean }) =>
      remindersApi.create(data, force),
    onSuccess: invalidate,
    meta: { successMessage: 'Připomínka uložena.', confirmsDuplicate: true },
  })

  const updateMutation = useMutation({
    mutationFn: ({
      id,
      data,
      force,
    }: {
      id: number
      data: ReminderInput
      force: boolean
    }) =>
      remindersApi.update(id, data, force),
    onSuccess: () => {
      invalidate()
      setEditingReminder(null)
    },
    meta: { successMessage: 'Změny uloženy.', confirmsDuplicate: true },
  })

  const reopenMutation = useMutation({
    mutationFn: ({ id, force }: { id: number; force: boolean }) => remindersApi.reopen(id, force),
    onSuccess: invalidate,
    meta: { successMessage: 'Připomínka obnovena.', confirmsDuplicate: true },
  })

  const deleteMutation = useMutation({
    mutationFn: (id: number) => remindersApi.remove(id),
    onSuccess: invalidate,
  })

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">Připomínky</h1>

      <div role="tablist" className="flex gap-2">
        {(['active', 'done'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={view === tab}
            onClick={() => selectView(tab)}
            className={`rounded-full px-3 py-1 text-sm font-medium ${
              view === tab
                ? 'bg-gray-900 text-white dark:bg-gray-200 dark:text-gray-900'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
            }`}
          >
            {tab === 'active' ? 'Aktivní' : 'Hotové'}
          </button>
        ))}
      </div>

      {view === 'active' && (
      <Card>
        <ReminderForm
          key={editingReminder?.id ?? 'new'}
          defaultValues={editingReminder ? toFormValues(editingReminder) : undefined}
          submitLabel={editingReminder ? 'Uložit změny' : undefined}
          onCancel={editingReminder ? () => setEditingReminder(null) : undefined}
          onSubmit={(values) =>
            submitConfirmingDuplicate((force) =>
              editingReminder
                ? updateMutation.mutateAsync({ id: editingReminder.id, data: values, force })
                : createMutation.mutateAsync({ data: values, force }),
            )
          }
          isSubmitting={createMutation.isPending || updateMutation.isPending}
        />
      </Card>
      )}

      {isPending && <LoadingState />}
      {isError && (
        <ErrorState message="Připomínky se nepodařilo načíst." onRetry={() => void refetch()} />
      )}

      <div className="flex flex-col gap-2">
        {reminders?.map((reminder) => (
          <Card key={reminder.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Link
                  to={`/reminders/${reminder.id}`}
                  className="truncate text-sm font-medium text-gray-900 hover:underline dark:text-gray-100"
                >
                  {reminder.title}
                </Link>
                {view === 'active' && <StatusBadge status={reminder.status} />}
              </div>
              <div className="text-xs text-gray-500 dark:text-gray-400">
                {reminder.completed_at && `Hotovo ${formatDate(reminder.completed_at.slice(0, 10))}`}
                {reminder.completed_at && (reminder.due_date || reminder.due_mileage_km !== null) && ' · '}
                {reminder.due_date && `Termín ${formatDate(reminder.due_date)}`}
                {reminder.due_date && reminder.due_mileage_km !== null && ' · '}
                {reminder.due_mileage_km !== null &&
                  `Při ${formatKm(reminder.due_mileage_km)}`}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
            {view === 'active' && (
              <Button
                type="button"
                variant="secondary"
                className="px-2.5 py-1 text-xs"
                onClick={() => setCompleting(reminder)}
              >
                Hotovo
              </Button>
            )}
            <ActionMenu
              actions={[
                ...(view === 'active'
                  ? [{ label: 'Upravit', onClick: () => setEditingReminder(reminder) }]
                  : [
                      {
                        label: 'Obnovit',
                        onClick: () =>
                          void submitConfirmingDuplicate((force) =>
                            reopenMutation.mutateAsync({ id: reminder.id, force }),
                          ).catch(() => undefined),
                      },
                    ]),
                {
                  label: 'Smazat',
                  danger: true,
                  onClick: async () => {
                    if (await confirmDialog('Opravdu smazat tuto připomínku?')) {
                      deleteMutation.mutate(reminder.id)
                    }
                  },
                },
              ]}
            />
            </div>
          </Card>
        ))}
        {reminders?.length === 0 && (
          <p className="text-sm text-gray-500 dark:text-gray-400">{view === 'active' ? 'Žádné aktivní připomínky.' : 'Zatím nic nesplněno.'}</p>
        )}
      </div>
      {completing && (
        <CompleteReminderDialog reminder={completing} onClose={() => setCompleting(null)} />
      )}
    </div>
  )
}
