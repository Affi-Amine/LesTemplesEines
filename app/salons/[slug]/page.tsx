import Link from "next/link"
import { SalonHeader } from "@/components/salon-header"
import { SalonServices } from "@/components/salon-services"
import { SalonTeam } from "@/components/salon-team"
import { Footer } from "@/components/footer"
import { SitePage } from "@/components/site-page"
import { Navbar } from "@/components/navbar"
import { createClient } from "@/lib/supabase/server"
import { getSalons, getServices } from "@/lib/api/server"
import { normalizeSalonValue } from "@/lib/salons/resolve"

export const dynamic = "force-dynamic"

export default async function SalonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const salons = await getSalons()
  const salon = salons.find(item => normalizeSalonValue(item.slug) === normalizeSalonValue(slug))

  if (!salon) {
    return (
      <SitePage>
        <Navbar />
        <div className="site-width site-section text-center">
          <h1 className="site-heading mb-6">Salon introuvable</h1>
          <Link className="site-action" href="/nos-temples">Voir les autres salons</Link>
        </div>
      </SitePage>
    )
  }

  const supabase = await createClient()
  const [services, { data: employees }] = await Promise.all([
    getServices(salon.id),
    supabase.from("staff")
      .select("id,first_name,last_name,gender,photo_url,specialties")
      .eq("salon_id", salon.id)
      .eq("is_active", true)
      .order("first_name"),
  ])
  const serviceNames = Object.fromEntries(services.map(service => [service.id, service.name]))

  return (
    <SitePage>
      <Navbar bookingHref={`/book/${salon.slug.trim()}`} />
      <SalonHeader salon={salon} />
      <SalonServices services={services} slug={salon.slug.trim()} />
      <SalonTeam employees={employees || []} serviceNames={serviceNames} />
      <Footer />
    </SitePage>
  )
}
