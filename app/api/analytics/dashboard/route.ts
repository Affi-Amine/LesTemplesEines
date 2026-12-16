import { type NextRequest, NextResponse } from "next/server"
import { addDays, format } from "date-fns"
import { formatInTimeZone, fromZonedTime } from "date-fns-tz"
import { presentAppointmentServices } from "@/lib/appointments/service-selection"
import { requireStaffAuth } from "@/lib/auth/api-auth"
import { createAdminClient } from "@/lib/supabase/admin"
import { resolveSalonGroup } from "@/lib/salons/resolve"
import { aggregateAnalytics, ANALYTICS_TIMEZONE, BOOKING_STATUSES, type AnalyticsAppointment } from "@/lib/analytics/dashboard"

const PAGE = 1000
const MAX_DAYS = 400
const DAY = /^\d{4}-\d{2}-\d{2}$/
const HOUR = /^\d{2}:\d{2}$/

/* eslint-disable @typescript-eslint/no-explicit-any -- Supabase embeds come back untyped */
const one = (value: any) => (Array.isArray(value) ? value[0] ?? null : value ?? null)

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null; count?: number | null }>

/**
 * PostgREST returns 1000 rows at most per request: read the whole result.
 * The first page brings the exact count, the other pages are then read in parallel.
 */
async function readAll<T>(build: (from: number, to: number, withCount: boolean) => Page<T>) {
  const first = await build(0, PAGE - 1, true)
  if (first.error) throw new Error(first.error.message)
  const rows: T[] = [...(first.data || [])]
  const total = first.count ?? rows.length
  const offsets: number[] = []
  for (let from = PAGE; from < total; from += PAGE) offsets.push(from)
  const pages = await Promise.all(offsets.map((from) => build(from, from + PAGE - 1, false)))
  for (const page of pages) {
    if (page.error) throw new Error(page.error.message)
    rows.push(...(page.data || []))
  }
  return rows
}

async function inBatches<T, R>(items: T[], size: number, run: (item: T) => Promise<R>) {
  const results: R[] = []
  for (let i = 0; i < items.length; i += size) results.push(...(await Promise.all(items.slice(i, i + size).map(run))))
  return results
}

