import Image from "next/image"
import Link from "next/link"
import { ArrowDown, ArrowUpRight, Gift, Layers } from "lucide-react"

export function HeroSection() {
  return (
    <section className="temples-hero temples-dark" aria-labelledby="home-title">
      <div className="temples-hero-photo">
        <Image src="/home-hero-les-temples.png" alt="Massage aux huiles dans une cabine des Temples"
          fill sizes="(min-width: 1555px) 1150px, (min-width: 768px) 74vw, 100vw" priority />
      </div>
      <div className="site-width">
        <div className="temples-hero-copy">
          <div className="site-kicker">Maisons de massage en Île-de-France</div>
          <h1 id="home-title" className="mb-5 mt-5 sm:mb-6 sm:mt-7">
            <span className="block">L’art du massage</span> <em className="block text-primary">thaïlandais</em>
          </h1>
          <p>Pressions traditionnelles, huiles chaudes ou rituel en duo. Choisissez votre soin et votre temple.</p>
          <div className="hero-actions mt-6 md:mt-9">
            <Link href="/book" className="site-action">
              Réserver <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
            <Link href="/gift" className="site-action secondary">
              <Gift size={17} aria-hidden="true" /> Cartes cadeaux
            </Link>
            <Link href="/forfaits" className="site-action secondary">
              <Layers size={17} aria-hidden="true" /> Nos forfaits
            </Link>
          </div>
          <a href="#salons" className="mt-4 inline-flex min-h-11 items-center gap-3 text-sm text-foreground/90 hover:text-primary md:mt-9">
            <ArrowDown size={17} aria-hidden="true" /> Explorer nos salons
          </a>
        </div>
      </div>
    </section>
  )
}
