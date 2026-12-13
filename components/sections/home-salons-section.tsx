import { SalonCards } from "@/components/salon-cards"
import { SalonSlider } from "@/components/salon-slider"
import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import type { Salon } from "@/lib/api/server"

export function HomeSalonsSection({ salons }: { salons: Salon[] }) {
  return (
    <section id="salons" className="site-width site-section" aria-labelledby="salons-title">
      <div data-reveal className="mb-6 text-center sm:mb-10">
        <p className="site-kicker centered">Nos adresses</p>
        <h2 className="site-heading mt-3" id="salons-title">Choisissez votre temple</h2>
      </div>
      {salons.length ? (
        <SalonSlider>
          <SalonCards salons={salons} heading="h3" />
        </SalonSlider>
      ) : <SalonCards salons={salons} />}
      <div className="mt-2 text-center">
        <Link href="/nos-temples" className="site-link">Voir tous les salons <ArrowUpRight size={17} aria-hidden="true" /></Link>
      </div>
    </section>
  )
}
