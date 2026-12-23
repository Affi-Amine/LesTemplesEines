// Three-way sync (site <-> Planity <-> Treatwell) against an in-memory database
// and two in-memory platform agendas. Runs lib/sync/engine.ts unchanged; only
// the Supabase client and the two platform adapters are replaced.
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")
const ts = require("typescript")

const root = path.resolve(__dirname, "..")
// Site blocks created from now on travel to the platforms; older ones stay on the site.
const BLOCKS_SINCE = new Date(Date.now() - 60_000).toISOString()
process.env.PLATFORM_SYNC_BLOCKS_SINCE = BLOCKS_SINCE
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const DAY = 86_400_000
// Tomorrow 10:00 Paris (09:00Z in winter), so every booking is inside the window and in the future.
const base = new Date(Math.ceil(Date.now() / DAY) * DAY + 9 * 3_600_000)
const at = (hours, days = 1) => new Date(base.getTime() + (days - 1) * DAY + hours * 3_600_000).toISOString()

const SALON = id(1)
const [ALICE, BEA] = [id(2), id(3)]
const SERVICE = id(4)

// ---- in-memory Supabase ------------------------------------------------------

let tables
let sequence = 1000
/** What the database guard counts, blocked slots included (as in production). */
const ACTIVE = ["confirmed", "pending", "in_progress", "blocked"]
/** Set to false to run as if the 2026-12-23 migration (sync_place_appointment) was not applied. */
let placeFunctionInstalled = true

function resetDb() {
  tables = {
    salons: [{ id: SALON, name: "Le Temple Hanay ", is_active: true }],
    staff: [
      { id: ALICE, salon_id: SALON, first_name: "Madame", last_name: "Alice", is_active: true },
      { id: BEA, salon_id: SALON, first_name: "Madame", last_name: "Bea", is_active: true },
    ],
    services: [{ id: SERVICE, name: "Massage Thai 60 min", duration_minutes: 60, price_cents: 6000, is_active: true }],
    service_salons: [{ service_id: SERVICE, salon_id: SALON }],
    clients: [],
    appointments: [],
    appointment_assignments: [],
    appointment_platform_links: [],
    platform_mappings: [],
    platform_sync_runs: [],
  }
}

const now = () => new Date().toISOString()
const DEFAULTS = {
  appointments: () => ({ source: "site", created_at: now(), updated_at: now() }),
  appointment_platform_links: () => ({ external_ref: {}, synced_at: now(), created_at: now() }),
  platform_sync_runs: () => ({ status: "running", started_at: now() }),
}

function staffOf(appointment) {
  const assigned = tables.appointment_assignments.filter((a) => a.appointment_id === appointment.id).map((a) => a.staff_id)
  return new Set([appointment.staff_id, ...assigned].filter(Boolean))
}

/** Mirrors the database's no-double-booking guard (SQLSTATE 23P01). */
function overlapError(appointment) {
  if (!ACTIVE.includes(appointment.status)) return null
  const mine = staffOf(appointment)
  const clash = tables.appointments.find((other) => other.id !== appointment.id && ACTIVE.includes(other.status) &&
    Date.parse(other.start_time) < Date.parse(appointment.end_time) && Date.parse(other.end_time) > Date.parse(appointment.start_time) &&
    [...staffOf(other)].some((s) => mine.has(s)))
  return clash ? { code: "23P01", message: "conflicting key value violates exclusion constraint" } : null
}

function uniqueError(table, row) {
  if (table !== "appointment_platform_links") return null
  const dupe = tables[table].find((other) => other !== row && other.platform === row.platform &&
    (other.external_id === row.external_id || other.appointment_id === row.appointment_id))
  return dupe ? { code: "23505", message: "duplicate key value violates unique constraint" } : null
}

function withEmbeds(table, row, columns) {
  if (table !== "appointments" || !/assignments:/.test(columns)) return row
  return {
    ...row,
    client: tables.clients.find((c) => c.id === row.client_id) || null,
    service: tables.services.find((s) => s.id === row.service_id) || null,
    assignments: tables.appointment_assignments.filter((a) => a.appointment_id === row.id).map((a) => ({ staff_id: a.staff_id })),
  }
}

/** jsonb returns object keys shorter first, then alphabetically, not in the order written. */
function asJsonb(value) {
  if (Array.isArray(value)) return value.map(asJsonb)
  if (!value || typeof value !== "object") return value
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))
  return Object.fromEntries(keys.map((k) => [k, asJsonb(value[k])]))
}
const JSONB_COLUMNS = { appointment_platform_links: ["external_ref", "snapshot"] }
/** Link writes, to check that a run with nothing to do writes nothing. */
let linkWrites = 0

/** PostgREST truncates every response to 1000 rows; the engine must paginate. */
const SERVER_MAX_ROWS = 1000

function from(table) {
  const filters = []
  let operation = "select"
  let values
  let columns = "*"
  let limit = Infinity
  let slice = null
  const where = (check) => {
    filters.push(check)
    return query
  }
  const execute = (mode) => {
    let error = null
    let rows
    if (operation === "insert" || operation === "upsert") {
      rows = (Array.isArray(values) ? values : [values]).map((value) => ({ id: id(sequence++), ...(DEFAULTS[table]?.() || {}), ...value }))
      for (const row of rows) {
        tables[table].push(row)
        error = error || uniqueError(table, row) || (table === "appointments" ? overlapError(row) : null)
        if (error) tables[table].splice(tables[table].indexOf(row), 1)
      }
      if (table === "appointment_assignments" && !error) {
        for (const row of rows) {
          const appointment = tables.appointments.find((a) => a.id === row.appointment_id)
          error = error || (appointment ? overlapError(appointment) : null)
        }
        if (error) tables[table] = tables[table].filter((row) => !rows.includes(row))
      }
      if (error) return { data: null, error }
    } else {
      rows = tables[table].filter((row) => filters.every((check) => check(row)))
      if (operation === "update") {
        for (const row of rows) {
          const before = { ...row }
          Object.assign(row, values, table === "appointments" ? { updated_at: now() } : {})
          error = error || (table === "appointments" ? overlapError(row) : null)
          if (error) Object.assign(row, before)
        }
        if (error) return { data: null, error }
      }
      if (operation === "delete") {
        tables[table] = tables[table].filter((row) => !rows.includes(row))
        if (table === "appointments") tables.appointment_platform_links = tables.appointment_platform_links.filter((l) => !rows.some((r) => r.id === l.appointment_id))
      }
    }
    if (table === "appointment_platform_links" && operation !== "select" && operation !== "delete") linkWrites += rows.length
    for (const row of rows) for (const column of JSONB_COLUMNS[table] || []) if (row[column]) row[column] = asJsonb(row[column])
    const page = slice ? rows.slice(slice[0], slice[1] + 1) : rows
    const data = page.slice(0, Math.min(limit, SERVER_MAX_ROWS)).map((row) => withEmbeds(table, structuredClone(row), columns))
    if (mode === "single") return data.length === 1 ? { data: data[0], error: null } : { data: null, error: { message: `${data.length} rows` } }
    if (mode === "maybeSingle") return { data: data[0] || null, error: null }
    return { data, error: null }
  }
  const query = {
    select(cols) {
      if (cols) columns = cols
      return query
    },
    insert(value) { operation = "insert"; values = value; return query },
    upsert(value) { operation = "upsert"; values = value; return query },
    update(value) { operation = "update"; values = value; return query },
    delete() { operation = "delete"; return query },
    eq: (key, value) => where((row) => row[key] === value),
    neq: (key, value) => where((row) => row[key] !== value),
    in: (key, list) => where((row) => list.includes(row[key])),
    gte: (key, value) => where((row) => row[key] >= value),
    lte: (key, value) => where((row) => row[key] <= value),
    lt: (key, value) => where((row) => row[key] < value),
    ilike: (key, value) => where((row) => String(row[key] || "").toLowerCase() === String(value).toLowerCase()),
    order() { return query },
    limit(n) { limit = n; return query },
    range(from, to) { slice = [from, to]; return query },
    single: async () => execute("single"),
    maybeSingle: async () => execute("maybeSingle"),
    then(resolve, reject) { return Promise.resolve(execute("many")).then(resolve, reject) },
  }
  return query
}

