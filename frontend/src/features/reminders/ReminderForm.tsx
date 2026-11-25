import { zodResolver } from '@hookform/resolvers/zod'
import { type DefaultValues, useForm } from 'react-hook-form'
import { z } from 'zod'
import { Button } from '../../components/ui/Button'
import { dateInputClass, Field, inputClass } from '../../components/ui/Field'

const emptyToUndefined = (val: unknown) => (val === '' ? undefined : val)

const schema = z.object({
  title: z.string().trim().min(1, 'Povinné pole').max(200, 'Nejvýše 200 znaků'),
  due_date: z.preprocess(emptyToUndefined, z.string().optional()),
  due_mileage_km: z.preprocess(emptyToUndefined, z.coerce.number().positive().optional()),
  recurrence_days: z.preprocess(emptyToUndefined, z.coerce.number().int().positive().optional()),
  recurrence_km: z.preprocess(emptyToUndefined, z.coerce.number().positive().optional()),
  notes: z.string().max(1000, 'Nejvýše 1000 znaků').optional(),
})

export type ReminderFormValues = z.output<typeof schema>
type ReminderFormInput = z.input<typeof schema>

const blankValues = (): DefaultValues<ReminderFormInput> => ({
  title: '',
  due_date: '',
  due_mileage_km: '',
  recurrence_days: '',
  recurrence_km: '',
  notes: '',
})

export function ReminderForm({
  onSubmit,
  isSubmitting,
  defaultValues,
  submitLabel,
  onCancel,
}: {
  onSubmit: (values: ReminderFormValues) => Promise<unknown>
  isSubmitting: boolean
  defaultValues?: ReminderFormInput
  submitLabel?: string
  onCancel?: () => void
}) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isSubmitting: isFormSubmitting },
  } = useForm<ReminderFormInput, unknown, ReminderFormValues>({
    resolver: zodResolver(schema),
    defaultValues: defaultValues ?? blankValues(),
  })

  // The form is busy from submit through validation, the request and any confirm dialog.
  const busy = isSubmitting || isFormSubmitting

  return (
    <form
      onSubmit={handleSubmit(async (values) => {
        // See FuelForm: reset only after the server accepted the reminder.
        try {
          await onSubmit(values)
        } catch {
          return
        }
        if (!defaultValues) {
          reset(blankValues())
        }
      })}
      className="grid grid-cols-2 gap-3"
    >
      <div className="col-span-2">
        <Field label="Název" error={errors.title?.message}>
          <input type="text" className={inputClass} {...register('title')} />
        </Field>
      </div>
      <Field label="Termín (volitelné)" error={errors.due_date?.message}>
        <input
          type="date"
          // An empty, unfocused date input hides the browser's mm/dd/yyyy placeholder.
          className={`${dateInputClass} ${watch('due_date') ? '' : '[&:not(:focus)::-webkit-datetime-edit]:text-transparent'}`}
          {...register('due_date')}
        />
      </Field>
      <Field label="Najeto km (volitelné)" error={errors.due_mileage_km?.message}>
        <input type="number" step="1" className={inputClass} {...register('due_mileage_km')} />
      </Field>
      <Field label="Opakovat po (dnech, volitelné)" error={errors.recurrence_days?.message}>
        <input type="number" step="1" className={inputClass} {...register('recurrence_days')} />
      </Field>
      <Field label="Opakovat po (km, volitelné)" error={errors.recurrence_km?.message}>
        <input type="number" step="1" className={inputClass} {...register('recurrence_km')} />
      </Field>
      <div className="col-span-2">
        <Field label="Poznámka">
          <input type="text" className={inputClass} {...register('notes')} />
        </Field>
      </div>
      <div className="col-span-2 flex gap-2">
        <Button type="submit" disabled={busy} className="flex-1">
          {busy ? 'Ukládám…' : (submitLabel ?? 'Přidat připomínku')}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Zrušit
          </Button>
        )}
      </div>
    </form>
  )
}
