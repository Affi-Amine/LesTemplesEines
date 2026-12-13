import type { ReactNode } from "react"

export function SiteIntro({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="site-intro">
      <h1 className="site-heading">{title}</h1>
      {children && <div className="mx-auto mt-3 max-w-xl text-pretty leading-relaxed text-muted-foreground">{children}</div>}
    </header>
  )
}