/** Mirrors database/migrations/2026-12-23_sync_place_appointment.sql. */
async function rpc(name, args) {
  if (name !== "sync_place_appointment" || !placeFunctionInstalled) {
    return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${name}` } }
  }
  const { p_appointment_id: appointmentId, p_start: start, p_end: end, p_staff_ids: staffIds, p_status: status } = args
  const row = tables.appointments.find((a) => a.id === appointmentId)
  if (!row) return { data: null, error: { code: "P0002", message: "Rendez-vous introuvable." } }
  const others = tables.appointments.filter((a) => a.id !== appointmentId && ACTIVE.includes(a.status) &&
    Date.parse(a.start_time) < Date.parse(end) && Date.parse(a.end_time) > Date.parse(start) && [...staffOf(a)].some((s) => staffIds.includes(s)))
  const blocks = others.filter((a) => a.status === "blocked").length
  const bookings = others.length - blocks
  if (status === "confirmed" && bookings > 0) return { data: null, error: { code: "23P01", message: "Cette masseuse n’est plus disponible sur tout le créneau." } }
  Object.assign(row, { start_time: start, end_time: end, staff_id: staffIds[0], status, updated_at: now() })
  tables.appointment_assignments = tables.appointment_assignments.filter((a) => a.appointment_id !== appointmentId || staffIds.includes(a.staff_id))
  for (const staffId of staffIds) {
    if (!tables.appointment_assignments.some((a) => a.appointment_id === appointmentId && a.staff_id === staffId)) {
      tables.appointment_assignments.push({ appointment_id: appointmentId, staff_id: staffId })
    }
  }
  return { data: { blocks, bookings }, error: null }
}

const db = { from, rpc }

// ---- in-memory platform ------------------------------------------------------

function createPlatform(platform, columns) {
  const venue = {
    id: `${platform}-venue`,
    name: "Le Temple Hanay",
    staff: columns,
    services: [{ id: `${platform}-thai`, name: "Massage Thaï 60 min", durationMinutes: 60, priceCents: 6000 }],
  }
  const bookings = new Map()
  let counter = 0
  // Two keys in an order jsonb rewrites ("id" comes back first), like the real refs.
  const refOf = (externalId) => ({ venueId: venue.id, id: externalId })
  const view = (b) => structuredClone({ ...b, ref: refOf(b.externalId) })
  const adapter = {
    platform,
    async listVenues() { return [structuredClone(venue)] },
    async listBookings(_venue, fromDay, toDay) {
      return [...bookings.values()].filter((b) => b.start.slice(0, 10) >= fromDay && b.start.slice(0, 10) <= toDay).map(view)
    },
    async getBooking(ref) { return bookings.has(ref.id) ? view(bookings.get(ref.id)) : null },
    newBookingId: () => `${platform}-ours-${++counter}`,
    pendingRef: (input) => refOf(input.externalId),
    async createBooking(input) {
      bookings.set(input.externalId, {
        externalId: input.externalId, venueId: input.venueId, start: input.start,
        end: new Date(Date.parse(input.start) + input.durationMinutes * 60_000).toISOString(),
        status: "active", staff: [...input.staff].sort(), serviceIds: input.serviceId ? [input.serviceId] : [],
        serviceNames: [input.title], priceCents: input.priceCents,
        customer: input.customer ? { name: `${input.customer.firstName} ${input.customer.lastName}`.trim(), phone: input.customer.phone, email: input.customer.email } : null,
        isOurs: true, updatedAt: Date.now(),
      })
      return refOf(input.externalId)
    },
    async updateBooking(ref, next) {
      Object.assign(bookings.get(ref.id), { start: next.start, end: next.end, staff: [...next.staff].sort(), updatedAt: Date.now() })
      return refOf(ref.id)
    },
    async cancelBooking(ref) { Object.assign(bookings.get(ref.id), { status: "cancelled", updatedAt: Date.now() }) },
  }
  // What a client or the salon does directly on the platform.
  const outside = {
    book(start, column, customer) {
      const externalId = `${platform}-${++counter}`
      bookings.set(externalId, {
        externalId, venueId: venue.id, start, end: new Date(Date.parse(start) + 3_600_000).toISOString(), status: "active",
        staff: [column], serviceIds: [`${platform}-thai`], serviceNames: ["Massage Thaï 60 min"], priceCents: 6000,
        customer, isOurs: false, updatedAt: Date.now(),
      })
      return externalId
    },
    move(externalId, start, column) {
      const b = bookings.get(externalId)
      const duration = Date.parse(b.end) - Date.parse(b.start)
      Object.assign(b, { start, end: new Date(Date.parse(start) + duration).toISOString(), ...(column ? { staff: [column] } : {}), updatedAt: Date.now() })
    },
    cancel(externalId) { Object.assign(bookings.get(externalId), { status: "cancelled", updatedAt: Date.now() }) },
    /** An absence or a slot the salon blocks on the platform. */
    block(start, column, minutes = 60, title = "Repos") {
      const externalId = `${platform}-block-${++counter}`
      bookings.set(externalId, {
        externalId, venueId: venue.id, start, end: new Date(Date.parse(start) + minutes * 60_000).toISOString(), status: "active",
        staff: [column], serviceIds: [], serviceNames: [title], priceCents: 0, customer: null, isOurs: false, kind: "block", updatedAt: Date.now(),
      })
      return externalId
    },
    retitle(externalId, serviceId, name) { Object.assign(bookings.get(externalId), { serviceIds: [serviceId], serviceNames: [name] }) },
    active: () => [...bookings.values()].filter((b) => b.status === "active"),
    find: (start) => [...bookings.values()].find((b) => Date.parse(b.start) === Date.parse(start)),
  }
  return { adapter, outside }
}

let planity
let treatwell

// ---- loader ------------------------------------------------------------------

const modules = new Map()
function load(relative) {
  const filename = path.join(root, relative)
  if (modules.has(filename)) return modules.get(filename).exports
  const mod = { exports: {} }
  modules.set(filename, mod)
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInNewContext(source, {
    exports: mod.exports, process, console, URL, URLSearchParams, structuredClone, Buffer,
    require(name) {
      if (name === "@/lib/supabase/admin") return { createAdminClient: () => db }
      if (name === "@/lib/sync/planity") return { createPlanityAdapter: () => planity.adapter }
      if (name === "@/lib/sync/treatwell") return { createTreatwellAdapter: () => treatwell.adapter }
      if (name.startsWith("@/")) return load(`${name.slice(2)}.ts`)
      return require(name)
    },
  }, { filename })
  return mod.exports
}

// ---- helpers -----------------------------------------------------------------

const engine = load("lib/sync/engine.ts")
// The engine runs in its own realm; a JSON copy lets deepEqual compare its output.
const runPlatformSync = async (options) => JSON.parse(JSON.stringify(await engine.runPlatformSync(options)))

async function sync(mode = "live") {
  const report = await runPlatformSync({ mode })
  for (const [platform, r] of Object.entries(report.platforms)) {
    assert.equal(r.status, "ok", `${platform}: ${r.message}`)
  }
  return report
}

function bookOnSite(start, staffId, client) {
  const clientId = id(sequence++)
  tables.clients.push({ id: clientId, ...client })
  const appointment = {
    id: id(sequence++), salon_id: SALON, client_id: clientId, staff_id: staffId, service_id: SERVICE, service_items: null,
    start_time: start, end_time: new Date(Date.parse(start) + 3_600_000).toISOString(), status: "confirmed", source: "site",
    created_at: now(), updated_at: now(),
  }
  tables.appointments.push(appointment)
  tables.appointment_assignments.push({ appointment_id: appointment.id, staff_id: staffId })
  return appointment
}

const local = (start) => tables.appointments.find((a) => Date.parse(a.start_time) === Date.parse(start))
const activeLocals = () => tables.appointments.filter((a) => a.status !== "cancelled")
const counts = (report, platform) => Object.fromEntries(Object.entries(report.platforms[platform].counts).filter(([, n]) => n))

function fresh() {
  resetDb()
  planity = createPlatform("planity", [{ id: "p-alice", name: "Alice" }, { id: "p-bea", name: "Bea" }, { id: "p-hammam", name: "Hammam" }])
  treatwell = createPlatform("treatwell", [{ id: "t-alice", name: "Alice (FEMME)" }, { id: "t-bea", name: "Béa" }])
}

// ---- scenarios ---------------------------------------------------------------

async function main() {
  fresh()
  let report = await sync()
  assert.deepEqual(report.platforms.planity.mapping.salons, [{ salon: "Le Temple Hanay", venue: "Le Temple Hanay" }])
  assert.equal(report.platforms.planity.mapping.staff.length, 2)
  assert.equal(report.platforms.treatwell.mapping.staff.length, 2, "accents and (FEMME) are ignored when pairing columns")
  assert.equal(report.platforms.planity.mapping.services, 1)
  console.log("PASS: salons, masseuses and services are paired by name on both platforms")

  const siteBooking = bookOnSite(at(0), ALICE, { first_name: "Camille", last_name: "Durand", phone: "06 12 34 56 78", email: "camille@example.test" })
  report = await sync("dry-run")
  assert.deepEqual(counts(report, "planity"), { push: 1 })
  assert.equal(planity.outside.active().length + treatwell.outside.active().length + tables.appointment_platform_links.length, 0)
  console.log("PASS: dry run reports the push and writes nothing anywhere")

  report = await sync()
  assert.deepEqual(counts(report, "planity"), { push: 1 })
  assert.deepEqual(counts(report, "treatwell"), { push: 1 })
  for (const platform of [planity, treatwell]) {
    const pushed = platform.outside.find(at(0))
    assert.equal(pushed.status, "active")
    assert.equal(pushed.isOurs, true)
    assert.equal(pushed.customer.name, "Camille Durand")
  }
  assert.deepEqual(planity.outside.find(at(0)).staff, ["p-alice"])
  assert.deepEqual(treatwell.outside.find(at(0)).staff, ["t-alice"])
  assert.deepEqual(planity.outside.find(at(0)).serviceIds, ["planity-thai"])
  console.log("PASS: site booking -> created on Planity and Treatwell with client, masseuse and service")

  report = await sync()
  assert.deepEqual(counts(report, "planity"), {})
  assert.deepEqual(counts(report, "treatwell"), {})
  // The run above may remember once what the platform sells on the pushed booking; after that, nothing.
  linkWrites = 0
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {})
  assert.equal(linkWrites, 0, "nothing rewritten: jsonb's own key order is not a change")
  console.log("PASS: second run is a no-op (the job's own writes never bounce back)")

  const fromPlanity = planity.outside.book(at(2), "p-bea", { name: "Lea Martin", phone: "+33698765432", email: null })
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { import: 1 })
  assert.deepEqual(counts(report, "treatwell"), { push: 1 })
  const imported = local(at(2))
  assert.equal(imported.source, "planity")
  assert.equal(imported.staff_id, BEA)
  assert.equal(imported.service_id, SERVICE)
  assert.equal(tables.clients.find((c) => c.id === imported.client_id).phone, "0698765432")
  assert.deepEqual(treatwell.outside.find(at(2)).staff, ["t-bea"])
  assert.equal(planity.outside.active().filter((b) => Date.parse(b.start) === Date.parse(at(2))).length, 1, "never pushed back to Planity")
  console.log("PASS: Planity booking -> imported on the site and created on Treatwell in the same run")

  const fromTreatwell = treatwell.outside.book(at(4), "t-alice", { name: "Nora Petit", phone: "+33611223344", email: "nora@example.test" })
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), { import: 1 })
  assert.deepEqual(counts(report, "planity"), { push: 1 }, "the second pass carries it on to Planity")
  assert.equal(local(at(4)).source, "treatwell")
  assert.equal(local(at(4)).payment_method, "treatwell")
  assert.deepEqual(planity.outside.find(at(4)).staff, ["p-alice"])
  assert.equal(treatwell.outside.active().filter((b) => Date.parse(b.start) === Date.parse(at(4))).length, 1, "never pushed back to Treatwell")
  console.log("PASS: Treatwell booking -> imported on the site and created on Planity in the same run")

  report = await sync()
  assert.deepEqual([counts(report, "planity"), counts(report, "treatwell")], [{}, {}])
  assert.equal(activeLocals().length, 3)
  assert.equal(planity.outside.active().length, 3)
  assert.equal(treatwell.outside.active().length, 3)
  console.log("PASS: all three agendas hold the same 3 bookings and stay stable")

  planity.outside.move(fromPlanity, at(5), "p-alice")
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { update_local: 1 })
  assert.deepEqual(counts(report, "treatwell"), { update_remote: 1 })
  assert.equal(Date.parse(local(at(5)).start_time), Date.parse(at(5)))
  assert.equal(local(at(5)).staff_id, ALICE)
  assert.deepEqual(treatwell.outside.find(at(5)).staff, ["t-alice"])
  console.log("PASS: moved on Planity (time and masseuse) -> moved on the site and on Treatwell")

  treatwell.outside.move(fromTreatwell, at(7))
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), { update_local: 1 })
  assert.deepEqual(counts(report, "planity"), { update_remote: 1 })
  assert.ok(planity.outside.find(at(7)))
  console.log("PASS: moved on Treatwell -> moved on the site and on Planity")

  tables.appointments.find((a) => a.id === siteBooking.id).status = "cancelled"
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { cancel_remote: 1 })
  assert.deepEqual(counts(report, "treatwell"), { cancel_remote: 1 })
  assert.equal(planity.outside.find(at(0)).status, "cancelled")
  assert.equal(treatwell.outside.find(at(0)).status, "cancelled")
  console.log("PASS: cancelled on the site -> cancelled on Planity and Treatwell")

  treatwell.outside.cancel(fromTreatwell)
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), { cancel_local: 1 })
  assert.deepEqual(counts(report, "planity"), { cancel_remote: 1 })
  assert.equal(local(at(7)).status, "cancelled")
  assert.equal(planity.outside.find(at(7)).status, "cancelled")
  console.log("PASS: cancelled on Treatwell -> cancelled on the site and on Planity")

  planity.outside.cancel(planity.outside.find(at(5)).externalId)
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { cancel_local: 1 })
  assert.deepEqual(counts(report, "treatwell"), { cancel_remote: 1 })
  assert.equal(treatwell.outside.find(at(5)).status, "cancelled")
  console.log("PASS: cancelled on Planity -> cancelled on the site and on Treatwell")

  // Double booking: Treatwell sells a slot the site already gave away.
  fresh()
  bookOnSite(at(0, 2), BEA, { first_name: "Ines", last_name: "Roux", phone: "0700000001", email: null })
  await sync()
  treatwell.outside.book(at(0.5, 2), "t-bea", { name: "Zoe Blanc", phone: "+33700000002", email: null })
  report = await sync()
  assert.equal(report.platforms.treatwell.counts.import, 0)
  assert.match(report.platforms.treatwell.warnings.join("\n"), /conflit/)
  assert.equal(activeLocals().length, 1)
  console.log("PASS: overlapping Treatwell booking is reported as a conflict, never imported over the site booking")

  // Same booking typed by hand on the site and on Planity: paired, not duplicated.
  fresh()
  bookOnSite(at(3, 3), ALICE, { first_name: "Sarah", last_name: "Klein", phone: "06 55 44 33 22", email: null })
  planity.outside.book(at(3, 3), "p-alice", { name: "Sarah Klein", phone: "+33655443322", email: null })
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { match: 1 })
  assert.deepEqual(counts(report, "treatwell"), { push: 1 })
  assert.equal(activeLocals().length, 1)
  assert.equal(planity.outside.active().length, 1)
  console.log("PASS: a booking already on both sides is linked, not duplicated")

  // A platform that is down must not stop the other one.
  fresh()
  bookOnSite(at(1, 4), BEA, { first_name: "Ana", last_name: "Lopez", phone: "0612121212", email: null })
  const { PlatformUnavailableError } = load("lib/sync/types.ts")
  treatwell.adapter.listVenues = async () => { throw new PlatformUnavailableError("treatwell", "Session Treatwell expirée") }
  report = await runPlatformSync({ mode: "live" })
  assert.equal(report.platforms.treatwell.status, "unavailable")
  assert.equal(report.platforms.planity.status, "ok")
  assert.deepEqual(counts(report, "planity"), { push: 1 })
  console.log("PASS: Treatwell unavailable -> reported, Planity still synced")

  // A masseuse with no Treatwell column: one grouped warning, nothing sent, Planity unaffected.
  fresh()
  treatwell = createPlatform("treatwell", [{ id: "t-alice", name: "Alice" }])
  bookOnSite(at(1, 5), BEA, { first_name: "Eva", last_name: "Morel", phone: "0611111111", email: null })
  bookOnSite(at(3, 5), BEA, { first_name: "Jade", last_name: "Simon", phone: "0622222222", email: null })
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { push: 2 })
  assert.deepEqual(counts(report, "treatwell"), {})
  assert.deepEqual(report.platforms.treatwell.warnings, [
    "Le Temple Hanay · Bea — 2 rendez-vous non envoyés : aucune colonne Treatwell associée (même prénom dans Treatwell, ou ligne dans platform_mappings)",
  ])
  console.log("PASS: masseuse without a Treatwell column -> one grouped warning, Planity still synced")

  // A Treatwell walk-in whose prestation has no site equivalent: no site service, no client card,
  // so Planity gets the import note as the slot's title instead of a bare "Prestation".
  fresh()
  const walkIn = treatwell.outside.book(at(2, 6), "t-alice", { name: "Lina Walk", phone: null, email: null })
  treatwell.outside.retitle(walkIn, "treatwell-signature", "Soin signature 60 min")
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), { import: 1 })
  assert.deepEqual(counts(report, "planity"), { push: 1 })
  assert.equal(local(at(2, 6)).service_id, null)
  assert.equal(local(at(2, 6)).client_id, null)
  assert.equal(planity.outside.find(at(2, 6)).serviceNames[0], "Réservé sur Treatwell : Soin signature 60 min (60.00 €) — client : Lina Walk")
  assert.equal(planity.outside.find(at(2, 6)).customer, null)
  console.log("PASS: a booking with no site prestation or client card reaches the other platform titled with its origin, prestation and client")

  // The client then changes the program on the platform (1 h -> 30 min, other
  // price): the time change was already pulled, but the card and the till must
  // also show the new prestation and price.
  Object.assign(treatwell.outside.find(at(2, 6)), {
    serviceIds: ["treatwell-deluxe"], serviceNames: ["Soin deluxe 30 min"], priceCents: 4500,
    end: new Date(Date.parse(at(2, 6)) + 1_800_000).toISOString(), updatedAt: Date.now(),
  })
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), { update_local: 2 }, "times and prestation both pulled")
  assert.equal(local(at(2, 6)).service_items[0].name, "Soin deluxe 30 min")
  assert.equal(local(at(2, 6)).service_items[0].price_cents, 4500)
  assert.equal(local(at(2, 6)).service_items[0].duration_minutes, 30)
  report = await sync()
  assert.deepEqual(counts(report, "treatwell"), {}, "the refreshed prestation does not bounce")
  console.log("PASS: a prestation changed on the platform reaches the booking's card, price included")

  // The reverse must never happen: a prestation chosen on the site is not
  // overwritten by the platform's unmapped title echoing back.
  const guarded = local(at(2, 6))
  guarded.service_id = SERVICE
  guarded.service_items = null
  report = await sync()
  assert.equal(local(at(2, 6)).service_id, SERVICE, "the site prestation stays")
  assert.equal(local(at(2, 6)).service_items, null)
  console.log("PASS: a prestation set on the site is never undone by the platform's echo")

  // Toui / Moui: two masseuses whose names differ by one letter. The exact
  // name must win over the one-typo match instead of leaving both unpaired.
  fresh()
  tables.staff.push(
    { id: id(5), salon_id: SALON, first_name: "Madame", last_name: "Toui", is_active: true },
    { id: id(6), salon_id: SALON, first_name: "Madame", last_name: "Moui", is_active: true }
  )
  planity = createPlatform("planity", [{ id: "p-toui", name: "Toui" }, { id: "p-moui", name: "Moui" }])
  treatwell = createPlatform("treatwell", [{ id: "t-toui", name: "Toui" }, { id: "t-moui", name: "Moui" }])
  report = await sync()
  for (const platform of ["planity", "treatwell"]) {
    const pairs = Object.fromEntries(report.platforms[platform].mapping.staff.map((s) => [s.staff, s.column]))
    assert.equal(pairs.Toui, "Toui", `${platform}: Toui`)
    assert.equal(pairs.Moui, "Moui", `${platform}: Moui`)
  }
  console.log("PASS: Toui and Moui each pair with their exact column despite being one letter apart")

  // A push that died between the remote write and its confirmation: the
  // pending link's provisional ref finds the booking and adopts it.
  fresh()
  const ghost = bookOnSite(at(2, 7), ALICE, { first_name: "Mia", last_name: "Bernard", phone: "0633333333", email: null })
  await planity.adapter.createBooking({
    externalId: "planity-ghost", venueId: "planity-venue", start: ghost.start_time, durationMinutes: 60,
    staff: ["p-alice"], serviceId: "planity-thai", title: "Massage Thai 60 min", priceCents: 6000, customer: null,
  })
  tables.appointment_platform_links.push({
    id: id(sequence++), appointment_id: ghost.id, platform: "planity", external_id: "planity-ghost",
    external_ref: { id: "planity-ghost" }, snapshot: null, origin: "pushed",
    synced_at: now(), created_at: new Date(Date.now() - 3_600_000).toISOString(),
  })
  report = await sync()
  assert.equal(planity.outside.active().filter((b) => Date.parse(b.start) === Date.parse(ghost.start_time)).length, 1, "adopted, not duplicated")
  assert.ok(tables.appointment_platform_links.find((l) => l.external_id === "planity-ghost").snapshot, "pending link confirmed")
  console.log("PASS: a push interrupted after the remote write is adopted, not duplicated")

  // The same situation seen by a one-day run for ANOTHER day (immediate sync
  // after a booking change): it cannot see that booking, so it must leave the
  // link alone. The next full run frees it and the booking is pushed again.
  fresh()
  const lost = bookOnSite(at(2, 9), BEA, { first_name: "Lou", last_name: "Faure", phone: "0644444444", email: null })
  tables.appointment_platform_links.push({
    id: id(sequence++), appointment_id: lost.id, platform: "planity", external_id: "planity-lost",
    external_ref: {}, snapshot: null, origin: "pushed",
    synced_at: now(), created_at: new Date(Date.now() - 3_600_000).toISOString(),
  })
  const otherDay = at(0, 2).slice(0, 10)
  await runPlatformSync({ mode: "live", window: { from: otherDay, to: otherDay } })
  assert.ok(tables.appointment_platform_links.find((l) => l.external_id === "planity-lost"), "a narrow run leaves the link it cannot see")
  report = await sync()
  assert.ok(!tables.appointment_platform_links.find((l) => l.external_id === "planity-lost"), "the full run frees the unconfirmed link")
  assert.equal(planity.outside.active().filter((b) => Date.parse(b.start) === Date.parse(lost.start_time)).length, 1, "and pushes the booking once")
  console.log("PASS: an unverifiable pending link survives narrow runs and is retried by the full one")

  // An orphan the sync created whose link row disappeared: relinked to its
  // local twin instead of warning and letting step 3 duplicate it.
  fresh()
  bookOnSite(at(4, 8), ALICE, { first_name: "Emma", last_name: "Noel", phone: "0655555555", email: null })
  await sync()
  tables.appointment_platform_links = tables.appointment_platform_links.filter((l) => l.platform !== "planity")
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { match: 1 })
  assert.equal(planity.outside.active().length, 1, "no duplicate pushed")
  assert.deepEqual(report.platforms.planity.warnings, [])
  console.log("PASS: an orphan created by the sync is relinked to its local twin, not duplicated")

  // A true duplicate from the lost-link era: an identical linked copy exists,
  // so the orphan is cancelled on the platform automatically.
  fresh()
  const dup = bookOnSite(at(6, 8), BEA, { first_name: "Ava", last_name: "Henry", phone: "0666666666", email: null })
  await sync()
  await planity.adapter.createBooking({
    externalId: "planity-dup", venueId: "planity-venue", start: dup.start_time, durationMinutes: 60,
    staff: ["p-bea"], serviceId: "planity-thai", title: "Massage Thai 60 min", priceCents: 6000,
    customer: { firstName: "Ava", lastName: "Henry", phone: "0666666666", email: null },
  })
  report = await sync()
  assert.deepEqual(counts(report, "planity"), { cancel_remote: 1 })
  assert.equal(planity.outside.active().filter((b) => Date.parse(b.start) === Date.parse(dup.start_time)).length, 1, "one copy left")
  assert.equal(planity.outside.active().length + 0, 1)
  console.log("PASS: a duplicate the engine once created is cancelled automatically")

  // A site duo pushed to Planity, then moved there: Planity's form keeps one
  // column for a booking without a Planity prestation, so it came back with a
  // single masseuse, became a solo on the site and freed the second masseuse
  // (Nuad, 22/11). The duo keeps both masseuses and Planity gets both columns back.
  fresh()
  const duo = bookOnSite(at(5, 12), ALICE, { first_name: "Rayene", last_name: "Duo", phone: "0611111111", email: null })
  tables.appointment_assignments.push({ appointment_id: duo.id, staff_id: BEA })
  await sync()
  const pushedDuo = planity.outside.find(at(5, 12))
  assert.deepEqual(pushedDuo.staff, ["p-alice", "p-bea"])
  planity.outside.move(pushedDuo.externalId, at(6, 12), "p-bea")
  report = await sync()
  assert.equal(local(at(6, 12))?.id, duo.id, "the move itself is followed")
  assert.deepEqual([...staffOf(duo)].sort(), [ALICE, BEA].sort(), "both masseuses stay on the site booking")
  assert.deepEqual(planity.outside.find(at(6, 12)).staff, ["p-alice", "p-bea"], "Planity gets the second column back at once")
  assert.ok(report.platforms.planity.actions.some((a) => a.kind === "update_remote" && /2 masseuses remises sur Planity/.test(a.detail)))
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {}, "settled: nothing left to sync")
  assert.deepEqual(report.platforms.planity.warnings, [])
  console.log("PASS: a site duo moved on Planity keeps both masseuses on both sides")

  // Planity undoes the restore: the engine follows it once, warns, and stops
  // instead of rewriting the booking every few minutes (Sawan, 28/11).
  planity.outside.move(pushedDuo.externalId, at(6, 12), "p-bea")
  report = await sync()
  assert.deepEqual([...staffOf(duo)], [BEA], "the platform's repeated change is followed")
  assert.ok(!report.platforms.planity.actions.some((a) => /remises sur Planity/.test(a.detail)), "no second restore")
  assert.ok(report.platforms.planity.warnings.some((w) => /a de nouveau retiré une masseuse/.test(w)))
  assert.deepEqual(planity.outside.find(at(6, 12)).staff, ["p-bea"])
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {}, "no loop")
  console.log("PASS: a restore the platform undoes is not repeated")

  // The salon splits a site duo on Planity: one person stays on the booking,
  // the other gets a booking of her own at the same time (Sawan, Nuad 28/11).
  // That is a reassignment, followed as is, with nothing put back.
  fresh()
  const splitDuo = bookOnSite(at(5, 14), ALICE, { first_name: "Marc", last_name: "Split", phone: "0633333333", email: null })
  tables.appointment_assignments.push({ appointment_id: splitDuo.id, staff_id: BEA })
  await sync()
  const pushedSplit = planity.outside.find(at(5, 14))
  planity.outside.move(pushedSplit.externalId, at(5, 14), "p-alice")
  planity.outside.book(at(5, 14), "p-bea", { name: "Marc Split", phone: "+33633333333", email: null })
  report = await sync()
  assert.deepEqual([...staffOf(splitDuo)], [ALICE], "the duo follows the split")
  assert.equal(activeLocals().filter((a) => Date.parse(a.start_time) === Date.parse(at(5, 14))).length, 2, "the split-off part is imported")
  assert.ok(!report.platforms.planity.actions.some((a) => /remises sur Planity/.test(a.detail)), "nothing forced back")
  assert.ok(report.platforms.planity.actions.some((a) => /duo séparé en deux rendez-vous/.test(a.detail)))
  assert.deepEqual(pushedSplit.staff, ["p-alice"])
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {}, "settled")
  console.log("PASS: a site duo split in two on Planity is followed, not undone")

  // A duo booked on Planity itself stays Planity's to staff: reduced there, it is reduced here.
  fresh()
  const nativeDuo = planity.outside.book(at(7, 12), "p-alice", { name: "Nadia Duo", phone: "+33622222222", email: null })
  planity.outside.find(at(7, 12)).staff = ["p-alice", "p-bea"]
  await sync()
  assert.deepEqual([...staffOf(local(at(7, 12)))].sort(), [ALICE, BEA].sort())
  planity.outside.move(nativeDuo, at(7, 12), "p-bea")
  await sync()
  assert.deepEqual([...staffOf(local(at(7, 12)))], [BEA])
  assert.deepEqual(planity.outside.find(at(7, 12)).staff, ["p-bea"])
  console.log("PASS: a Planity duo reduced on Planity follows Planity")

  // More links than PostgREST returns in one response (what broke production
  // on 11/11): the engine must still see every link, or linked bookings read
  // as unlinked and are re-matched / re-pushed on every run.
  fresh()
  const past = new Date(Date.now() - 30 * DAY).toISOString()
  for (let i = 0; i < 1150; i++) {
    tables.appointment_platform_links.push({
      id: id(sequence++), appointment_id: id(sequence++), platform: "planity", external_id: `planity-old-${i}`,
      external_ref: {}, origin: "pushed", synced_at: past, created_at: past,
      snapshot: { start: past, end: past, status: "cancelled", staff: [] },
    })
  }
  bookOnSite(at(3, 10), ALICE, { first_name: "Noa", last_name: "Vidal", phone: "0677777777", email: null })
  await sync()
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {}, "nothing re-pushed or re-matched")
  assert.deepEqual(report.platforms.planity.warnings, [])
  assert.equal(planity.outside.active().length, 1)
  console.log("PASS: with more links than one database page, every link is still honoured")

  // Cancelled on both sides but at different times (Sawan, 23/12: 13:00 on the
  // site, 13:10 on Planity): each run cancelled it again on one side then the
  // other, writing to Planity every few minutes.
  fresh()
  const bounced = planity.outside.book(at(4, 3), "p-alice", { name: "Tay Piw", phone: "+33644444444", email: null })
  await sync()
  planity.outside.cancel(bounced)
  await sync()
  assert.equal(local(at(4, 3)).status, "cancelled")
  planity.outside.move(bounced, new Date(Date.parse(at(4, 3)) + 10 * 60_000).toISOString())
  for (let i = 0; i < 3; i++) {
    report = await sync()
    assert.deepEqual(counts(report, "planity"), {}, "a booking cancelled on both sides is left alone")
  }
  console.log("PASS: a booking cancelled on both sides never bounces, whatever its times")

  // Gone from the listing and cancelled on both sides: no per-booking request.
  const remoteGone = planity.outside.find(new Date(Date.parse(at(4, 3)) + 10 * 60_000).toISOString())
  remoteGone.start = at(4, 90) // listed outside the window from now on
  remoteGone.end = at(5, 90)
  let lookups = 0
  const getBooking = planity.adapter.getBooking
  planity.adapter.getBooking = async (ref) => { lookups += 1; return getBooking(ref) }
  await sync()
  planity.adapter.getBooking = getBooking
  assert.equal(lookups, 0, "nothing to ask the platform about")
  console.log("PASS: cancelled-on-both bookings cost no platform request")

  // Two prestations on one Planity booking, names listed in a different order
  // from run to run (Sawan, 27/12: "prestation modifiée" on every run).
  fresh()
  const twoServices = planity.outside.book(at(2, 4), "p-bea", { name: "Oum Nicky", phone: "+33655555555", email: null })
  Object.assign(planity.outside.find(at(2, 4)), { serviceIds: ["planity-thai", "planity-sport"], serviceNames: ["Thai 30 min", "Sportif 30 min"] })
  await sync()
  Object.assign(planity.outside.find(at(2, 4)), { serviceIds: ["planity-sport", "planity-thai"], serviceNames: ["Sportif 30 min", "Thai 30 min"] })
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {}, "same services, same price: not a change")
  assert.ok(twoServices)
  console.log("PASS: a two-prestation booking listed in another order is not a change")

  // A run killed at the time limit stays "running": it must not block the next ones.
  fresh()
  tables.platform_sync_runs.push({ id: id(9998), mode: "live", status: "running", started_at: new Date(Date.now() - 7 * 60_000).toISOString() })
  report = await runPlatformSync({ mode: "live" })
  assert.ok(!("skipped" in report), "a dead run does not hold the lock")
  assert.equal(tables.platform_sync_runs.find((r) => r.id === id(9998)).status, "failed")
  assert.ok(report.platforms.planity.timings && "platform_read" in report.platforms.planity.timings, "steps are timed")
  console.log("PASS: a killed run is closed and the next one goes ahead")

  // ---- absences and blocked slots ----------------------------------------------

  const siteBlock = (start, staffId, minutes, note, createdAt = now()) => {
    const row = {
      id: id(sequence++), salon_id: SALON, client_id: null, staff_id: staffId, service_id: null, service_items: null,
      start_time: start, end_time: new Date(Date.parse(start) + minutes * 60_000).toISOString(), status: "blocked", source: "site",
      client_notes: note, internal_notes: null, created_at: createdAt, updated_at: createdAt,
    }
    tables.appointments.push(row)
    tables.appointment_assignments.push({ appointment_id: row.id, staff_id: staffId })
    return row
  }
  const blocksOf = (platform) => platform.outside.active().filter((b) => b.serviceIds.length === 0 && !b.customer)

  // A day off set on Planity (Nuad, 23/12): the site kept selling the masseuse
  // and pushed the booking onto Planity over the absence.
  fresh()
  const dayOff = planity.outside.block(at(0, 5), "p-alice", 9 * 60, "Repos")
  report = await sync()
  const mirrored = local(at(0, 5))
  assert.equal(mirrored?.status, "blocked", "the absence reaches the site as a blocked slot")
  assert.deepEqual([...staffOf(mirrored)], [ALICE])
  assert.match(mirrored.client_notes, /Repos/)
  assert.equal(blocksOf(treatwell).length, 1, "and Treatwell gets a block too")
  assert.deepEqual(blocksOf(treatwell)[0].staff, ["t-alice"])
  assert.equal(blocksOf(planity).length, 1, "nothing is pushed back to Planity")
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {})
  assert.deepEqual(counts(report, "treatwell"), {})
  console.log("PASS: a Planity absence blocks the masseuse on the site and on Treatwell, once")

  // The salon removes the blocked copy on the site: Planity still has the absence.
  mirrored.status = "cancelled"
  mirrored.updated_at = now()
  await sync()
  assert.equal(local(at(0, 5)).status, "blocked", "the platform's absence is put back")
  console.log("PASS: a platform absence can't be removed from the site copy (remove it on the platform)")

  planity.outside.cancel(dayOff)
  await sync()
  assert.equal(local(at(0, 5)).status, "cancelled", "removed on Planity: freed on the site")
  assert.equal(blocksOf(treatwell).length, 0, "and on Treatwell")
  console.log("PASS: an absence removed on Planity frees the masseuse everywhere")

  // The salon's own copy of the Planity absence (bloc "บล็อกจาก Planity"): paired, not doubled.
  fresh()
  const copy = siteBlock(at(1, 6), BEA, 120, "บล็อกจาก Planity", new Date(Date.parse(BLOCKS_SINCE) - DAY).toISOString())
  planity.outside.block(at(1, 6), "p-bea", 120, "Pause")
  report = await sync()
  assert.ok(report.platforms.planity.actions.some((a) => a.kind === "match"), "the hand-made copy is paired with the absence")
  assert.equal(tables.appointments.filter((a) => a.status === "blocked").length, 1, "no second block on the site")
  assert.equal(copy.status, "blocked")
  assert.equal(blocksOf(planity).length, 1, "no second block on Planity")
  console.log("PASS: a hand-made copy of a Planity absence is paired with it, not duplicated")

  // One site block over two masseuses, one Planity block per masseuse (Hanay 24/12, 19:30).
  fresh()
  const both = siteBlock(at(9, 6), ALICE, 60, "Créneau bloqué depuis le calendrier", new Date(Date.parse(BLOCKS_SINCE) - DAY).toISOString())
  tables.appointment_assignments.push({ appointment_id: both.id, staff_id: BEA })
  planity.outside.block(at(9, 6), "p-alice", 60, "Fermeture")
  planity.outside.block(at(9, 6), "p-bea", 60, "Fermeture")
  treatwell.outside.block(at(9, 6), "t-alice", 60, "Pause")
  for (let i = 0; i < 3; i++) report = await sync()
  assert.deepEqual([...staffOf(both)].sort(), [ALICE, BEA].sort(), "the salon's block keeps both masseuses")
  assert.ok(!report.platforms.planity.actions.length && !report.platforms.treatwell.actions.length, "settled, no back and forth")
  console.log("PASS: a site block over several masseuses is never shrunk to one platform block")

  // Site blocks: new ones reach both platforms; those from before block sync stay on the site.
  fresh()
  siteBlock(at(0, 7), ALICE, 30, "Créneau bloqué depuis le calendrier", new Date(Date.parse(BLOCKS_SINCE) - DAY).toISOString())
  const fresh_ = siteBlock(at(3, 7), BEA, 60, "Repos — Bea")
  report = await sync()
  assert.equal(blocksOf(planity).length, 1, "only the new block goes to Planity")
  assert.equal(blocksOf(planity)[0].start, fresh_.start_time)
  assert.deepEqual(blocksOf(planity)[0].staff, ["p-bea"])
  assert.match(blocksOf(planity)[0].serviceNames[0], /^Bloqué : Repos/)
  assert.equal(blocksOf(treatwell).length, 1, "and to Treatwell")
  report = await sync()
  assert.deepEqual(counts(report, "planity"), {})
  assert.deepEqual(counts(report, "treatwell"), {})
  console.log("PASS: a site block reaches Planity and Treatwell; older hand-made blocks stay on the site")

  // A booking moved on Planity onto a slot the salon also blocked by hand on
  // the site (Nuad, 23/12): it was refused and the site kept the old time.
  fresh()
  const movedOver = planity.outside.book(at(0, 8), "p-alice", { name: "Lea Move", phone: "+33666666666", email: null })
  await sync()
  siteBlock(at(3, 8), ALICE, 60, "Créneau bloqué depuis le calendrier", new Date(Date.parse(BLOCKS_SINCE) - DAY).toISOString())
  planity.outside.move(movedOver, at(3, 8))
  report = await sync()
  const followed = tables.appointments.find((a) => a.source === "planity" && a.status === "confirmed")
  assert.equal(followed.start_time, at(3, 8), "the site follows Planity's new time")
  assert.ok(report.platforms.planity.warnings.some((w) => /sur un créneau bloqué du site/.test(w)), "and tells the salon to check its block")
  assert.ok(!report.platforms.planity.warnings.some((w) => /double réservation/.test(w)))
  console.log("PASS: a booking moved on Planity onto a site block is followed, with a warning")

  // Without the migration: the old refusal, nothing breaks.
  placeFunctionInstalled = false
  planity.outside.move(movedOver, at(0, 8))
  await sync()
  siteBlock(at(5, 8), ALICE, 60, "Bloqué", new Date(Date.parse(BLOCKS_SINCE) - DAY).toISOString())
  planity.outside.move(movedOver, at(5, 8))
  report = await sync()
  assert.equal(followed.start_time, at(0, 8), "kept where it was")
  assert.ok(report.platforms.planity.warnings.some((w) => /double réservation/.test(w)))
  placeFunctionInstalled = true
  console.log("PASS: without sync_place_appointment, the former refusal and warning")

  // A real booking in the way still refuses the move.
  fresh()
  const blocked = planity.outside.book(at(0, 9), "p-bea", { name: "Real Clash", phone: "+33677777777", email: null })
  await sync()
  bookOnSite(at(4, 9), BEA, { first_name: "Site", last_name: "Client", phone: "0688888888", email: null })
  await sync()
  planity.outside.move(blocked, at(4, 9))
  report = await sync()
  assert.equal(tables.appointments.find((a) => a.source === "planity").start_time, at(0, 9), "never over another client")
  assert.ok(report.platforms.planity.warnings.some((w) => /double réservation/.test(w)))
  console.log("PASS: a move onto another client's booking is still refused")

  // An absence set on Planity over a booking already taken on the site: copied, with a warning.
  fresh()
  bookOnSite(at(2, 10), ALICE, { first_name: "Already", last_name: "Booked", phone: "0699999999", email: null })
  await sync()
  planity.outside.block(at(0, 10), "p-alice", 8 * 60, "Absence")
  report = await sync()
  assert.equal(tables.appointments.filter((a) => a.status === "blocked").length, 1, "the absence still blocks the rest of the day")
  assert.ok(report.platforms.planity.warnings.some((w) => /alors qu'un rendez-vous du site est pris/.test(w)))
  console.log("PASS: an absence over a booking already taken is copied and flagged")

  // The salon's Treatwell block copying a site booking: kept quietly, no alarm.
  fresh()
  bookOnSite(at(2, 11), BEA, { first_name: "Copy", last_name: "Inside", phone: "0612121212", email: null })
  await sync()
  treatwell.outside.block(at(2, 11), "t-bea", 60, "Cliente Planity")
  report = await sync()
  assert.ok(!report.platforms.treatwell.warnings.some((w) => /rendez-vous du site est pris/.test(w)), "a copy inside the booking is not flagged")
  assert.equal(tables.appointments.filter((a) => a.status === "blocked").length, 1)
  console.log("PASS: a platform block copying a site booking is mirrored without a warning")

  // Before the migration runs: such a block waits silently, run after run.
  fresh()
  placeFunctionInstalled = false
  bookOnSite(at(2, 12), BEA, { first_name: "No", last_name: "Function", phone: "0613131313", email: null })
  await sync()
  planity.outside.block(at(0, 12), "p-bea", 8 * 60, "Absence")
  for (let i = 0; i < 2; i++) {
    report = await sync()
    assert.deepEqual(report.platforms.planity.warnings, [], "no warning repeated every run")
  }
  assert.equal(tables.appointments.filter((a) => a.status === "blocked").length, 0)
  placeFunctionInstalled = true
  report = await sync()
  assert.equal(tables.appointments.filter((a) => a.status === "blocked").length, 1, "copied once the function exists")
  console.log("PASS: without the migration a refused absence waits quietly, then goes through")

  // Run lock.
  tables.platform_sync_runs.push({ id: id(9999), mode: "live", status: "running", started_at: now() })
  assert.ok("skipped" in (await runPlatformSync({ mode: "live" })))
  console.log("PASS: a second concurrent run is skipped")
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
