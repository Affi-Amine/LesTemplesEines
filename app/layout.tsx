import type React from "react"
import type { Metadata } from "next"
import { Cormorant_Garamond, Geist } from "next/font/google"
import { Toaster } from "@/components/ui/sonner"
import { QueryProvider } from "@/lib/providers/query-provider"
import "./globals.css"

const geist = Geist({ subsets: ["latin"] })
const display = Cormorant_Garamond({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-temples",
  preload: false,
})

export const metadata: Metadata = {
  title: "Les Temples – Massages thaïlandais en Île-de-France",
  description: "Découvrez les salons Les Temples, leurs soins et leurs tarifs. Réservez un massage thaïlandais en solo ou en duo, ou offrez une carte cadeau.",
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="fr">
      <body className={`${geist.className} ${display.variable} antialiased`}>
        <QueryProvider>
          {children}
          <Toaster />
        </QueryProvider>
      </body>
    </html>
  )
}
