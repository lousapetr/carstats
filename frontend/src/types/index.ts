export type Currency =
  | 'CZK'
  | 'EUR'
  | 'PLN'
  | 'HUF'
  | 'GBP'
  | 'CHF'
  | 'SEK'
  | 'NOK'
  | 'DKK'
  | 'RON'

export interface CurrencyRate {
  currency: Currency
  rate_to_czk: number
}

export interface CarProfile {
  name: string
  make: string
  model: string
  year: number | null
  current_mileage_km: number
}

export interface CarProfileInput {
  name: string
  make: string
  model: string
  year: number | null
}

/** A draft may leave date, mileage, liters and price empty; a complete entry never does. */
export interface FuelEntry {
  id: number
  date: string | null
  mileage_km: number | null
  liters: number | null
  price_per_liter: number | null
  currency: Currency
  exchange_rate: number
  full_tank: boolean
  notes: string | null
  is_draft: boolean
  price_per_liter_czk: number | null
  price_total: number | null
  price_total_czk: number | null
  consumption_l_per_100km: number | null
}

export interface FuelEntryInput {
  date?: string | null
  mileage_km?: number | null
  liters?: number | null
  price_per_liter?: number | null
  currency: Currency
  full_tank?: boolean
  notes?: string | null
  is_draft?: boolean
}

export type ServiceType =
  | 'oil_change'
  | 'tires'
  | 'engine_service'
  | 'additives'
  | 'insurance'
  | 'vignette'
  | 'road_trip'
  | 'inspection'
  | 'fines'
  | 'other'

export interface Attachment {
  id: number
  filename: string
  content_type: string
}

export interface LinkedCompletion {
  id: number
  reminder_id: number
  reminder_title: string
  date: string
}

/** A draft may leave date, mileage and cost empty; a complete entry never does. */
export interface ServiceEntry {
  id: number
  date: string | null
  mileage_km: number | null
  type: ServiceType
  description: string | null
  cost: number | null
  currency: Currency
  exchange_rate: number
  cost_czk: number | null
  notes: string | null
  is_draft: boolean
  attachments: Attachment[]
  completions: LinkedCompletion[]
}

export interface ServiceEntryInput {
  date?: string | null
  mileage_km?: number | null
  type: ServiceType
  description?: string | null
  cost?: number | null
  currency: Currency
  notes?: string | null
  is_draft?: boolean
}

export type ReminderStatus = 'ok' | 'due_soon' | 'overdue'

export interface Reminder {
  id: number
  title: string
  notes: string | null
  due_date: string | null
  due_mileage_km: number | null
  recurrence_days: number | null
  recurrence_km: number | null
  completed_at: string | null
  status: ReminderStatus
}

export interface LinkedServiceEntry {
  id: number
  date: string | null
  type: ServiceType
  description: string | null
  cost_czk: number | null
  is_draft: boolean
}

export interface ReminderCompletion {
  id: number
  reminder_id: number
  date: string
  mileage_km: number | null
  note: string | null
  service_entry_id: number | null
  service_entry: LinkedServiceEntry | null
  attachments: Attachment[]
}

export interface ReminderDetail extends Reminder {
  created_at: string
  attachments: Attachment[]
  completions: ReminderCompletion[]
}

export interface ReminderCompleteResult {
  reminder: Reminder
  completion: ReminderCompletion
}

export interface ReminderCompletionInput {
  date: string
  mileage_km?: number | null
  note?: string | null
  service_entry_id?: number | null
}

export interface ReminderInput {
  title: string
  notes?: string | null
  due_date?: string | null
  due_mileage_km?: number | null
  recurrence_days?: number | null
  recurrence_km?: number | null
}

export type TimelineItem =
  | {
      date: string
      kind: 'fuel'
      mileage_km: number
      cost: number
      liters: number
      price_per_liter: number
    }
  | {
      date: string
      kind: 'service'
      mileage_km: number
      cost: number | null
      service_type: ServiceType
      description: string | null
    }

/** `all`, `ytd`, `12m`, `year:YYYY` or `range:YYYY-MM-DD..YYYY-MM-DD` — see
 *  backend/app/dashboard/periods.py. */
export type Period = 'all' | 'ytd' | '12m' | `year:${number}` | `range:${string}..${string}`

export interface PeriodInfo {
  key: Period
  start: string | null
  end: string | null
  previous_start: string | null
  previous_end: string | null
}

export interface CostTotals {
  fuel: number
  fuel_liters: number
  fuel_entries: number
  maintenance: number
  maintenance_entries: number
  total: number
}

export interface MonthlyCostPoint {
  bucket: string
  fuel: number
  service: number
}

/** An unfinished entry; amounts are in its own currency. */
export interface DraftItem {
  kind: 'fuel' | 'service'
  id: number
  date: string | null
  mileage_km: number | null
  currency: Currency
  liters: number | null
  price_total: number | null
  service_type: ServiceType | null
  description: string | null
  cost: number | null
}

export interface Dashboard {
  period: PeriodInfo
  available_years: number[]
  car: CarProfile
  totals: CostTotals
  previous_totals: CostTotals | null
  total_cost_delta_pct: number | null
  distance_km: number | null
  cost_per_km: number | null
  avg_consumption_l_per_100km: number | null
  avg_consumption_delta: number | null
  avg_price_per_liter: number | null
  avg_price_per_liter_delta: number | null
  consumption_interval_count: number
  cost_breakdown: CostBreakdown
  fuel_trend: FuelTrendPoint[]
  monthly_costs: MonthlyCostPoint[]
  monthly_granularity: 'month' | 'year'
  upcoming_reminders: Reminder[]
  drafts: DraftItem[]
  activity: TimelineItem[]
}

export interface FuelTrendPoint {
  date: string
  price_total: number
  liters: number
  price_per_liter: number
  consumption_l_per_100km: number | null
}

export interface CostBreakdown {
  fuel_total: number
  maintenance_by_type: Record<string, number>
}
