export const runtime = "nodejs"
// The confirmations are sent after the response; they share this budget with it.
export const maxDuration = 60

import { after, NextRequest, NextResponse } from "next/server"
import Stripe from "stripe"
import { z } from "zod"
import { createAdminClient } from "@/lib/supabase/admin"
import { getStripeClient, stripeWebhookSecret } from "@/lib/stripe"
import { generateGiftCardCode, giftCardLabel } from "@/lib/gift-cards"
import { giftCardBalancesReady } from "@/lib/gift-card-balance"
import { sendGiftCardEmails } from "@/lib/email/gift-cards"
import { sendGiftAddonOrderAdminEmail, sendGiftPickupSalonEmail } from "@/lib/email/sale-notifications"
import { loadGiftCardDesign } from "@/lib/gift-card-design-store"
import { ShippingAddressSchema } from "@/lib/gift-card-addons"
import { createBookableAppointment } from "@/lib/appointments/create"
import { sendAppointmentBookedEmails } from "@/lib/email/notifications"
import { ensureClientAuthUser } from "@/lib/client-auth"
import { sendPackReadyEmail } from "@/lib/email/packs"
import { sendPackPaymentFailedAdminEmail } from "@/lib/email/pack-alerts"
import { formatClientPackCode, getPackPaymentStatus } from "@/lib/packs"
import { getInvoiceSubscriptionId, getPaidPackInvoices, protectPackSubscription, reconcilePackBilling } from "@/lib/stripe-pack-billing"

// The physical extra as the purchase route stored it: priced from the catalogue at that time.
const StoredAddonSchema = z.object({
  addon_id: z.string().uuid(),
  name: z.string().min(1),
  quantity: z.number().int().min(1),
  price_cents: z.number().int().min(0),
  delivery_fee_cents: z.number().int().min(0),
  requires_shipping: z.boolean(),
  reception: z.enum(["shipping", "pickup"]).optional(),
  shipping: ShippingAddressSchema.nullable().optional(),
  pickup_salon: z.object({ id: z.string().uuid(), name: z.string(), city: z.string().nullable().optional(), email: z.string().nullable().optional() }).nullable().optional(),
  extra_answers: z.record(z.string()).default({}),
})

const GiftCardPayloadSchema = z.object({
  // Sessions opened before free-amount cards carry no kind: they are prestation cards.
  kind: z.enum(["service", "amount"]).default("service"),
  service_id: z.string().uuid().optional(),
  amount_cents: z.number().int().positive().optional(),
  buyer_name: z.string().min(1),
  buyer_email: z.string().email(),
  recipient_email: z.string().email().optional(),
  recipient_name: z.string().optional(),
  personal_message: z.string().optional(),
  addon: StoredAddonSchema.optional().nullable(),
})

const PackPayloadSchema = z.object({
  pack_id: z.string().uuid(),
  installment_count: z.number().int().min(1).max(3),
  installment_amounts: z.array(z.number().int().positive()).min(1),
  customer_email: z.string().email(),
  customer_first_name: z.string().min(1),
  customer_last_name: z.string().min(1),
  customer_phone: z.string().min(1),
})

async function generateUniqueGiftCardCode(supabase: ReturnType<typeof createAdminClient>) {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const code = generateGiftCardCode()
    const { data: existing, error } = await supabase
      .from("gift_cards")
      .select("id")
      .eq("code", code)
      .maybeSingle()

    if (error) throw error
    if (!existing) return code
  }

  throw new Error("Unable to generate a unique gift card code")
}

async function markCheckoutSession(
  supabase: ReturnType<typeof createAdminClient>,
  sessionId: string,
  updates: Record<string, unknown>
) {
  const { error } = await supabase
    .from("stripe_checkout_sessions")
    .update({
      ...updates,
      updated_at: new Date().toISOString(),
    })
    .eq("stripe_checkout_session_id", sessionId)
  if (error) throw error
}

