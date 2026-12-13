import Link from "next/link"
import { ArrowLeft, ArrowUpRight, Mail, MapPin, Phone } from "lucide-react"
import { SalonCarousel } from "@/components/salon-carousel"
import { SalonHours, TodayHours } from "@/components/salon-hours"
import { mapLink, salonAddress, salonName, salonPhotos } from "@/lib/salons/presentation"
import type { Salon } from "@/lib/api/server"

export function SalonHeader({ salon }: { salon: Salon }) {
  const name = salonName(salon.name)
  const infoLine = "flex min-h-14 items-center gap-3 border-b py-3 text-sm underline-offset-4 hover:underline sm:text-base"
  return (
    <section className="salon-intro site-width pb-12 pt-3 sm:pb-20 sm:pt-6">
      <Link href="/nos-temples" className="site-link mb-4 text-sm sm:mb-6">
        <ArrowLeft size={17} aria-hidden="true" /> Tous les temples
      </Link>
      <div className="grid items-center gap-6 min-[960px]:grid-cols-[1.45fr_1fr] min-[960px]:gap-x-[5vw] min-[960px]:gap-y-4">
        <div className="min-w-0 min-[960px]:col-start-2 min-[960px]:row-start-1 min-[960px]:self-end">
          <p className="site-kicker">{salon.city.trim()}</p>
          <h1 className="site-heading my-3">{name}</h1>
          <div className="text-sm"><TodayHours hours={salon.opening_hours} /></div>
        </div>
        <div className="min-w-0 min-[960px]:col-start-1 min-[960px]:row-span-2 min-[960px]:row-start-1">
          <SalonCarousel images={salonPhotos(salon)} alt={name} />
        </div>
        <div className="min-w-0 min-[960px]:self-start">
          <div className="border-t">
            <a className={infoLine} href={mapLink(salon)} target="_blank" rel="noreferrer">
              <MapPin className="shrink-0 text-primary" size={18} aria-hidden="true" />
              {salonAddress(salon)}
              <ArrowUpRight size={16} className="ml-auto shrink-0" aria-hidden="true" />
            </a>
            {salon.phone && <a className={infoLine} href={`tel:${salon.phone.replace(/\s/g, "")}`}>
              <Phone className="shrink-0 text-primary" size={18} aria-hidden="true" />{salon.phone}
            </a>}
            {salon.email && <a className={infoLine} href={`mailto:${salon.email.trim()}`}>
              <Mail className="shrink-0 text-primary" size={18} aria-hidden="true" /><span className="break-all">{salon.email}</span>
            </a>}
            <SalonHours hours={salon.opening_hours} />
          </div>
          <Link className="site-action mt-6 w-full" href={`/book/${salon.slug.trim()}`}>
            Réserver dans ce salon <ArrowUpRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  )
}
