import { formatInTimeZone } from "date-fns-tz"

export const ANALYTICS_TIMEZONE = "Europe/Paris"

/** Bookings that happened or will happen. Blocks, cancellations, no-shows and unconfirmed requests are counted apart. */
export const BOOKING_STATUSES = ["confirmed", "in_progress", "completed"] as const

/** Money actually received. Gift cards, packs and loyalty stamps were paid when sold, so counting them again would double the takings. */
const MONEY_METHODS = new Set(["card", "cash", "stripe", "treatwell", "check", "other", "on_site", "mixed"])
const VOUCHER_METHODS = new Set(["gift_card", "pack", "loyalty"])

export interface AnalyticsAppointment {
  id: string
  client_id: string | null
  staff_id: string | null
  start_time: string
  status: string
  payment_status: string | null
  payment_method: string | null
  amount_paid_cents: number | null
  service_items: { name: string; price_cents: number }[] | null
  service: { name: string; price_cents: number } | null
  assignments: { staff_id: string | null }[]
  payments: { amount_cents: number; method: string }[]
}

export interface AnalyticsFilters {
  staffId?: string | null
  paymentMethod?: string | null
  /** "HH:mm", Paris time, inclusive. */
  startHour?: string | null
  /** "HH:mm", Paris time: bookings starting during that hour are kept. */
  endHour?: string | null
}

export function appointmentPriceCents(a: Pick<AnalyticsAppointment, "service_items" | "service">) {
  if (a.service_items?.length) return a.service_items.reduce((sum, item) => sum + (item.price_cents || 0), 0)
  return a.service?.price_cents || 0
}

/** One line per method actually used. Legacy bookings without payment rows fall back to the appointment's own fields. */
export function appointmentPayments(a: AnalyticsAppointment): { method: string; amount_cents: number }[] {
  if (a.payments?.length) return a.payments.map((p) => ({ method: p.method, amount_cents: p.amount_cents || 0 }))
  if ((a.payment_status === "paid" || a.payment_status === "partial") && a.payment_method) {
    const amount = a.amount_paid_cents ?? (a.payment_status === "paid" ? appointmentPriceCents(a) : 0)
    return amount > 0 || VOUCHER_METHODS.has(a.payment_method) ? [{ method: a.payment_method, amount_cents: amount }] : []
  }
  return []
}

function staffIds(a: AnalyticsAppointment) {
  return new Set([a.staff_id, ...(a.assignments || []).map((x) => x.staff_id)].filter(Boolean) as string[])
}

function minutesOf(value: string) {
  const [h, m] = value.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function matchesFilters(a: AnalyticsAppointment, filters: AnalyticsFilters) {
  if (filters.staffId && !staffIds(a).has(filters.staffId)) return false
  if (filters.paymentMethod && !appointmentPayments(a).some((p) => p.method === filters.paymentMethod)) return false
  if (filters.startHour || filters.endHour) {
    const local = minutesOf(formatInTimeZone(new Date(a.start_time), ANALYTICS_TIMEZONE, "HH:mm"))
    if (filters.startHour && local < minutesOf(filters.startHour)) return false
    if (filters.endHour && local > minutesOf(filters.endHour) + 59) return false
  }
  return true
}

function serviceKey(name: string) {
  return name.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim()
}

/**
 * Pure: turns the period's appointments into the dashboard figures.
 * `returningClientIds` are clients who already had a booking before the period.
 */
export function aggregateAnalytics(input: {
  appointments: AnalyticsAppointment[]
  filters?: AnalyticsFilters
  returningClientIds?: Set<string>
  days: string[]
}) {
  const filters = input.filters || {}
  const rows = input.appointments.filter((a) => matchesFilters(a, filters))
  const bookings = rows.filter((a) => (BOOKING_STATUSES as readonly string[]).includes(a.status))

  const daily = new Map(input.days.map((day) => [day, { date: day, revenue_cents: 0, bookings: 0 }]))
  const methods = new Map<string, { count: number; revenue: number }>()
  const services = new Map<string, { service_id: string; service_name: string; booking_count: number; revenue_cents: number }>()
  const clients = new Set<string>()
  let revenueCents = 0
  let voucherCents = 0
  let prestationValueCents = 0
  let prestations = 0
  let duos = 0

  for (const a of bookings) {
    const day = formatInTimeZone(new Date(a.start_time), ANALYTICS_TIMEZONE, "yyyy-MM-dd")
    const bucket = daily.get(day)
    if (bucket) bucket.bookings += 1
    if (a.client_id) clients.add(a.client_id)
    const people = Math.max(1, staffIds(a).size)
    prestations += people
    if (people > 1) duos += 1
    prestationValueCents += appointmentPriceCents(a)

    for (const p of appointmentPayments(a)) {
      // Filtering on a method shows that method's takings, not the rest of a mixed payment.
      if (filters.paymentMethod && p.method !== filters.paymentMethod) continue
      const current = methods.get(p.method) || { count: 0, revenue: 0 }
      methods.set(p.method, { count: current.count + 1, revenue: current.revenue + p.amount_cents })
      if (MONEY_METHODS.has(p.method)) {
        revenueCents += p.amount_cents
        if (bucket) bucket.revenue_cents += p.amount_cents
      } else if (VOUCHER_METHODS.has(p.method)) {
        voucherCents += p.amount_cents
      }
    }

    const items = a.service_items?.length ? a.service_items : a.service ? [a.service] : []
    for (const item of items) {
      const key = serviceKey(item.name || "Prestation")
      const current = services.get(key)
      if (current) {
        current.booking_count += 1
        current.revenue_cents += item.price_cents || 0
      } else {
        services.set(key, { service_id: key, service_name: (item.name || "Prestation").replace(/\s+/g, " ").trim(), booking_count: 1, revenue_cents: item.price_cents || 0 })
      }
    }
  }

  const totalPayments = Array.from(methods.values()).reduce((sum, m) => sum + m.count, 0)
  const returning = input.returningClientIds
    ? Array.from(clients).filter((id) => input.returningClientIds!.has(id)).length
    : 0

  return {
    kpis: {
      total_appointments: bookings.length,
      total_prestations: prestations,
      duo_appointments: duos,
      total_clients: clients.size,
      new_clients: clients.size - returning,
      returning_clients: returning,
      total_revenue_cents: revenueCents,
      voucher_cents: voucherCents,
      prestation_value_cents: prestationValueCents,
      average_booking_cents: bookings.length ? Math.round(prestationValueCents / bookings.length) : 0,
      cancelled_appointments: rows.filter((a) => a.status === "cancelled").length,
      no_show_appointments: rows.filter((a) => a.status === "no_show").length,
    },
    daily: Array.from(daily.values()),
    popular_services: Array.from(services.values()).sort((a, b) => b.booking_count - a.booking_count).slice(0, 5),
    payment_methods: Array.from(methods.entries())
      .map(([method, m]) => ({
        method,
        count: m.count,
        revenue_cents: m.revenue,
        percentage: totalPayments ? Math.round((m.count / totalPayments) * 100) : 0,
      }))
      .sort((a, b) => b.revenue_cents - a.revenue_cents),
  }
}