async function handleGiftCardCheckout(
  supabase: ReturnType<typeof createAdminClient>,
  checkoutSession: any,
  storedSession: any
) {
  if (storedSession.gift_card_id) {
    return
  }

  const payload = GiftCardPayloadSchema.parse(storedSession.payload)
  let service: { id: string; name: string; price_cents: number } | null = null
  if (payload.kind === "service") {
    const { data, error: serviceError } = await supabase
      .from("services")
      .select("id, name, price_cents")
      .eq("id", payload.service_id as string)
      .single()
    if (serviceError || !data) {
      throw new Error("Service not found for gift card payment")
    }
    service = data
  } else if (!payload.amount_cents) {
    throw new Error("Amount missing for a free-amount gift card payment")
  }
  const amountCents = service ? service.price_cents : (payload.amount_cents as number)
  const label = giftCardLabel({ kind: payload.kind, amount_cents: amountCents, service })
  const balancesReady = await giftCardBalancesReady(supabase)

  const code = await generateUniqueGiftCardCode(supabase)

  const { data: giftCard, error: insertError } = await supabase
    .from("gift_cards")
    .insert([{
      code,
      service_id: service?.id ?? null,
      // Columns of the balance migration; prestation cards get them from the database defaults.
      ...(payload.kind === "amount" || balancesReady ? { kind: payload.kind, balance_cents: amountCents } : {}),
      buyer_name: payload.buyer_name,
      buyer_email: payload.buyer_email,
      recipient_email: payload.recipient_email || null,
      recipient_name: payload.recipient_name || null,
      personal_message: payload.personal_message || null,
      amount_cents: amountCents,
      status: "active",
      purchased_at: new Date().toISOString(),
      payment_status: "paid",
      payment_method: "stripe",
      paid_at: new Date().toISOString(),
      stripe_checkout_session_id: checkoutSession.id,
      stripe_payment_intent_id: typeof checkoutSession.payment_intent === "string" ? checkoutSession.payment_intent : null,
    }])
    .select("*")
    .single()

  if (insertError || !giftCard) {
    throw new Error(insertError?.message || "Failed to create gift card")
  }

  // The physical extra bought with the card becomes an order to prepare. The
  // payment is already taken, so a failure here is logged for a manual entry
  // and the emails still describe the extra.
  let addonOrderId: string | null = null
  const pickupSalon = payload.addon?.reception === "pickup" ? payload.addon.pickup_salon || null : null
  const pickupSalonName = pickupSalon ? [pickupSalon.name, pickupSalon.city].filter(Boolean).join(" – ") : null
  // Also written as an answer so the order list shows it whatever the database version.
  const orderAnswers = pickupSalonName ? { ...(payload.addon?.extra_answers || {}), "Retrait en salon": pickupSalonName } : payload.addon?.extra_answers || {}
  if (payload.addon) {
    const { data: order, error: orderError } = await supabase
      .from("gift_card_addon_orders")
      .insert([{
        gift_card_id: giftCard.id,
        addon_id: payload.addon.addon_id,
        addon_name: payload.addon.name,
        quantity: payload.addon.quantity,
        addon_price_cents: payload.addon.price_cents,
        delivery_fee_cents: payload.addon.delivery_fee_cents,
        shipping: payload.addon.shipping || null,
        extra_answers: orderAnswers,
        ...(pickupSalon && balancesReady ? { pickup_salon_id: pickupSalon.id } : {}),
        status: "a_preparer",
        stripe_checkout_session_id: checkoutSession.id,
      }])
      .select("id")
      .single()
    if (orderError || !order) {
      console.error("[stripe] Physical gift order NOT recorded for gift card", giftCard.id, orderError?.message)
    } else {
      addonOrderId = order.id
    }
  }

  const physicalGift = payload.addon
    ? {
        name: payload.addon.name,
        quantity: payload.addon.quantity,
        priceCents: payload.addon.price_cents,
        deliveryFeeCents: payload.addon.delivery_fee_cents,
        shipping: payload.addon.shipping || null,
        extraAnswers: payload.addon.extra_answers,
        pickupSalonName,
      }
    : null

  try {
    await sendGiftCardEmails({
      buyerName: payload.buyer_name,
      buyerEmail: giftCard.buyer_email,
      recipientEmail: giftCard.recipient_email,
      recipientName: giftCard.recipient_name,
      personalMessage: giftCard.personal_message,
      serviceName: label,
      code: giftCard.code,
      purchasedAt: giftCard.purchased_at,
      paymentMethod: "stripe",
      design: await loadGiftCardDesign(supabase),
      physicalGift,
    })
  } catch (emailError) {
    console.error("[stripe] Failed to send gift card emails:", emailError)
  }

  if (physicalGift) {
    try {
      await sendGiftAddonOrderAdminEmail({
        giftCardCode: giftCard.code,
        buyerName: payload.buyer_name,
        buyerEmail: giftCard.buyer_email,
        serviceName: label,
        gift: physicalGift,
        recorded: Boolean(addonOrderId),
      })
    } catch (emailError) {
      console.error("[stripe] Failed to send physical gift admin email:", emailError)
    }
  }

  // The salon chosen for the pickup prepares the order.
  if (physicalGift && pickupSalon?.email) {
    try {
      await sendGiftPickupSalonEmail({
        salonEmail: pickupSalon.email,
        salonName: pickupSalonName || pickupSalon.name,
        giftCardCode: giftCard.code,
        giftLabel: label,
        buyerName: payload.buyer_name,
        buyerEmail: giftCard.buyer_email,
        recipientName: giftCard.recipient_name,
        gift: physicalGift,
      })
    } catch (emailError) {
      console.error("[stripe] Failed to send salon pickup email:", emailError)
    }
  }

  if (typeof checkoutSession.payment_intent === "string") {
    try {
      await getStripeClient().paymentIntents.update(checkoutSession.payment_intent, {
        metadata: {
          type: "gift_card",
          service_id: service?.id || "",
          gift_card_id: giftCard.id,
          appointment_id: "",
        },
      })
    } catch (stripeError) {
      console.error("[stripe] Failed to update payment intent metadata for gift card:", stripeError)
    }
  }

  await markCheckoutSession(supabase, checkoutSession.id, {
    status: "completed",
    completed_at: new Date().toISOString(),
    gift_card_id: giftCard.id,
    stripe_payment_intent_id: typeof checkoutSession.payment_intent === "string" ? checkoutSession.payment_intent : null,
  })
}

