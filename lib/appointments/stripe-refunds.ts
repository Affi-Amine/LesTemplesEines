import type Stripe from "stripe"
import type { createAdminClient } from "@/lib/supabase/admin"
import { getStripeClient } from "@/lib/stripe"
import { APPOINTMENT_STRIPE_REFUNDS, refundStorageUnavailable } from "./refund-records"
import type { AppointmentRefundSummary } from "./refund-status"

type Database = ReturnType<typeof createAdminClient>
type RefundJob = AppointmentRefundSummary & {
  id: string
  appointment_id: string
  checkout_session_id: string | null
  payment_intent_id: string | null
  lease_id: string
}

const stripeOptions = { timeout: 8000, maxNetworkRetries: 0 }
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
const stripeId = (value: string | { id: string } | null) => typeof value === "string" ? value : value?.id

async function save(supabase: Database, job: RefundJob, values: Partial<RefundJob> & { next_attempt_at?: string | null; last_error?: string | null }) {
  const { data, error } = await supabase.from(APPOINTMENT_STRIPE_REFUNDS).update(values)
    .eq("id", job.id).eq("lease_id", job.lease_id).select("id").maybeSingle()
  if (error) throw error
  return Boolean(data)
}

async function complete(supabase: Database, job: RefundJob, summary: Pick<AppointmentRefundSummary, "status" | "refunded_cents" | "refunded_at">, reason: string | null = null) {
  const retry = summary.status === "pending" || summary.status === "requires_action"
  await save(supabase, job, { ...summary, last_error: reason, next_attempt_at: retry ? inMinutes(60) : null })
}

function paymentNeedsReview(supabase: Database, job: RefundJob, reason: string) {
  return complete(supabase, job, { status: "failed", refunded_cents: job.refunded_cents, refunded_at: job.refunded_at }, reason)
}

async function readStripeState(stripe: Stripe, paymentIntent: string, jobId: string) {
  let refunded = 0, pending = 0, refundedAt: number | null = null, requiresAction = false, previousAttemptFailed = false
  for await (const refund of stripe.refunds.list({ payment_intent: paymentIntent, limit: 100 }, stripeOptions)) {
    if (refund.status === "succeeded") {
      refunded += refund.amount
      refundedAt = Math.max(refundedAt || 0, refund.created)
    } else if (refund.status === "failed" || refund.status === "canceled") {
      if (refund.metadata?.appointment_refund_id === jobId) previousAttemptFailed = true
    } else {
      pending += refund.amount
      if (refund.status === "requires_action") requiresAction = true
    }
  }
  return { refunded, pending, refundedAt, requiresAction, previousAttemptFailed }
}

function refundState(amount: number, stripe: Awaited<ReturnType<typeof readStripeState>>): Pick<AppointmentRefundSummary, "status" | "refunded_cents" | "refunded_at"> {
  const refunded = Math.min(amount, stripe.refunded)
  return {
    status: refunded === amount ? "succeeded" : stripe.requiresAction ? "requires_action" : stripe.pending ? "pending" : "failed",
    refunded_cents: refunded,
    refunded_at: stripe.refundedAt === null ? null : new Date(stripe.refundedAt * 1000).toISOString(),
  }
}

async function processRefund(supabase: Database, stripe: Stripe, job: RefundJob) {
  let paymentIntent = job.payment_intent_id
  let amount = job.amount_cents
  if (job.checkout_session_id) {
    const checkout = await stripe.checkout.sessions.retrieve(job.checkout_session_id, {}, stripeOptions)
    const checkoutIntent = stripeId(checkout.payment_intent)
    if (checkout.metadata?.type !== "appointment" || checkout.mode !== "payment" || checkout.payment_status !== "paid"
      || checkout.currency !== "eur" || !checkout.amount_total || !checkoutIntent || (paymentIntent && paymentIntent !== checkoutIntent)) {
      return paymentNeedsReview(supabase, job, "invalid_checkout")
    }
    paymentIntent = checkoutIntent
    amount = checkout.amount_total
  } else if (paymentIntent) {
    const intent = await stripe.paymentIntents.retrieve(paymentIntent, {}, stripeOptions)
    if (intent.metadata?.type !== "appointment" || intent.metadata.appointment_id !== job.appointment_id
      || intent.status !== "succeeded" || intent.currency !== "eur" || !intent.amount_received) {
      return paymentNeedsReview(supabase, job, "unverified_payment")
    }
    amount = intent.amount_received
  }

  if (!paymentIntent) return paymentNeedsReview(supabase, job, "missing_payment")
  if (amount !== job.amount_cents || paymentIntent !== job.payment_intent_id) {
    if (job.refunded_cents > 0) return paymentNeedsReview(supabase, job, "payment_changed")
    const saved = await save(supabase, job, { amount_cents: amount, payment_intent_id: paymentIntent })
    if (!saved) return
  }

  const state = await readStripeState(stripe, paymentIntent, job.id)
  const summary = refundState(amount, state)
  if (summary.status !== "failed" || state.previousAttemptFailed) return complete(supabase, job, summary)

  const remaining = amount - state.refunded
  const saved = await save(supabase, job, { ...summary, status: "queued" })
  if (!saved) return

  // Reuse the key for an ambiguous response. On every run Stripe's actual
  // refund records are checked first, even after the idempotency key expires.
  const refund = await stripe.refunds.create({
    payment_intent: paymentIntent,
    amount: remaining,
    reason: "requested_by_customer",
    metadata: { appointment_refund_id: job.id },
  }, { ...stripeOptions, idempotencyKey: `appointment-refund:${job.id}:${remaining}` })

  if (refund.status === "succeeded") {
    state.refunded += refund.amount
    state.refundedAt = Math.max(state.refundedAt || 0, refund.created)
  } else if (refund.status !== "failed" && refund.status !== "canceled") {
    state.pending += refund.amount
    state.requiresAction = refund.status === "requires_action"
  }
  await complete(supabase, job, refundState(amount, state), refund.failure_reason || null)
}

async function recordAttemptError(supabase: Database, job: RefundJob, error: unknown) {
  const provider = error as { type?: string; code?: string } | null
  const code = provider?.code || provider?.type || "unexpected_error"
  // A concurrent manual refund can change the balance between list and create.
  // Re-read Stripe on the next pass before making a new attempt.
  const retry = !["resource_missing", "charge_disputed", "refund_not_allowed"].includes(code)
  await save(supabase, job, { ...(retry ? {} : { status: "failed" }), last_error: code, next_attempt_at: retry ? inMinutes(10) : null })
  console.error("[appointment-refund] Attempt failed", { refundId: job.id, code })
}

export async function runAppointmentRefunds(supabase: Database, appointmentId?: string) {
  const { data, error } = await supabase.rpc("claim_appointment_stripe_refunds", {
    p_appointment_id: appointmentId ?? null,
    p_limit: appointmentId ? 1 : 8,
  })
  if (error) {
    if (refundStorageUnavailable(error.code)) return { processed: 0, errors: 0 }
    throw error
  }
  const jobs = (data || []) as RefundJob[]
  const results = await Promise.allSettled(jobs.map(async job => {
    try { await processRefund(supabase, getStripeClient(), job) }
    catch (error) { await recordAttemptError(supabase, job, error); throw error }
  }))
  return { processed: jobs.length, errors: results.filter(result => result.status === "rejected").length }
}
