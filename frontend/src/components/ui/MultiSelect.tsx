import { type FocusEvent, useEffect, useId, useRef, useState } from 'react'
import { pluralize } from '../../lib/format'

export interface MultiSelectOption<T extends string> {
  value: T
  label: string
  count: number
}

/** A button that discloses a checkbox list; `options` order is the display order. */
export function MultiSelect<T extends string>({
  label,
  options,
  value,
  onChange,
  allLabel,
}: {
  label: string
  options: MultiSelectOption<T>[]
  value: Set<T>
  onChange: (value: Set<T>) => void
  allLabel: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popoverId = useId()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false)
    }
    // On the document, because focus may be on <body> while the popover is open.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      buttonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // Clicking a label blurs to null, so only a move to another element closes.
  const onBlur = (e: FocusEvent) => {
    const next = e.relatedTarget as Node | null
    if (next && !rootRef.current?.contains(next)) setOpen(false)
  }

  function toggle(optionValue: T) {
    const next = new Set(value)
    if (!next.delete(optionValue)) next.add(optionValue)
    onChange(next)
  }

  const selected = options.filter((o) => value.has(o.value))
  const summary =
    selected.length === 0
      ? allLabel
      : selected.length <= 2
        ? selected.map((o) => o.label).join(', ')
        : pluralize(selected.length, 'kategorie', 'kategorie', 'kategorií')

  return (
    <div ref={rootRef} className="relative inline-block max-w-full" onBlur={onBlur}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={popoverId}
        aria-label={`${label}: ${summary}`}
        onClick={() => setOpen((o) => !o)}
        className={`flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
          selected.length > 0
            ? 'border-gray-900 bg-gray-900 text-white dark:border-gray-100 dark:bg-gray-100 dark:text-gray-900'
            : 'border-gray-300 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-300'
        }`}
      >
        <span className="truncate">{summary}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div
          id={popoverId}
          role="group"
          aria-label={label}
          className="absolute left-0 z-20 mt-1 max-h-72 w-[min(calc(100vw-2rem),20rem)] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg dark:border-gray-700 dark:bg-gray-900"
        >
          {options.map((option) => (
            <label
              key={option.value}
              className={`flex cursor-pointer items-center gap-2 px-4 py-2 text-sm hover:bg-gray-100 dark:hover:bg-gray-800 ${
                option.count === 0
                  ? 'text-gray-400 dark:text-gray-500'
                  : 'text-gray-900 dark:text-gray-100'
              }`}
            >
              <input
                type="checkbox"
                checked={value.has(option.value)}
                onChange={() => toggle(option.value)}
              />
              <span>{option.label}</span>
              <span className={option.count === 0 ? undefined : 'text-gray-500 dark:text-gray-400'}>
                ({option.count})
              </span>
            </label>
          ))}
          <button
            type="button"
            disabled={value.size === 0}
            onClick={() => onChange(new Set())}
            className="block w-full border-t border-gray-200 px-4 py-2 text-left text-sm text-gray-700 hover:bg-gray-100 disabled:text-gray-400 disabled:hover:bg-transparent dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 dark:disabled:text-gray-600"
          >
            Zrušit výběr
          </button>
        </div>
      )}
    </div>
  )
}