async function handleAppointmentCheckout(
  supabase: ReturnType<typeof createAdminClient>,
  checkoutSession: any,
  storedSession: any
) {
  if (storedSession.appointment_id) {
    return
  }

  const payload = storedSession.payload
  const appointment = await createBookableAppointment(supabase, {
    ...payload,
    expected_price_cents: undefined,
    payment_status: "paid",
    payment_method: "stripe",
    amount_paid_cents: storedSession.amount_cents,
    paid_at: new Date().toISOString(),
  }, {
    quote: payload._service_quote,
    paymentRecord: {
      method: "stripe",
      amount_cents: storedSession.amount_cents,
      reference: typeof checkoutSession.payment_intent === "string" ? checkoutSession.payment_intent : checkoutSession.id,
      notes: `Stripe Checkout ${checkoutSession.id}`,
    },
  })

  await supabase
    .from("appointments")
    .update({
      stripe_checkout_session_id: checkoutSession.id,
      stripe_payment_intent_id: typeof checkoutSession.payment_intent === "string" ? checkoutSession.payment_intent : null,
    })
    .eq("id", appointment.id)

  if (typeof checkoutSession.payment_intent === "string") {
    try {
      await getStripeClient().paymentIntents.update(checkoutSession.payment_intent, {
        metadata: {
          type: "appointment",
          service_id: String(payload.service_id || ""),
          appointment_id: appointment.id,
        },
      })
    } catch (stripeError) {
      console.error("[stripe] Failed to update payment intent metadata for appointment:", stripeError)
    }
  }

  await markCheckoutSession(supabase, checkoutSession.id, {
    status: "completed",
    completed_at: new Date().toISOString(),
    appointment_id: appointment.id,
    stripe_payment_intent_id: typeof checkoutSession.payment_intent === "string" ? checkoutSession.payment_intent : null,
  })

  after(async () => {
    try {
      await sendAppointmentBookedEmails(appointment, {
        bookingSource: storedSession?.payload?.booking_source === "admin" ? "admin" : "client",
      })
    } catch (emailError) {
      console.error("[stripe] Failed to send appointment emails:", emailError)
    }
  })
}

