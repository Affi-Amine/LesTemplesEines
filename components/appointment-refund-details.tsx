"use client"

import { useQuery } from "@tanstack/react-query"
import { fetchAPI } from "@/lib/api/client"
import { formatRefundAmount, type AppointmentRefundSummary } from "@/lib/appointments/refund-status"
import { cn } from "@/lib/utils"

const statusLabels = {
  queued: "En cours",
  pending: "En cours",
  succeeded: "Remboursé",
  failed: "À vérifier",
  requires_action: "Action requise",
} as const

const refundDate = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })

export function AppointmentRefundDetails({ appointment, open }: { appointment: { id: string; status: string; payment_status?: string | null }; open: boolean }) {
  const canHaveRefund = appointment.status === "cancelled" && ["paid", "partial"].includes(appointment.payment_status || "")
  const query = useQuery({
    queryKey: ["appointment-refund", appointment.id],
    enabled: open && canHaveRefund,
    queryFn: ({ signal }) => fetchAPI<{ refund: AppointmentRefundSummary | null }>(`/appointments/${appointment.id}/refund`, { signal, cache: "no-store" }),
    refetchInterval: query => {
      const status = query.state.data?.refund?.status
      return status === "queued" || status === "pending" || status === "requires_action" ? 30_000 : false
    },
    retry: false,
  })
  if (!canHaveRefund) return null
  if (query.isError) return <p role="status" className="text-sm text-muted-foreground">Le suivi du remboursement est momentanément indisponible.</p>
  const refund = query.data?.refund
  if (!refund) return null

  const confirmed = refund.status === "succeeded"
  const needsReview = refund.status === "failed" || refund.status === "requires_action"
  return (
    <section aria-label="Remboursement Stripe" className="space-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="font-medium">Remboursement Stripe</p>
        <p role="status" className={cn("font-semibold", confirmed && "text-emerald-700 dark:text-emerald-300", needsReview && "text-amber-800 dark:text-amber-300")}>
          {statusLabels[refund.status]} · {formatRefundAmount(refund.amount_cents)}
        </p>
      </div>
      {confirmed && refund.refunded_at && <p className="text-muted-foreground">Dernière opération Stripe le {refundDate.format(new Date(refund.refunded_at))}</p>}
      {!confirmed && refund.refunded_cents > 0 && <p className="text-muted-foreground">Déjà remboursé {formatRefundAmount(refund.refunded_cents)}</p>}
      {needsReview && <p className="text-muted-foreground">Consultez le paiement d’origine dans Stripe.</p>}
    </section>
  )
}
