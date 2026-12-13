import type { Salon } from "@/lib/types/database"

export function salonPhotos(salon: { images?: string[] | null; image_url?: string | null }) {
  const photos = salon.images?.map(image => image.trim()).filter(Boolean) || []
  if (photos.length) return [...new Set(photos)]
  return salon.image_url?.trim() ? [salon.image_url.trim()] : []
}

export function salonName(name: string) {
  return name.trim().replace(/^Le temple /, "Le Temple ")
}

export function salonAddress({ address, city }: Partial<Pick<Salon, "address" | "city">>) {
  const street = (address || "").trim().replace(/\s*,\s*/g, ", ").replace(/, $/, "")
  const town = (city || "").trim()
  const normalize = (value: string) => value.toLocaleLowerCase("fr").replace(/[\s-]/g, "")
  if (!street) return town
  return normalize(street).includes(normalize(town)) ? street : [street, town].filter(Boolean).join(", ")
}

export function mapLink(salon: Pick<Salon, "address" | "city">) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(salonAddress(salon))}`
}
