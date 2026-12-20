import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'
import { useForm } from 'react-hook-form'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { z } from 'zod'
import { carApi } from '../../api/car'
import { isNotFound } from '../../api/errors'
import { completionsApi, remindersApi } from '../../api/reminders'
import { ActionMenu } from '../../components/ui/ActionMenu'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { ErrorState } from '../../components/ui/ErrorState'
import { dateInputClass, Field, inputClass } from '../../components/ui/Field'
import { LoadingState } from '../../components/ui/LoadingState'
import { Modal } from '../../components/ui/Modal'
import { StatusBadge } from '../../components/ui/StatusBadge'
import { confirmDialog } from '../../lib/confirmBus'
import { daysFromToday, formatDate, todayIso } from '../../lib/dates'
import { formatKm, pluralize } from '../../lib/format'
import { scrollIntoView } from '../../lib/scrollIntoView'
import { SERVICE_TYPE_LABELS } from '../../lib/serviceTypes'
import { submitConfirmingDuplicate } from '../../lib/submitConfirmingDuplicate'
import type { ReminderCompletion, ReminderDetail, ReminderInput } from '../../types'
import { AttachmentUploader } from '../attachments/AttachmentUploader'
import { CompleteReminderDialog } from './CompleteReminderDialog'
import { startLinkedServiceEntry } from './linkCompletion'
import { ReminderForm } from './ReminderForm'
import { ServiceEntryPicker } from './ServiceEntryPicker'
import { toFormValues } from './reminderFormValues'

const emptyToUndefined = (val: unknown) => (val === '' ? undefined : val)

const completionSchema = z.object({
  date: z.string().min(1, 'Povinné pole'),
  mileage_km: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0, 'Musí být 0 nebo více').optional(),
  ),
  note: z.string().max(1000, 'Nejvýše 1000 znaků').optional(),
})

type CompletionValues = z.output<typeof completionSchema>
type CompletionInput = z.input<typeof completionSchema>

function relativeDays(days: number): string {
  if (days === 0) return 'dnes'
  if (days > 0) return `za ${pluralize(days, 'den', 'dny', 'dní')}`
  return days === -1 ? 'před 1 dnem' : `před ${-days} dny`
}

function recurrenceText(reminder: ReminderDetail): string {
  const parts: string[] = []
  if (reminder.recurrence_days !== null) parts.push(`každých ${reminder.recurrence_days} dní`)
  if (reminder.recurrence_km !== null) parts.push(`každých ${formatKm(reminder.recurrence_km)}`)
  return parts.length > 0 ? parts.join(' nebo ') : 'neopakuje se'
}

function CompletionEditForm({
  completion,
  onDone,
}: {
  completion: ReminderCompletion
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: (values: CompletionValues) =>
      completionsApi.update(completion.id, {
        date: values.date,
        mileage_km: values.mileage_km ?? null,
        note: values.note?.trim() || null,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reminders'] })
      queryClient.invalidateQueries({ queryKey: ['service-entries'] })
    },
    meta: { successMessage: 'Změny uloženy.' },
  })
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CompletionInput, unknown, CompletionValues>({
    resolver: zodResolver(completionSchema),
    defaultValues: {
      date: completion.date,
      mileage_km: completion.mileage_km ?? '',
      note: completion.note ?? '',
    },
  })
  const busy = isSubmitting || mutation.isPending

  return (
    <form
      onSubmit={handleSubmit(async (values) => {
        try {
          await mutation.mutateAsync(values)
        } catch {
          return
        }
        onDone()
      })}
      className="mt-2 grid grid-cols-2 gap-3"
    >
      <Field label="Datum" error={errors.date?.message}>
        <input type="date" max={todayIso()} className={dateInputClass} {...register('date')} />
      </Field>
      <Field label="Stav tachometru (km)" error={errors.mileage_km?.message}>
        <input type="number" step="1" className={inputClass} {...register('mileage_km')} />
      </Field>
      <div className="col-span-2">
        <Field label="Poznámka" error={errors.note?.message}>
          <input type="text" className={inputClass} {...register('note')} />
        </Field>
      </div>
      <div className="col-span-2 flex gap-2">
        <Button type="submit" disabled={busy} className="flex-1">
          {busy ? 'Ukládám…' : 'Uložit změny'}
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          Zrušit
        </Button>
      </div>
    </form>
  )
}

