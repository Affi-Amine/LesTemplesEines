export const runtime = "nodejs"
// The confirmations are sent after the response; they share this budget with it.
export const maxDuration = 60

import { createAdminClient } from "@/lib/supabase/admin"
import { giftCardBalanceCents, normalizeGiftCardCode } from "@/lib/gift-cards"
import { attachGiftCardDebit, debitGiftCard, GiftCardError, giftCardBalancesReady, refundGiftCardDebit, type GiftCardDebit } from "@/lib/gift-card-balance"
import { sendAppointmentBookedEmails } from "@/lib/email/notifications"
import { ClientDataSchema, ClientRequestedStaffIdsSchema, clientStaffChoiceIsAssigned, createBookableAppointment } from "@/lib/appointments/create"
import { resolveSalonGroup } from "@/lib/salons/resolve"
import { after, type NextRequest, NextResponse } from "next/server"
import { z } from "zod"

const RedeemGiftCardSchema = z.object({
  code: z.string().min(1),
  salon_id: z.string().uuid(),
  service_id: z.string().uuid(),
  start_time: z.string(),
  staff_ids: z.array(z.string().uuid()).min(1),
  client_requested_staff_ids: ClientRequestedStaffIdsSchema,
  client_data: ClientDataSchema,
  client_notes: z.string().optional(),
}).refine(clientStaffChoiceIsAssigned, {
  path: ["client_requested_staff_ids"], message: "Les masseuses choisies par le client doivent appartenir à l’équipe du rendez-vous.",
})

