import Image from "next/image"
import Link from "next/link"
import { ArrowRight, ArrowUpRight } from "lucide-react"
import { groupServices, servicePrice, type ServiceCatalogItem } from "@/lib/services/catalog"

export function HomeServicesSection({ services }: { services: ServiceCatalogItem[] }) {
  const groups = groupServices(services)
  if (groups.length === 0) return null

  return (
    <section id="services" aria-labelledby="services-title" className="temples-dark scroll-mt-20">
      <div className="site-width site-section grid items-center gap-8 md:grid-cols-[.95fr_1.05fr] md:gap-[6vw]">
        <div data-reveal="photo" className="relative aspect-[1.65] w-full overflow-hidden rounded-xl md:aspect-auto md:h-full">
          <Image src="/luxury-spa-massage-relaxation.jpg" fill sizes="(min-width: 768px) 42vw, 95vw"
            alt="Massage du dos en cabine" className="object-cover object-[40%_60%]" />
        </div>
        <div>
          <p data-reveal className="site-kicker">La carte des soins</p>
          <h2 data-reveal id="services-title" className="site-heading mb-6 mt-3 sm:mb-8">Quel massage choisir ?</h2>
          <ul className="divide-y border-y">
            {groups.map(({ key, label, items }) => (
              <li key={key} data-reveal="row">
                <Link href={`/nos-prestations?soin=${encodeURIComponent(key)}`}
                  className="flex min-h-14 items-center justify-between gap-3 py-3 hover:text-primary sm:min-h-16 sm:gap-5">
                  <span className="temples-display flex-1 text-[1.4rem] font-semibold leading-snug sm:text-[1.625rem]">{label}</span>
                  <span className="text-sm text-muted-foreground">
                    {items.length > 1 && "Dès "}{servicePrice(Math.min(...items.map(item => item.price_cents)))}
                  </span>
                  <ArrowUpRight size={18} aria-hidden="true" className="text-primary" />
                </Link>
              </li>
            ))}
          </ul>
          <Link className="site-link mt-5" href="/nos-prestations">Voir tous les soins <ArrowRight size={18} aria-hidden="true" /></Link>
        </div>
      </div>
    </section>
  )
}
