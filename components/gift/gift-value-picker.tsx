"use client"

import type { ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { GIFT_CARD_MIN_AMOUNT_CENTS, giftCardAmountError, parseGiftCardAmountCents } from "@/lib/gift-cards"

export type GiftValueMode = "service" | "amount"

/**
 * What the gift card offers: a prestation from the catalogue, or a free amount
 * (35 € minimum, no preset values) the recipient spends on the soins of their choice.
 */
export function GiftValuePicker({ mode, onModeChange, amountText, onAmountTextChange, catalog }: {
  mode: GiftValueMode
  onModeChange: (mode: GiftValueMode) => void
  amountText: string
  onAmountTextChange: (value: string) => void
  /** The prestation list, rendered as each page lays it out. */
  catalog: ReactNode
}) {
  const cents = parseGiftCardAmountCents(amountText)
  const error = amountText.trim() ? giftCardAmountError(cents) : ""

  return (
    <div className="min-w-0 space-y-4">
      <div role="radiogroup" aria-label="Type de carte cadeau" className="grid grid-cols-2 gap-1 rounded-2xl border border-primary/20 bg-background/40 p-1">
        {([
          ["service", "Offrir une prestation"],
          ["amount", "Offrir un montant libre"],
        ] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            onClick={() => onModeChange(value)}
            className={`min-h-11 rounded-xl px-3 py-2 text-sm font-medium transition ${mode === value ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {mode === "service" ? catalog : (
        <div className="space-y-3 rounded-2xl border border-primary/15 bg-background/40 p-4 sm:p-5">
          <Label htmlFor="gift-amount" className="text-base">Montant de la carte cadeau</Label>
          <div className="relative">
            <Input
              id="gift-amount"
              inputMode="decimal"
              autoComplete="off"
              placeholder={`${GIFT_CARD_MIN_AMOUNT_CENTS / 100} minimum`}
              value={amountText}
              onChange={(event) => onAmountTextChange(event.target.value)}
              aria-invalid={Boolean(error)}
              aria-describedby="gift-amount-help"
              className="h-14 pr-10 text-2xl font-semibold tabular-nums"
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-xl text-muted-foreground">€</span>
          </div>
          <p id="gift-amount-help" className={`text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}>
            {error || `À partir de ${GIFT_CARD_MIN_AMOUNT_CENTS / 100} €. Le bénéficiaire choisit lui-même ses soins et peut utiliser sa carte en plusieurs fois.`}
          </p>
        </div>
      )}
    </div>
  )
}
