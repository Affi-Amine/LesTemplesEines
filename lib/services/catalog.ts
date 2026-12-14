export interface ServiceCatalogItem {
  id: string
  name: string
  description?: string | null
  duration_minutes: number
  price_cents: number
  category?: string | null
}

function categoryKey(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().replace(/\s+/g, "-")
}

// The general catalogue hides special offers. Booking can show the salon's active offers.
export function isPublicService(service: Pick<ServiceCatalogItem, "category">) {
  return !/^offres?[-_]speciales?$/.test(categoryKey(service.category || ""))
}

const labels: Record<string, string> = {
  "offre-speciale": "Offres spéciales",
  "massage-solo": "Massages en solo",
  "massage-duo": "Massages en duo",
  specifique: "Soins spécifiques",
  therapeutique: "Massages thérapeutiques",
  gommage: "Gommages",
}

export function groupServices<T extends ServiceCatalogItem>(
  services: T[],
  { showSpecialOffers = false }: { showSpecialOffers?: boolean } = {},
) {
  const groups = new Map<string, { key: string; label: string; special: boolean; items: T[] }>()
  for (const service of services) {
    const specialOffer = !isPublicService(service)
    if (specialOffer && !showSpecialOffers) continue
    const category = service.category?.trim() || "Autres prestations"
    const key = specialOffer ? "offre-speciale" : categoryKey(category)
    const group = groups.get(key)
    if (group) {
      group.items.push(service)
    } else {
      groups.set(key, {
        key,
        label: labels[key] || category,
        special: /\b(offres?|promos?|promotions?)\b/.test(key),
        items: [service],
      })
    }
  }
  return Array.from(groups.values()).sort((a, b) => Number(b.special) - Number(a.special))
}

const price = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: 0 })

export function servicePrice(cents: number) {
  return price.format(cents / 100)
}
