/** Formats a `yyyy-mm-dd` date string as `dd.mm.yyyy`, the Czech convention used throughout the UI. */
export function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-')
  return `${day}.${month}.${year}`
}

/** Compact `m/yy` form of a `yyyy-mm-dd` date, for chart axis ticks where the full date won't fit. */
export function formatShortDate(isoDate: string): string {
  const [year, month] = isoDate.split('-')
  return `${Number(month)}/${year.slice(2)}`
}

/** Today as `yyyy-mm-dd` in the browser's local time zone, not UTC. */
export function todayIso(): string {
  const now = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** Whole days from today (local time) to a `yyyy-mm-dd` date; negative when it is in the past. */
export function daysFromToday(isoDate: string): number {
  const [year, month, day] = isoDate.split('-').map(Number)
  const now = new Date()
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.round((Date.UTC(year, month - 1, day) - today) / 86_400_000)
}
