import type { createAdminClient } from "@/lib/supabase/admin"
import { normalizeGiftCardCode } from "@/lib/gift-cards"

type Admin = ReturnType<typeof createAdminClient>

// Server side of gift card balances (migration 2026-12-11_gift_card_balance.sql).
// Until the migration has run the code keeps the former single-use behaviour:
// every caller asks giftCardBalancesReady() first.

let readyCache: { value: boolean; at: number } | null = null

export async function giftCardBalancesReady(supabase: Admin): Promise<boolean> {
  if (readyCache && (readyCache.value || Date.now() - readyCache.at < 60_000)) return readyCache.value
  const { error } = await supabase.from("gift_card_transactions").select("id").limit(1)
  readyCache = { value: !error, at: Date.now() }
  return readyCache.value
}

/** For tests. */
export function resetGiftCardBalancesReady() {
  readyCache = null
}

export interface GiftCardDebit {
  transaction_id: string
  gift_card_id: string
  code: string
  kind: "service" | "amount"
  debited_cents: number
  covered_cents: number
  balance_cents: number
}

export class GiftCardError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function toGiftCardError(error: { code?: string; message?: string }) {
  const status = error.code === "P0002" ? 404 : error.code === "PT409" ? 409 : error.code === "42501" ? 403 : 400
  return new GiftCardError(error.message || "La carte cadeau n'a pas pu être débitée.", status)
}

/** Takes an amount from a card, atomically (the row is locked in the database). */
export async function debitGiftCard(supabase: Admin, params: {
  code: string
  amountCents: number
  appointmentId?: string | null
  salonId?: string | null
  serviceId?: string | null
  source: "booking" | "checkout"
  allowPartial?: boolean
  staffId?: string | null
}): Promise<GiftCardDebit> {
  const { data, error } = await supabase.rpc("gift_card_debit", {
    p_code: normalizeGiftCardCode(params.code),
    p_amount_cents: params.amountCents,
    p_appointment_id: params.appointmentId ?? null,
    p_salon_id: params.salonId ?? null,
    p_service_id: params.serviceId ?? null,
    p_source: params.source,
    p_allow_partial: Boolean(params.allowPartial),
    p_staff_id: params.staffId ?? null,
  })
  if (error) throw toGiftCardError(error)
  return data as GiftCardDebit
}

export async function attachGiftCardDebit(supabase: Admin, transactionId: string, appointmentId: string) {
  const { error } = await supabase.rpc("gift_card_attach_appointment", { p_transaction_id: transactionId, p_appointment_id: appointmentId })
  if (error) throw error
}

/** Gives a debit back, e.g. when the booking it was for could not be created. */
export async function refundGiftCardDebit(supabase: Admin, transactionId: string) {
  const { error } = await supabase.rpc("gift_card_refund_debit", { p_transaction_id: transactionId, p_source: "correction" })
  if (error) throw error
}

export interface GiftCardMovement {
  id: string
  kind: "debit" | "refund"
  amount_cents: number
  balance_after_cents: number
  source: string
  created_at: string
  appointment_id: string | null
  salon: { id: string; name: string } | null
}

export async function loadGiftCardMovements(supabase: Admin, giftCardId: string): Promise<GiftCardMovement[]> {
  if (!(await giftCardBalancesReady(supabase))) return []
  const { data, error } = await supabase
    .from("gift_card_transactions")
    .select("id, kind, amount_cents, balance_after_cents, source, created_at, appointment_id, salon:salons(id, name)")
    .eq("gift_card_id", giftCardId)
    .order("created_at", { ascending: true })
  if (error) throw error
  return (data || []) as unknown as GiftCardMovement[]
}
