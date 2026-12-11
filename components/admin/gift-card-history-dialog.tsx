"use client"

import { useQuery } from "@tanstack/react-query"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { GiftCardMovements, type GiftCardMovementView } from "@/components/gift/gift-card-movements"
import { fetchAPI } from "@/lib/api/client"
import { formatEuros } from "@/lib/gift-card-addons"
import { formatGiftCardCode } from "@/lib/gift-cards"

type CardBalance = {
  code: string
  label: string
  status: string
  amount_cents: number
  balance_cents: number
  movements: GiftCardMovementView[]
}

/** Balance and uses of a card, for every salon: the same data the till and the booking read. */
export function GiftCardHistoryDialog({ code, onClose }: { code: string | null; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["gift-card-history", code],
    queryFn: () => fetchAPI<CardBalance>(`/gift-cards/validate?code=${encodeURIComponent(code || "")}&history=1`),
    enabled: Boolean(code),
  })

  return (
    <Dialog open={Boolean(code)} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Solde et historique</DialogTitle>
          <DialogDescription>{code ? formatGiftCardCode(code) : ""}{data ? ` · ${data.label}` : ""}</DialogDescription>
        </DialogHeader>
        {isLoading ? <div className="h-32 animate-pulse rounded-xl bg-muted" /> : error ? (
          <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Impossible de charger la carte."}</p>
        ) : data ? (
          <div className="space-y-4">
            <div className="rounded-xl border bg-muted/30 p-4">
              <p className="text-sm text-muted-foreground">{data.status === "cancelled" ? "Carte annulée" : "Solde restant"}</p>
              <p className="text-3xl font-bold tabular-nums">{formatEuros(data.balance_cents)}</p>
              <p className="text-sm text-muted-foreground">sur {formatEuros(data.amount_cents)} à l&apos;achat</p>
            </div>
            <GiftCardMovements movements={data.movements} amountCents={data.amount_cents} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
