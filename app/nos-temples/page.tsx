import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { SiteIntro } from "@/components/site-intro"
import { SalonCards } from "@/components/salon-cards"
import { getSalons } from "@/lib/api/server"

export const dynamic = "force-dynamic"

export default async function NosTemplesPage() {
  const salons = await getSalons()
  return (
    <SitePage>
      <Navbar />
      <section className="site-width pb-16 md:pb-24">
        <SiteIntro title="Nos temples en Île-de-France" />
        <SalonCards salons={salons} />
      </section>
      <Footer />
    </SitePage>
  )
}
