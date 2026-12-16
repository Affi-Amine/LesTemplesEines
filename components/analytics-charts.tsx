"use client"

import { Card } from "@/components/ui/card"
import { BarChart3, PieChart as PieChartIcon, Users } from "lucide-react"
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend, XAxis, YAxis, CartesianGrid, Bar, ComposedChart, Line } from "recharts"
import { getPaymentMethodLabel } from "@/lib/payments"

const euros = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 0 })
export const formatEuros = (cents: number) => euros.format(Math.round(cents / 100))

const VOUCHERS = new Set(["gift_card", "pack", "loyalty"])

function EmptyCard({ title, icon: Icon, message, tall = false }: { title: string; icon: typeof BarChart3; message: string; tall?: boolean }) {
  return (
    <Card className="flex h-full flex-col p-4 sm:p-6">
      <h3 className="mb-4 text-lg font-semibold">{title}</h3>
      <div className={`flex flex-1 items-center justify-center rounded-lg bg-muted/20 ${tall ? "min-h-[220px] sm:min-h-[300px]" : "h-[220px] sm:h-[260px]"}`}>
        <div className="text-center">
          <Icon className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
          <p className="text-muted-foreground">{message}</p>
        </div>
      </div>
    </Card>
  )
}

/** Long service names do not fit in the chart's own legend on a phone: list them below instead. */
function PieLegend({ items }: { items: Array<{ name: string; fill: string }> }) {
  return (
    <ul className="mt-3 grid gap-1.5 text-sm sm:grid-cols-2">
      {items.map((item) => (
        <li key={item.name} className="flex min-w-0 items-start gap-2">
          <span aria-hidden="true" className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.fill }} />
          <span className="min-w-0 break-words">{item.name}</span>
        </li>
      ))}
    </ul>
  )
}

