export type AppointmentRefundStatus = "queued" | "pending" | "succeeded" | "failed" | "requires_action"

export interface AppointmentRefundSummary {
  status: AppointmentRefundStatus
  amount_cents: number
  refunded_cents: number
  refunded_at: string | null
}

const euro = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" })

export const STRIPE_REFUND_BANK_DELAY = "Après confirmation par Stripe, comptez généralement 5 à 10 jours ouvrés pour voir le remboursement sur votre relevé, selon votre banque."

export function formatRefundAmount(cents: number) {
  return euro.format(cents / 100)
}

export function appointmentRefundMessage(refund: AppointmentRefundSummary) {
  if (refund.status === "succeeded") {
    return `Stripe a confirmé le remboursement de ${formatRefundAmount(refund.refunded_cents)} sur le moyen de paiement d’origine.`
  }
  if (refund.status === "queued") {
    return `Le remboursement de ${formatRefundAmount(refund.amount_cents)} sur le moyen de paiement d’origine a été demandé.`
  }
  if (refund.status === "failed" || refund.status === "requires_action") {
    return "Le remboursement nécessite une vérification. Contactez le salon pour faire le point."
  }
  return `Le remboursement de ${formatRefundAmount(refund.amount_cents)} sur le moyen de paiement d’origine est en cours.`
}
