export const runtime = "nodejs"

import { createAdminClient } from "@/lib/supabase/admin"
import {
  getBaseUrl, GIFT_CARD_INELIGIBLE_MESSAGE, giftCardAmountError, giftCardLabel, isGiftCardEligible,
} from "@/lib/gift-cards"
import { giftCardBalancesReady } from "@/lib/gift-card-balance"
import { addonReception, AddonSelectionSchema, buildGiftCardLineItems, priceGiftCardOrder, validateAddonSelection } from "@/lib/gift-card-addons"
import { getStripeClient, isStripeEnabled } from "@/lib/stripe"
import { type NextRequest, NextResponse } from "next/server"
import { z } from "zod"

const PurchaseGiftCardSchema = z.object({
  /** "service": a prestation is offered; "amount": a free amount spent on any prestation. */
  kind: z.enum(["service", "amount"]).default("service"),
  service_id: z.string().uuid().optional(),
  amount_cents: z.number().int().optional(),
  buyer_name: z.string().trim().min(1),
  buyer_email: z.string().email(),
  recipient_email: z.string().email().optional().or(z.literal("")),
  recipient_name: z.string().trim().optional(),
  personal_message: z.string().trim().optional(),
  /** The physical format chosen on the gift page (printed card, gift box), shipped or collected at a salon. */
  addon: AddonSelectionSchema.optional().nullable(),
}).refine((data) => data.kind === "amount" ? typeof data.amount_cents === "number" : Boolean(data.service_id), {
  message: "Choisissez une prestation ou un montant.",
})