export function RevenueChart({ data }: { data?: Array<{ date: string; revenue_cents: number; bookings: number }> }) {
  const title = "Encaissements et réservations par jour"
  if (!data) return <EmptyCard title={title} icon={BarChart3} message="Chargement..." tall />
  if (!data.length) return <EmptyCard title={title} icon={BarChart3} message="Aucune donnée sur la période" tall />

  const chartData = data.map((day) => ({
    name: new Date(`${day.date}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
    revenue: Math.round(day.revenue_cents / 100),
    bookings: day.bookings,
  }))

  return (
    <Card className="flex h-full flex-col p-4 sm:p-6">
      <h3 className="mb-1 text-lg font-semibold">{title}</h3>
      <p className="mb-4 text-xs text-muted-foreground">Montants réellement encaissés, rattachés au jour du rendez-vous.</p>
      <div className="min-h-[220px] flex-1 sm:min-h-[300px]">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="name" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={16} />
            <YAxis yAxisId="left" tick={{ fontSize: 11 }} width={56} tickFormatter={(v: number) => `${v} €`} />
            <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} width={32} allowDecimals={false} />
            <Tooltip formatter={(value: number, name: string) => (name === "Encaissé" ? [euros.format(value), name] : [value, name])} />
            <Legend />
            <Bar yAxisId="left" dataKey="revenue" name="Encaissé" fill="hsl(160, 60%, 45%)" radius={[3, 3, 0, 0]} />
            <Line yAxisId="right" dataKey="bookings" name="Réservations" stroke="hsl(210, 70%, 55%)" strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </Card>
  )
}

export function ServiceDistributionChart({ data }: { data?: Array<{ service_name: string; booking_count: number; revenue_cents: number }> }) {
  const title = "Répartition des 5 soins les plus réservés"
  if (!data || data.length === 0) return <EmptyCard title={title} icon={PieChartIcon} message="Aucune donnée de soin disponible" />

  const chartData = data.map((service, index) => ({
    name: service.service_name,
    value: service.booking_count,
    fill: `hsl(${160 + index * 40}, 60%, ${45 + index * 7}%)`,
  }))

  return (
    <Card className="p-4 sm:p-6">
      <h3 className="mb-4 text-lg font-semibold">{title}</h3>
      <div className="h-[200px] sm:h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={chartData} cx="50%" cy="50%" labelLine={false} label={({ percent }) => `${(percent * 100).toFixed(0)}%`} outerRadius="80%" dataKey="value">
              {chartData.map((entry, index) => <Cell key={index} fill={entry.fill} />)}
            </Pie>
            <Tooltip formatter={(value: number, name: string) => [`${value} réservations`, name]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <PieLegend items={chartData} />
    </Card>
  )
}

export function PaymentMethodChart({ data }: { data?: Array<{ method: string; count: number; revenue_cents: number }> }) {
  const title = "Moyens de paiement"
  if (!data || data.length === 0) return <EmptyCard title={title} icon={PieChartIcon} message="Aucune donnée de paiement disponible" />

  const chartData = data
    .filter((item) => item.revenue_cents > 0 || item.count > 0)
    .map((item, index) => ({
      name: getPaymentMethodLabel(item.method).replace("Points fidelite", "Fidélité") + (VOUCHERS.has(item.method) ? " (prépayé)" : ""),
      value: Math.max(0, item.revenue_cents) / 100,
      count: item.count,
      fill: `hsl(${200 + index * 37}, 60%, ${45 + (index % 4) * 8}%)`,
    }))

  return (
    <Card className="p-4 sm:p-6">
      <h3 className="mb-1 text-lg font-semibold">{title}</h3>
      <p className="mb-4 text-xs text-muted-foreground">En montant. Cartes cadeaux, forfaits et fidélité ont été payés à l&apos;achat et ne comptent pas dans le chiffre d&apos;affaires.</p>
      <div className="h-[200px] sm:h-[240px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={chartData} cx="50%" cy="50%" labelLine={false} label={({ percent }) => `${(percent * 100).toFixed(0)}%`} outerRadius="80%" dataKey="value">
              {chartData.map((entry, index) => <Cell key={index} fill={entry.fill} />)}
            </Pie>
            <Tooltip formatter={(value: number, name: string, props: any) => [`${euros.format(value)} · ${props.payload.count} paiement${props.payload.count > 1 ? "s" : ""}`, name]} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <PieLegend items={chartData} />
    </Card>
  )
}

export function ClientRetentionChart({ data }: { data?: { total_clients: number; new_clients: number; returning_clients: number } }) {
  const title = "Clients sur la période"
  if (!data) return <EmptyCard title={title} icon={Users} message="Chargement..." />

  const rows = [
    { label: "Nouveaux clients", value: data.new_clients, hint: "Premier rendez-vous sur la période", color: "bg-primary" },
    { label: "Clients fidèles", value: data.returning_clients, hint: "Déjà venus avant la période", color: "bg-emerald-500" },
  ]

  return (
    <Card className="p-4 sm:p-6">
      <div className="mb-4 flex min-w-0 items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold">{title}</h3>
          <p className="mt-1 text-xs text-muted-foreground">Clients distincts ayant au moins un rendez-vous honoré ou à venir sur la période.</p>
        </div>
        <span className="shrink-0 rounded-full bg-primary/10 px-3 py-1 text-sm font-semibold text-primary">
          {data.total_clients.toLocaleString("fr-FR")} client{data.total_clients > 1 ? "s" : ""}
        </span>
      </div>
      <div className="space-y-4">
        {rows.map((row) => {
          const share = data.total_clients ? Math.round((row.value / data.total_clients) * 100) : 0
          return (
            <div key={row.label}>
              <div className="mb-1 flex justify-between gap-3 text-sm">
                <span className="font-medium">{row.label} <span className="font-normal text-muted-foreground">· {row.hint}</span></span>
                <span className="shrink-0 tabular-nums">{row.value.toLocaleString("fr-FR")} ({share} %)</span>
              </div>
              <div className="h-2 w-full rounded-full bg-muted">
                <div className={`h-2 rounded-full ${row.color}`} style={{ width: `${share}%` }} />
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
