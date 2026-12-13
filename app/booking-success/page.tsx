"use client"

import { useEffect, useState, Suspense } from "react"
import { useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Footer } from "@/components/footer"
import { Navbar } from "@/components/navbar"
import { FlowOutcomeHero } from "@/components/flow-outcome-hero"
import { useTranslations } from "@/lib/i18n/use-translations"
import { fetchAPI } from "@/lib/api/client"
import { Calendar, Clock, MapPin, User, Phone, Mail, ArrowLeft, Plus } from "lucide-react"
import type { Client, Salon, Service, Staff } from "@/lib/types/database"
import { salonAddress, salonName } from "@/lib/salons/presentation"
import { servicePrice } from "@/lib/services/catalog"
import { formatInTimeZone } from "date-fns-tz"
import { fr } from "date-fns/locale"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"

type BookingDetails = {
  reference?: string
  salon: Pick<Salon, "name" | "address" | "city">
  service: Pick<Service, "name" | "duration_minutes" | "price_cents">
  staff?: Pick<Staff, "first_name" | "last_name"> | null
  start_time: string
  client: Pick<Client, "first_name" | "last_name" | "phone" | "email">
}

type CheckoutStatus = {
  status: "open" | "completed" | "failed"
  appointment?: BookingDetails & { id: string }
}

