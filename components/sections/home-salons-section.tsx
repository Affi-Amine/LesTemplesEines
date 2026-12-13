import { SalonCards } from "@/components/salon-cards"
import type { Salon } from "@/lib/api/server"

export function HomeSalonsSection({ salons }: { salons: Salon[] }) {
  return (
    <section id="salons" className="site-width site-section" aria-labelledby="salons-title">
      <div className="mb-8 text-center sm:mb-11">
        <p className="site-kicker centered">Nos adresses</p>
        <h2 className="site-heading mt-3" id="salons-title">Choisissez votre temple</h2>
      </div>
      <SalonCards salons={salons} heading="h3" />
    </section>
  )
}
