import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { SiteIntro } from "@/components/site-intro"
import { SalonCards } from "@/components/salon-cards"
import { getSalons } from "@/lib/api/server"

export const dynamic = "force-dynamic"

export default async function ContactPage() {
  const salons = await getSalons()
  return (
    <SitePage>
      <Navbar />
      <section className="site-width pb-16 md:pb-24">
        <SiteIntro title="Contacter un salon">
          Pour une question sur un soin ou votre rendez-vous, contactez directement l’équipe de votre temple.
        </SiteIntro>
        <SalonCards salons={salons} contact />
      </section>
      <Footer />
    </SitePage>
  )
}
