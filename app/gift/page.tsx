"use client"

import { Suspense, useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import { Navbar } from "@/components/navbar"
import Link from "next/link"
import { SiteIntro } from "@/components/site-intro"
import { Footer } from "@/components/footer"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ServiceCatalog } from "@/components/service-catalog"
import { GiftOrderDialog, type GiftOrderSelection } from "@/components/gift/gift-order-dialog"
import { GiftValuePicker, type GiftValueMode } from "@/components/gift/gift-value-picker"
import { useServices } from "@/lib/hooks/use-services"
import { fetchAPI } from "@/lib/api/client"
import { formatGiftCardCode, giftCardAmountError, giftCardLabel, isGiftCardEligible, parseGiftCardAmountCents } from "@/lib/gift-cards"
import { formatEuros } from "@/lib/gift-card-addons"
import type { GiftCardAddon } from "@/lib/types/database"
import { Mail } from "lucide-react"
import { toast } from "sonner"

type CheckoutStatus = {
  session_id: string
  checkout_type: "gift_card" | "appointment"
  status: "open" | "completed" | "failed"
  payload?: {
    buyer_name: string | null
  } | null
  gift_card?: {
    code: string
    recipient_email: string | null
  } | null
}

function GiftPageContent() {
  const searchParams = useSearchParams()
  const { data: services, isLoading } = useServices(undefined, true)
  const sessionId = searchParams.get("session_id")
  const checkoutState = searchParams.get("checkout")

  const [selectedServiceId, setSelectedServiceId] = useState("")
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [form, setForm] = useState({
    buyer_name: "",
    buyer_email: "",
    recipient_email: "",
    recipient_name: "",
    personal_message: "",
  })

  // Formats offered after the value: the printed card with its envelope, the gift box…
  const { data: addons } = useQuery({
    queryKey: ["gift-card-addons"],
    queryFn: () => fetchAPI<GiftCardAddon[]>("/gift-card-addons"),
    staleTime: 60_000,
  })
  const [orderOpen, setOrderOpen] = useState(false)
  const [mode, setMode] = useState<GiftValueMode>("service")
  const [amountText, setAmountText] = useState("")

  // Limited-time offers are not sold as gift cards: they would be redeemed
  // once the offer is over, at a price the salons no longer practise.
  const giftableServices = useMemo(
    () => (services || []).filter(isGiftCardEligible),
    [services]
  )

  const selectedService = useMemo(
    () => giftableServices.find((service) => service.id === selectedServiceId),
    [giftableServices, selectedServiceId]
  )
  const amountCents = parseGiftCardAmountCents(amountText)
  const amountValid = mode === "amount" && !giftCardAmountError(amountCents)
  const giftCents = mode === "amount" ? (amountValid ? (amountCents as number) : 0) : selectedService?.price_cents || 0
  const giftLabel = mode === "amount"
    ? giftCardLabel({ kind: "amount", amount_cents: giftCents })
    : selectedService?.name || ""

  const { data: checkoutStatus } = useQuery({
    queryKey: ["gift-checkout-status", sessionId],
    queryFn: () => fetchAPI<CheckoutStatus>(`/stripe/checkout-status?session_id=${sessionId}`),
    enabled: Boolean(sessionId),
    refetchInterval: (query) => query.state.data?.status === "open" ? 3000 : false,
  })

  useEffect(() => {
    if (checkoutState === "cancel") {
      toast.error("Le paiement a été annulé.")
    }
  }, [checkoutState])

  const hasValue = mode === "amount" ? amountValid : Boolean(selectedService)
  const canSubmit = Boolean(hasValue && form.buyer_name && form.buyer_email)

  const startPayment = async (selection: GiftOrderSelection | null) => {
    if (!canSubmit) {
      toast.error("Choisissez une prestation ou un montant et renseignez le nom et l'email de l'offrant.")
      return
    }
    setIsSubmitting(true)
    try {
      const response = await fetchAPI<{ url: string }>("/gift-cards/purchase", {
        method: "POST",
        body: JSON.stringify({
          kind: mode,
          ...(mode === "amount" ? { amount_cents: giftCents } : { service_id: selectedService?.id }),
          buyer_name: form.buyer_name,
          buyer_email: form.buyer_email,
          recipient_email: form.recipient_email || undefined,
          recipient_name: form.recipient_name || undefined,
          personal_message: form.personal_message || undefined,
          addon: selection || undefined,
        }),
      })

      window.location.href = response.url
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "Impossible de générer la carte cadeau.")
      setIsSubmitting(false)
    }
  }

  const handlePurchase = () => {
    if (!canSubmit) {
      toast.error(mode === "amount" && !amountValid
        ? giftCardAmountError(amountCents)
        : "Choisissez une prestation et renseignez le nom et l'email de l'offrant.")
      return
    }
    setOrderOpen(true)
  }

  return (
    <main className="temples-site">
      <Navbar />
      <section className="site-width pb-16">
        <div className="mx-auto max-w-6xl">
          <SiteIntro title="Offrir une carte cadeau">
            <p>Un soin ou un montant libre, en version numérique, en carte imprimée avec son enveloppe ou en coffret bien-être.</p>
            <Link href="/jai-une-carte-cadeau" className="site-link mt-2 underline">J’ai déjà une carte cadeau</Link>
          </SiteIntro>
          <div className="grid min-w-0 grid-cols-1 items-start gap-6 min-[960px]:grid-cols-[minmax(0,1.3fr)_minmax(0,0.9fr)] min-[960px]:gap-8">
            <div className="min-w-0 space-y-3 sm:space-y-6">
              <h2 className="text-base font-semibold sm:text-2xl">1. Que souhaitez-vous offrir ?</h2>
              <GiftValuePicker mode={mode} onModeChange={setMode} amountText={amountText} onAmountTextChange={setAmountText} catalog={isLoading ? (
                <div className="space-y-3">
                  {[1, 2, 3, 4].map((item) => (
                    <div key={item} className="rounded-xl border border-primary/10 p-4 animate-pulse">
                      <div className="h-4 w-2/3 bg-muted rounded mb-3" />
                      <div className="h-3 w-full bg-muted rounded mb-2" />
                      <div className="h-3 w-1/2 bg-muted rounded" />
                    </div>
                  ))}
                </div>
              ) : (
                <ServiceCatalog
                  services={giftableServices}
                  selectedServiceId={selectedServiceId}
                  onSelectService={setSelectedServiceId}
                  compact
                />
              )} />
            </div>

            <Card className="min-w-0 gap-5 rounded-xl p-5 sm:p-7">
              <h2 className="text-base font-semibold sm:text-2xl">2. Informations d&apos;envoi</h2>

              {hasValue ? (
                <div className="rounded-xl border border-primary/10 bg-background/28 p-3.5 sm:p-4">
                  <p className="text-sm text-muted-foreground">{mode === "amount" ? "Montant offert" : "Prestation sélectionnée"}</p>
                  <p className="break-words font-semibold">{mode === "amount" ? "Carte cadeau à montant libre" : selectedService?.name}</p>
                  {mode === "service" && selectedService && <p className="text-sm text-muted-foreground mt-1">{selectedService.duration_minutes} min</p>}
                  <p className="text-lg font-bold text-primary mt-2">{formatEuros(giftCents)}</p>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-primary/15 p-3.5 text-sm text-muted-foreground sm:p-4">
                  {mode === "amount" ? "Saisissez d'abord le montant à offrir." : "Sélectionnez d'abord une prestation dans la liste."}
                </div>
              )}

              <div className="space-y-2">
                <Label htmlFor="buyer_name">Nom de l&apos;offrant *</Label>
                <Input
                  id="buyer_name"
                  value={form.buyer_name}
                  onChange={(e) => setForm({ ...form, buyer_name: e.target.value })}
                  placeholder="Prénom Nom"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="buyer_email">Email acheteur *</Label>
                <Input
                  id="buyer_email"
                  type="email"
                  value={form.buyer_email}
                  onChange={(e) => setForm({ ...form, buyer_email: e.target.value })}
                  placeholder="acheteur@email.com"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="recipient_email">Email destinataire</Label>
                <Input
                  id="recipient_email"
                  type="email"
                  value={form.recipient_email}
                  onChange={(e) => setForm({ ...form, recipient_email: e.target.value })}
                  placeholder="destinataire@email.com"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="recipient_name">Nom destinataire</Label>
                <Input
                  id="recipient_name"
                  value={form.recipient_name}
                  onChange={(e) => setForm({ ...form, recipient_name: e.target.value })}
                  placeholder="Prénom Nom"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="personal_message">Message personnalisé</Label>
                <Textarea
                  id="personal_message"
                  value={form.personal_message}
                  onChange={(e) => setForm({ ...form, personal_message: e.target.value })}
                  rows={5}
                  placeholder="Un mot pour accompagner votre cadeau..."
                />
              </div>

              <Button onClick={handlePurchase} disabled={!canSubmit || isSubmitting} className="w-full">
                {isSubmitting ? "Redirection vers Stripe..." : "Continuer"}
              </Button>

              <p className="text-xs text-muted-foreground">
                Le paiement en ligne est obligatoire. La carte cadeau sera créée uniquement après confirmation Stripe.
              </p>

              {checkoutStatus?.status === "open" && (
                <div className="rounded-xl border border-amber-300/30 bg-amber-500/10 p-4 space-y-2">
                  <p className="font-medium text-amber-200">Paiement confirmé, finalisation en cours</p>
                  <p className="text-sm text-amber-200">Nous attendons la confirmation finale de Stripe avant de générer la carte cadeau.</p>
                </div>
              )}

              {checkoutStatus?.status === "completed" && checkoutStatus.gift_card && (
                <div className="rounded-xl border border-green-300/30 bg-green-500/10 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-green-200 font-medium">
                    <Mail className="w-4 h-4" />
                    Carte cadeau générée
                  </div>
                  <p className="text-sm">Code cadeau</p>
                  <p className="font-mono text-lg">{formatGiftCardCode(checkoutStatus.gift_card.code)}</p>
                  <p className="text-sm text-muted-foreground">
                    L&apos;email acheteur a été traité{checkoutStatus.gift_card.recipient_email ? " ainsi qu'un email destinataire." : "."}
                  </p>
                </div>
              )}

              {checkoutStatus?.status === "failed" && (
                <div className="rounded-xl border border-red-300/30 bg-red-500/10 p-4 space-y-2">
                  <p className="font-medium text-red-200">Le paiement a échoué ou la création de la carte n&apos;a pas pu être finalisée.</p>
                  <p className="text-sm text-red-200">Aucune carte cadeau n&apos;a été créée. Réessaie ou contacte le support.</p>
                </div>
              )}
            </Card>
          </div>
        </div>
      </section>
      <Footer />

      <GiftOrderDialog
        open={orderOpen}
        onOpenChange={setOrderOpen}
        giftLabel={giftLabel}
        giftCents={giftCents}
        addons={addons || []}
        isSubmitting={isSubmitting}
        onPay={(selection) => void startPayment(selection)}
      />
    </main>
  )
}

function GiftPageFallback() {
  return (
    <main className="temples-site">
      <Navbar />
      <section className="site-width py-12">
        <div className="max-w-6xl mx-auto">
          <Card className="p-6 animate-pulse">
            <div className="mb-4 h-8 w-full max-w-64 rounded bg-muted" />
            <div className="h-4 w-full bg-muted rounded mb-2" />
            <div className="h-4 w-2/3 bg-muted rounded" />
          </Card>
        </div>
      </section>
      <Footer />
    </main>
  )
}

export default function GiftPage() {
  return (
    <Suspense fallback={<GiftPageFallback />}>
      <GiftPageContent />
    </Suspense>
  )
}
