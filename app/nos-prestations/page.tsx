import Link from "next/link"
import { ArrowLeft, ArrowUpRight } from "lucide-react"
import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { Footer } from "@/components/footer"
import { ServiceCatalog } from "@/components/service-catalog"
import { SiteIntro } from "@/components/site-intro"
import { getServices } from "@/lib/api/server"
import { groupServices } from "@/lib/services/catalog"

export const dynamic = "force-dynamic"

export default async function NosPrestationsPage({ searchParams }: { searchParams: Promise<{ soin?: string }> }) {
  const [services, { soin }] = await Promise.all([getServices(), searchParams])
  const current = groupServices(services).find(group => group.key === soin)

  return (
    <SitePage>
      <Navbar />
      <section className="site-width max-w-4xl pb-16 md:pb-24">
        <SiteIntro title={current?.label || "Massages et soins"}>
          Les soins proposés et leurs tarifs varient selon le salon.
        </SiteIntro>
        {current && (
          <Link className="site-link mb-3" href="/nos-prestations"><ArrowLeft size={17} aria-hidden="true" /> Tous les soins</Link>
        )}
        <ServiceCatalog key={current?.key} services={current?.items || services} />
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
          <Link className="site-action" href="/book">Réserver un massage <ArrowUpRight size={18} aria-hidden="true" /></Link>
          <Link className="site-action secondary" href="/nos-temples">Choisir un temple</Link>
        </div>
      </section>
      <Footer />
    </SitePage>
  )
}
