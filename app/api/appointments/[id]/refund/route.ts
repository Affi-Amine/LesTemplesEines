import { type NextRequest, NextResponse } from "next/server"
import { loadAppointmentRefund } from "@/lib/appointments/refund-records"
import { requireStaffAuth } from "@/lib/auth/api-auth"
import { isUUID } from "@/lib/salons/resolve"
import { createAdminClient } from "@/lib/supabase/admin"

const headers = { "Cache-Control": "no-store" }

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = requireStaffAuth(request, ["admin", "manager", "receptionist", "assistant", "therapist"])
  if ("response" in auth) return auth.response
  const { id } = await params
  if (!isUUID(id)) return NextResponse.json({ error: "Rendez-vous introuvable." }, { status: 404, headers })

  try {
    const refund = await loadAppointmentRefund(createAdminClient(), id)
    return NextResponse.json({ refund }, { headers })
  } catch (error) {
    console.error("[appointment-refund] Status could not be read", error)
    return NextResponse.json({ error: "Impossible de charger le remboursement." }, { status: 503, headers })
  }
}
