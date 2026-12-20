import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { ErrorState } from '../../components/ui/ErrorState'
import { LoadingState } from '../../components/ui/LoadingState'
import { formatDate } from '../../lib/dates'
import { formatCzk, formatKm } from '../../lib/format'
import { SERVICE_TYPE_LABELS } from '../../lib/serviceTypes'
import type { ServiceEntry } from '../../types'
import { useServiceEntries } from '../maintenance/useServiceEntries'

const COLLAPSED_COUNT = 5
const DAY_MS = 86_400_000

function dayNumber(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number)
  return Date.UTC(year, month - 1, day) / DAY_MS
}

/** Closest date first, a tie goes to the newer entry, then id; undated drafts last. */
function sortByDateDistance(entries: ServiceEntry[], targetDate: string): ServiceEntry[] {
  const target = dayNumber(targetDate)
  const distance = (e: ServiceEntry) =>
    e.date === null ? Infinity : Math.abs(dayNumber(e.date) - target)
  return [...entries].sort(
    (a, b) =>
      distance(a) - distance(b) ||
      (b.date ?? '').localeCompare(a.date ?? '') ||
      a.id - b.id,
  )
}

export function ServiceEntryPicker({
  targetDate,
  value,
  onChange,
}: {
  targetDate: string
  value: number | null
  onChange: (id: number | null) => void
}) {
  const name = useId()
  const [showAll, setShowAll] = useState(false)
  const { data, isPending, isError, refetch } = useServiceEntries()

  // Drops a selection whose entry no longer exists (deleted elsewhere).
  useEffect(() => {
    if (data && value !== null && !data.some((e) => e.id === value)) onChange(null)
  }, [data, value, onChange])

  const sorted = useMemo(
    () => sortByDateDistance(data ?? [], targetDate || '9999-12-31'),
    [data, targetDate],
  )

  if (isPending) return <LoadingState />
  if (isError) {
    return (
      <ErrorState message="Servisní záznamy se nepodařilo načíst." onRetry={() => void refetch()} />
    )
  }
  if (sorted.length === 0) {
    return (
      <p className="text-sm text-gray-500 dark:text-gray-400">Zatím žádné servisní záznamy.</p>
    )
  }

  // A selected row stays visible even when a date change pushes it past the cutoff.
  const shown = showAll
    ? sorted
    : sorted.filter((e, i) => i < COLLAPSED_COUNT || e.id === value)

  return (
    <div className="flex flex-col gap-2">
      <div
        role="radiogroup"
        aria-label="Servisní záznam"
        className="flex max-h-64 flex-col gap-1 overflow-y-auto rounded-lg border border-gray-200 p-1 dark:border-gray-700"
      >
        {shown.map((entry) => (
          <label
            key={entry.id}
            className="flex cursor-pointer items-start gap-2 rounded px-2 py-1.5 text-sm has-[:checked]:bg-sky-50 dark:has-[:checked]:bg-sky-900/30"
          >
            <input
              type="radio"
              name={name}
              className="mt-1"
              value={entry.id}
              checked={value === entry.id}
              onChange={() => onChange(entry.id)}
            />
            <span className="min-w-0 text-gray-900 dark:text-gray-100">
              <span className="block">
                {entry.date ? formatDate(entry.date) : '–'} · {SERVICE_TYPE_LABELS[entry.type]}
                {entry.is_draft && (
                  <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-xs text-sky-800 dark:bg-sky-900 dark:text-sky-200">
                    koncept
                  </span>
                )}
              </span>
              <span className="block truncate text-xs text-gray-500 dark:text-gray-400">
                {[
                  entry.description,
                  entry.mileage_km !== null ? formatKm(entry.mileage_km) : null,
                  entry.cost_czk !== null ? formatCzk(entry.cost_czk) : null,
                ]
                  .filter((part) => part)
                  .join(' · ')}
              </span>
              {entry.completions.length > 0 && (
                <span className="mt-0.5 block">
                  {entry.completions.map((c) => (
                    <span
                      key={c.id}
                      className="mr-1 inline-block rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                    >
                      propojeno: {c.reminder_title}
                    </span>
                  ))}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
      {!showAll && sorted.length > COLLAPSED_COUNT && (
        <Button
          type="button"
          variant="secondary"
          className="self-start px-2.5 py-1 text-xs"
          onClick={() => setShowAll(true)}
        >
          Zobrazit všechny ({sorted.length})
        </Button>
      )}
    </div>
  )
}