export async function POST(request: NextRequest) {
  try {
    // Said plainly rather than as a generic 500: on an environment without Stripe keys (the demo) nothing else is wrong.
    if (!isStripeEnabled) {
      return NextResponse.json({ error: "Le paiement en ligne n'est pas configuré sur ce site (clé Stripe absente) : la carte cadeau ne peut pas être achetée ici." }, { status: 503 })
    }
    const body = await request.json()
    const payload = PurchaseGiftCardSchema.parse(body)
    const supabase = createAdminClient()

    // What the card is worth and what it says.
    let offered: { service_id: string | null; name: string; duration_minutes: number | null; price_cents: number }
    if (payload.kind === "amount") {
      const amountError = giftCardAmountError(payload.amount_cents ?? null)
      if (amountError) return NextResponse.json({ error: amountError }, { status: 400 })
      // A free amount lives on a balance: without the balance tables it could not be spent.
      if (!(await giftCardBalancesReady(supabase))) {
        return NextResponse.json({ error: "Les cartes cadeaux à montant libre seront disponibles très prochainement." }, { status: 503 })
      }
      const amount = payload.amount_cents as number
      offered = { service_id: null, name: giftCardLabel({ kind: "amount", amount_cents: amount }), duration_minutes: null, price_cents: amount }
    } else {
      const { data: service, error: serviceError } = await supabase
        .from("services")
        .select("id, name, duration_minutes, price_cents, category")
        .eq("id", payload.service_id as string)
        .eq("is_active", true)
        .single()

      if (serviceError || !service) {
        return NextResponse.json({ error: "Service not found" }, { status: 404 })
      }
      // Checked here too: the gift page hides these, but the id can be posted directly.
      if (!isGiftCardEligible(service)) {
        return NextResponse.json({ error: GIFT_CARD_INELIGIBLE_MESSAGE }, { status: 400 })
      }
      offered = { service_id: service.id, name: service.name, duration_minutes: service.duration_minutes, price_cents: service.price_cents }
    }

    // The physical format is priced from the catalogue, never from the browser.
    let addon: {
      addon_id: string
      name: string
      quantity: number
      price_cents: number
      delivery_fee_cents: number
      requires_shipping: boolean
      reception: "shipping" | "pickup"
      shipping: z.infer<typeof AddonSelectionSchema>["shipping"] | null
      pickup_salon: { id: string; name: string; city: string | null; email: string | null } | null
      extra_answers: Record<string, string>
    } | null = null
    if (payload.addon) {
      const { data: catalogueAddon, error: addonError } = await supabase
        .from("gift_card_addons")
        .select("id, name, price_cents, delivery_fee_cents, requires_shipping, extra_fields, is_active")
        .eq("id", payload.addon.addon_id)
        .maybeSingle()
      if (addonError) throw addonError
      if (!catalogueAddon || !catalogueAddon.is_active) {
        return NextResponse.json({ error: "Ce cadeau physique n'est plus proposé." }, { status: 400 })
      }
      try {
        validateAddonSelection(catalogueAddon, payload.addon)
      } catch (error) {
        return NextResponse.json({ error: error instanceof Error ? error.message : "Cadeau physique incomplet" }, { status: 400 })
      }
      const reception = addonReception({ requires_shipping: catalogueAddon.requires_shipping, reception: payload.addon.reception })

      let pickupSalon: { id: string; name: string; city: string | null; email: string | null } | null = null
      if (reception === "pickup" && payload.addon.pickup_salon_id) {
        const { data: salon, error: salonError } = await supabase
          .from("salons")
          .select("id, name, city, email, is_active")
          .eq("id", payload.addon.pickup_salon_id)
          .maybeSingle()
        if (salonError) throw salonError
        if (!salon || salon.is_active === false) {
          return NextResponse.json({ error: "Ce salon n'est pas disponible pour le retrait." }, { status: 400 })
        }
        pickupSalon = { id: salon.id, name: String(salon.name).trim(), city: salon.city ? String(salon.city).trim() : null, email: salon.email || null }
      }

      addon = {
        addon_id: catalogueAddon.id,
        name: catalogueAddon.name,
        // One format per card: the quantity choice was dropped from the gift page.
        quantity: 1,
        price_cents: catalogueAddon.price_cents,
        delivery_fee_cents: reception === "shipping" ? catalogueAddon.delivery_fee_cents : 0,
        requires_shipping: catalogueAddon.requires_shipping,
        reception,
        shipping: reception === "shipping" ? payload.addon.shipping || null : null,
        pickup_salon: pickupSalon,
        extra_answers: payload.addon.extra_answers,
      }
    }

    const priced = priceGiftCardOrder(offered.price_cents, addon, 1)
    const stripe = getStripeClient()
    const baseUrl = getBaseUrl(request.nextUrl.origin)
    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      success_url: `${baseUrl}/gift/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/gift?checkout=cancel`,
      customer_email: payload.buyer_email,
      metadata: {
        type: "gift_card",
        gift_card_kind: payload.kind,
        service_id: offered.service_id || "",
        appointment_id: "",
        addon_id: addon?.addon_id || "",
      },
      line_items: buildGiftCardLineItems(offered, addon, 1),
    })

    const { error: insertError } = await supabase
      .from("stripe_checkout_sessions")
      .insert([{
        checkout_type: "gift_card",
        stripe_checkout_session_id: session.id,
        status: "open",
        amount_cents: priced.total_cents,
        currency: "eur",
        payload: {
          kind: payload.kind,
          ...(offered.service_id ? { service_id: offered.service_id } : { amount_cents: offered.price_cents }),
          buyer_name: payload.buyer_name,
          buyer_email: payload.buyer_email,
          recipient_email: payload.recipient_email || undefined,
          recipient_name: payload.recipient_name || undefined,
          personal_message: payload.personal_message || undefined,
          ...(addon ? { addon } : {}),
        },
      }])

    if (insertError) throw insertError

    return NextResponse.json({
      success: true,
      session_id: session.id,
      url: session.url,
      total_cents: priced.total_cents,
    })
  } catch (error) {
    console.error("[gift-card] Purchase error:", error)
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0]?.message || "Validation error", details: error.errors }, { status: 400 })
    }
    return NextResponse.json({ error: "Failed to purchase gift card" }, { status: 500 })
  }
}
