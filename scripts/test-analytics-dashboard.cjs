// Analytics figures: run with `node scripts/test-analytics-dashboard.cjs`.
const fs = require("fs")
const path = require("path")
const assert = require("assert")
const ts = require("typescript")

const src = fs.readFileSync(path.join(__dirname, "../lib/analytics/dashboard.ts"), "utf8")
const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
const mod = { exports: {} }
new Function("require", "module", "exports", out)(require, mod, mod.exports)
const { aggregateAnalytics } = mod.exports

const base = { client_id: "c1", staff_id: "s1", payment_status: "paid", payment_method: null, amount_paid_cents: null, service_items: null, service: { name: "Massage 1h", price_cents: 6500 }, assignments: [], payments: [] }
const appt = (id, over) => ({ ...base, id, start_time: "2026-12-10T09:00:00Z", status: "completed", ...over })
const days = ["2026-12-10", "2026-12-11"]
let passed = 0
const check = (name, fn) => { fn(); passed++; console.log("PASS", name) }

check("blocks, cancellations and no-shows are not bookings", () => {
  const r = aggregateAnalytics({ days, appointments: [
    appt("a", { payments: [{ method: "card", amount_cents: 6500 }] }),
    appt("b", { status: "blocked" }), appt("c", { status: "cancelled" }), appt("d", { status: "no_show" }),
  ] })
  assert.strictEqual(r.kpis.total_appointments, 1)
  assert.strictEqual(r.kpis.cancelled_appointments, 1)
  assert.strictEqual(r.kpis.no_show_appointments, 1)
  assert.strictEqual(r.kpis.total_revenue_cents, 6500)
})

check("gift cards, packs and stamps are not counted as takings", () => {
  const r = aggregateAnalytics({ days, appointments: [
    appt("a", { payments: [{ method: "gift_card", amount_cents: 4000 }, { method: "cash", amount_cents: 2500 }] }),
    appt("b", { payment_method: "pack", amount_paid_cents: 6500, client_id: "c2" }),
  ] })
  assert.strictEqual(r.kpis.total_revenue_cents, 2500)
  assert.strictEqual(r.kpis.voucher_cents, 10500)
  assert.strictEqual(r.kpis.total_clients, 2)
})

check("legacy paid bookings without payment rows use the appointment fields", () => {
  const r = aggregateAnalytics({ days, appointments: [appt("a", { payment_method: "card", amount_paid_cents: null })] })
  assert.strictEqual(r.kpis.total_revenue_cents, 6500)
  assert.strictEqual(r.daily[0].revenue_cents, 6500)
})

check("payment method filter keeps only that method's money", () => {
  const r = aggregateAnalytics({ days, filters: { paymentMethod: "cash" }, appointments: [
    appt("a", { payments: [{ method: "card", amount_cents: 4000 }, { method: "cash", amount_cents: 2500 }] }),
    appt("b", { payments: [{ method: "card", amount_cents: 6500 }] }),
  ] })
  assert.strictEqual(r.kpis.total_appointments, 1)
  assert.strictEqual(r.kpis.total_revenue_cents, 2500)
})

check("hour filter uses Paris time and staff filter sees duo partners", () => {
  const r = aggregateAnalytics({ days, filters: { startHour: "10:00", endHour: "10:00", staffId: "s2" }, appointments: [
    appt("a", { start_time: "2026-12-10T09:30:00Z", assignments: [{ staff_id: "s1" }, { staff_id: "s2" }] }), // 10:30 Paris
    appt("b", { start_time: "2026-12-10T08:30:00Z", assignments: [{ staff_id: "s2" }] }), // 09:30 Paris
  ] })
  assert.strictEqual(r.kpis.total_appointments, 1)
  assert.strictEqual(r.kpis.duo_appointments, 1)
  assert.strictEqual(r.kpis.total_prestations, 2)
})

check("returning clients are split from new ones", () => {
  const r = aggregateAnalytics({ days, returningClientIds: new Set(["c1"]), appointments: [appt("a", {}), appt("b", { client_id: "c2" })] })
  assert.deepStrictEqual([r.kpis.new_clients, r.kpis.returning_clients], [1, 1])
})

console.log(`${passed} PASS`)
