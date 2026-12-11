"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { StepIndicator } from "@/components/step-indicator"
import { useAppointmentSchedule } from "@/lib/hooks/use-appointment-schedule"
import { AppointmentSchedulePicker } from "@/components/calendar/appointment-schedule-picker"
import { ClientDataSchema } from "@/lib/appointments/client-data"
import { formatInTimeZone } from "date-fns-tz"
import { fetchAPI } from "@/lib/api/client"
import { formatGiftCardCode } from "@/lib/gift-cards"
import { formatEuros } from "@/lib/gift-card-addons"
import { useServices } from "@/lib/hooks/use-services"
import { ServiceCatalog } from "@/components/service-catalog"
import { GiftCardMovements, type GiftCardMovementView } from "@/components/gift/gift-card-movements"
import { CheckCircle2, Gift } from "lucide-react"
import { toast } from "sonner"

type GiftCardStep = "service" | "salon" | "time" | "info"

type BookableService = {
  id: string
  name: string
  description?: string | null
  duration_minutes: number
  price_cents: number
  required_staff_count?: number
  salons?: Array<{ id: string; name: string; slug: string; city: string; address?: string | null; phone?: string | null }>
}

type GiftCardValidationResponse = {
  id: string
  code: string
  status: "active" | "used" | "cancelled"
  kind?: "service" | "amount"
  label?: string
  amount_cents: number
  /** Absent from an older server: the card is then worth its full value. */
  balance_cents?: number
  /** True when the card books its own prestation; otherwise its balance pays any soin. */
  covers_service?: boolean
  movements?: GiftCardMovementView[]
  service_id: string | null
  service: {
    id: string
    name: string
    description?: string | null
    duration_minutes: number
    price_cents: number
    required_staff_count?: number
    salons?: Array<{
      id: string
      name: string
      slug: string
      city: string
      address?: string | null
      phone?: string | null
    }>
  } | null
}

