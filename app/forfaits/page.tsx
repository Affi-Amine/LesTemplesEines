"use client"

import Link from "next/link"
import { Suspense, useEffect, useMemo, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useSearchParams } from "next/navigation"
import { Navbar } from "@/components/navbar"
import { SiteIntro } from "@/components/site-intro"
import { servicePrice } from "@/lib/services/catalog"
import { Footer } from "@/components/footer"
import { FlowOutcomeHero } from "@/components/flow-outcome-hero"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { fetchAPI } from "@/lib/api/client"
import type { Pack, ClientPack } from "@/lib/types/database"
import { createClient } from "@/lib/supabase/client"
import { toast } from "sonner"

type CheckoutStatus = {
  status: "open" | "completed" | "failed"
  pack?: Pack | null
  client_pack?: ClientPack | null
  payload?: {
    customer_email?: string | null
    account_mode?: "existing" | "new" | null
  } | null
}

type OutcomeStatus = "success" | "pending" | "error"

type AccountStatus = {
  exists: boolean
  has_auth_account: boolean
  has_client_profile: boolean
}

function ForfaitsContent() {
  const searchParams = useSearchParams()
  const sessionId = searchParams.get("session_id")
  const checkoutState = searchParams.get("checkout")
  const supabase = useMemo(() => createClient(), [])
  const [selectedPackId, setSelectedPackId] = useState("")
  const [installmentCount, setInstallmentCount] = useState("1")
  const [form, setForm] = useState({
    customer_first_name: "",
    customer_last_name: "",
    customer_phone: "",
    customer_email: "",
    password: "",
    confirmPassword: "",
  })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [emailToCheck, setEmailToCheck] = useState("")

  const { data: packs, isLoading } = useQuery({
    queryKey: ["public-packs"],
    queryFn: () => fetchAPI<Pack[]>("/packs?active=true"),
  })

  const { data: checkoutStatus } = useQuery({
    queryKey: ["pack-checkout-status", sessionId],
    queryFn: () => fetchAPI<CheckoutStatus>(`/stripe/checkout-status?session_id=${sessionId}`),
    enabled: Boolean(sessionId),
    refetchInterval: (query) => query.state.data?.status === "open" ? 3000 : false,
  })

  const { data: accountStatus, isFetching: isCheckingAccount } = useQuery({
    queryKey: ["client-account-status", emailToCheck],
    queryFn: () =>
      fetchAPI<AccountStatus>("/auth/client/account-status", {
        method: "POST",
        body: JSON.stringify({ email: emailToCheck }),
      }),
    enabled: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailToCheck),
    staleTime: 60_000,
  })

  const selectedPack = useMemo(
    () => packs?.find((pack) => pack.id === selectedPackId),
    [packs, selectedPackId]
  )
  const normalizedEmail = form.customer_email.trim().toLowerCase()
  const hasValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
  const hasAuthAccount =
    hasValidEmail && emailToCheck === normalizedEmail ? Boolean(accountStatus?.has_auth_account) : false
  const hasClientProfile =
    hasValidEmail && emailToCheck === normalizedEmail ? Boolean(accountStatus?.has_client_profile) : false
  const requiresPassword = hasValidEmail && !hasAuthAccount
  const passwordError =
    requiresPassword && form.password && form.password.length < 8
      ? "Le mot de passe doit contenir au moins 8 caractères."
      : null
  const confirmPasswordError =
    requiresPassword && form.confirmPassword && form.confirmPassword !== form.password
      ? "Les mots de passe ne correspondent pas."
      : null
  const checkoutHero: {
    status: OutcomeStatus | null
    title: string
    description: string
    helper?: string
  } | null = sessionId
    ? {
        status: checkoutStatus?.status === "failed" ? "error" : checkoutStatus?.status === "open" ? "pending" : checkoutStatus?.status === "completed" ? "success" : null,
        title:
          checkoutStatus?.status === "completed"
            ? "Forfait activé"
            : checkoutStatus?.status === "failed"
              ? "Paiement non finalisé"
              : checkoutStatus?.status === "open"
                ? "Activation en cours"
                : "",
        description:
          checkoutStatus?.status === "completed"
            ? checkoutStatus.payload?.account_mode === "new"
              ? "Votre paiement est confirmé, votre forfait est actif et votre nouveau compte client est déjà prêt avec le mot de passe choisi avant le paiement."
              : "Votre paiement est confirmé et votre forfait client a bien été ajouté à votre compte existant."
            : checkoutStatus?.status === "failed"
              ? "Le paiement ou l’activation du forfait n’a pas abouti. Vous pouvez relancer l’achat."
              : checkoutStatus?.status === "open"
                ? "Votre paiement est bien reçu. Nous finalisons encore l’activation du forfait."
                : "",
        helper:
          checkoutStatus?.status === "completed" && checkoutStatus.client_pack
            ? checkoutStatus.payload?.account_mode === "new"
              ? `${checkoutStatus.client_pack.remaining_sessions} séance(s) disponible(s) sur ${checkoutStatus.client_pack.total_sessions}. Connectez-vous avec ${checkoutStatus.payload?.customer_email || "votre email"} et le mot de passe déjà choisi pour réserver vos séances.`
              : `${checkoutStatus.client_pack.remaining_sessions} séance(s) disponible(s) sur ${checkoutStatus.client_pack.total_sessions}. Reconnectez-vous à votre compte habituel pour retrouver votre forfait et réserver vos séances.`
            : checkoutStatus?.status === "open"
              ? "La page se met à jour automatiquement."
              : undefined,
      }
    : null

  useEffect(() => {
    if (checkoutState === "cancel") {
      toast.error("Le paiement a été annulé.")
    }
  }, [checkoutState])

  useEffect(() => {
    if (installmentCount !== "1") {
      setInstallmentCount("1")
    }
  }, [installmentCount, selectedPack])

  useEffect(() => {
    const nextEmail = normalizedEmail
    if (!hasValidEmail) {
      setEmailToCheck("")
      return
    }

    const timeout = window.setTimeout(() => {
      setEmailToCheck(nextEmail)
    }, 350)

    return () => window.clearTimeout(timeout)
  }, [hasValidEmail, normalizedEmail])

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const user = data.user
      if (!user?.email) return

      setForm((current) => ({
        ...current,
        customer_email: current.customer_email || user.email || "",
      }))
    })
  }, [supabase])

  const handlePurchase = async () => {
    if (!selectedPack) {
      toast.error("Choisissez un forfait avant de continuer.")
      return
    }

    if (!form.customer_first_name.trim() || form.customer_first_name.trim().length < 2) {
      toast.error("Le prénom doit contenir au moins 2 caractères.")
      return
    }

    if (!form.customer_last_name.trim() || form.customer_last_name.trim().length < 2) {
      toast.error("Le nom doit contenir au moins 2 caractères.")
      return
    }

    if (!form.customer_phone.trim() || form.customer_phone.trim().length < 9) {
      toast.error("Renseignez un numéro de téléphone valide.")
      return
    }

    if (!form.customer_email.trim()) {
      toast.error("Renseignez votre email pour rattacher ou créer votre compte.")
      return
    }

    if (isCheckingAccount) {
      toast.error("Vérification du compte en cours, patientez une seconde.")
      return
    }

    if (requiresPassword && !form.password) {
      toast.error("Choisissez un mot de passe pour créer votre compte.")
      return
    }

    if (passwordError || confirmPasswordError) {
      toast.error(passwordError || confirmPasswordError || "Le mot de passe n'est pas valide.")
      return
    }

    setIsSubmitting(true)
    try {
      const response = await fetchAPI<{ url: string; account_mode: "existing" | "new" }>("/packs/purchase", {
        method: "POST",
        body: JSON.stringify({
          pack_id: selectedPack.id,
          installment_count: Number(installmentCount),
          customer_first_name: form.customer_first_name,
          customer_last_name: form.customer_last_name,
          customer_phone: form.customer_phone,
          customer_email: normalizedEmail,
          password: requiresPassword ? form.password : undefined,
        }),
      })

      if (response.account_mode === "new" && form.password) {
        const { error } = await supabase.auth.signInWithPassword({
          email: normalizedEmail,
          password: form.password,
        })

        if (error) {
          console.error("[packs] auto-login after account creation failed:", error)
        }
      }

      window.location.href = response.url
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "Impossible de lancer le paiement.")
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="temples-site">
      <Navbar />
      <section className="site-width pb-16">
        <div className="mx-auto max-w-6xl">
          {checkoutHero?.status ? (
            <div className="space-y-4 pt-8">
              <FlowOutcomeHero
                status={checkoutHero.status}
                eyebrow="Forfait"
                title={checkoutHero.title}
                description={checkoutHero.description}
                helper={checkoutHero.helper}
              />
              {checkoutStatus?.status === "completed" && checkoutStatus.client_pack ? (
                <div className="flex justify-center">
                  <Button asChild size="lg">
                    <Link href="/mes-forfaits">Voir mon forfait</Link>
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}

          <SiteIntro title="Nos forfaits de massages">
            <p>Votre forfait est rattaché à votre compte client. Vous pourrez créer votre compte avant le paiement.</p>
            <Link className="site-link mt-2 underline" href="/mes-forfaits">Consulter mes forfaits</Link>
          </SiteIntro>

          <div className="grid items-start gap-8 min-[960px]:grid-cols-[1.3fr_1fr]">
            <div className="space-y-4">
              {isLoading ? (
                [1, 2, 3].map((item) => (
                  <Card key={item} className="p-6 animate-pulse">
                    <div className="h-6 bg-muted rounded w-1/3 mb-3" />
                    <div className="h-4 bg-muted rounded w-full mb-2" />
                    <div className="h-4 bg-muted rounded w-1/2" />
                  </Card>
                ))
              ) : (
                packs?.map((pack) => {
                  const selected = selectedPackId === pack.id
                  return (
                    <button
                      type="button"
                      aria-pressed={selected}
                      key={pack.id}
                      className="pack-choice w-full cursor-pointer rounded-xl border bg-card p-5 text-left hover:border-primary/50 aria-pressed:border-primary aria-pressed:bg-primary/5 sm:p-6"
                      onClick={() => setSelectedPackId(pack.id)}
                    >
                      <span className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <span className="min-w-0">
                          <span className="temples-display block break-words text-2xl font-semibold leading-tight sm:text-3xl">{pack.name}</span>
                          {pack.description && (
                            <span className="mt-2 block text-sm text-muted-foreground">{pack.description}</span>
                          )}
                          <span className="mt-3 block text-sm text-muted-foreground">
                            {pack.number_of_sessions} séance{pack.number_of_sessions > 1 ? "s" : ""}
                          </span>
                        </span>
                        <span className="text-left sm:w-24 sm:shrink-0 sm:text-right">
                          <span className="block text-2xl font-semibold text-primary">{servicePrice(Number(pack.price) * 100)}</span>
                          <span className="text-xs text-muted-foreground">
                            {pack.allowed_installments.includes(1) ? "Paiement en une fois" : "Contactez le salon pour acheter ce forfait"}
                          </span>
                        </span>
                      </span>
                    </button>
                  )
                })
              )}
            </div>

            <Card className="min-w-0 gap-5 p-5 sm:p-7">
              <h2 className="text-2xl font-semibold">Finaliser l&apos;achat</h2>

              {selectedPack ? (
                <div className="rounded-lg bg-muted/50 p-4">
                  <p className="break-words font-semibold">{selectedPack.name}</p>
                  <p className="text-sm text-muted-foreground mt-1">{selectedPack.number_of_sessions} séance{selectedPack.number_of_sessions > 1 ? "s" : ""}</p>
                  <p className="text-lg font-bold text-primary mt-2">{servicePrice(Number(selectedPack.price) * 100)}</p>
                </div>
              ) : (
                <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                  Sélectionnez un forfait dans la liste.
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="customer_first_name">Prénom</Label>
                  <Input
                    id="customer_first_name"
                    value={form.customer_first_name}
                    onChange={(e) => setForm((current) => ({ ...current, customer_first_name: e.target.value }))}
                    placeholder="Jean"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="customer_last_name">Nom</Label>
                  <Input
                    id="customer_last_name"
                    value={form.customer_last_name}
                    onChange={(e) => setForm((current) => ({ ...current, customer_last_name: e.target.value }))}
                    placeholder="Dupont"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="customer_phone">Téléphone</Label>
                <Input
                  id="customer_phone"
                  type="tel"
                  value={form.customer_phone}
                  onChange={(e) => setForm((current) => ({ ...current, customer_phone: e.target.value }))}
                  placeholder="+33 6 12 34 56 78"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="customer_email">Email</Label>
                <Input
                  id="customer_email"
                  type="email"
                  value={form.customer_email}
                  onChange={(e) => setForm((current) => ({ ...current, customer_email: e.target.value }))}
                  placeholder="client@email.com"
                />
              </div>

              {hasValidEmail ? (
                <div className="rounded-lg border p-3 text-sm">
                  {isCheckingAccount ? (
                    <p className="text-muted-foreground">Vérification du compte en cours...</p>
                  ) : hasAuthAccount ? (
                    <p className="text-muted-foreground">
                      Un compte client existe déjà pour cet email. Le forfait sera ajouté directement dessus, sans recréer de compte ni renvoyer de lien.
                    </p>
                  ) : hasClientProfile ? (
                    <p className="text-muted-foreground">
                      Un profil client existe déjà pour cet email, mais aucun accès complet n&apos;est encore actif. Choisissez maintenant votre mot de passe pour finaliser le compte une bonne fois pour toutes.
                    </p>
                  ) : (
                    <p className="text-muted-foreground">
                      Aucun compte trouvé pour cet email. Choisissez maintenant votre mot de passe pour créer votre compte avant le paiement.
                    </p>
                  )}
                </div>
              ) : null}

              {requiresPassword ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="pack-password">Mot de passe</Label>
                    <Input
                      id="pack-password"
                      type="password"
                      value={form.password}
                      onChange={(e) => setForm((current) => ({ ...current, password: e.target.value }))}
                      placeholder="Minimum 8 caractères"
                    />
                    {passwordError ? <p className="text-sm text-destructive">{passwordError}</p> : null}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="pack-confirm-password">Confirmer le mot de passe</Label>
                    <Input
                      id="pack-confirm-password"
                      type="password"
                      value={form.confirmPassword}
                      onChange={(e) => setForm((current) => ({ ...current, confirmPassword: e.target.value }))}
                      placeholder="Confirmez votre mot de passe"
                    />
                    {confirmPasswordError ? <p className="text-sm text-destructive">{confirmPasswordError}</p> : null}
                  </div>
                </div>
              ) : null}

              <p className="text-xs leading-relaxed text-muted-foreground">
                Vos informations servent à rattacher le forfait au bon compte client et à préremplir vos prochaines réservations.
              </p>

              <div className="space-y-3">
                <Label>Paiement</Label>
                <p className="text-sm text-muted-foreground">Le paiement en plusieurs fois est temporairement indisponible. Pour cette option, contactez le salon.</p>
                <RadioGroup value={installmentCount} onValueChange={setInstallmentCount}>
                  {(selectedPack?.allowed_installments || [1]).filter(value => value === 1).map((value) => (
                    <div key={value} className="flex items-center gap-3 rounded-lg border p-3">
                      <RadioGroupItem value={String(value)} id={`installment-${value}`} />
                      <Label htmlFor={`installment-${value}`} className="cursor-pointer">
                        {value} fois
                      </Label>
                    </div>
                  ))}
                </RadioGroup>
              </div>

              <Button onClick={handlePurchase} disabled={!selectedPack || !selectedPack.allowed_installments.includes(1) || isSubmitting} className="w-full">
                {isSubmitting ? "Redirection vers Stripe..." : "Acheter"}
              </Button>

              {checkoutStatus?.status === "completed" && checkoutStatus.client_pack && (
                <div className="rounded-xl border border-green-300/30 bg-green-500/10 p-4 text-sm text-green-200">
                  Votre forfait est actif. Il reste {checkoutStatus.client_pack.remaining_sessions} séance(s) sur {checkoutStatus.client_pack.total_sessions}.
                </div>
              )}
            </Card>
          </div>
        </div>
      </section>
      <Footer />
    </main>
  )
}

export default function ForfaitsPage() {
  return (
    <Suspense fallback={<main className="temples-site" />}>
      <ForfaitsContent />
    </Suspense>
  )
}
