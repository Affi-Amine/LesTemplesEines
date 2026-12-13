import Link from "next/link"
import { ArrowUpRight } from "lucide-react"
import { ServiceCatalog } from "@/components/service-catalog"
import type { ServiceCatalogItem } from "@/lib/services/catalog"

export function SalonServices({ services, slug }: { services: ServiceCatalogItem[]; slug: string }) {
  return (
    <section className="bg-muted/65">
      <div className="site-width site-section grid items-start gap-7 min-[960px]:grid-cols-[1fr_1.7fr] min-[960px]:gap-16">
        <div data-reveal className="min-[960px]:sticky min-[960px]:top-28">
          <h2 className="site-heading">Soins et tarifs</h2>
          <Link className="site-link mt-3" href={`/book/${slug}`}>
            Choisir un créneau <ArrowUpRight size={17} aria-hidden="true" />
          </Link>
        </div>
        <ServiceCatalog services={services} />
      </div>
    </section>
  )
}
