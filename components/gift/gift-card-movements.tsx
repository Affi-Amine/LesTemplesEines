import { formatEuros } from "@/lib/gift-card-addons"

export interface GiftCardMovementView {
  kind: "debit" | "refund"
  amount_cents: number
  balance_after_cents: number
  created_at: string
  salon_name: string | null
}

/** Every use of a card, oldest first: date, salon, amount taken or given back, balance left. */
export function GiftCardMovements({ movements, amountCents }: { movements: GiftCardMovementView[]; amountCents: number }) {
  if (!movements.length) {
    return <p className="text-sm text-muted-foreground">Aucune utilisation pour le moment : la carte vaut toujours {formatEuros(amountCents)}.</p>
  }
  return (
    <ol className="divide-y rounded-xl border text-sm">
      {movements.map((movement, index) => (
        <li key={index} className="flex items-start justify-between gap-3 p-3">
          <div className="min-w-0">
            <p className="font-medium">
              {movement.kind === "refund" ? "Montant restitué" : "Utilisation"}
              {movement.salon_name ? ` — ${movement.salon_name}` : ""}
            </p>
            <p className="text-muted-foreground">
              {new Date(movement.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Paris" })}
              {" · solde "}{formatEuros(movement.balance_after_cents)}
            </p>
          </div>
          <span className={`shrink-0 font-semibold tabular-nums ${movement.kind === "refund" ? "text-green-700" : ""}`}>
            {movement.kind === "refund" ? "+" : "−"} {formatEuros(movement.amount_cents)}
          </span>
        </li>
      ))}
    </ol>
  )
}
