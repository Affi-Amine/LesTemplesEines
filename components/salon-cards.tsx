import Link from "next/link"
import { ArrowUpRight, Mail, Phone } from "lucide-react"
import { SalonPhoto } from "@/components/salon-photo"
import { TodayHours } from "@/components/salon-hours"
import { mapLink, salonAddress, salonName, salonPhotos } from "@/lib/salons/presentation"
import type { Salon } from "@/lib/api/server"

interface SalonCardsProps {
  salons: Salon[]
  contact?: boolean
  heading?: "h2" | "h3"
}

export function SalonCards({ salons, contact = false, heading: Heading = "h2" }: SalonCardsProps) {
  if (!salons.length) {
    return <p className="py-12 text-center text-muted-foreground">Les adresses sont momentanément indisponibles. Réessayez dans quelques instants.</p>
  }

  return (
    <div className="salon-grid">
      {salons.map(salon => {
        const slug = salon.slug.trim()
        const name = salonName(salon.name)
        const detail = `/salons/${slug}`
        return (
          <article key={salon.id} data-reveal="card" className="flex min-w-0 flex-col overflow-hidden rounded-xl border bg-card text-center">
            <Link href={detail} aria-label={`Découvrir ${name}`} className="group relative block aspect-[1.65] w-full overflow-hidden focus-visible:outline-offset-[-4px]">
              <SalonPhoto src={salonPhotos(salon)[0]} alt={`Intérieur du salon ${name}`}
                sizes="(min-width: 1440px) 406px, (min-width: 1024px) 29vw, (min-width: 640px) 45vw, 95vw"
                className="transition-transform duration-700 group-hover:scale-105" />
            </Link>
            <div className="flex flex-1 flex-col items-center px-4 pb-5 pt-6 sm:px-5 sm:pb-6">
              <p className="text-xs font-medium uppercase tracking-[.14em] text-primary">{salon.city.trim()}</p>
              <Heading className="temples-display mt-1 text-[2rem] font-semibold leading-tight tracking-tight">
                <Link href={detail} className="hover:text-primary">{name}</Link>
              </Heading>
              <a className="mt-1 text-pretty text-sm leading-6 text-muted-foreground underline-offset-4 hover:underline"
                target="_blank" rel="noreferrer" href={mapLink(salon)}>{salonAddress(salon)}</a>
              <div className="mt-2 text-sm"><TodayHours hours={salon.opening_hours} /></div>
              {contact && (
                <div className="mt-3 flex w-full flex-col items-center border-t pt-2 text-sm">
                  {salon.phone && <a className="inline-flex min-h-11 items-center gap-2 hover:underline" href={`tel:${salon.phone.replace(/\s/g, "")}`}><Phone size={15} />{salon.phone}</a>}
                  {salon.email && <a className="inline-flex min-h-11 max-w-full items-center gap-2 hover:underline" href={`mailto:${salon.email.trim()}`}><Mail className="shrink-0" size={15} /><span className="break-all">{salon.email}</span></a>}
                </div>
              )}
              <div className="mt-auto grid w-full grid-cols-2 items-center gap-2 pt-5">
                <Link className="site-action secondary min-h-11 gap-1 px-2 py-2 text-sm" href={detail} aria-label={`Voir le salon ${name}`}>
                  Voir le salon
                </Link>
                <Link className="site-action min-h-11 gap-1.5 px-2 py-2 text-sm" href={`/book/${slug}`} aria-label={`Réserver à ${salon.city.trim()}`}>
                  Réserver <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </div>
          </article>
        )
      })}
    </div>
  )
}
