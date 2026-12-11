import { createAdminClient } from "@/lib/supabase/admin"
import { giftCardBalanceCents, giftCardLabel, normalizeGiftCardCode } from "@/lib/gift-cards"
import { loadGiftCardMovements } from "@/lib/gift-card-balance"
import { NextRequest, NextResponse } from "next/server"

/**
 * Checks a code and returns what the card is worth now: the prestation it
 * offers, its balance and every use (date, salon, amount). Public: the code is
 * the secret. Buyer details are not returned. With ?history=1 a used card is
 * still returned (balance check page) instead of being refused.
 */
export async function GET(request: NextRequest) {
  try {
    const rawCode = request.nextUrl.searchParams.get("code")
    const code = normalizeGiftCardCode(rawCode || "")
    const historyOnly = request.nextUrl.searchParams.get("history") === "1"

    if (!code) {
      return NextResponse.json({ error: "Gift card code is required" }, { status: 400 })
    }

    const supabase = createAdminClient()
    const { data: giftCard, error } = await supabase
      .from("gift_cards")
      .select(`
        *,
        service:services(
          *,
          service_salons!left(
            salon_id,
            salon:salons(id, name, slug, city, address, phone)
          )
        )
      `)
      .eq("code", code)
      .maybeSingle()

    if (error) throw error

    if (!giftCard) {
      return NextResponse.json({ error: "Carte cadeau introuvable" }, { status: 404 })
    }

    const balance = giftCardBalanceCents(giftCard)
    const unpaid = giftCard.payment_status && giftCard.payment_status !== "paid"
    if (!historyOnly && (giftCard.status === "cancelled" || unpaid || balance <= 0)) {
      return NextResponse.json({
        error: balance <= 0 && giftCard.status !== "cancelled" ? "Cette carte cadeau a déjà été entièrement utilisée" : "Cette carte cadeau n'est plus valide",
      }, { status: 400 })
    }

    const service: any = giftCard.service
    const movements = await loadGiftCardMovements(supabase, giftCard.id)

    return NextResponse.json({
      id: giftCard.id,
      code: giftCard.code,
      status: giftCard.status,
      kind: giftCard.kind === "amount" ? "amount" : "service",
      label: giftCardLabel(giftCard),
      service_id: giftCard.service_id,
      amount_cents: giftCard.amount_cents,
      balance_cents: balance,
      // A prestation card already partly spent at a till is used as a value from then on.
      covers_service: giftCard.kind !== "amount" && Boolean(giftCard.service_id) && balance === giftCard.amount_cents,
      recipient_name: giftCard.recipient_name,
      purchased_at: giftCard.purchased_at,
      movements: movements.map((movement) => ({
        kind: movement.kind,
        amount_cents: movement.amount_cents,
        balance_after_cents: movement.balance_after_cents,
        created_at: movement.created_at,
        salon_name: movement.salon?.name?.trim() || null,
      })),
      service: service ? {
        ...service,
        salon_ids: service.service_salons?.map((relation: any) => relation.salon_id) || [],
        salons: service.service_salons?.map((relation: any) => relation.salon).filter(Boolean) || [],
      } : null,
    })
  } catch (error) {
    console.error("[gift-card] Validate error:", error)
    return NextResponse.json({ error: "Failed to validate gift card" }, { status: 500 })
  }
}
