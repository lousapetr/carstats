import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useForm } from 'react-hook-form'
import { useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { carApi } from '../../api/car'
import { remindersApi } from '../../api/reminders'
import { Button } from '../../components/ui/Button'
import { dateInputClass, Field, inputClass } from '../../components/ui/Field'
import { LoadingState } from '../../components/ui/LoadingState'
import { Modal } from '../../components/ui/Modal'
import { todayIso } from '../../lib/dates'
import type { Reminder } from '../../types'
import { startLinkedServiceEntry } from './linkCompletion'

const emptyToUndefined = (val: unknown) => (val === '' ? undefined : val)

const schema = z.object({
  date: z.string().min(1, 'Povinné pole'),
  mileage_km: z.preprocess(
    emptyToUndefined,
    z.coerce.number().min(0, 'Musí být 0 nebo více').optional(),
  ),
  note: z.string().max(1000, 'Nejvýše 1000 znaků').optional(),
  createService: z.boolean(),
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
    },
    meta: { successMessage: 'Připomínka splněna.' },
  })

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<DialogInput, unknown, DialogValues>({
    resolver: zodResolver(schema),
    defaultValues: { date: todayIso(), mileage_km: defaultMileage, note: '', createService: false },
  })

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
          })
        } catch {
          return
        }
        onClose()
        if (values.createService) {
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
      <label className="col-span-2 flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
        <input type="checkbox" {...register('createService')} />
        Vytvořit servisní záznam
      </label>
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
