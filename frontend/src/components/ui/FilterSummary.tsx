import { pluralize } from '../../lib/format'

/** Result line of an active log filter, or the no-match message when `shown` is 0.
 *  `total` and `shown` count completed entries only. */
export function FilterSummary({
  shown,
  total,
  onClear,
}: {
  shown: number
  total: number
  onClear: () => void
}) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-400">
      <span>
        {shown === 0
          ? 'Filtru neodpovídá žádný záznam.'
          : `Zobrazeno ${shown} z ${pluralize(total, 'záznam', 'záznamy', 'záznamů')}`}
      </span>
      <button
        type="button"
        onClick={onClear}
        className="shrink-0 text-gray-900 underline dark:text-gray-100"
      >
        Zrušit filtr
      </button>
    </div>
  )
}