async function handlePackCheckout(
  supabase: ReturnType<typeof createAdminClient>,
  checkoutSession: Stripe.Checkout.Session,
  storedSession: any
) {
  const { data: existing, error: existingError } = await supabase.from("client_packs").select("*").eq("stripe_checkout_session_id", checkoutSession.id).maybeSingle()
  if (existingError) throw existingError
  if (existing) {
    if (existing?.stripe_subscription_id) await reconcilePackBilling(getStripeClient(), supabase, existing)
    await markCheckoutSession(supabase, checkoutSession.id, { status: "completed", completed_at: new Date().toISOString(), client_pack_id: existing.id, stripe_subscription_id: existing.stripe_subscription_id })
    return
  }

  const payload = PackPayloadSchema.parse(storedSession.payload)
  const { data: pack, error: packError } = await supabase
    .from("packs")
    .select("*")
    .eq("id", payload.pack_id)
    .single()

  if (packError || !pack) {
    throw new Error("Pack not found for payment")
  }

  const { client } = await ensureClientAuthUser({
    email: payload.customer_email,
    fullName: `${payload.customer_first_name} ${payload.customer_last_name}`.trim(),
    firstName: payload.customer_first_name,
    lastName: payload.customer_last_name,
    phone: payload.customer_phone,
  })

  const stripe = getStripeClient()
  const subscriptionId = typeof checkoutSession.subscription === "string" ? checkoutSession.subscription : null

  if (subscriptionId && payload.installment_count > 1) {
    await protectPackSubscription(stripe, subscriptionId, payload.installment_count)
  }

  const paidInstallments = subscriptionId
    ? Math.min(payload.installment_count, (await getPaidPackInvoices(stripe, subscriptionId)).length)
    : payload.installment_count
  const paymentStatus =
    payload.installment_count === 1
      ? "paid"
      : getPackPaymentStatus(payload.installment_count, paidInstallments)

  const { data: clientPack, error: insertError } = await supabase
    .from("client_packs")
    .insert([{
      client_id: client.id,
      pack_id: pack.id,
      total_sessions: pack.number_of_sessions,
      remaining_sessions: pack.number_of_sessions,
      installment_count: payload.installment_count,
      paid_installments: paidInstallments,
      purchase_date: new Date().toISOString(),
      payment_status: paymentStatus === "pending" ? "active" : paymentStatus,
      payment_method: "stripe",
      stripe_subscription_id: subscriptionId,
      stripe_subscription_schedule_id: null,
      stripe_checkout_session_id: checkoutSession.id,
    }])
    .select("*")
    .single()

  if (insertError || !clientPack) {
    throw new Error(insertError?.message || "Failed to create client pack")
  }

  if (subscriptionId) await reconcilePackBilling(stripe, supabase, clientPack)

  await markCheckoutSession(supabase, checkoutSession.id, {
    status: "completed",
    completed_at: new Date().toISOString(),
    client_pack_id: clientPack.id,
    stripe_subscription_id: subscriptionId,
    stripe_subscription_schedule_id: null,
  })

  try {
    await sendPackReadyEmail({
      to: payload.customer_email,
      packName: pack.name,
      packCode: formatClientPackCode(clientPack.id),
      totalSessions: pack.number_of_sessions,
      purchaseDate: clientPack.purchase_date,
      price: Number(pack.price),
      paymentMethod: "stripe",
    })
  } catch (emailError) {
    console.error("[stripe] Failed to send pack ready email:", emailError)
  }
}

