"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { ArrowUpRight, ChevronDown, Menu as MenuIcon, UserRound, X } from "lucide-react"
import { SiteBrand } from "@/components/site-brand"
import { useTranslations } from "@/lib/i18n/use-translations"

const accountLinks = [
  { href: "/login", label: "Connexion client" },
  { href: "/mes-forfaits", label: "Mes forfaits" },
  { href: "/jai-une-carte-cadeau", label: "Utiliser une carte cadeau" },
  { href: "/admin/login", label: "Espace équipe" },
]

export function Navbar({ booking = false, bookingHref = "/book" }: { booking?: boolean; bookingHref?: string }) {
  const { t } = useTranslations()
  const pathname = usePathname()
  const header = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const page = header.current?.closest("main")
    if (!page || !("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        entry.target.setAttribute("data-entrance", "visible")
        observer.unobserve(entry.target)
      }
    })
    const elements = page.querySelectorAll("[data-reveal]")
    elements.forEach(element => {
      if (element.getBoundingClientRect().top >= window.innerHeight) element.setAttribute("data-entrance", "waiting")
      observer.observe(element)
    })
    return () => {
      observer.disconnect()
      elements.forEach(element => element.removeAttribute("data-entrance"))
    }
  }, [pathname])
  const links = [
    { href: "/nos-temples", label: t("nav.salons") },
    { href: "/nos-prestations", label: "Massages & soins" },
    { href: "/gift", label: "Cartes cadeaux" },
    { href: "/forfaits", label: "Forfaits" },
    { href: "/contact", label: "Contact" },
  ]

  return (
    <header ref={header} className="site-header temples-dark sticky top-0 z-40 border-b border-white/10">
      <nav className="site-width flex h-[68px] items-center justify-between gap-2 sm:h-20" aria-label="Navigation principale">
        <SiteBrand />
        <div className="hidden items-center gap-[clamp(1.25rem,2.1vw,2.4rem)] min-[1100px]:flex">
          {links.map(({ href, label }) => (
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}
              className="flex min-h-11 items-center text-sm text-foreground/90 hover:text-primary aria-[current]:text-primary">
              {label}
            </Link>
          ))}
        </div>

        <div className="flex items-center gap-1 min-[1100px]:gap-4">
          <Menu.Root>
            <Menu.Trigger aria-label="Mon espace" className="hidden h-11 items-center gap-1.5 px-1 hover:text-primary min-[1100px]:inline-flex">
              <UserRound size={20} aria-hidden="true" />
              <ChevronDown size={14} aria-hidden="true" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={10} className="temples-dark z-50 min-w-56 rounded-lg border p-1.5 text-sm shadow-xl">
                {accountLinks.map(({ href, label }) => (
                  <Menu.Item key={href} asChild>
                    <Link href={href} className="flex min-h-11 items-center rounded-md px-4 outline-none data-[highlighted]:bg-white/10">{label}</Link>
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          {!booking && (
            <Link className="site-action min-h-11 gap-2 px-4 py-2 text-sm sm:px-5" href={bookingHref}>
              {t("nav.book")}<ArrowUpRight className="hidden sm:block" size={17} aria-hidden="true" />
            </Link>
          )}
          <Menu.Root open={open} onOpenChange={setOpen} modal={false}>
            <Menu.Trigger aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
              className="-mr-2 inline-flex size-11 items-center justify-center min-[1100px]:hidden">
              {open ? <X size={24} /> : <MenuIcon size={24} />}
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content align="end" sideOffset={12} collisionPadding={12}
                className="temples-dark z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] w-[min(23rem,calc(100vw-24px))] overflow-auto rounded-xl border p-3 shadow-2xl">
                {links.map(({ href, label }) => (
                  <Menu.Item key={href} asChild>
                    <Link href={href} className="temples-display flex min-h-12 items-center justify-between gap-3 rounded-md px-3 text-2xl font-semibold outline-none data-[highlighted]:bg-white/10">
                      {label}<ArrowUpRight size={17} className="text-primary" aria-hidden="true" />
                    </Link>
                  </Menu.Item>
                ))}
                <Menu.Separator className="my-2 border-t" />
                {accountLinks.map(({ href, label }) => (
                  <Menu.Item key={href} asChild>
                    <Link href={href} className="flex min-h-11 items-center rounded-md px-3 text-sm text-muted-foreground outline-none data-[highlighted]:bg-white/10">{label}</Link>
                  </Menu.Item>
                ))}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        </div>
      </nav>
    </header>
  )
}