function BookingSuccessContent() {
  const searchParams = useSearchParams()
  const { t } = useTranslations()
  const [mounted, setMounted] = useState(false)
  const sessionId = searchParams.get("session_id")
  const checkoutState = searchParams.get("checkout")

  // Stripe sessions use the matching appointment, never a previous booking from this browser.
  const [localBooking, setLocalBooking] = useState<BookingDetails | null>(null)
  const { data: checkoutStatus, isError } = useQuery({
    queryKey: ["booking-checkout-status", sessionId],
    queryFn: () => fetchAPI<CheckoutStatus>(`/stripe/checkout-status?session_id=${sessionId}`),
    enabled: Boolean(sessionId),
    refetchInterval: (query) => query.state.data?.status === "open" ? 3000 : false,
  })

  useEffect(() => {
    setMounted(true)
    if (sessionId || checkoutState) return
    const storedBooking = localStorage.getItem("lastBooking")
    if (storedBooking) {
      try {
        setLocalBooking(JSON.parse(storedBooking))
      } catch (error) {
        console.error("Error parsing booking details:", error)
      }
    }
  }, [sessionId, checkoutState])

  const appointment = checkoutStatus?.appointment
  const bookingDetails = sessionId
    ? appointment && { ...appointment, reference: appointment.id }
    : localBooking

  if (!mounted) return <LoadingFallback />

  const cancelled = checkoutState === "cancel"
  const pending = Boolean(sessionId) && !isError && (!checkoutStatus || checkoutStatus.status === "open")
  const confirmed = Boolean(bookingDetails?.reference) && (sessionId ? checkoutStatus?.status === "completed" : !checkoutState)
  const heroStatus = cancelled ? "error" : pending ? "pending" : confirmed ? "success" : "error"
  const heroTitle = cancelled ? "Paiement annulé"
    : pending ? "Vérification de la réservation"
    : confirmed ? t("booking.success_title")
    : "Réservation à vérifier"
  const heroDescription = cancelled ? "Le paiement a été interrompu. Vous pouvez reprendre la réservation."
    : pending ? "Nous attendons la confirmation de votre rendez-vous. Cette page se mettra à jour automatiquement."
    : confirmed ? t("booking.success_subtitle")
    : "Nous n’avons pas pu vérifier votre réservation. Contactez le salon avant de réserver à nouveau."
  const heroHelper = heroStatus === "success" && bookingDetails?.client?.phone
    ? `Un SMS de confirmation est prévu au ${bookingDetails.client.phone}.`
    : undefined

  return (
    <main className="temples-site">
      <Navbar />
      
      <div className="py-12">
        <div className="max-w-4xl mx-auto px-4">
          <div className="mb-8">
            <FlowOutcomeHero
              status={heroStatus}
              eyebrow="Votre rendez-vous"
              title={heroTitle}
              description={heroDescription}
              helper={heroHelper}
            />
          </div>

          {heroStatus === "success" && <div className="mb-12 grid gap-8 min-[58rem]:grid-cols-2">
            {/* Booking Details */}
            <Card className="p-6 sm:p-8">
              <h2 className="temples-display text-3xl font-semibold flex items-center">
                <Calendar className="w-6 h-6 mr-3 text-primary" />
                {t("booking.appointment_details")}
              </h2>
              
              {bookingDetails ? (
                <div className="space-y-4">
                  {bookingDetails.reference && (
                    <div className="flex flex-wrap items-center justify-between gap-2 py-3 border-b">
                      <span className="font-medium">{t("booking.booking_reference")}</span>
                      <span className="break-all font-mono text-sm text-primary">{bookingDetails.reference}</span>
                    </div>
                  )}
                  
                  {bookingDetails.salon && (
                    <div className="flex items-start py-3 border-b">
                      <MapPin className="w-5 h-5 mr-3 text-muted-foreground mt-0.5" />
                      <div>
                        <div className="font-medium">{salonName(bookingDetails.salon.name)}</div>
                        <div className="text-sm break-words text-muted-foreground">
                          {salonAddress(bookingDetails.salon)}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {bookingDetails.service && (
                    <div className="flex items-start py-3 border-b">
                      <div className="w-5 h-5 mr-3 bg-primary/10 rounded-full flex items-center justify-center mt-0.5">
                        <div className="w-2 h-2 bg-primary rounded-full"></div>
                      </div>
                      <div>
                        <div className="font-medium">{bookingDetails.service.name}</div>
                        <div className="text-sm text-muted-foreground">
                          {bookingDetails.service.duration_minutes} min · {servicePrice(bookingDetails.service.price_cents)}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {bookingDetails.staff && (
                    <div className="flex items-center py-3 border-b">
                      <User className="w-5 h-5 mr-3 text-muted-foreground" />
                      <div>
                        <div className="font-medium">
                          {bookingDetails.staff.first_name} {bookingDetails.staff.last_name}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {bookingDetails.start_time && (
                    <div className="flex items-center py-3 border-b">
                      <Clock className="w-5 h-5 mr-3 text-muted-foreground" />
                      <div>
                        <div className="font-medium">
                          {formatInTimeZone(bookingDetails.start_time, "Europe/Paris", "EEEE d MMMM yyyy", { locale: fr })}
                        </div>
                        <div className="text-sm text-muted-foreground">
                          {formatInTimeZone(bookingDetails.start_time, "Europe/Paris", "HH:mm")}
                        </div>
                      </div>
                    </div>
                  )}
                  
                  {bookingDetails.client && (
                    <>
                      <div className="flex items-center py-3 border-b">
                        <User className="w-5 h-5 mr-3 text-muted-foreground" />
                        <div>
                          <div className="font-medium">
                            {bookingDetails.client.first_name} {bookingDetails.client.last_name}
                          </div>
                        </div>
                      </div>
                      
                      <div className="flex items-center py-3 border-b">
                        <Phone className="w-5 h-5 mr-3 text-muted-foreground" />
                        <div className="font-medium">{bookingDetails.client.phone}</div>
                      </div>
                      
                      {bookingDetails.client.email && (
                        <div className="flex items-center py-3">
                          <Mail className="w-5 h-5 mr-3 text-muted-foreground" />
                          <div className="min-w-0 break-all font-medium">{bookingDetails.client.email}</div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  <p>Détails de la réservation non disponibles</p>
                  <p className="text-sm mt-2">Vérifiez votre SMS de confirmation</p>
                </div>
              )}
            </Card>

            {/* What's Next */}
            <Card className="p-6 sm:p-8">
              <h2 className="temples-display text-3xl font-semibold">
                {t("booking.what_next")}
              </h2>
              
              <div className="space-y-6">
                <div className="flex items-start">
                  <div className="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center mr-4 mt-1">
                    <Clock className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-medium mb-1">{t("booking.arrive_early")}</h3>
                    <p className="text-sm text-muted-foreground">
                      Cela nous permettra de vous accueillir dans les meilleures conditions
                    </p>
                  </div>
                </div>
                
                <div className="flex items-start">
                  <div className="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center mr-4 mt-1">
                    <User className="w-4 h-4 text-primary" />
                  </div>
                  <div>
                    <h3 className="font-medium mb-1">{t("booking.bring_id")}</h3>
                    <p className="text-sm text-muted-foreground">
                      Nécessaire pour votre première visite
                    </p>
                  </div>
                </div>
                
                <div className="flex items-start">
                  <div className="w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center mr-4 mt-1">
                    <div className="w-4 h-4 bg-primary/20 rounded-full flex items-center justify-center">
                      <div className="w-2 h-2 bg-primary rounded-full"></div>
                    </div>
                  </div>
                  <div>
                    <h3 className="font-medium mb-1">{t("booking.comfortable_clothes")}</h3>
                    <p className="text-sm text-muted-foreground">
                      Pour votre confort pendant le massage
                    </p>
                  </div>
                </div>
              </div>
            </Card>
          </div>}

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button asChild variant="outline" size="lg" className="w-full sm:min-w-[200px] sm:w-auto">
              <Link href="/" className="flex items-center">
                <ArrowLeft className="w-5 h-5 mr-2" />
                {t("booking.return_home")}
              </Link>
            </Button>
            
            {heroStatus === "error" && !cancelled ? (
              <Button asChild size="lg"><Link href="/contact">Contacter un salon</Link></Button>
            ) : !pending && (
              <Button asChild size="lg" className="w-full sm:min-w-[200px] sm:w-auto">
                <Link href="/book">
                  <Plus className="size-5" />
                  {cancelled ? "Reprendre la réservation" : t("booking.book_another")}
                </Link>
              </Button>
            )}
          </div>
        </div>
      </div>
      
      <Footer />
    </main>
  )
}

function LoadingFallback() {
  return (
    <main className="temples-site">
      <Navbar />
      <div className="py-12">
        <div className="max-w-4xl mx-auto px-4">
          <FlowOutcomeHero
            status="pending"
            eyebrow="Chargement"
            title="Nous récupérons votre réservation"
            description="Le récapitulatif se prépare. Cette page va se mettre à jour automatiquement."
          />
        </div>
      </div>
      <Footer />
    </main>
  )
}

export default function BookingSuccessPage() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <BookingSuccessContent />
    </Suspense>
  )
}
