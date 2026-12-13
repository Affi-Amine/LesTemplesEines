import type { createAdminClient } from "@/lib/supabase/admin"
import type { AppointmentRefundSummary } from "./refund-status"

export const APPOINTMENT_STRIPE_REFUNDS = "appointment_stripe_refunds"

export function refundStorageUnavailable(code?: string) {
  return code === "42P01" || code === "PGRST205" || code === "PGRST202"
}

export async function loadAppointmentRefund(supabase: ReturnType<typeof createAdminClient>, appointmentId: string): Promise<AppointmentRefundSummary | null> {
  const { data, error } = await supabase.from(APPOINTMENT_STRIPE_REFUNDS)
    .select("status, amount_cents, refunded_cents, refunded_at").eq("appointment_id", appointmentId).maybeSingle()
  if (error && !refundStorageUnavailable(error.code)) throw error
  return data
}