function scheduleGiftCardAppointmentNotifications(appointment: any) {
  after(async () => {
    try {
      await sendAppointmentBookedEmails(appointment, {
        bookingSource: "client",
      })
    } catch (error) {
      console.error("[gift-card] Failed to send appointment emails:", error)
    }
  })
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json()
    const payload = RedeemGiftCardSchema.parse(body)
    const supabase = createAdminClient()
    const code = normalizeGiftCardCode(payload.code)

    const { data: giftCard, error: giftCardError } = await supabase
      .from("gift_cards")
      .select(`
        *,
        service:services(
          id,
          name,
          duration_minutes,
          price_cents,
          required_staff_count
        )
      `)
      .eq("code", code)
      .maybeSingle()

    if (giftCardError) throw giftCardError

    if (!giftCard) {
      return NextResponse.json({ error: "Carte cadeau introuvable" }, { status: 404 })
    }

    const balancesReady = await giftCardBalancesReady(supabase)
    const balance = giftCardBalanceCents(giftCard)
    if (giftCard.status === "cancelled" || balance <= 0 || (!balancesReady && (giftCard.status !== "active" || giftCard.used_at))) {
      return NextResponse.json({ error: balance <= 0 ? "Cette carte cadeau a déjà été entièrement utilisée" : "Cette carte cadeau n'est plus valide" }, { status: 400 })
    }

    // A prestation card, untouched, books its own prestation and covers it.
    // A free-amount card (or a prestation card already partly spent) pays any
    // prestation from its balance; what the balance does not cover is paid at the salon.
    const coversService = giftCard.kind !== "amount" && Boolean(giftCard.service_id) && balance === giftCard.amount_cents
    if (coversService || !balancesReady) {
      if (giftCard.service_id !== payload.service_id) {
        return NextResponse.json({ error: "La prestation sélectionnée ne correspond pas à la carte cadeau" }, { status: 400 })
      }
    }
    const { data: bookedService, error: bookedServiceError } = await supabase
      .from("services")
      .select("id, name, duration_minutes, price_cents, required_staff_count, is_active")
      .eq("id", payload.service_id)
      .maybeSingle()
    if (bookedServiceError) throw bookedServiceError
    if (!bookedService || bookedService.is_active === false) {
      return NextResponse.json({ error: "Cette prestation n'est plus proposée" }, { status: 400 })
    }

    const salonGroup = await resolveSalonGroup(supabase, payload.salon_id)
    const salonIds = salonGroup?.salonIds || [payload.salon_id]
    const { data: serviceSalons, error: serviceSalonError } = await supabase
      .from("service_salons")
      .select("service_id")
      .eq("service_id", payload.service_id)
      .in("salon_id", salonIds)

    if (serviceSalonError) throw serviceSalonError

    if (!serviceSalons || serviceSalons.length === 0) {
      return NextResponse.json({ error: "Cette prestation n'est pas disponible dans le salon sélectionné" }, { status: 400 })
    }

    const requiredStaffCount = bookedService.required_staff_count || 1
    const assignedStaffIds = payload.staff_ids.slice(0, requiredStaffCount)

    if (assignedStaffIds.length < requiredStaffCount) {
      return NextResponse.json({ error: "Pas assez de prestataires assignés pour cette prestation" }, { status: 400 })
    }

    let debit: GiftCardDebit | null = null
    if (balancesReady) {
      debit = await debitGiftCard(supabase, {
        code: giftCard.code,
        amountCents: bookedService.price_cents,
        salonId: payload.salon_id,
        serviceId: payload.service_id,
        source: "booking",
        allowPartial: true,
      })
    }
    // Paid by the card: the whole prestation when it covers it, otherwise what the balance allowed.
    const paidCents = debit ? Math.min(debit.covered_cents, bookedService.price_cents) : giftCard.amount_cents
    const fullyPaid = !debit || paidCents >= bookedService.price_cents

    let appointment
    try {
    appointment = await createBookableAppointment(supabase, {
      salon_id: payload.salon_id,
      service_id: payload.service_id,
      start_time: payload.start_time,
      staff_id: assignedStaffIds[0],
      staff_ids: assignedStaffIds,
      client_requested_staff_ids: payload.client_requested_staff_ids,
      booking_source: "client",
      client_data: payload.client_data,
      client_notes: payload.client_notes,
      status: "confirmed",
      payment_status: fullyPaid ? "paid" : "partial",
      payment_method: "gift_card",
      amount_paid_cents: paidCents,
      paid_at: new Date().toISOString(),
    }, {
      paymentRecord: {
        amount_cents: paidCents,
        method: "gift_card",
        notes: `Redeemed gift card ${giftCard.code}`,
      },
    })
    } catch (error) {
      // The booking did not go through: the card gets its amount back.
      if (debit) {
        await refundGiftCardDebit(supabase, debit.transaction_id).catch((refundError) =>
          console.error("[gift-card] Refund after a failed booking FAILED for", giftCard.code, refundError))
      }
      throw error
    }

    if (debit) {
      await attachGiftCardDebit(supabase, debit.transaction_id, appointment.id).catch((attachError) =>
        console.error("[gift-card] Could not link the debit to its booking", debit?.transaction_id, attachError))
    } else {
      const { error: giftCardUpdateError } = await supabase
        .from("gift_cards")
        .update({
          status: "used",
          used_at: new Date().toISOString(),
          redeemed_appointment_id: appointment.id,
        })
        .eq("id", giftCard.id)

      if (giftCardUpdateError) throw giftCardUpdateError
    }

    scheduleGiftCardAppointmentNotifications(appointment)

    return NextResponse.json({
      success: true,
      appointment,
      gift_card: {
        id: giftCard.id,
        code: giftCard.code,
        status: debit && debit.balance_cents > 0 ? "active" : "used",
        redeemed_appointment_id: appointment.id,
        paid_cents: paidCents,
        remaining_to_pay_cents: Math.max(0, bookedService.price_cents - paidCents),
        balance_cents: debit ? debit.balance_cents : 0,
      },
    }, { status: 201 })
  } catch (error) {
    console.error("[gift-card] Redeem error:", error)
    if (error instanceof GiftCardError) return NextResponse.json({ error: error.message }, { status: error.status })
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "Validation error", details: error.errors }, { status: 400 })
    }
    if (error instanceof Error && "code" in error && error.code === "SALON_HOURS") return NextResponse.json({ error: error.message }, { status: 400 })
    if (error instanceof Error && "code" in error && error.code === "CLIENT_STAFF_CHOICE_STORAGE") return NextResponse.json({ error: error.message }, { status: 503 })
    if (error instanceof Error && "status" in error && error.status === 409) return NextResponse.json({ error: error.message }, { status: 409 })
    return NextResponse.json({ error: "Failed to redeem gift card" }, { status: 500 })
  }
}
