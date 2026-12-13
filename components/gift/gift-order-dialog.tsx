"use client"

import { useEffect, useMemo, useState } from "react"
import { Check, ChevronLeft, Mail, MapPin, Package, Store, Truck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useSalons } from "@/lib/hooks/use-salons"
import { formatEuros, priceGiftCardOrder, type GiftReception } from "@/lib/gift-card-addons"
import type { GiftCardAddon } from "@/lib/types/database"

/** What the gift page sends for a physical format; null for the digital card. */
export interface GiftOrderSelection {
  addon_id: string
  quantity: 1
  reception: GiftReception
  shipping?: { name: string; phone: string; line1: string; line2?: string; postal_code: string; city: string; country: string }
  pickup_salon_id?: string
  extra_answers: Record<string, string>
}

type Step = "format" | "reception" | "recap"

const EMPTY_SHIPPING = { name: "", phone: "", line1: "", line2: "", postal_code: "", city: "", country: "France" }

const cleanSalonName = (name: string) => {
  const text = name.trim().replace(/^Le\s+/i, "")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/**
 * Gift card checkout, after the value is chosen (salons' request of 04/12/2026):
 * 1. format — digital by email, printed card with its envelope, or gift box;
 * 2. reception of a physical format — home delivery (fee) or free pickup at the salon of their choice;
 * 3. recap — card amount, option, reception, delivery fee, total — then payment.
 */
export function GiftOrderDialog({ open, onOpenChange, giftLabel, giftCents, addons, isSubmitting, onPay }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  giftLabel: string
  giftCents: number
  addons: GiftCardAddon[]
  isSubmitting: boolean
  onPay: (selection: GiftOrderSelection | null) => void
}) {
  const [step, setStep] = useState<Step>("format")
  const [formatId, setFormatId] = useState<string | null>(null)
  const [reception, setReception] = useState<GiftReception>("pickup")
  const [salonId, setSalonId] = useState("")
  const [shipping, setShipping] = useState(EMPTY_SHIPPING)
  const [extraAnswers, setExtraAnswers] = useState<Record<string, string>>({})
  const [expanded, setExpanded] = useState<string | null>(null)
  const [error, setError] = useState("")
  const { data: salons, isLoading: salonsLoading } = useSalons({ enabled: open })

  useEffect(() => {
    if (open) { setStep("format"); setError("") }
  }, [open])

  const addon = useMemo(() => addons.find((item) => item.id === formatId) || null, [addons, formatId])
  const effectiveReception: GiftReception = addon && !addon.requires_shipping ? "pickup" : reception
  const priced = priceGiftCardOrder(giftCents, addon ? { ...addon, reception: effectiveReception } : null, 1)
  const salon = (salons || []).find((item) => item.id === salonId)

  const chooseFormat = (id: string | null) => {
    setFormatId(id)
    setExtraAnswers({})
    setError("")
  }

  const next = () => {
    setError("")
    if (step === "format") { setStep(addon ? "reception" : "recap"); return }
    if (step === "reception" && addon) {
      if (effectiveReception === "pickup" && !salonId) { setError("Choisissez le salon où retirer votre cadeau."); return }
      if (effectiveReception === "shipping") {
        const missing = (["name", "phone", "line1", "postal_code", "city"] as const).find((key) => !shipping[key].trim())
        if (missing) { setError("Complétez l'adresse de livraison du destinataire."); return }
      }
      const unanswered = (addon.extra_fields || []).find((field) => field.required && !(extraAnswers[field.label] || "").trim())
      if (unanswered) { setError(`Précisez « ${unanswered.label} ».`); return }
      setStep("recap")
    }
  }
  const back = () => {
    setError("")
    setStep(step === "recap" && addon ? "reception" : "format")
  }
  const pay = () => {
    if (!addon) { onPay(null); return }
    onPay({
      addon_id: addon.id,
      quantity: 1,
      reception: effectiveReception,
      ...(effectiveReception === "shipping" ? { shipping: { ...shipping, line2: shipping.line2 || undefined } } : { pickup_salon_id: salonId }),
      extra_answers: extraAnswers,
    })
  }

  const stepNumber = step === "format" ? 1 : step === "reception" ? 2 : addon ? 3 : 2
  const stepCount = addon ? 3 : 2
  const option = (active: boolean) =>
    `flex w-full gap-3 rounded-2xl border p-3.5 text-left transition sm:p-4 ${active ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:border-primary/40 hover:bg-muted/30"}`

  return (
    <Dialog open={open} onOpenChange={(value) => { if (!isSubmitting) onOpenChange(value) }}>
      <DialogContent className="temples-site max-h-[92dvh] overflow-y-auto p-4 sm:max-w-xl sm:p-6">
        <DialogHeader className="text-left">
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">Étape {stepNumber} sur {stepCount}</p>
          <DialogTitle className="temples-display text-2xl sm:text-3xl">
            {step === "format" ? "Choisissez le format" : step === "reception" ? "Mode de réception" : "Récapitulatif"}
          </DialogTitle>
          <DialogDescription>
            {step === "format" ? "La carte est aussi envoyée par email dans tous les cas, dès le paiement confirmé."
              : step === "reception" ? "Faites livrer le cadeau ou retirez-le gratuitement dans le salon de votre choix."
                : "Vérifiez votre commande avant le paiement sécurisé."}
          </DialogDescription>
        </DialogHeader>

        {step === "format" && (
          <div className="grid gap-3" role="radiogroup" aria-label="Format de la carte cadeau">
            <button type="button" role="radio" aria-checked={formatId === null} onClick={() => chooseFormat(null)} className={option(formatId === null)}>
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-primary/10"><Mail className="h-6 w-6 text-primary" /></div>
              <div className="min-w-0 flex-1">
                <p className="font-medium">Carte cadeau numérique</p>
                <p className="text-sm text-muted-foreground">Envoyée par email</p>
                <p className="mt-1 text-sm font-semibold text-primary">Sans supplément</p>
              </div>
              {formatId === null && <Check className="h-5 w-5 shrink-0 text-primary" />}
            </button>

            {addons.map((item) => {
              const active = formatId === item.id
              const open = expanded === item.id
              return (
                <div key={item.id} role="radio" aria-checked={active} tabIndex={0}
                  onClick={() => chooseFormat(item.id)}
                  onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); chooseFormat(item.id) } }}
                  className={`${option(active)} cursor-pointer`}>
                  {item.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.image_url} alt={item.name} className="h-20 w-20 shrink-0 rounded-xl object-cover object-center sm:h-24 sm:w-24" />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-muted sm:h-24 sm:w-24"><Package className="h-7 w-7 text-muted-foreground" /></div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{item.name}</p>
                    <p className="mt-0.5 text-sm font-semibold text-primary">{item.price_cents > 0 ? `+ ${formatEuros(item.price_cents)}` : "Sans supplément"}</p>
                    {item.description && (
                      <>
                        <p className={`mt-1 whitespace-pre-line text-sm text-muted-foreground ${open ? "" : "line-clamp-2"}`}>{item.description}</p>
                        {item.description.length > 90 && (
                          <button type="button" className="mt-0.5 text-xs font-medium text-primary underline-offset-2 hover:underline"
                            onClick={(event) => { event.stopPropagation(); setExpanded(open ? null : item.id) }}>
                            {open ? "Voir moins" : "Voir le détail"}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                  {active && <Check className="h-5 w-5 shrink-0 text-primary" />}
                </div>
              )
            })}
          </div>
        )}

        {step === "reception" && addon && (
          <div className="space-y-4">
            <div className="grid gap-3" role="radiogroup" aria-label="Mode de réception">
              {addon.requires_shipping && (
                <button type="button" role="radio" aria-checked={effectiveReception === "shipping"} onClick={() => { setReception("shipping"); setError("") }} className={option(effectiveReception === "shipping")}>
                  <Truck className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">Livraison à domicile</p>
                    <p className="text-sm text-muted-foreground">À l&apos;adresse du destinataire</p>
                  </div>
                  <span className="shrink-0 font-semibold text-primary">{addon.delivery_fee_cents > 0 ? formatEuros(addon.delivery_fee_cents) : "Offerte"}</span>
                </button>
              )}
              <button type="button" role="radio" aria-checked={effectiveReception === "pickup"} onClick={() => { setReception("pickup"); setError("") }} className={option(effectiveReception === "pickup")}>
                <Store className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">Retrait en salon</p>
                  <p className="text-sm text-muted-foreground">Dans le salon de votre choix</p>
                </div>
                <span className="shrink-0 font-semibold text-primary">Gratuit</span>
              </button>
            </div>

            {effectiveReception === "pickup" ? (
              <div className="space-y-2">
                <p className="text-sm font-medium">Salon de retrait</p>
                {salonsLoading ? <div className="h-24 animate-pulse rounded-2xl bg-muted" /> : (
                  <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Salon de retrait">
                    {(salons || []).map((item) => (
                      <button key={item.id} type="button" role="radio" aria-checked={salonId === item.id}
                        onClick={() => { setSalonId(item.id); setError("") }}
                        className={`flex items-start gap-2 rounded-xl border p-3 text-left text-sm transition ${salonId === item.id ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:border-primary/40"}`}>
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                        <span className="min-w-0">
                          <span className="block font-medium">{cleanSalonName(item.name)}</span>
                          <span className="block text-muted-foreground">{item.city?.trim()}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-medium">Adresse du destinataire</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5"><Label htmlFor="ship-name">Nom complet *</Label><Input id="ship-name" autoComplete="name" value={shipping.name} onChange={(e) => setShipping({ ...shipping, name: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label htmlFor="ship-phone">Téléphone *</Label><Input id="ship-phone" type="tel" autoComplete="tel" value={shipping.phone} onChange={(e) => setShipping({ ...shipping, phone: e.target.value })} /></div>
                </div>
                <div className="space-y-1.5"><Label htmlFor="ship-line1">Adresse *</Label><Input id="ship-line1" autoComplete="address-line1" value={shipping.line1} onChange={(e) => setShipping({ ...shipping, line1: e.target.value })} /></div>
                <div className="space-y-1.5"><Label htmlFor="ship-line2">Complément</Label><Input id="ship-line2" autoComplete="address-line2" value={shipping.line2} onChange={(e) => setShipping({ ...shipping, line2: e.target.value })} /></div>
                <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-3">
                  <div className="space-y-1.5"><Label htmlFor="ship-postal">Code postal *</Label><Input id="ship-postal" inputMode="numeric" autoComplete="postal-code" value={shipping.postal_code} onChange={(e) => setShipping({ ...shipping, postal_code: e.target.value })} /></div>
                  <div className="space-y-1.5"><Label htmlFor="ship-city">Ville *</Label><Input id="ship-city" autoComplete="address-level2" value={shipping.city} onChange={(e) => setShipping({ ...shipping, city: e.target.value })} /></div>
                </div>
              </div>
            )}

            {(addon.extra_fields || []).map((field) => (
              <div key={field.label} className="space-y-1.5">
                <Label htmlFor={`extra-${field.label}`}>{field.label}{field.required ? " *" : ""}</Label>
                <Input id={`extra-${field.label}`} value={extraAnswers[field.label] || ""} onChange={(e) => setExtraAnswers((current) => ({ ...current, [field.label]: e.target.value }))} />
              </div>
            ))}
          </div>
        )}

        {step === "recap" && (
          <div className="space-y-3 rounded-2xl border border-primary/20 bg-background/40 p-4 text-sm">
            <div className="flex justify-between gap-3"><span className="min-w-0">Carte cadeau — {giftLabel}</span><span className="shrink-0 tabular-nums">{formatEuros(priced.service_cents)}</span></div>
            <div className="flex justify-between gap-3">
              <span className="min-w-0">Option : {addon ? addon.name : "carte numérique par email"}</span>
              <span className="shrink-0 tabular-nums">{addon && priced.addon_cents > 0 ? formatEuros(priced.addon_cents) : "Incluse"}</span>
            </div>
            {addon && (
              <div className="flex justify-between gap-3">
                <span className="min-w-0">
                  {effectiveReception === "shipping"
                    ? `Livraison à domicile — ${[shipping.postal_code, shipping.city].filter(Boolean).join(" ")}`
                    : `Retrait gratuit — ${salon ? `${cleanSalonName(salon.name)}, ${salon.city?.trim() || ""}` : "salon choisi"}`}
                </span>
                <span className="shrink-0 tabular-nums">{priced.delivery_cents > 0 ? formatEuros(priced.delivery_cents) : "Gratuit"}</span>
              </div>
            )}
            <div className="flex justify-between gap-3 border-t border-primary/20 pt-3 text-base font-semibold">
              <span>Total à régler</span><span className="tabular-nums text-primary">{formatEuros(priced.total_cents)}</span>
            </div>
          </div>
        )}

        {error && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          {step === "format"
            ? <Button type="button" variant="outline" disabled={isSubmitting} onClick={() => onOpenChange(false)}>Annuler</Button>
            : <Button type="button" variant="outline" disabled={isSubmitting} onClick={back}><ChevronLeft className="h-4 w-4" />Retour</Button>}
          {step === "recap"
            ? <Button type="button" size="lg" disabled={isSubmitting} onClick={pay}>{isSubmitting ? "Redirection vers le paiement…" : `Payer ${formatEuros(priced.total_cents)}`}</Button>
            : <Button type="button" size="lg" onClick={next}>Continuer</Button>}
        </div>
      </DialogContent>
    </Dialog>
  )
}
