"use client"

import { Suspense } from "react"
import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { FlowOutcomeHero } from "@/components/flow-outcome-hero"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { fetchAPI } from "@/lib/api/client"
import { formatGiftCardCode } from "@/lib/gift-cards"
import { ArrowLeft, CheckCircle2, Clock3, Gift, Mail, Package, ReceiptText, Sparkles, TriangleAlert } from "lucide-react"

type GiftCheckoutStatus = {
  session_id: string
  checkout_type: "gift_card" | "appointment"
  status: "open" | "completed" | "failed"
  amount_cents: number
  currency: string
  payload: {
    buyer_name: string | null
    buyer_email: string | null
    recipient_email: string | null
    recipient_name: string | null
    personal_message: string | null
    service_id: string | null
    kind?: "service" | "amount"
    amount_cents?: number
    addon?: {
      name: string
      quantity: number
      price_cents: number
      delivery_fee_cents: number
      requires_shipping: boolean
      reception?: "shipping" | "pickup"
      pickup_salon?: { name: string; city?: string | null } | null
      shipping?: { name: string; line1: string; line2?: string | null; postal_code: string; city: string; country: string } | null
    } | null
  } | null
  service: {
    id: string
    name: string
    duration_minutes: number
    price_cents: number
  } | null
  gift_card?: {
    code: string
    recipient_email: string | null
  } | null
  addon_order?: { id: string; status: string } | null
}

function formatPrice(amountCents: number, currency: string) {
  return new Intl.NumberFormat("fr-FR", {
    style: "currency",
    currency: (currency || "EUR").toUpperCase(),
  }).format(amountCents / 100)
}

