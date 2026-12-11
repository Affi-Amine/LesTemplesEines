export const runtime = "nodejs"
import { type NextRequest, NextResponse } from "next/server"
import { requireStaffAuth } from "@/lib/auth/api-auth"
import { sendSms } from "@/lib/email/templates/sms"

// Sends any text to any number from the salons' phones: admins only. Left open,
// anyone who found the URL could send SMS in the salons' name.
export async function POST(req: NextRequest) {
  const auth = requireStaffAuth(req, ["admin"])
  if ("response" in auth) return auth.response
  try {
    const body = await req.json().catch(() => ({}))
    const to = body?.to as string | undefined
    const message = body?.message as string | undefined

    if (!to || !message) {
      return NextResponse.json(
        { error: "Missing 'to' or 'message' in request body" },
        { status: 400 },
      )
    }

    const result = await sendSms({ to, message })
    return NextResponse.json({ ok: true, result })
  } catch (error: any) {
    const msg = error?.message || "Unknown error"
    return NextResponse.json({ ok: false, error: msg }, { status: 500 })
  }
}
