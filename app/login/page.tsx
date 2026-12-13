"use client"

import Link from "next/link"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { FlowOutcomeHero } from "@/components/flow-outcome-hero"
import { createClient } from "@/lib/supabase/client"
import { fetchAPI } from "@/lib/api/client"
import { toast } from "sonner"

export default function LoginPage() {
  const router = useRouter()
  const supabase = createClient()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [isSendingReset, setIsSendingReset] = useState(false)
  const [resetEmailSent, setResetEmailSent] = useState(false)

  const handleLogin = async () => {
    setIsLoading(true)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setIsLoading(false)

    if (error) {
      toast.error(error.message)
      return
    }

    router.push("/mes-forfaits")
    router.refresh()
  }

  const handleReset = async () => {
    if (!email) {
      toast.error("Renseignez votre email d'abord.")
      return
    }

    setIsSendingReset(true)
    try {
      await fetchAPI("/auth/client/reset-request", {
        method: "POST",
        body: JSON.stringify({ email }),
      })
      toast.success("Email de réinitialisation envoyé.")
      setResetEmailSent(true)
    } catch (error) {
      toast.error(error instanceof Error && error.message ? error.message : "Impossible d'envoyer l'email.")
    } finally {
      setIsSendingReset(false)
    }
  }

  return (
    <main className="temples-site">
      <Navbar />
      <section className="site-width py-12 sm:py-16">
        <div className="max-w-md mx-auto">
          {resetEmailSent ? (
            <div className="space-y-6">
              <FlowOutcomeHero
                status="success"
                eyebrow="Réinitialisation"
                title="Lien envoyé"
                description={`Un lien de réinitialisation a été envoyé à ${email}.`}
                helper="Vérifiez votre boîte mail ainsi que vos courriers indésirables, puis revenez ici une fois le mot de passe mis à jour."
              />
              <Card className="p-6 space-y-3">
                <Button className="w-full" onClick={() => setResetEmailSent(false)}>
                  Revenir à la connexion
                </Button>
                <Button variant="outline" className="w-full" onClick={handleReset} disabled={isSendingReset}>
                  {isSendingReset ? "Envoi..." : "Renvoyer le lien"}
                </Button>
              </Card>
            </div>
          ) : (
            <Card className="gap-5 p-5 sm:p-8">
              <div>
                <h1 className="temples-display text-4xl font-semibold">Connexion client</h1>
                <p className="text-muted-foreground mt-2">Accédez à vos forfaits et réservations.</p>
              </div>

              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>

              <div className="space-y-2">
                <Label htmlFor="password">Mot de passe</Label>
                <Input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>

              <Button className="w-full" onClick={handleLogin} disabled={isLoading}>
                {isLoading ? "Connexion..." : "Se connecter"}
              </Button>

              <Button variant="outline" className="w-full" onClick={handleReset} disabled={isSendingReset}>
                {isSendingReset ? "Envoi..." : "Mot de passe oublié ?"}
              </Button>

              <p className="text-sm text-muted-foreground">
                Nouveau ici ? <Link href="/creer-compte" className="site-link underline">Créer un compte</Link> ou <Link href="/forfaits" className="site-link underline">choisir un forfait</Link>.
              </p>
            </Card>
          )}
        </div>
      </section>
      <Footer />
    </main>
  )
}
