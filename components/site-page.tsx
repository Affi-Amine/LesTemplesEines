import { Suspense, type ReactNode } from "react"

// Keep the server-rendered page visible while React receives the rest of the streamed content.
export function SitePage({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<main className="temples-site" aria-busy="true" />}>
      <main className="temples-site">{children}</main>
    </Suspense>
  )
}
