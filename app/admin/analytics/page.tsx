"use client"

import { useState } from "react"
import { AdminHeader } from "@/components/admin-header"
import { AnalyticsFilters } from "@/components/analytics-filters"
import { RevenueChart, ServiceDistributionChart, ClientRetentionChart, PaymentMethodChart, formatEuros } from "@/components/analytics-charts"
import { StatCard } from "@/components/stat-card"
import { Card } from "@/components/ui/card"
import { TrendingUp, Users, Euro, Calendar } from "lucide-react"
import { useAnalyticsData, useSalons, useStaff } from "@/lib/hooks/use-analytics-data"
import { format, subDays } from "date-fns"
import { fr } from "date-fns/locale"
import { useRoleProtection } from "@/lib/hooks/use-role-protection"

export default function AnalyticsPage() {
  const isAuthorized = useRoleProtection(["admin"])

  const [filters, setFilters] = useState({
    startDate: format(subDays(new Date(), 29), 'yyyy-MM-dd'),
    endDate: format(new Date(), 'yyyy-MM-dd'),
    startHour: '',
    endHour: '',
    salonId: '',
    staffId: '',
    paymentMethod: ''
  })

  const { data: analyticsData, error: analyticsError } = useAnalyticsData(filters)
  const { data: salons = [] } = useSalons()
  const { data: staff = [] } = useStaff()

  if (!isAuthorized) return null

  const formatNumber = (num: number) => num.toLocaleString("fr-FR")
  const kpis = analyticsData?.kpis
  // "yyyy-MM-dd" read at noon so the label never slips to the previous day.
  const day = (value: string) => format(new Date(`${value}T12:00:00`), "d MMM", { locale: fr })
  const periodLabel = `${day(filters.startDate)} - ${day(filters.endDate)}`

  return (
    <div className="min-h-screen bg-background">
      <AdminHeader title="Analytiques" description="Performance commerciale et insights" />

      <div className="space-y-4 p-3 sm:p-6 md:space-y-6">
        {/* Filters */}
        <AnalyticsFilters
          filters={filters}
          onFiltersChange={setFilters}
          salons={salons}
          staff={staff}
        />

        {analyticsError && (
          <Card className="border-destructive/40 p-4 text-sm text-destructive">{(analyticsError as Error).message}</Card>
        )}

        {/* Key Metrics */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:gap-6 lg:grid-cols-4">
          <StatCard
            title="Chiffre d'affaires encaissé"
            value={kpis ? formatEuros(kpis.total_revenue_cents) : "…"}
            description={kpis?.voucher_cents ? `${periodLabel} · + ${formatEuros(kpis.voucher_cents)} réglés en cartes cadeaux, forfaits ou fidélité` : periodLabel}
            icon={Euro}
          />
          <StatCard
            title="Réservations"
            value={kpis ? formatNumber(kpis.total_appointments) : "…"}
            description={kpis ? `${formatNumber(kpis.total_prestations)} prestations (dont ${formatNumber(kpis.duo_appointments)} duos) · ${formatNumber(kpis.cancelled_appointments)} annulées · ${formatNumber(kpis.no_show_appointments)} absences` : periodLabel}
            icon={Calendar}
          />
          <StatCard
            title="Clients uniques"
            value={kpis ? formatNumber(kpis.total_clients) : "…"}
            description={kpis ? `${formatNumber(kpis.new_clients)} nouveaux · ${formatNumber(kpis.returning_clients)} déjà venus` : periodLabel}
            icon={Users}
          />
          <StatCard
            title="Valeur moyenne d'une réservation"
            value={kpis ? formatEuros(kpis.average_booking_cents) : "…"}
            description="Prix des soins réservés, hors annulations et absences"
            icon={TrendingUp}
          />
        </div>

        {/* Charts */}
        <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
          <RevenueChart data={analyticsData?.daily} />
          <div className="grid gap-4 lg:grid-rows-2 lg:gap-6">
            <ServiceDistributionChart data={analyticsData?.popular_services} />
            <PaymentMethodChart data={analyticsData?.payment_methods} />
          </div>
        </div>

        <ClientRetentionChart data={kpis} />

        {/* Additional Insights */}
        <div className="grid gap-4 md:grid-cols-2 md:gap-6">
          <Card className="p-4 sm:p-6">
            <h3 className="font-semibold text-lg mb-4">Rendez-vous à venir</h3>
            <div className="space-y-3">
              {analyticsData?.upcoming_appointments?.length ? (
                analyticsData.upcoming_appointments.slice(0, 5).map((appointment: any) => (
                  <div key={appointment.id} className="flex min-w-0 items-center justify-between gap-3 border-b pb-3 last:border-0">
                    <div className="min-w-0">
                      <p className="truncate font-medium">
                        {appointment.client?.first_name} {appointment.client?.last_name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(appointment.start_time), 'd MMM, HH:mm', { locale: fr })}
                      </p>
                    </div>
                    <div className="min-w-0 shrink-0 text-right">
                      <p className="font-semibold">{formatEuros(appointment.service?.price_cents || 0)}</p>
                      <p className="max-w-[9rem] truncate text-xs text-muted-foreground">{appointment.service?.name}</p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-muted-foreground text-sm">Aucun rendez-vous à venir</p>
              )}
            </div>
          </Card>

          <Card className="p-4 sm:p-6">
            <h3 className="font-semibold text-lg mb-4">Services populaires</h3>
            <div className="space-y-3">
              {analyticsData?.popular_services?.length ? (
                analyticsData.popular_services.slice(0, 5).map((service, index) => {
                  const maxCount = analyticsData.popular_services[0]?.booking_count || 1
                  const percentage = (service.booking_count / maxCount) * 100
                  return (
                    <div key={service.service_name}>
                      <div className="mb-1 flex min-w-0 justify-between gap-3">
                        <p className="truncate text-sm font-medium">{service.service_name}</p>
                        <p className="shrink-0 text-sm text-muted-foreground">{service.booking_count}</p>
                      </div>
                      <div className="w-full bg-muted rounded-full h-2">
                        <div className="bg-primary h-2 rounded-full" style={{ width: `${percentage}%` }} />
                      </div>
                    </div>
                  )
                })
              ) : (
                <p className="text-muted-foreground text-sm">Aucune donnée de service disponible</p>
              )}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
