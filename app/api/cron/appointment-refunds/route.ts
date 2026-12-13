export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

import { type NextRequest, NextResponse } from "next/server"
import { runAppointmentRefunds } from "@/lib/appointments/stripe-refunds"
import { isCronAuthorised } from "@/lib/auth/cron"
import { createAdminClient } from "@/lib/supabase/admin"

export async function GET(request: NextRequest) {
  if (!isCronAuthorised(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  try {
    const result = await runAppointmentRefunds(createAdminClient())
    return NextResponse.json(result, { status: result.errors ? 503 : 200 })
  } catch (error) {
    console.error("[appointment-refund] Scheduled run failed", error)
    return NextResponse.json({ error: "Refund processing unavailable" }, { status: 503 })
  }
}
