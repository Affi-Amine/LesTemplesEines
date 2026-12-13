import { Suspense } from "react"
import { BookingFlow } from "@/components/booking-flow"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { SiteIntro } from "@/components/site-intro"

export default function BookPage() {
  return (
    <main className="temples-site">
      <Navbar booking />
      <section className="site-width max-w-3xl pb-16">
        <SiteIntro title="Réserver un massage" />
        <Suspense fallback={<p role="status">Chargement des salons…</p>}>
          <BookingFlow />
        </Suspense>
      </section>
      <Footer />
    </main>
  )
}
