import { Suspense } from "react"
import Link from "next/link"
import { BookingFlow } from "@/components/booking-flow"
import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { SiteIntro } from "@/components/site-intro"
import { getSalons } from "@/lib/api/server"
import { normalizeSalonValue } from "@/lib/salons/resolve"

export default async function SalonBookingPage({ params }: { params: Promise<{ salon: string }> }) {
  const { salon: slug } = await params
  const salons = await getSalons()
  const salon = salons.find(item => normalizeSalonValue(item.slug) === normalizeSalonValue(slug))

  return (
    <SitePage>
      <Navbar booking />
      <section className="site-width max-w-3xl pb-16">
        {salon ? (
          <>
            <SiteIntro title="Réserver un massage" />
            <Suspense fallback={<p role="status">Chargement des soins…</p>}>
              <BookingFlow initialSalon={salon.id} />
            </Suspense>
          </>
        ) : (
          <SiteIntro title="Salon introuvable">
            <Link href="/book" className="site-link">Choisir un autre salon</Link>
          </SiteIntro>
        )}
      </section>
      <Footer />
    </SitePage>
  )
}