export default function RedeemGiftCardPage() {
  const router = useRouter()
  const formRef = useRef<HTMLDivElement | null>(null)
  const [codeInput, setCodeInput] = useState("")
  const [isCheckingCode, setIsCheckingCode] = useState(false)
  const submitLock = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [giftCard, setGiftCard] = useState<GiftCardValidationResponse | null>(null)
  const [step, setStep] = useState<GiftCardStep>("salon")
  const [selectedSalonId, setSelectedSalonId] = useState("")
  const [selectedDate, setSelectedDate] = useState("")
  const [clientForm, setClientForm] = useState({
    first_name: "",
    last_name: "",
    phone: "",
    email: "",
    notes: "",
  })

  // A card worth a prestation books it; a card with a balance (free amount, or
  // a prestation card already partly used) pays the soin the client picks.
  const balance = giftCard ? (typeof giftCard.balance_cents === "number" ? giftCard.balance_cents : giftCard.amount_cents) : 0
  const usable = Boolean(giftCard && giftCard.status !== "cancelled" && balance > 0)
  const valueMode = Boolean(giftCard && usable && giftCard.covers_service === false)
  const { data: catalogue } = useServices(undefined, valueMode)
  const [chosenServiceId, setChosenServiceId] = useState("")
  const bookService: BookableService | null = useMemo(() => {
    if (!giftCard || !usable) return null
    if (!valueMode) return giftCard.service
    return ((catalogue || []) as unknown as BookableService[]).find((service) => service.id === chosenServiceId) || null
  }, [giftCard, usable, valueMode, catalogue, chosenServiceId])
  const coveredCents = bookService ? (valueMode ? Math.min(balance, bookService.price_cents) : bookService.price_cents) : 0
  const remainingCents = bookService ? Math.max(0, bookService.price_cents - coveredCents) : 0

  const requiredStaffCount = bookService?.required_staff_count || 1
  const isMultiStaff = requiredStaffCount > 1
  const schedule = useAppointmentSchedule({
    salonId: selectedSalonId, serviceId: bookService?.id || "", date: selectedDate,
    requiredStaff: requiredStaffCount, durationMinutes: bookService?.duration_minutes || 0,
  }, Boolean(bookService && selectedSalonId))
  const selectedSlot = schedule.slot
  const compatibleSalons = bookService?.salons || []
  const selectedSalon = compatibleSalons.find(salon => salon.id === selectedSalonId)
  const selectedStaffNames = schedule.staff.filter(member => schedule.staffIds.includes(member.id))
    .map(member => member.first_name + " " + member.last_name).join(", ")
  const steps: GiftCardStep[] = valueMode ? ["service", "salon", "time", "info"] : ["salon", "time", "info"]
  const stepLabels = valueMode
    ? ["Choisir un soin", "Choisir un temple", "Créneau et praticiens", "Vos informations"]
    : ["Choisir un temple", "Créneau et praticiens", "Vos informations"]
  const stepIndex = steps.indexOf(step) + 1

  const handleValidateCode = async () => {
    if (!codeInput.trim()) {
      toast.error("Renseigne un code cadeau.")
      return
    }

    setIsCheckingCode(true)
    try {
      const response = await fetchAPI<GiftCardValidationResponse>(`/gift-cards/validate?code=${encodeURIComponent(codeInput)}&history=1`)
      schedule.clear()
      setGiftCard(response)
      setChosenServiceId("")
      setStep(response.covers_service === false ? "service" : "salon")
      setSelectedSalonId("")
      setSelectedDate("")
      const left = typeof response.balance_cents === "number" ? response.balance_cents : response.amount_cents
      if (response.status === "cancelled") toast.error("Cette carte cadeau a été annulée.")
      else if (left <= 0) toast.error("Cette carte cadeau a déjà été entièrement utilisée.")
      else toast.success("Carte cadeau valide.")
    } catch (error: any) {
      setGiftCard(null)
      toast.error(error.message || "Code cadeau invalide.")
    } finally {
      setIsCheckingCode(false)
    }
  }

  const handleRedeem = async () => {
    if (!schedule.isValid) { setStep("time"); return }
    if (!giftCard || !bookService || !selectedSalonId || !selectedSlot || !clientForm.first_name || !clientForm.last_name || !clientForm.phone) {
      toast.error("Complète les informations nécessaires avant de confirmer.")
      return
    }

    if (submitLock.current) return
    const contact = ClientDataSchema.safeParse({ ...clientForm, email: clientForm.email || undefined })
    if (!contact.success) { toast.error(contact.error.issues[0].message); return }
    submitLock.current = true
    setIsSubmitting(true)
    try {
      const selection = await schedule.refreshSelection()
      if (!selection) { setStep("time"); return }
      const staffIds = selection.staffIds
      const response = await fetchAPI<any>("/gift-cards/redeem", {
        method: "POST",
        body: JSON.stringify({
          code: giftCard.code,
          salon_id: selectedSalonId,
          service_id: bookService.id,
          start_time: selection.slot.start,
          staff_ids: staffIds,
          client_requested_staff_ids: selection.requestedStaffIds,
          client_data: {
            first_name: clientForm.first_name,
            last_name: clientForm.last_name,
            phone: clientForm.phone,
            email: clientForm.email || undefined,
          },
          client_notes: clientForm.notes || undefined,
        }),
      })

      localStorage.setItem("lastBooking", JSON.stringify({
        reference: response.appointment.id,
        salon: selectedSalon,
        service: bookService,
        start_time: response.appointment.start_time,
        client: {
          first_name: clientForm.first_name,
          last_name: clientForm.last_name,
          phone: clientForm.phone,
          email: clientForm.email,
        },
        notes: clientForm.notes,
      }))

      const rest = response.gift_card?.remaining_to_pay_cents || 0
      toast.success(rest > 0
        ? `Rendez-vous confirmé. Reste ${formatEuros(rest)} à régler au salon.`
        : "Rendez-vous confirmé et réglé avec votre carte cadeau.")
      router.push("/booking-success")
    } catch (error: any) {
      if (error.status === 409) { schedule.clear("Ce créneau vient d’être pris. Vos coordonnées sont conservées."); setStep("time") }
      toast.error(error.message || "Impossible de réserver avec cette carte cadeau.")
    } finally {
      submitLock.current = false
      setIsSubmitting(false)
    }
  }

  useEffect(() => {
    if (!giftCard) return

    if (!formRef.current) return

    const top = window.scrollY + formRef.current.getBoundingClientRect().top - 96
    window.scrollTo({ top: Math.max(top, 0), behavior: "smooth" })
  }, [giftCard, step])

  const goToNextStep = () => {
    if (step === "time" && !schedule.isValid) return
    if (step === "service" && !bookService) return
    const currentIndex = steps.indexOf(step)
    if (currentIndex < steps.length - 1) {
      setStep(steps[currentIndex + 1])
    }
  }

  const goToPreviousStep = () => {
    const currentIndex = steps.indexOf(step)
    if (currentIndex > 0) {
      setStep(steps[currentIndex - 1])
    }
  }

  return (
    <main className="min-h-screen bg-background">
      <Navbar />
      <fieldset disabled={isSubmitting} className="min-w-0">
      <section className="pt-28 pb-16 px-4">
        <div className="max-w-4xl mx-auto space-y-8">
          <div className="text-center space-y-4">
            <span className="inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm text-muted-foreground">
              <Gift className="w-4 h-4" />
              Utiliser une carte cadeau
            </span>
            <h1 className="text-4xl md:text-5xl font-serif font-bold">J&apos;ai une carte cadeau</h1>
            <p className="text-muted-foreground max-w-2xl mx-auto">
              Entrez votre code pour consulter le solde de votre carte et réserver votre soin.
            </p>
          </div>

          <Card className="p-6 space-y-4">
            <Label htmlFor="gift-code">Code cadeau</Label>
            <div className="flex flex-col gap-3 sm:flex-row">
              <Input
                id="gift-code"
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="ABCD-EFGH-IJKL"
              />
              <Button onClick={handleValidateCode} disabled={isCheckingCode} className="w-full sm:w-auto">
                {isCheckingCode ? "Vérification..." : "Vérifier"}
              </Button>
            </div>
          </Card>

          {giftCard && (
            <Card className="mx-auto max-w-2xl space-y-4 p-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="text-sm text-muted-foreground">{giftCard.status === "cancelled" ? "Carte annulée" : "Solde disponible"}</p>
                  <p className="text-3xl font-bold tabular-nums">{formatEuros(giftCard.status === "cancelled" ? 0 : balance)}</p>
                  <p className="text-sm text-muted-foreground">{giftCard.label || giftCard.service?.name} · {formatGiftCardCode(giftCard.code)}</p>
                </div>
                {balance > 0 && balance < giftCard.amount_cents && <p className="text-sm text-muted-foreground">sur {formatEuros(giftCard.amount_cents)} à l&apos;achat</p>}
              </div>
              {giftCard.movements && giftCard.movements.length > 0 && (
                <details className="group">
                  <summary className="cursor-pointer text-sm font-medium text-primary">Historique des utilisations ({giftCard.movements.length})</summary>
                  <div className="mt-3"><GiftCardMovements movements={giftCard.movements} amountCents={giftCard.amount_cents} /></div>
                </details>
              )}
            </Card>
          )}

          {giftCard && usable && (giftCard.service || valueMode) && (
            <div ref={formRef} className="max-w-2xl mx-auto scroll-mt-28">
              <StepIndicator currentStep={stepIndex} totalSteps={steps.length} stepLabels={stepLabels} />

              <Card className="p-6 md:p-8 animate-in fade-in duration-300 space-y-6">
                <div className="flex items-center gap-2 text-green-700">
                  <CheckCircle2 className="w-5 h-5" />
                  <span className="font-medium">Carte cadeau valide</span>
                </div>

                {bookService && (
                  <div className="rounded-lg bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">{valueMode ? "Soin choisi" : "Prestation associée"}</p>
                    <p className="font-semibold text-lg">{bookService.name}</p>
                    <p className="text-sm text-muted-foreground mt-1">
                      {bookService.duration_minutes} min • {formatEuros(bookService.price_cents)}
                    </p>
                    {valueMode && (
                      <p className="mt-2 text-sm">
                        Payé avec la carte : <strong>{formatEuros(coveredCents)}</strong>
                        {remainingCents > 0 ? <> · reste <strong>{formatEuros(remainingCents)}</strong> à régler au salon (carte bancaire ou autre)</> : null}
                      </p>
                    )}
                  </div>
                )}

                {step === "service" && (
                  <>
                    <div>
                      <h2 className="text-2xl font-semibold mb-2">Choisir un soin</h2>
                      <p className="text-muted-foreground mb-6">Votre solde de {formatEuros(balance)} est déduit du prix. Si le soin coûte plus, le reste se règle au salon.</p>
                      <ServiceCatalog
                        services={(catalogue || []) as any}
                        selectedServiceId={chosenServiceId}
                        onSelectService={(id: string) => { setChosenServiceId(id); setSelectedSalonId(""); setSelectedDate(""); schedule.clear() }}
                        compact
                      />
                    </div>
                    <div className="flex justify-end">
                      <Button onClick={goToNextStep} disabled={!bookService}>Suivant</Button>
                    </div>
                  </>
                )}

                {step === "salon" && (
                  <>
                    <div>
                      <h2 className="text-2xl font-semibold mb-2">Choisir un temple</h2>
                      <p className="text-muted-foreground mb-6">Sélectionnez le salon dans lequel vous souhaitez utiliser votre carte cadeau.</p>
                      <RadioGroup value={selectedSalonId} onValueChange={(value) => {
                        setSelectedSalonId(value)
                        setSelectedDate("")
                      }}>
                        <div className="space-y-3">
                          {compatibleSalons.map((salon) => (
                            <div key={salon.id} className="flex items-start space-x-3 p-4 border rounded-lg hover:bg-muted hover:border-primary cursor-pointer transition-all">
                              <RadioGroupItem value={salon.id} id={salon.id} className="mt-1" />
                              <Label htmlFor={salon.id} className="flex-1 cursor-pointer">
                                <div className="font-semibold">{salon.name}</div>
                                <div className="text-sm text-muted-foreground">{salon.city}</div>
                                {salon.address && <div className="text-xs text-muted-foreground mt-1">{salon.address}</div>}
                              </Label>
                            </div>
                          ))}
                        </div>
                      </RadioGroup>
                    </div>
                    <div className={`flex ${valueMode ? "justify-between" : "justify-end"}`}>
                      {valueMode && <Button variant="outline" onClick={goToPreviousStep}>Retour</Button>}
                      <Button onClick={goToNextStep} disabled={!selectedSalonId}>Suivant</Button>
                    </div>
                  </>
                )}

                {step === "time" && (
                  <>
                    <AppointmentSchedulePicker schedule={schedule} onDateChange={setSelectedDate} disabled={isSubmitting} />
                    <div className="flex justify-between">
                      <Button variant="outline" onClick={goToPreviousStep}>Retour</Button>
                      <Button onClick={goToNextStep} disabled={!schedule.isValid}>Suivant</Button>
                    </div>
                  </>
                )}

                {step === "info" && (
                  <>
                    <div>
                      <h2 className="text-2xl font-semibold mb-2">Vos informations</h2>
                      <p className="text-muted-foreground mb-6">Complétez vos informations pour confirmer le rendez-vous.</p>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="first_name">Prénom *</Label>
                        <Input id="first_name" value={clientForm.first_name} onChange={(e) => setClientForm({ ...clientForm, first_name: e.target.value })} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="last_name">Nom *</Label>
                        <Input id="last_name" value={clientForm.last_name} onChange={(e) => setClientForm({ ...clientForm, last_name: e.target.value })} />
                      </div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="phone">Téléphone *</Label>
                        <Input id="phone" value={clientForm.phone} onChange={(e) => setClientForm({ ...clientForm, phone: e.target.value })} />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="email">Email</Label>
                        <Input id="email" type="email" value={clientForm.email} onChange={(e) => setClientForm({ ...clientForm, email: e.target.value })} />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="notes">Notes</Label>
                      <Textarea id="notes" rows={4} value={clientForm.notes} onChange={(e) => setClientForm({ ...clientForm, notes: e.target.value })} />
                    </div>
                    <div className="rounded-lg bg-muted/50 p-4 text-sm space-y-1">
                      <p><strong>Prestation:</strong> {bookService?.name}</p>
                      <p><strong>Salon:</strong> {selectedSalon?.name || "Aucun"}</p>
                      <p><strong>Praticien{isMultiStaff ? "s" : ""}:</strong> {selectedStaffNames || "Aucun"}</p>
                      <p><strong>Date:</strong> {selectedDate ? new Date(`${selectedDate}T00:00:00`).toLocaleDateString("fr-FR") : "Aucune"}</p>
                      <p><strong>Heure:</strong> {selectedSlot ? formatInTimeZone(selectedSlot.start, "Europe/Paris", "HH:mm") : "Aucune"}</p>
                      <p><strong>Carte cadeau:</strong> {formatGiftCardCode(giftCard.code)} — {formatEuros(coveredCents)} déduits</p>
                      {remainingCents > 0 && <p><strong>Reste à régler au salon:</strong> {formatEuros(remainingCents)}</p>}
                    </div>
                    <div className="flex justify-between">
                      <Button variant="outline" onClick={goToPreviousStep}>Retour</Button>
                      <Button onClick={handleRedeem} disabled={isSubmitting || !clientForm.first_name || !clientForm.last_name || !clientForm.phone}>
                        {isSubmitting ? "Confirmation..." : "Confirmer le rendez-vous"}
                      </Button>
                    </div>
                  </>
                )}
              </Card>
            </div>
          )}
        </div>
      </section>
      </fieldset>
      <Footer />
    </main>
  )
}
