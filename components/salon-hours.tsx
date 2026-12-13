"use client"

import { useEffect, useState } from "react"
import { ChevronDown, Clock3 } from "lucide-react"
import { formatInTimeZone } from "date-fns-tz"
import { getOpeningHoursForDate, SCHEDULE_TIMEZONE, type SalonOpeningHours } from "@/lib/calendar/scheduling"

const days = [
  ["monday", "Lundi"], ["tuesday", "Mardi"], ["wednesday", "Mercredi"],
  ["thursday", "Jeudi"], ["friday", "Vendredi"], ["saturday", "Samedi"], ["sunday", "Dimanche"],
]

type HoursProps = { hours?: SalonOpeningHours | null }

export function TodayHours({ hours }: HoursProps) {
  const [now, setNow] = useState<Date>()

  useEffect(() => {
    setNow(new Date())
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!hours || !Object.keys(hours).length) return <span>Horaires sur demande</span>
  if (!now) return <span aria-hidden="true">&nbsp;</span>
  const today = getOpeningHoursForDate(hours, now)
  if (!today) return <span>Fermé aujourd’hui</span>

  const time = formatInTimeZone(now, SCHEDULE_TIMEZONE, "HH:mm")
  const open = time >= today.open && time < today.close
  return (
    <span className="inline-flex items-center gap-2">
      <span className={`size-1.5 rounded-full ${open ? "bg-[#517858]" : "bg-muted-foreground"}`} />
      {open ? `Ouvert jusqu’à ${today.close}` : time < today.open ? `Ouverture à ${today.open}` : "Fermé pour aujourd’hui"}
    </span>
  )
}

export function SalonHours({ hours }: HoursProps) {
  if (!hours || !Object.keys(hours).length) return null

  return (
    <details className="group border-b">
      <summary className="flex min-h-14 list-none items-center gap-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <Clock3 size={18} className="shrink-0 text-primary" aria-hidden="true" />
        Horaires de la semaine
        <ChevronDown size={18} className="ml-auto transition-transform group-open:rotate-180" aria-hidden="true" />
      </summary>
      <dl className="grid gap-2 pb-5 pl-8 text-sm">
        {days.map(([day, label]) => (
          <div key={day} className="flex justify-between gap-4">
            <dt>{label}</dt>
            <dd className="tabular-nums text-muted-foreground">{hours[day] ? `${hours[day].open} – ${hours[day].close}` : "Fermé"}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}