export async function GET(request: NextRequest) {
  // Client names, phones and takings: staff only. Managers only see their own salon.
  const auth = requireStaffAuth(request, ["admin", "manager"])
  if ("response" in auth) return auth.response

  try {
    const supabase = createAdminClient()
    const params = request.nextUrl.searchParams
    const salonId = auth.payload.role === "manager" ? auth.payload.salonId : params.get("salon_id")
    const staffId = params.get("staff_id")
    const paymentMethod = params.get("payment_method")
    const startHour = params.get("start_hour")
    const endHour = params.get("end_hour")

    const today = formatInTimeZone(new Date(), ANALYTICS_TIMEZONE, "yyyy-MM-dd")
    const endDay = DAY.test(params.get("end_date") || "") ? params.get("end_date")! : today
    const startDay = DAY.test(params.get("start_date") || "") ? params.get("start_date")! : format(addDays(new Date(`${endDay}T12:00:00`), -30), "yyyy-MM-dd")
    if (startDay > endDay) return NextResponse.json({ error: "La date de début est après la date de fin." }, { status: 400 })
    if ((startHour && !HOUR.test(startHour)) || (endHour && !HOUR.test(endHour))) {
      return NextResponse.json({ error: "Heure invalide." }, { status: 400 })
    }

    const days: string[] = []
    for (let d = new Date(`${startDay}T12:00:00`); format(d, "yyyy-MM-dd") <= endDay; d = addDays(d, 1)) {
      days.push(format(d, "yyyy-MM-dd"))
      if (days.length > MAX_DAYS) return NextResponse.json({ error: "Choisissez une période de 13 mois au plus." }, { status: 400 })
    }

    const start = fromZonedTime(`${startDay}T00:00:00`, ANALYTICS_TIMEZONE).toISOString()
    const end = fromZonedTime(`${endDay}T23:59:59.999`, ANALYTICS_TIMEZONE).toISOString()

    const salonGroup = salonId ? await resolveSalonGroup(supabase, salonId) : null
    if (salonId && !salonGroup) return NextResponse.json({ error: "Salon not found" }, { status: 404 })
    const salonIds = salonGroup?.salonIds || []

    // A client is "returning" when they already had a booking before the period.
    // The whole history is a few tens of thousands of rows: reading its client ids in parallel pages
    // is much faster than looking clients up in batches.
    const loadEarlier = readAll<{ client_id: string | null }>((from, to, withCount) => {
      let query = supabase
        .from("appointments")
        .select("client_id", withCount ? { count: "exact" } : undefined)
        .lt("start_time", start)
        .in("status", [...BOOKING_STATUSES])
        .not("client_id", "is", null)
        .order("id", { ascending: true })
        .range(from, to)
      if (salonIds.length) query = query.in("salon_id", salonIds)
      return query
    })
    // Swallow here and rethrow when awaited, so a failure never becomes an unhandled rejection.
    loadEarlier.catch(() => {})

    const raw = await readAll<any>((from, to, withCount) => {
      let query = supabase
        .from("appointments")
        .select(`
          id, client_id, staff_id, start_time, status, payment_status, payment_method, amount_paid_cents, service_items,
          service:services(name, price_cents),
          assignments:appointment_assignments(staff_id)
        `, withCount ? { count: "exact" } : undefined)
        .gte("start_time", start)
        .lte("start_time", end)
        .in("status", [...BOOKING_STATUSES, "cancelled", "no_show"])
        .order("start_time", { ascending: true })
        .order("id", { ascending: true })
        .range(from, to)
      if (salonIds.length) query = query.in("salon_id", salonIds)
      return query
    })

    // Payments are read on their own: embedding them per appointment is several times slower.
    const paymentsByAppointment = new Map<string, { amount_cents: number; method: string }[]>()
    const idChunks: string[][] = []
    for (let i = 0; i < raw.length; i += 250) idChunks.push(raw.slice(i, i + 250).map((row: any) => row.id))
    const loadPayments = inBatches(idChunks, 25, async (ids) => {
      const { data, error } = await supabase.from("payments").select("appointment_id, amount_cents, method").in("appointment_id", ids).limit(1000)
      if (error) throw new Error(error.message)
      // 250 bookings never reach 1000 payment lines; fail loudly rather than undercount if they ever do.
      if ((data || []).length >= 1000) throw new Error("Too many payments in one batch")
      for (const p of data || []) {
        const list = paymentsByAppointment.get(p.appointment_id) || []
        list.push({ amount_cents: p.amount_cents, method: p.method })
        paymentsByAppointment.set(p.appointment_id, list)
      }
    })

    const [, earlier] = await Promise.all([loadPayments, loadEarlier])
    const returningClientIds = new Set(earlier.map((row) => row.client_id).filter(Boolean) as string[])

    const appointments: AnalyticsAppointment[] = raw.map((row: any) => ({
      ...row,
      service: one(row.service),
      assignments: row.assignments || [],
      payments: paymentsByAppointment.get(row.id) || [],
    }))

    const result = aggregateAnalytics({
      appointments,
      filters: { staffId, paymentMethod, startHour, endHour },
      returningClientIds,
      days,
    })

    // Pending requests and the coming week are about now, not about the chosen period.
    const now = new Date().toISOString()
    let pendingQuery = supabase
      .from("appointments")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .gte("start_time", now)
    if (salonIds.length) pendingQuery = pendingQuery.in("salon_id", salonIds)
    if (staffId) pendingQuery = pendingQuery.eq("staff_id", staffId)
    const { count: pendingBookings } = await pendingQuery

    let upcomingQuery = supabase
      .from("appointments")
      .select(`
        id, start_time, end_time, status, service_items,
        client:clients(first_name, last_name),
        service:services(name, duration_minutes, price_cents),
        staff:staff!staff_id(first_name, last_name),
        salon:salons(name, city)
      `)
      .gte("start_time", now)
      .lte("start_time", addDays(new Date(), 7).toISOString())
      .in("status", ["confirmed", "pending"])
      .order("start_time", { ascending: true })
      .limit(10)
    if (salonIds.length) upcomingQuery = upcomingQuery.in("salon_id", salonIds)
    if (staffId) upcomingQuery = upcomingQuery.eq("staff_id", staffId)
    const { data: upcoming } = await upcomingQuery

    return NextResponse.json({
      period: { start, end, start_date: startDay, end_date: endDay },
      kpis: { ...result.kpis, pending_bookings: pendingBookings || 0 },
      daily: result.daily,
      upcoming_appointments: (upcoming || []).map((row: any) => presentAppointmentServices({
        ...row,
        client: one(row.client),
        service: one(row.service),
        staff: one(row.staff),
        salon: one(row.salon),
      })),
      popular_services: result.popular_services,
      payment_methods: result.payment_methods,
    })
  } catch (error) {
    console.error("[analytics] Dashboard error:", error)
    return NextResponse.json({ error: "Failed to fetch dashboard analytics" }, { status: 500 })
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
