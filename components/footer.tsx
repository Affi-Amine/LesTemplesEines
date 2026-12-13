import Link from "next/link"
import { SiteBrand } from "@/components/site-brand"

const groups = [
  { title: "Les Temples", links: [
    ["/nos-temples", "Nos salons"],
    ["/nos-prestations", "Massages & soins"],
    ["/contact", "Accès et horaires"],
  ] },
  { title: "Réserver et offrir", links: [
    ["/book", "Prendre rendez-vous"],
    ["/gift", "Offrir une carte cadeau"],
    ["/forfaits", "Découvrir les forfaits"],
  ] },
  { title: "Mon espace", links: [
    ["/login", "Connexion client"],
    ["/mes-forfaits", "Mes forfaits"],
    ["/jai-une-carte-cadeau", "Utiliser une carte cadeau"],
  ] },
]

export function Footer() {
  return (
    <footer id="contact" className="temples-dark border-t">
      <div className="site-width">
        <div className="grid gap-x-6 gap-y-7 py-11 sm:grid-cols-3 md:py-16 min-[62.5rem]:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div className="sm:col-span-3 min-[62.5rem]:col-span-1">
            <SiteBrand />
          </div>
          {groups.map(({ title, links }) => (
            <div data-reveal key={title}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-[.14em] text-primary">{title}</h2>
              <ul>
                {links.map(([href, label]) => (
                  <li key={href}>
                    <Link className="inline-flex min-h-11 items-center text-sm text-muted-foreground hover:text-foreground" href={href}>{label}</Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 border-t py-4 text-xs text-muted-foreground">
          <p>© {new Date().getFullYear()} Les Temples Thaïlande</p>
          <Link className="inline-flex min-h-11 items-center hover:text-foreground" href="/admin/login">Espace équipe</Link>
        </div>
      </div>
    </footer>
  )
}
