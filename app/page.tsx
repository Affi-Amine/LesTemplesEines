import Image from "next/image"
import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import { Footer } from "@/components/footer"
import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { HeroSection } from "@/components/hero-section"
import { HomeSalonsSection } from "@/components/sections/home-salons-section"
import { HomeServicesSection } from "@/components/sections/home-services-section"
import { getSalons, getServices } from "@/lib/api/server"

export default async function Home() {
  const [salons, services] = await Promise.all([getSalons(), getServices()])

  return (
    <SitePage>
      <Navbar />
      <HeroSection />
      <HomeSalonsSection salons={salons} />
      <HomeServicesSection services={services} />

      <section className="site-width site-section grid items-center gap-8 md:grid-cols-2 md:gap-[7vw]" aria-labelledby="gift-title">
        <div className="md:pl-5">
          <p data-reveal className="site-kicker">Cartes cadeaux</p>
          <h2 data-reveal id="gift-title" className="site-heading mb-5 mt-3">Un massage à offrir, <em>en solo ou en duo</em></h2>
          <p data-reveal className="max-w-md leading-7 text-muted-foreground">
            Choisissez un massage ou un montant libre. Ajoutez votre message et faites envoyer la carte par e-mail ou remettez-la en main propre.
          </p>
          <div data-reveal className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href="/gift" className="site-action">Offrir une carte <ArrowUpRight size={18} aria-hidden="true" /></Link>
            <Link href="/jai-une-carte-cadeau" className="site-link">J’ai déjà une carte</Link>
          </div>
        </div>
        <div data-reveal="photo" className="relative row-start-1 aspect-[1.35] overflow-hidden rounded-xl md:col-start-2 md:aspect-[1.15]">
          <Image src="/couples-massage-spa.jpg" alt="Deux personnes recevant un massage en duo" fill sizes="(min-width: 768px) 43vw, 95vw" className="object-cover" />
        </div>
      </section>
      <Footer />
    </SitePage>
  )
}
