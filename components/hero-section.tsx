import Image from "next/image"
import Link from "next/link"
import { ArrowDown, ArrowUpRight, Gift } from "lucide-react"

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
            L’art du massage<br /><em className="text-primary">thaïlandais</em>
          </h1>
          <p>Pressions traditionnelles, huiles chaudes ou rituel en duo. Choisissez votre soin et votre temple.</p>
          <div className="mt-7 flex flex-wrap items-center justify-center gap-3 md:mt-9 md:justify-start">
            <Link href="/book" className="site-action max-[480px]:w-full">
              Réserver un massage <ArrowUpRight size={18} aria-hidden="true" />
            </Link>
            <Link href="/gift" className="site-action secondary max-[480px]:w-full">
              <Gift size={18} aria-hidden="true" /> Offrir une carte
            </Link>
          </div>
          <a href="#salons" className="mt-7 inline-flex min-h-11 items-center gap-3 text-sm text-foreground/90 hover:text-primary md:mt-10">
            <ArrowDown size={17} aria-hidden="true" /> Explorer nos salons
          </a>
        </div>
      </div>
    </section>
  )
}
