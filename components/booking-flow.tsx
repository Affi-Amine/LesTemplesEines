"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Textarea } from "@/components/ui/textarea"
import { StepIndicator } from "@/components/step-indicator"
import { combineServices } from "@/lib/appointments/service-selection"
import { ServiceCatalog } from "@/components/service-catalog"
import { SalonPhoto } from "@/components/salon-photo"
import { salonAddress, salonName, salonPhotos } from "@/lib/salons/presentation"
import { isPublicService, servicePrice } from "@/lib/services/catalog"
import { MANAGEMENT_DAY_BLOCKED, MANAGEMENT_RULE, MANAGEMENT_STRIPE_REFUND } from "@/lib/appointments/management-policy"
import { STRIPE_REFUND_BANK_DELAY } from "@/lib/appointments/refund-status"
import { useSalons } from "@/lib/hooks/use-salons"
import { useServices } from "@/lib/hooks/use-services"
import { useAppointmentSchedule } from "@/lib/hooks/use-appointment-schedule"
import { AppointmentSchedulePicker } from "@/components/calendar/appointment-schedule-picker"
import { ClientDataSchema } from "@/lib/appointments/client-data"
import { useCreateAppointment } from "@/lib/hooks/use-create-appointment"
import { t } from "@/lib/i18n/get-translations"
import { toast } from "sonner"
import { Icon } from "@iconify/react"
import { Plus, X } from "lucide-react"
import { useRouter, useSearchParams } from "next/navigation"
import { formatInTimeZone } from "date-fns-tz"
import type { Locale } from "@/i18n.config"
import { APIError, fetchAPI } from "@/lib/api/client"
import { createClient } from "@/lib/supabase/client"
import type { ClientPack, Staff } from "@/lib/types/database"
import { canUseClientPackStatus } from "@/lib/packs"

type BookingStep = "salon" | "service" | "time" | "info" | "confirm"

interface BookingData {
  salon: string
  service: string
  serviceIds: string[]
  date: string
  time: string
  firstName: string
  lastName: string
  phone: string
  email: string
  notes: string
  paymentOption: "stripe" | "on_site" | "pack"
  clientPackId: string
}

interface BookingFlowProps {
  initialSalon?: string
  locale?: Locale
}

function PaymentOption({ value, title, description, disabled }: {
  value: string
  title: string
  description: string
  disabled?: boolean
}) {
  const id = `payment-${value}`
  return (
    <label htmlFor={id} className="flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border bg-card px-3 py-3 hover:border-primary has-[[aria-checked=true]]:border-primary has-[[aria-checked=true]]:bg-primary/10 has-[:disabled]:cursor-default has-[:disabled]:bg-muted/40 has-[:disabled]:text-muted-foreground sm:p-4">
      <RadioGroupItem value={value} id={id} disabled={disabled} className="mt-1" />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium sm:text-base">{title}</span>
        <span className="mt-1 block text-sm leading-5 text-muted-foreground">{description}</span>
      </span>
    </label>
  )
}