function GiftSuccessContent() {
  const searchParams = useSearchParams()
  const sessionId = searchParams.get("session_id")

  const { data, isLoading, isError } = useQuery({
    queryKey: ["gift-success", sessionId],
    queryFn: () => fetchAPI<GiftCheckoutStatus>(`/stripe/checkout-status?session_id=${sessionId}`),
    enabled: Boolean(sessionId),
    refetchInterval: (query) => query.state.data?.status === "open" ? 3000 : false,
  })

  const service = data?.service
  const summaryPrice = data ? formatPrice(data.amount_cents, data.currency) : null
  const heroStatus = data?.status === "failed" || isError ? "error" : data?.status === "open" ? "pending" : "success"
  const heroTitle = data?.status === "completed"
    ? "Carte cadeau prête"
    : data?.status === "failed" || isError
      ? "Impossible de finaliser la carte cadeau"
      : "Création en cours"
  const heroDescription = data?.status === "completed"
    ? "Votre paiement est confirmé et la carte cadeau a bien été générée."
    : data?.status === "failed" || isError
      ? "Le paiement ou la génération de la carte cadeau a échoué. Vous pouvez relancer l’achat ou contacter le salon."
      : "Votre paiement est bien reçu. Nous finalisons encore l’édition et l’envoi de la carte cadeau."
  const heroHelper = data?.status === "completed"
    ? "Gardez ce récapitulatif jusqu’à la bonne réception de l’email."
    : data?.status === "open"
      ? "La page se met à jour automatiquement sans action de votre part."
      : undefined

  return (
    <main className="min-h-screen bg-background">
      <Navbar />
      <section className="px-4 pb-16 pt-28">
        <div className="mx-auto max-w-5xl space-y-8">
          <FlowOutcomeHero
            status={heroStatus}
            eyebrow="Carte cadeau"
            title={heroTitle}
            description={heroDescription}
            helper={heroHelper}
          />

          <div className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
            <Card className="gap-0 overflow-hidden rounded-[1.75rem] py-0 temple-frame">
              <div className="border-b border-primary/10 px-6 py-5">
                <div className="flex items-center gap-3">
                  <ReceiptText className="h-5 w-5 text-primary" />
                  <h2 className="text-xl font-semibold">Récapitulatif</h2>
                </div>
              </div>

              <div className="space-y-5 px-6 py-6">
                <div className="flex flex-col gap-3 border-b border-primary/10 pb-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="text-sm text-muted-foreground">Achat</p>
                    <p className="font-semibold">Carte cadeau Les Temples</p>
                  </div>
                  {summaryPrice && <p className="text-lg font-semibold text-primary">{summaryPrice}</p>}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-primary/10 bg-background/35 p-4">
                    {data?.payload?.kind === "amount" ? (
                      <>
                        <p className="text-sm text-muted-foreground">Montant offert</p>
                        <p className="mt-1 break-words font-semibold">{formatPrice(data.payload.amount_cents || 0, data.currency)}</p>
                        <p className="mt-1 text-sm text-muted-foreground">À valoir sur tous nos soins, en une ou plusieurs fois</p>
                      </>
                    ) : (
                      <>
                        <p className="text-sm text-muted-foreground">Prestation</p>
                        <p className="mt-1 break-words font-semibold">{service?.name || "En cours de récupération"}</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {service?.duration_minutes ? `${service.duration_minutes} min` : "Durée à confirmer"}
                        </p>
                      </>
                    )}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl border border-primary/10 bg-background/35 p-4">
                    <p className="text-sm text-muted-foreground">Offert par</p>
                    <p className="mt-1 font-medium">{data?.payload?.buyer_name || "Non renseigné"}</p>
                    <p className="mt-1 break-all font-medium">{data?.payload?.buyer_email || "Non renseigné"}</p>
                  </div>

                  <div className="rounded-2xl border border-primary/10 bg-background/35 p-4">
                    <p className="text-sm text-muted-foreground">Destinataire</p>
                    <p className="mt-1 font-medium">{data?.payload?.recipient_name || "Non renseigné"}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{data?.payload?.recipient_email || "Pas d'email destinataire"}</p>
                  </div>
                </div>

                {data?.payload?.personal_message && (
                  <div className="rounded-2xl border border-primary/10 bg-background/35 p-4">
                    <p className="text-sm text-muted-foreground">Message personnalisé</p>
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{data.payload.personal_message}</p>
                  </div>
                )}

                {data?.payload?.addon && (
                  <div className="rounded-2xl border border-primary/15 bg-background/35 p-4">
                    <p className="flex items-center gap-2 text-sm font-medium"><Package className="h-4 w-4 text-primary" />Cadeau physique</p>
                    <p className="mt-2 font-semibold">
                      {data.payload.addon.name}{data.payload.addon.quantity > 1 ? ` × ${data.payload.addon.quantity}` : ""}
                      <span className="ml-2 font-normal text-muted-foreground">{formatPrice(data.payload.addon.price_cents * data.payload.addon.quantity, data.currency)}{data.payload.addon.delivery_fee_cents > 0 ? ` + livraison ${formatPrice(data.payload.addon.delivery_fee_cents, data.currency)}` : ""}</span>
                    </p>
                    {data.payload.addon.shipping ? (
                      <p className="mt-2 text-sm leading-6 text-muted-foreground">
                        Expédié à {data.payload.addon.shipping.name}, {data.payload.addon.shipping.line1}{data.payload.addon.shipping.line2 ? `, ${data.payload.addon.shipping.line2}` : ""}, {data.payload.addon.shipping.postal_code} {data.payload.addon.shipping.city}. Le salon vous prévient de l&apos;envoi.
                      </p>
                    ) : (
                      <p className="mt-2 text-sm text-muted-foreground">
                        À retirer gratuitement {data.payload.addon.pickup_salon ? <>au <strong>{data.payload.addon.pickup_salon.name}{data.payload.addon.pickup_salon.city ? `, ${data.payload.addon.pickup_salon.city}` : ""}</strong></> : "au salon"} : présentez l&apos;email de confirmation à l&apos;accueil. Le salon est prévenu.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </Card>

            <div className="space-y-6">
              <Card className="gap-0 overflow-hidden rounded-[1.75rem] py-0 temple-frame">
                <div className="border-b border-primary/10 px-6 py-5">
                  <div className="flex items-center gap-3">
                    <Gift className="h-5 w-5 text-primary" />
                    <h2 className="text-xl font-semibold">Statut de la carte cadeau</h2>
                  </div>
                </div>

                <div className="space-y-4 px-6 py-6">
                  {isLoading && (
                    <div className="rounded-2xl border border-primary/10 bg-background/35 p-4 text-sm text-muted-foreground">
                      Chargement du récapitulatif...
                    </div>
                  )}

                  {data?.status === "open" && (
                    <div className="rounded-2xl border border-amber-300/30 bg-amber-500/10 p-4">
                      <div className="flex items-center gap-2 font-medium text-amber-200">
                        <Clock3 className="h-4 w-4" />
                        Finalisation en cours
                      </div>
                      <p className="mt-2 text-sm text-amber-100/80">
                        La page se met à jour automatiquement jusqu&apos;à la création définitive de la carte cadeau.
                      </p>
                    </div>
                  )}

                  {data?.status === "completed" && (
                    <>
                      <div className="rounded-2xl border border-green-300/30 bg-green-500/10 p-4">
                        <div className="flex items-center gap-2 font-medium text-green-200">
                          <CheckCircle2 className="h-4 w-4" />
                          Carte cadeau générée
                        </div>
                        <p className="mt-2 text-sm text-green-100/80">
                          Votre carte cadeau est prête et l&apos;email a été traité.
                        </p>
                      </div>

                      {data.gift_card?.code && (
                        <div className="rounded-2xl border border-primary/15 bg-background/35 p-4">
                          <p className="text-sm text-muted-foreground">Code cadeau</p>
                          <p className="mt-2 break-all font-mono text-xl font-semibold tracking-[0.12em] text-primary sm:text-2xl sm:tracking-[0.16em]">
                            {formatGiftCardCode(data.gift_card.code)}
                          </p>
                        </div>
                      )}

                      <div className="rounded-2xl border border-primary/10 bg-background/35 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <Mail className="h-4 w-4 text-primary" />
                          Envoi email
                        </div>
                        <p className="mt-2 break-words text-sm text-muted-foreground">
                          Un email a été traité pour {data.payload?.buyer_email || "l'acheteur"}
                          {data.gift_card?.recipient_email ? ` et pour ${data.gift_card.recipient_email}` : "."}
                        </p>
                      </div>
                    </>
                  )}

                  {(data?.status === "failed" || isError) && (
                    <div className="rounded-2xl border border-destructive/25 bg-destructive/10 p-4">
                      <div className="flex items-center gap-2 font-medium text-destructive">
                        <TriangleAlert className="h-4 w-4" />
                        Création échouée
                      </div>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Le paiement ou la génération de la carte cadeau n&apos;a pas pu être finalisé.
                      </p>
                    </div>
                  )}
                </div>
              </Card>

              <Card className="gap-0 overflow-hidden rounded-[1.75rem] py-0 temple-frame">
                <div className="px-6 py-6">
                  <div className="flex items-start gap-3">
                    <Sparkles className="mt-0.5 h-5 w-5 text-primary" />
                    <div>
                      <h3 className="font-semibold">Et maintenant ?</h3>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Gardez cette page ou l&apos;email de confirmation jusqu&apos;à la bonne réception de la carte cadeau.
                      </p>
                    </div>
                  </div>
                </div>
              </Card>
            </div>
          </div>

          <div className="flex flex-col justify-center gap-4 sm:flex-row">
            <Button asChild variant="outline" size="lg">
              <Link href="/gift">
                <ArrowLeft className="mr-2 h-4 w-4" />
                Retour aux cartes cadeaux
              </Link>
            </Button>
            <Button asChild size="lg">
              <Link href="/">Retour à l&apos;accueil</Link>
            </Button>
          </div>
        </div>
      </section>
      <Footer />
    </main>
  )
}

function GiftSuccessFallback() {
  return (
    <main className="min-h-screen bg-background">
      <Navbar />
      <section className="px-4 pb-16 pt-28">
        <div className="mx-auto max-w-5xl">
          <Card className="p-6">
            <div className="h-8 w-56 animate-pulse rounded bg-muted" />
          </Card>
        </div>
      </section>
      <Footer />
    </main>
  )
}

export default function GiftSuccessPage() {
  return (
    <Suspense fallback={<GiftSuccessFallback />}>
      <GiftSuccessContent />
    </Suspense>
  )
}
