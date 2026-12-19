import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { carApi } from '../../api/car'
import { maintenanceApi } from '../../api/maintenance'
import { remindersApi } from '../../api/reminders'
import { Button } from '../../components/ui/Button'
import { dateInputClass, Field, inputClass } from '../../components/ui/Field'
import { LoadingState } from '../../components/ui/LoadingState'
import { Modal } from '../../components/ui/Modal'
import { todayIso } from '../../lib/dates'
import type { Reminder } from '../../types'
import { startLinkedServiceEntry } from './linkCompletion'
import { ServiceEntryPicker } from './ServiceEntryPicker'

const emptyToUndefined = (val: unknown) => (val === '' ? undefined : val)

const schema = z.object({
  date: z.string().min(1, 'Povinné pole'),
  mileage_km: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0, 'Musí být 0 nebo více').optional(),
  ),
  note: z.string().max(1000, 'Nejvýše 1000 znaků').optional(),
  serviceLink: z.enum(['none', 'create', 'existing']),
  serviceEntryId: z.number().nullable(),
}).refine((v) => v.serviceLink !== 'existing' || v.serviceEntryId !== null, {
  path: ['serviceEntryId'],
  message: 'Vyber servisní záznam',
})

type DialogValues = z.output<typeof schema>
type DialogInput = z.input<typeof schema>

function CompleteForm({
  reminder,
  defaultMileage,
  onClose,
}: {
  reminder: Pick<Reminder, 'id' | 'title'>
  defaultMileage: number | ''
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  const mutation = useMutation({
    mutationFn: (data: Parameters<typeof remindersApi.complete>[1]) =>
      remindersApi.complete(reminder.id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reminders'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['service-entries'] })
    },
    meta: { successMessage: 'Připomínka splněna.' },
  })

  const { data: serviceEntries } = useQuery({
    queryKey: ['service-entries'],
    queryFn: maintenanceApi.list,
  })
  const noEntries = serviceEntries?.length === 0

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<DialogInput, unknown, DialogValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      date: todayIso(),
      mileage_km: defaultMileage,
      note: '',
      serviceLink: 'none',
      serviceEntryId: null,
    },
  })
  const date = watch('date')
  const serviceLink = watch('serviceLink')
  const serviceEntryId = watch('serviceEntryId')

  const busy = isSubmitting || mutation.isPending

  return (
    <form
      onSubmit={handleSubmit(async (values) => {
        let result
        try {
          result = await mutation.mutateAsync({
            date: values.date,
            mileage_km: values.mileage_km ?? null,
            note: values.note?.trim() || null,
            service_entry_id: values.serviceLink === 'existing' ? values.serviceEntryId : null,
          })
        } catch {
          return
        }
        onClose()
        if (values.serviceLink === 'create') {
          startLinkedServiceEntry(navigate, {
            completionId: result.completion.id,
            reminderTitle: reminder.title,
            date: result.completion.date,
            mileage_km: result.completion.mileage_km,
          })
        }
      })}
      className="grid grid-cols-2 gap-3"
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
      <fieldset className="col-span-2 flex flex-col gap-1 text-sm text-gray-700 dark:text-gray-300">
        <legend className="mb-1 text-xs text-gray-500 dark:text-gray-400">Servisní záznam</legend>
        <label className="flex items-center gap-2">
          <input type="radio" value="none" {...register('serviceLink')} />
          Žádný
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" value="create" {...register('serviceLink')} />
          Vytvořit nový
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" value="existing" disabled={noEntries} {...register('serviceLink')} />
          Připojit existující
        </label>
      </fieldset>
      {serviceLink === 'existing' && (
        <div className="col-span-2 flex flex-col gap-1">
          <ServiceEntryPicker
            targetDate={date}
            value={serviceEntryId}
            onChange={(id) => setValue('serviceEntryId', id, { shouldValidate: true })}
          />
          {errors.serviceEntryId && (
            <p className="text-xs text-red-600">{errors.serviceEntryId.message}</p>
          )}
        </div>
      )}
      <div className="col-span-2 flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Zrušit
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Ukládám…' : 'Hotovo'}
        </Button>
      </div>
    </form>
  )
}

export function CompleteReminderDialog({
  reminder,
  onClose,
}: {
  reminder: Pick<Reminder, 'id' | 'title'>
  onClose: () => void
}) {
  const { data: car, isPending } = useQuery({ queryKey: ['car'], queryFn: carApi.get })

  return (
    <Modal title={`Splnit: ${reminder.title}`} onClose={onClose}>
      {isPending ? (
        <LoadingState />
      ) : (
        <CompleteForm
          reminder={reminder}
          defaultMileage={car && car.current_mileage_km > 0 ? car.current_mileage_km : ''}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}