export function BookingFlow({ initialSalon, locale = "fr" }: BookingFlowProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const selectionRef = useRef<HTMLElement | null>(null)
  const [step, setStep] = useState<BookingStep>(initialSalon ? "service" : "salon")
  const previousStep = useRef(step)
  const [data, setData] = useState<BookingData>({
    salon: initialSalon || "",
    service: "",
    serviceIds: [],
    date: "",
    time: "",
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    notes: "",
    paymentOption: "on_site",
    clientPackId: searchParams.get("client_pack_id") || "",
  })
  const [isAddingService, setIsAddingService] = useState(false)
  const submitLock = useRef(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isRedirectingToStripe, setIsRedirectingToStripe] = useState(false)
  const [hasClientSession, setHasClientSession] = useState(false)
  const todayInParis = useMemo(() => formatInTimeZone(new Date(), "Europe/Paris", "yyyy-MM-dd"), [])

  const updateData = (updates: Partial<BookingData>) => {
    setData((current) => ({ ...current, ...updates }))
  }

  const handleSalonChange = (salonId: string) => {
    setIsAddingService(false)
    setData((current) => ({
      ...current,
      salon: salonId,
      service: "",
      serviceIds: [],
      date: "",
      time: "",
    }))
  }

  const handleServiceChange = (serviceId: string) => {
    const ids = data.serviceIds.includes(serviceId) ? data.serviceIds.filter(id => id !== serviceId) : [...data.serviceIds, serviceId]
    try {
      if (ids.length) combineServices(ids.map(id => services!.find(service => service.id === id)!))
    } catch (error) { toast.error(error instanceof Error ? error.message : "Sélection invalide"); return }
    setIsAddingService(false)
    setData(current => ({ ...current, service: ids[0] || "", serviceIds: ids, time: "",
      paymentOption: ids.length > 1 && current.paymentOption === "pack" ? "on_site" : current.paymentOption,
      clientPackId: ids.length > 1 ? "" : current.clientPackId }))
  }

  const handleDateChange = (date: string) => {
    setData((current) => ({
      ...current,
      // Keep incomplete/past dates out of availability requests without resetting native date segments.
      date: date && date >= todayInParis ? date : "",
      time: "",
    }))
  }

  // Fetch data using hooks
  const { data: salons, isLoading: salonsLoading } = useSalons()
  const currentSalon = salons?.find(salon => salon.id === data.salon || salon.slug === data.salon)
  const { data: salonServices, isLoading: servicesLoading, refetch: reloadServices } = useServices(currentSalon?.id)
  const services = useMemo(() => salonServices?.filter(isPublicService), [salonServices])
  const createAppointment = useCreateAppointment()

  useEffect(() => {
    createClient().auth.getUser().then(({ data: authData }) => {
      if (authData.user?.email) {
        setHasClientSession(true)
        setData((current) => ({
          ...current,
          email: current.email || authData.user?.email || "",
        }))
      }
    })
  }, [])

  const { data: clientPacks } = useQuery({
    queryKey: ["booking-client-packs"],
    queryFn: () => fetchAPI<ClientPack[]>("/client-packs/me"),
    enabled: hasClientSession,
  })

  // Find current selections
  const currentService = useMemo(() => {
    const selected = data.serviceIds.map(id => services?.find(service => service.id === id))
    if (!selected.length || selected.some(service => !service)) return undefined
    try { return combineServices(selected.filter((service): service is NonNullable<typeof service> => Boolean(service))) }
    catch { return undefined }
  }, [services, data.serviceIds])
  const selectedServices = data.serviceIds.map(id => services?.find(service => service.id === id)).filter((service): service is NonNullable<typeof service> => Boolean(service))
  const additionalServices = (services || []).filter(service => {
    if (data.serviceIds.includes(service.id)) return false
    try { combineServices([...selectedServices, service]); return true } catch { return false }
  })
  const schedule = useAppointmentSchedule({
    salonId: currentSalon?.id || "", serviceId: currentService?.id || "", serviceIds: data.serviceIds, date: data.date,
    requiredStaff: currentService?.required_staff_count || 1,
    durationMinutes: currentService?.duration_minutes || 0,
  }, Boolean(currentSalon && currentService))
  const salonEmployees = schedule.staff
  const currentEmployee = salonEmployees.find(member => member.id === schedule.staffIds[0])
  const selectedEmployees = salonEmployees.filter(member => schedule.staffIds.includes(member.id))
  const slotStart = schedule.slot?.start
  useEffect(() => {
    const time = slotStart ? formatInTimeZone(slotStart, "Europe/Paris", "HH:mm") : ""
    setData(current => current.time === time ? current : { ...current, time })
  }, [slotStart])
  const defaultClientProfile = useMemo(
    () => clientPacks?.find((clientPack) => clientPack.client)?.client || null,
    [clientPacks]
  )
  const selectedClientPack = (clientPacks || []).find((clientPack) => clientPack.id === data.clientPackId)
  const selectedPackAllowedServiceIds = useMemo(
    () => new Set(selectedClientPack?.pack?.allowed_services || []),
    [selectedClientPack?.pack?.allowed_services]
  )
  const servicesWithPackInfo = useMemo(() => {
    const serviceList = services || []

    if (!selectedClientPack) {
      return serviceList
    }

    return [...serviceList].sort((a, b) => {
      const aIncluded = selectedPackAllowedServiceIds.has(a.id)
      const bIncluded = selectedPackAllowedServiceIds.has(b.id)

      if (aIncluded === bIncluded) return 0
      return aIncluded ? -1 : 1
    })
  }, [selectedClientPack, selectedPackAllowedServiceIds, services])
  const eligiblePacks = (clientPacks || []).filter((clientPack) =>
    data.serviceIds.length === 1 && clientPack.remaining_sessions > 0 &&
    canUseClientPackStatus(clientPack.payment_status) &&
    clientPack.pack?.allowed_services?.includes(data.service)
  )

  useEffect(() => {
    if (!defaultClientProfile) {
      return
    }

    setData((current) => ({
      ...current,
      firstName: current.firstName || defaultClientProfile.first_name || "",
      lastName: current.lastName || defaultClientProfile.last_name || "",
      phone: current.phone || defaultClientProfile.phone || "",
      email: current.email || defaultClientProfile.email || "",
    }))
  }, [defaultClientProfile])

  useEffect(() => {
    if (!data.clientPackId || !selectedClientPack) {
      return
    }

    if (!data.service) {
      return
    }

    const isEligibleForSelectedService =
      data.serviceIds.length === 1 && selectedClientPack.remaining_sessions > 0 &&
      canUseClientPackStatus(selectedClientPack.payment_status) &&
      selectedClientPack.pack?.allowed_services?.includes(data.service)

    if (!isEligibleForSelectedService) {
      setData((current) => ({
        ...current,
        clientPackId: "",
        paymentOption: current.paymentOption === "pack" ? "on_site" : current.paymentOption,
      }))
    }
  }, [data.clientPackId, data.service, data.serviceIds.length, selectedClientPack])

  useEffect(() => {
    if (!data.clientPackId || !selectedClientPack || !data.service) {
      return
    }

    const isEligibleForSelectedService =
      data.serviceIds.length === 1 && selectedClientPack.remaining_sessions > 0 &&
      canUseClientPackStatus(selectedClientPack.payment_status) &&
      selectedClientPack.pack?.allowed_services?.includes(data.service)

    if (isEligibleForSelectedService && data.paymentOption !== "pack") {
      setData((current) => ({
        ...current,
        paymentOption: "pack",
      }))
    }
  }, [data.clientPackId, data.paymentOption, data.service, data.serviceIds.length, selectedClientPack])

  useEffect(() => {
    if (!containerRef.current || previousStep.current === step) return
    previousStep.current = step

    const top = window.scrollY + containerRef.current.getBoundingClientRect().top - 96
    window.scrollTo({ top: Math.max(top, 0), behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })
  }, [step])

  useEffect(() => {
    // Choosing a service collapses the catalogue, sometimes leaving the viewport at the footer.
    const selection = selectionRef.current
    if (!selection || !data.serviceIds.length) return
    selection.focus({ preventScroll: true })
    const { top, bottom } = selection.getBoundingClientRect()
    if (top < 96 || bottom + 96 > window.innerHeight) {
      selection.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      })
    }
  }, [data.serviceIds])

  const handleNext = () => {
    if (step === "time" && !schedule.isValid) return
    const steps: BookingStep[] = ["salon", "service", "time", "info", "confirm"]
    const currentIndex = steps.indexOf(step)
    if (currentIndex < steps.length - 1) {
      setStep(steps[currentIndex + 1])
    }
  }

  const handlePrev = () => {
    const steps: BookingStep[] = ["salon", "service", "time", "info", "confirm"]
    const currentIndex = steps.indexOf(step)
    if (currentIndex > 0) {
      setStep(steps[currentIndex - 1])
    }
  }

  const handleConfirm = async () => {
    if (submitLock.current || !currentSalon || !currentService) return
    if (!schedule.isValid) { setStep("time"); return }
    const contact = ClientDataSchema.safeParse({ first_name: data.firstName, last_name: data.lastName, phone: data.phone, email: data.email || undefined })
    if (!contact.success) { toast.error(contact.error.issues[0].message); setStep("info"); return }
    submitLock.current = true
    setIsSubmitting(true)
    let mutationStarted = false
    try {
      const selection = await schedule.refreshSelection()
      if (!selection) { setStep("time"); return }
      const startTime = selection.slot.start
      const assignedStaffIds = selection.staffIds
      const primaryStaffId = assignedStaffIds[0]

      if (data.paymentOption === "pack" && !data.clientPackId) {
        toast.error("Sélectionnez un forfait valide pour cette prestation.")
        return
      }

      const assignedStaff = salonEmployees.find((employee) => employee.id === primaryStaffId) || currentEmployee

      const bookingDetails = {
        salon: currentSalon,
        service: currentService,
        staff: assignedStaff,
        start_time: startTime,
        client: {
          first_name: data.firstName,
          last_name: data.lastName,
          phone: data.phone,
          email: data.email,
        },
        notes: data.notes,
        payment_option: data.paymentOption,
      }

      if (data.paymentOption === "stripe") {
        setIsRedirectingToStripe(true)
        localStorage.setItem("lastBooking", JSON.stringify(bookingDetails))

        try {
          const response = await fetchAPI<{ url: string }>("/stripe/checkout/appointment", {
            method: "POST",
            body: JSON.stringify({
              salon_id: currentSalon.id,
              staff_id: primaryStaffId,
              staff_ids: assignedStaffIds,
              client_requested_staff_ids: selection.requestedStaffIds,
              booking_source: "client",
              service_id: currentService.id,
              service_ids: data.serviceIds,
              expected_price_cents: currentService.price_cents,
              start_time: startTime,
              client_data: {
                first_name: data.firstName,
                last_name: data.lastName,
                phone: data.phone,
                email: data.email || undefined,
              },
              notes: data.notes || undefined,
              payment_method: "stripe",
              payment_status: "pending",
            }),
          })

          window.location.href = response.url
          return
        } catch (error) {
          if (error instanceof Error && error.message.includes("tarif")) { await reloadServices(); setStep("service") }
          if (error instanceof APIError && error.status === 409) { schedule.clear("Ce créneau vient d’être pris. Vos coordonnées sont conservées."); setStep("time") }
          setIsRedirectingToStripe(false)
          toast.error("Erreur lors du paiement", {
            description: error instanceof Error && error.message ? error.message : "Impossible de lancer le paiement Stripe.",
            icon: <Icon icon="solar:danger-bold" className="w-5 h-5 text-red-500" />,
          })
          return
        }
      }

      mutationStarted = true
      await createAppointment.mutateAsync(
        {
          salon_id: currentSalon.id,
          staff_id: primaryStaffId,
          staff_ids: assignedStaffIds,
          client_requested_staff_ids: selection.requestedStaffIds,
          service_id: currentService.id,
          service_ids: data.serviceIds,
          expected_price_cents: currentService.price_cents,
          start_time: startTime,
          client_data: {
            first_name: data.firstName,
            last_name: data.lastName,
            phone: data.phone,
            email: data.email || undefined,
          },
          notes: data.notes || undefined,
          payment_method: data.paymentOption === "pack" ? "pack" : "on_site",
          payment_status: data.paymentOption === "pack" ? "paid" : "unpaid",
          amount_paid_cents: data.paymentOption === "pack" ? currentService.price_cents : 0,
          client_pack_id: data.paymentOption === "pack" ? data.clientPackId : undefined,
          booking_source: "client",
        },
        {
          onSuccess: (appointment) => {
            // Store booking details for success page
            const confirmedBookingDetails = {
              reference: appointment.id,
              ...bookingDetails,
            }
            localStorage.setItem("lastBooking", JSON.stringify(confirmedBookingDetails))

            toast.success(t(locale, "booking.booking_confirmed"), {
              description: "Votre rendez-vous est enregistré.",
              icon: <Icon icon="solar:check-circle-bold" className="w-5 h-5 text-green-500" />,
              duration: 5000,
            })

            router.push("/booking-success")
          },
        }
      )
    } catch (error) {
      if (error instanceof Error && error.message.includes("tarif")) { await reloadServices(); setStep("service") }
      if (error instanceof APIError && error.status === 409) { schedule.clear("Ce créneau vient d’être pris. Vos coordonnées sont conservées."); setStep("time") }
      if (!mutationStarted) toast.error(error instanceof Error && error.message ? error.message : "Impossible de confirmer le rendez-vous. Réessayez.")
    } finally { submitLock.current = false; setIsSubmitting(false) }
  }

  const stepLabels = [
    t(locale, "booking.step1_title"),
    t(locale, "booking.step2_title"),
    t(locale, "booking.step3_title"),
    t(locale, "booking.step4_title"),
    t(locale, "booking.step5_title"),
  ]
  const stepIndex = ["salon", "service", "time", "info", "confirm"].indexOf(step) + 1

  const renderStaffName = (employee: Pick<Staff, "first_name" | "last_name" | "gender">) => {
    const genderIcon =
      employee.gender === "female" ? "mdi:gender-female" : employee.gender === "male" ? "mdi:gender-male" : null

    return (
      <span className="inline-flex items-center gap-2">
        {genderIcon && <Icon icon={genderIcon} className="h-4 w-4 text-primary" aria-hidden="true" />}
        <span>
          {employee.first_name} {employee.last_name}
        </span>
      </span>
    )
  }

  const flowCardClass = "booking-panel gap-3 border-0 bg-transparent px-0 py-0 shadow-none sm:gap-4 sm:border sm:bg-card sm:p-7"
  const flowTitleClass = "temples-display text-3xl font-semibold leading-tight sm:text-4xl"
  const flowSubtitleClass = "mb-1 text-sm leading-6 text-muted-foreground"
  const flowActionsClass = "mt-4 flex flex-col-reverse gap-2.5 sm:mt-8 sm:flex-row sm:justify-between"

  return (
    <div ref={containerRef} className="mx-auto w-full scroll-mt-28">
      <fieldset disabled={isSubmitting || isRedirectingToStripe} className="min-w-0">
      <StepIndicator currentStep={stepIndex} totalSteps={5} stepLabels={stepLabels} />
      {step !== "salon" && currentSalon && (
        <p className="mb-5 text-center text-base font-medium text-primary">
          {salonName(currentSalon.name)} · {currentSalon.city.trim()}
        </p>
      )}

      {/* Step 1: Select Salon */}
      {step === "salon" && (
        <Card className={flowCardClass}>
          <h2 className={flowTitleClass}>{t(locale, "booking.step1_title")}</h2>
          <p className={flowSubtitleClass}>{t(locale, "booking.step1_subtitle")}</p>

          {salonsLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="p-4 border rounded-lg animate-pulse">
                  <div className="h-4 bg-muted rounded w-1/3 mb-2" />
                  <div className="h-3 bg-muted rounded w-2/3" />
                </div>
              ))}
            </div>
          ) : (
            <RadioGroup value={data.salon} onValueChange={handleSalonChange} aria-label="Choisir un temple">
              <div className="grid gap-3 sm:grid-cols-2">
                {salons?.map((salon) => (
                  <label
                    key={salon.id}
                    htmlFor={salon.id}
                    className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border bg-card p-3 hover:border-primary/60 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10"
                  >
                    <span className="relative size-16 shrink-0 overflow-hidden rounded-md">
                      <SalonPhoto src={salonPhotos(salon)[0]} alt="" sizes="64px" />
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block text-base font-semibold">{salonName(salon.name)}</span>
                      <span className="mt-0.5 block text-sm leading-5 text-muted-foreground">{salonAddress(salon)}</span>
                      {salon.phone && <span className="mt-1 block text-xs text-primary">{salon.phone}</span>}
                    </span>
                    <RadioGroupItem value={salon.id} id={salon.id} />
                  </label>
                ))}
              </div>
            </RadioGroup>
          )}

          <div className="mt-4 flex flex-col-reverse gap-2.5 sm:mt-8 sm:flex-row sm:justify-end">
            <Button onClick={handleNext} disabled={!data.salon || salonsLoading} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.next")}
            </Button>
          </div>
        </Card>
      )}

      {/* Step 2: Select Service */}
      {step === "service" && (
        <Card className={flowCardClass}>
          <h2 className={flowTitleClass}>{t(locale, "booking.step2_title")}</h2>
          <p className={flowSubtitleClass}>{t(locale, "booking.step2_subtitle")}</p>

          {selectedClientPack ? (
            <div className="mb-4 rounded-xl border border-primary/15 bg-primary/8 p-3.5 sm:mb-6 sm:rounded-2xl sm:p-5">
              <p className="text-sm font-semibold text-primary">Forfait sélectionné</p>
              <p className="mt-1 font-medium">{selectedClientPack.pack?.name}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                Les prestations incluses apparaissent en premier avec le badge <span className="font-medium text-foreground">Inclus dans votre forfait</span>.
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                Si vous choisissez une prestation marquée <span className="font-medium text-foreground">Hors forfait</span>, vous devrez payer autrement.
              </p>
            </div>
          ) : null}

          {currentService && <section ref={selectionRef} tabIndex={-1} aria-label="Prestations choisies"
            className="mb-4 scroll-mt-28 space-y-4 rounded-xl border border-primary/30 bg-primary/8 p-4 focus-visible:outline-primary">
            <h3 className="font-semibold">Votre rendez-vous</h3>
            <ol className="space-y-3">
              {selectedServices.map((service, index) => <li key={service.id} className="flex min-w-0 items-start gap-3">
                <span className="mt-1 text-xs text-muted-foreground">{index + 1}.</span>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium">{service.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{service.duration_minutes} min · {servicePrice(service.price_cents)}</p>
                </div>
                <Button type="button" variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label={`Retirer ${service.name}`} onClick={() => handleServiceChange(service.id)}><X className="h-4 w-4" /></Button>
              </li>)}
            </ol>
            <div role="status" aria-live="polite" className="border-t border-primary/20 pt-3">
              <p className="text-sm text-muted-foreground">Durée et prix total</p>
              <p className="mt-1 font-semibold text-primary">{currentService.duration_minutes} min · {servicePrice(currentService.price_cents)}</p>
            </div>
            <p className="text-xs leading-5 text-muted-foreground">Les soins se suivent, avec la même équipe. Les créneaux proposés couvrent toute la durée du rendez-vous.{data.serviceIds.length > 1 ? " Règlement en ligne ou sur place." : ""}</p>
            {!isAddingService && additionalServices.length > 0 && <Button type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" aria-expanded={false} aria-controls="additional-service-catalog" onClick={() => setIsAddingService(true)} disabled={servicesLoading}>
              <Plus className="h-4 w-4 shrink-0" />Ajouter une prestation à la suite
            </Button>}
            {isAddingService && <Button type="button" variant="outline" className="min-h-11 w-full" aria-expanded={true} aria-controls="additional-service-catalog" onClick={() => setIsAddingService(false)}>Garder ma sélection</Button>}
          </section>}

          {(!currentService || isAddingService) && <div id="additional-service-catalog" className="space-y-3">
            {currentService && <div>
              <h3 className="font-semibold">Ajouter un soin à la suite</h3>
              <p className="mt-1 text-sm text-muted-foreground">Choisissez une prestation compatible. Elle sera ajoutée après les soins déjà sélectionnés.</p>
            </div>}
            {salonsLoading || servicesLoading ? (
              <div role="status" className="space-y-3" aria-label="Chargement des prestations">
                {[1, 2, 3].map(i => <div key={i} className="h-20 animate-pulse rounded-lg border bg-muted/30" />)}
              </div>
            ) : <ServiceCatalog
              services={currentService ? additionalServices : servicesWithPackInfo}
              selectedServiceIds={[]}
              onSelectService={handleServiceChange}
              compact
              getBadge={(service) => {
                if (!selectedClientPack) return null
                return selectedPackAllowedServiceIds.has(service.id) ? "Inclus dans votre forfait" : "Hors forfait"
              }}
            />}
          </div>}
          <div className={flowActionsClass}>
            <Button variant="outline" onClick={handlePrev} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.back")}
            </Button>
            <Button onClick={handleNext} disabled={!currentService || servicesLoading} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.next")}
            </Button>
          </div>
        </Card>
      )}

      {/* Step 3: Select Time */}
      {step === "time" && (
        <Card className={flowCardClass}>
          <h2 className={flowTitleClass}>{t(locale, "booking.step3_title")}</h2>
          <p className={flowSubtitleClass}>{t(locale, "booking.step3_subtitle")}</p>
          <AppointmentSchedulePicker schedule={schedule} onDateChange={handleDateChange} disabled={isSubmitting} />
          <div className={flowActionsClass}>
            <Button variant="outline" onClick={handlePrev} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.back")}
            </Button>
            <Button onClick={handleNext} disabled={!schedule.isValid} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.next")}
            </Button>
          </div>
        </Card>
      )}

      {/* Step 4: Enter Info */}
      {step === "info" && (
        <Card className={flowCardClass}>
          <h2 className={flowTitleClass}>{t(locale, "booking.step4_title")}</h2>
          <p className={flowSubtitleClass}>{t(locale, "booking.step4_subtitle")}</p>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="firstName" className="font-semibold">
                  {t(locale, "booking.first_name")} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="firstName"
                  value={data.firstName}
                  onChange={(e) => updateData({ firstName: e.target.value })}
                  className="mt-2"
                  placeholder="Jean"
                />
              </div>
              <div>
                <Label htmlFor="lastName" className="font-semibold">
                  {t(locale, "booking.last_name")} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="lastName"
                  value={data.lastName}
                  onChange={(e) => updateData({ lastName: e.target.value })}
                  className="mt-2"
                  placeholder="Dupont"
                />
              </div>
            </div>
            <div>
              <Label htmlFor="phone" className="font-semibold">
                {t(locale, "booking.phone")} <span className="text-destructive">*</span>
              </Label>
              <p className="text-xs text-muted-foreground mb-2">{t(locale, "booking.confirmation_sent")}</p>
              <Input
                id="phone"
                type="tel"
                value={data.phone}
                onChange={(e) => updateData({ phone: e.target.value })}
                placeholder="+33 6 12 34 56 78"
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor="email" className="font-semibold">
                {t(locale, "booking.email")} <span className="text-xs text-muted-foreground">(optionnel)</span>
              </Label>
              <Input
                id="email"
                type="email"
                value={data.email}
                onChange={(e) => updateData({ email: e.target.value })}
                className="mt-2"
                placeholder="john@example.com"
              />
            </div>
            <div>
              <Label htmlFor="notes" className="font-semibold">
                {t(locale, "booking.notes")} <span className="text-xs text-muted-foreground">(optionnel)</span>
              </Label>
              <Textarea
                id="notes"
                value={data.notes}
                onChange={(e) => updateData({ notes: e.target.value })}
                placeholder="Ex: allergies, préférences, niveau de pression..."
                className="mt-2"
                rows={3}
              />
            </div>
            <div>
              <p id="payment-title" className="font-semibold">Paiement</p>
              <RadioGroup
                aria-labelledby="payment-title"
                value={data.paymentOption}
                onValueChange={(value: BookingData["paymentOption"]) => updateData({
                  paymentOption: value,
                  clientPackId: value === "pack" ? data.clientPackId : "",
                })}
                className="mt-3"
              >
                <PaymentOption value="stripe" title="Payer maintenant" description="Paiement en ligne sécurisé avec Stripe." />
                <PaymentOption value="on_site" title="Payer sur place" description="Réglez votre soin au salon le jour du rendez-vous." />
                <PaymentOption value="pack" title="Utiliser un forfait" disabled={!eligiblePacks.length}
                  description={eligiblePacks.length
                    ? `${eligiblePacks.length} forfait${eligiblePacks.length > 1 ? "s compatibles" : " compatible"}`
                    : "Aucun forfait disponible pour ce soin."} />
              </RadioGroup>
              {data.paymentOption === "pack" && eligiblePacks.length > 0 && (
                <RadioGroup aria-label="Forfait à utiliser" className="mt-3 sm:pl-3"
                  value={data.clientPackId} onValueChange={clientPackId => updateData({ clientPackId })}>
                  {eligiblePacks.map(clientPack => (
                    <PaymentOption key={clientPack.id} value={clientPack.id} title={clientPack.pack?.name || "Forfait"}
                      description={`${clientPack.remaining_sessions} séance${clientPack.remaining_sessions > 1 ? "s restantes" : " restante"} sur ${clientPack.total_sessions}`} />
                  ))}
                </RadioGroup>
              )}
            </div>
          </div>
          <div className={flowActionsClass}>
            <Button variant="outline" onClick={handlePrev} size="lg" className="cursor-pointer w-full sm:w-auto">
              {t(locale, "common.back")}
            </Button>
            <Button
              onClick={handleNext}
              disabled={!data.firstName || !data.lastName || !data.phone || (data.paymentOption === "pack" && !data.clientPackId)}
              size="lg"
              className="cursor-pointer w-full sm:w-auto"
            >
              {t(locale, "common.next")}
            </Button>
          </div>
        </Card>
      )}

      {/* Step 5: Confirmation */}
      {step === "confirm" && (
        <Card className={flowCardClass}>
          <h2 className={flowTitleClass}>{t(locale, "booking.step5_title")}</h2>
          <p className={flowSubtitleClass}>{t(locale, "booking.step5_subtitle")}</p>

          {/* Booking Summary */}
          <div className="mb-4 space-y-3 rounded-xl border border-border/70 bg-card/55 p-3 sm:mb-6 sm:space-y-4 sm:rounded-2xl sm:p-6">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 sm:gap-4">
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">Salon</p>
                <p className="text-sm font-semibold sm:text-lg">{currentSalon && salonName(currentSalon.name)}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">Soins</p>
                <p className="text-sm font-semibold sm:text-lg">{currentService?.name}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">{t(locale, "booking.duration")}</p>
                <p className="text-sm font-semibold sm:text-lg">
                  {currentService?.duration_minutes} min
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">Équipe</p>
                {selectedEmployees.length > 0 ? (
                  <div className="space-y-2">
                    {selectedEmployees.map((employee) => (
                      <p key={employee.id} className="text-sm font-semibold break-words sm:text-lg">
                        {renderStaffName(employee)}
                      </p>
                    ))}
                  </div>
                ) : currentEmployee ? (
                  <p className="text-sm font-semibold break-words sm:text-lg">{renderStaffName(currentEmployee)}</p>
                ) : (
                  <p className="text-sm font-semibold break-words sm:text-lg">Attribution automatique</p>
                )}
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">Date et heure</p>
                <p className="text-sm font-semibold sm:text-lg">
                  {new Date(data.date).toLocaleDateString("fr-FR")} à {data.time}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">{t(locale, "booking.step4_title")}</p>
                <p className="text-sm font-semibold sm:text-lg">
                  {data.firstName} {data.lastName}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground sm:text-sm">Paiement</p>
                <p className="text-sm font-semibold sm:text-lg">
                  {data.paymentOption === "stripe" ? "En ligne avec Stripe" : data.paymentOption === "pack" ? "Forfait" : "Sur place"}
                </p>
              </div>
            </div>

            {/* Price */}
            <div className="flex flex-col gap-2 border-t pt-4 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-sm font-semibold sm:text-lg">{t(locale, "booking.price")}</span>
              <span className="text-xl font-bold text-primary sm:text-2xl">{servicePrice(currentService?.price_cents ?? 0)}</span>
            </div>
          </div>

          <div className="mb-3 space-y-2 break-words rounded-xl bg-muted/60 p-4 text-sm leading-6">
            <p className="font-medium">Coordonnées de confirmation</p>
            <p>{data.phone}{data.email && <><br />{data.email}</>}</p>
            <p className="border-t pt-3">{data.date === todayInParis ? MANAGEMENT_DAY_BLOCKED : MANAGEMENT_RULE}</p>
            {data.paymentOption === "stripe" && data.date !== todayInParis && <>
              <p>{MANAGEMENT_STRIPE_REFUND}</p>
              <p className="text-muted-foreground">{STRIPE_REFUND_BANK_DELAY}</p>
            </>}
          </div>

          <div className="flex flex-col-reverse sm:flex-row justify-between gap-3">
            <Button variant="outline" onClick={handlePrev} size="lg" className="cursor-pointer w-full sm:w-auto" disabled={isSubmitting || createAppointment.isPending}>
              {t(locale, "common.back")}
            </Button>
            <Button
              onClick={handleConfirm}
              className="bg-primary hover:bg-primary/90 cursor-pointer w-full sm:w-auto"
              size="lg"
              disabled={isSubmitting || createAppointment.isPending || isRedirectingToStripe}
            >
              {isSubmitting || createAppointment.isPending || isRedirectingToStripe ? (
                <>
                  <Icon icon="svg-spinners:ring-resize" className="w-5 h-5 mr-2" />
                  {isRedirectingToStripe ? "Redirection..." : t(locale, "common.loading")}
                </>
              ) : (
                data.paymentOption === "stripe"
                  ? "Payer avec Stripe"
                  : data.paymentOption === "pack"
                    ? "Réserver avec mon forfait"
                    : t(locale, "booking.confirm_booking")
              )}
            </Button>
          </div>
        </Card>
      )}
      </fieldset>
    </div>
  )
}