function LinkExistingDialog({
  completion,
  onClose,
}: {
  completion: ReminderCompletion
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [entryId, setEntryId] = useState<number | null>(null)
  const mutation = useMutation({
    mutationFn: (id: number) => completionsApi.link(completion.id, id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reminders'] })
      queryClient.invalidateQueries({ queryKey: ['service-entries'] })
    },
    onError: () => queryClient.invalidateQueries({ queryKey: ['service-entries'] }),
    meta: { successMessage: 'Servisní záznam připojen.' },
  })

  return (
    <Modal title="Připojit servisní záznam" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <ServiceEntryPicker targetDate={completion.date} value={entryId} onChange={setEntryId} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Zrušit
          </Button>
          <Button
            type="button"
            disabled={entryId === null || mutation.isPending}
            onClick={async () => {
              if (entryId === null) return
              try {
                await mutation.mutateAsync(entryId)
              } catch {
                return
              }
              onClose()
            }}
          >
            Připojit
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function CompletionItem({ reminder, completion }: { reminder: ReminderDetail; completion: ReminderCompletion }) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [linking, setLinking] = useState(false)

  const invalidateLinks = () => {
    queryClient.invalidateQueries({ queryKey: ['reminders'] })
    queryClient.invalidateQueries({ queryKey: ['service-entries'] })
  }

  const deleteMutation = useMutation({
    mutationFn: () => completionsApi.remove(completion.id),
    onSuccess: invalidateLinks,
  })

  const unlinkMutation = useMutation({
    mutationFn: () => completionsApi.link(completion.id, null),
    onSuccess: invalidateLinks,
    meta: { successMessage: 'Servisní záznam odpojen.' },
  })

  const entry = completion.service_entry
  const actions = [
    { label: 'Upravit', onClick: () => setEditing(true) },
    ...(entry === null
      ? [
          {
            label: 'Vytvořit servisní záznam',
            onClick: () =>
              startLinkedServiceEntry(navigate, {
                completionId: completion.id,
                reminderTitle: reminder.title,
                date: completion.date,
                mileage_km: completion.mileage_km,
              }),
          },
          { label: 'Připojit existující záznam', onClick: () => setLinking(true) },
        ]
      : [{ label: 'Odpojit servisní záznam', onClick: () => unlinkMutation.mutate() }]),
    {
      label: 'Smazat',
      danger: true,
      onClick: async () => {
        if (await confirmDialog('Opravdu smazat toto splnění?')) deleteMutation.mutate()
      },
    },
  ]

  return (
    <div className="border-t border-gray-100 pt-3 first:border-t-0 first:pt-0 dark:border-gray-800">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <div className="font-medium text-gray-900 dark:text-gray-100">
            {formatDate(completion.date)}
            {completion.mileage_km !== null && ` · ${formatKm(completion.mileage_km)}`}
          </div>
          {completion.note && (
            <div className="text-xs text-gray-500 dark:text-gray-400">{completion.note}</div>
          )}
          {entry && (
            <div className="mt-1 text-xs">
              <Link
                to={`/maintenance?edit=${entry.id}`}
                className="text-gray-700 underline underline-offset-2 dark:text-gray-300"
              >
                {SERVICE_TYPE_LABELS[entry.type]}
                {entry.description && ` – ${entry.description}`}
              </Link>
              {entry.is_draft && (
                <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800 dark:bg-sky-900 dark:text-sky-200">
                  koncept
                </span>
              )}
            </div>
          )}
        </div>
        <ActionMenu actions={actions} />
      </div>
      {linking && <LinkExistingDialog completion={completion} onClose={() => setLinking(false)} />}
      {editing && (
        <div ref={scrollIntoView}>
          <CompletionEditForm completion={completion} onDone={() => setEditing(false)} />
        </div>
      )}
      <AttachmentUploader
        attachments={completion.attachments}
        upload={(file) => completionsApi.uploadAttachment(completion.id, file)}
        invalidateKey={['reminders']}
      />
    </div>
  )
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 text-sm">
      <span className="text-gray-500 dark:text-gray-400">{label}</span>
      <span className="text-right text-gray-900 dark:text-gray-100">{children}</span>
    </div>
  )
}

export function ReminderDetailPage() {
  const id = Number(useParams().id)
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const [editing, setEditing] = useState(false)
  const [completing, setCompleting] = useState(false)

  const { data: reminder, isPending, isError, error, refetch } = useQuery({
    queryKey: ['reminders', 'detail', id],
    queryFn: () => remindersApi.get(id),
    enabled: Number.isInteger(id),
  })
  const { data: car } = useQuery({ queryKey: ['car'], queryFn: carApi.get })

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['reminders'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    queryClient.invalidateQueries({ queryKey: ['service-entries'] })
  }

  const updateMutation = useMutation({
    mutationFn: ({ data, force }: { data: ReminderInput; force: boolean }) =>
      remindersApi.update(id, data, force),
    onSuccess: () => {
      invalidate()
      setEditing(false)
    },
    meta: { successMessage: 'Změny uloženy.', confirmsDuplicate: true },
  })

  const reopenMutation = useMutation({
    mutationFn: (force: boolean) => remindersApi.reopen(id, force),
    onSuccess: invalidate,
    meta: { successMessage: 'Připomínka obnovena.', confirmsDuplicate: true },
  })

  const deleteMutation = useMutation({
    mutationFn: () => remindersApi.remove(id),
    onSuccess: () => {
      navigate('/reminders')
      invalidate()
    },
  })

  const back = (
    <Link to="/reminders" className="text-sm text-gray-500 hover:underline dark:text-gray-400">
      ← Připomínky
    </Link>
  )

  const notFound = (
    <p className="text-sm text-gray-500 dark:text-gray-400">Připomínka nenalezena.</p>
  )
  // A non-numeric id never fetches, so it would otherwise stay pending forever.
  if (!Number.isInteger(id)) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        {notFound}
      </div>
    )
  }
  if (isPending) return <LoadingState />
  if (isError) {
    return (
      <div className="flex flex-col gap-3">
        {back}
        {isNotFound(error) ? (
          notFound
        ) : (
          <ErrorState message="Připomínku se nepodařilo načíst." onRetry={() => void refetch()} />
        )}
      </div>
    )
  }

  const completed = reminder.completed_at !== null
  const kmLeft =
    reminder.due_mileage_km !== null && car ? reminder.due_mileage_km - car.current_mileage_km : null

  const actions = [
    { label: 'Upravit', onClick: () => setEditing(true) },
    ...(completed
      ? [
          {
            label: 'Obnovit',
            onClick: () =>
              void submitConfirmingDuplicate((force) => reopenMutation.mutateAsync(force)).catch(
                () => undefined,
              ),
          },
        ]
      : []),
    {
      label: 'Smazat',
      danger: true,
      onClick: async () => {
        if (await confirmDialog('Opravdu smazat tuto připomínku?')) deleteMutation.mutate()
      },
    },
  ]

  return (
    <div className="flex flex-col gap-4">
      {back}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
            {reminder.title}
          </h1>
          {completed ? (
            <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
              hotovo
            </span>
          ) : (
            <StatusBadge status={reminder.status} />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!completed && (
            <Button type="button" onClick={() => setCompleting(true)}>
              Hotovo
            </Button>
          )}
          <ActionMenu actions={actions} />
        </div>
      </div>

      {editing && (
        <div ref={scrollIntoView}>
          <Card>
            <ReminderForm
              defaultValues={toFormValues(reminder)}
              submitLabel="Uložit změny"
              onCancel={() => setEditing(false)}
              onSubmit={(values) =>
                submitConfirmingDuplicate((force) =>
                  updateMutation.mutateAsync({ data: values, force }),
                )
              }
              isSubmitting={updateMutation.isPending}
            />
          </Card>
        </div>
      )}

      <Card className="flex flex-col gap-2">
        {reminder.notes && (
          <p className="text-sm text-gray-700 dark:text-gray-300">{reminder.notes}</p>
        )}
        <InfoRow label="Opakování">{recurrenceText(reminder)}</InfoRow>
        {completed ? (
          <InfoRow label="Stav">
            Hotovo {formatDate((reminder.completed_at ?? '').slice(0, 10))}
          </InfoRow>
        ) : (
          <>
            {reminder.due_date && (
              <InfoRow label="Další termín">
                {formatDate(reminder.due_date)} ({relativeDays(daysFromToday(reminder.due_date))})
              </InfoRow>
            )}
            {reminder.due_mileage_km !== null && (
              <InfoRow label="Další při">
                {formatKm(reminder.due_mileage_km)}
                {kmLeft !== null &&
                  (kmLeft >= 0
                    ? ` (zbývá ${formatKm(kmLeft)})`
                    : ` (překročeno o ${formatKm(-kmLeft)})`)}
              </InfoRow>
            )}
            {!reminder.due_date && reminder.due_mileage_km === null && (
              <InfoRow label="Další termín">bez termínu</InfoRow>
            )}
          </>
        )}
      </Card>

      <Card>
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Dokumenty</h2>
        <AttachmentUploader
          attachments={reminder.attachments}
          upload={(file) => remindersApi.uploadAttachment(reminder.id, file)}
          invalidateKey={['reminders']}
          addLabel="+ Přidat dokument/fotku"
        />
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold text-gray-900 dark:text-gray-100">Historie</h2>
        {reminder.completions.length === 0 && (
          <p className="text-sm text-gray-500 dark:text-gray-400">Zatím nesplněno.</p>
        )}
        {reminder.completions.map((completion) => (
          <CompletionItem key={completion.id} reminder={reminder} completion={completion} />
        ))}
      </Card>

      {completing && <CompleteReminderDialog reminder={reminder} onClose={() => setCompleting(false)} />}
    </div>
  )
}