export async function POST(request: NextRequest) {
  const requestStartedAt = Date.now()
  const requestId = crypto.randomUUID()
  if (!stripeWebhookSecret) {
    return NextResponse.json({ error: "STRIPE_WEBHOOK_SECRET is not configured" }, { status: 500 })
  }

  try {
    const signature = request.headers.get("stripe-signature")
    if (!signature) {
      return NextResponse.json({ error: "Missing stripe-signature header" }, { status: 400 })
    }

    const body = await request.text()
    const stripe = getStripeClient()
    let event: Stripe.Event
    try {
      event = stripe.webhooks.constructEvent(body, signature, stripeWebhookSecret)
    } catch {
      return NextResponse.json({ error: "Invalid Stripe signature" }, { status: 400 })
    }
    const supabase = createAdminClient()
    console.log("[stripe] webhook received", {
      requestId,
      eventType: event.type,
      durationMs: Date.now() - requestStartedAt,
    })

    if (event.type === "checkout.session.completed") {
      const eventStartedAt = Date.now()
      const checkoutSession = event.data.object as Stripe.Checkout.Session
      const sessionLookupStartedAt = Date.now()
      const { data: storedSession, error } = await supabase
        .from("stripe_checkout_sessions")
        .select("*")
        .eq("stripe_checkout_session_id", checkoutSession.id)
        .maybeSingle()
      console.log("[stripe] webhook session lookup", {
        requestId,
        sessionId: checkoutSession.id,
        durationMs: Date.now() - sessionLookupStartedAt,
      })

      if (error) throw error
      if (!storedSession) {
        return NextResponse.json({ received: true })
      }

      if (storedSession.status === "completed") {
        return NextResponse.json({ received: true })
      }

      if (checkoutSession.payment_status !== "paid" && checkoutSession.payment_status !== "no_payment_required") {
        await markCheckoutSession(supabase, checkoutSession.id, { status: "failed" })
        return NextResponse.json({ received: true })
      }

      try {
        const processingStartedAt = Date.now()
        if (storedSession.checkout_type === "gift_card") {
          await handleGiftCardCheckout(supabase, checkoutSession, storedSession)
        } else if (storedSession.checkout_type === "appointment") {
          await handleAppointmentCheckout(supabase, checkoutSession, storedSession)
        } else if (storedSession.checkout_type === "pack") {
          await handlePackCheckout(supabase, checkoutSession, storedSession)
        }
        console.log("[stripe] webhook processing completed", {
          requestId,
          sessionId: checkoutSession.id,
          checkoutType: storedSession.checkout_type,
          durationMs: Date.now() - processingStartedAt,
        })
      } catch (processingError) {
        console.error("[stripe] Webhook processing error:", processingError)
        await markCheckoutSession(supabase, checkoutSession.id, { status: "failed" })
        throw processingError
      }
      console.log("[stripe] checkout.session.completed handled", {
        requestId,
        sessionId: checkoutSession.id,
        durationMs: Date.now() - eventStartedAt,
      })
    }

    if (event.type === "payment_intent.succeeded") {
      const eventStartedAt = Date.now()
      const paymentIntent = event.data.object as Stripe.PaymentIntent

      if (typeof paymentIntent.metadata?.appointment_id === "string" && paymentIntent.metadata.appointment_id) {
        await supabase
          .from("appointments")
          .update({
            stripe_payment_intent_id: paymentIntent.id,
            paid_at: new Date().toISOString(),
          })
          .eq("id", paymentIntent.metadata.appointment_id)
      }

      if (typeof paymentIntent.metadata?.gift_card_id === "string" && paymentIntent.metadata.gift_card_id) {
        await supabase
          .from("gift_cards")
          .update({
            stripe_payment_intent_id: paymentIntent.id,
            paid_at: new Date().toISOString(),
          })
          .eq("id", paymentIntent.metadata.gift_card_id)
      }

      await supabase
        .from("stripe_checkout_sessions")
        .update({
          stripe_payment_intent_id: paymentIntent.id,
          updated_at: new Date().toISOString(),
        })
        .eq("stripe_payment_intent_id", paymentIntent.id)
      console.log("[stripe] payment_intent.succeeded handled", {
        requestId,
        paymentIntentId: paymentIntent.id,
        durationMs: Date.now() - eventStartedAt,
      })
    }

    if (event.type === "invoice.paid") {
      const eventStartedAt = Date.now()
      const invoice = event.data.object as any
      const subscriptionId = getInvoiceSubscriptionId(invoice)

      if (subscriptionId) {
        const { data: clientPack, error } = await supabase
          .from("client_packs").select("*").eq("stripe_subscription_id", subscriptionId).maybeSingle()
        if (error) throw error
        if (clientPack) await reconcilePackBilling(stripe, supabase, clientPack, invoice)
      }
      console.log("[stripe] invoice.paid handled", {
        requestId,
        durationMs: Date.now() - eventStartedAt,
      })
    }

    if (event.type === "invoice.payment_failed") {
      const eventStartedAt = Date.now()
      const invoice = event.data.object as any
      const subscriptionId = getInvoiceSubscriptionId(invoice)

      if (subscriptionId) {
        const { data: failedPack, error: failedPackError } = await supabase
          .from("client_packs")
          .select(`
            *,
            client:clients(*),
            pack:packs(*)
          `)
          .eq("stripe_subscription_id", subscriptionId)
          .maybeSingle()

        if (failedPackError) throw failedPackError
        if (failedPack) {
          const result = await reconcilePackBilling(stripe, supabase, failedPack)
          if (result.paymentStatus !== "failed") return NextResponse.json({ received: true })
        }

        if (failedPack) {
          try {
            await sendPackPaymentFailedAdminEmail({
              clientEmail: failedPack.client?.email || null,
              clientName: `${failedPack.client?.first_name || ""} ${failedPack.client?.last_name || ""}`.trim() || "Client inconnu",
              clientPhone: failedPack.client?.phone || null,
              packName: failedPack.pack?.name || "Forfait",
              installmentCount: failedPack.installment_count || null,
              paidInstallments: failedPack.paid_installments || null,
            })
          } catch (emailError) {
            console.error("[stripe] Failed to send failed pack admin email:", emailError)
          }
        }
      }
      console.log("[stripe] invoice.payment_failed handled", {
        requestId,
        durationMs: Date.now() - eventStartedAt,
      })
    }

    if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      const eventStartedAt = Date.now()
      const checkoutSession = event.data.object as Stripe.Checkout.Session
      await markCheckoutSession(createAdminClient(), checkoutSession.id, { status: "failed" })
      console.log("[stripe] checkout session failure handled", {
        requestId,
        sessionId: checkoutSession.id,
        eventType: event.type,
        durationMs: Date.now() - eventStartedAt,
      })
    }

    console.log("[stripe] webhook success", {
      requestId,
      eventType: event.type,
      durationMs: Date.now() - requestStartedAt,
    })
    return NextResponse.json({ received: true })
  } catch (error) {
    console.error("[stripe] Webhook error:", {
      requestId,
      durationMs: Date.now() - requestStartedAt,
      error,
    })
    return NextResponse.json({ error: "Webhook error" }, { status: 500 })
  }
}
