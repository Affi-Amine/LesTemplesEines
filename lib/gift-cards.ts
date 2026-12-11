import { randomBytes } from "crypto"

export function normalizeGiftCardCode(value: string) {
  return (value || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
}

export function formatGiftCardCode(raw: string) {
  const normalized = normalizeGiftCardCode(raw)
  return normalized.match(/.{1,4}/g)?.join("-") || normalized
}

export function generateGiftCardCode() {
  return normalizeGiftCardCode(randomBytes(6).toString("hex").toUpperCase())
}

// Promotional prestations (category "OFFRE Spéciale": the 45 € and 49 €
// opening offers, the 90 € duo) are sold at a reduced price for a limited
// time. Bought as a gift card they would be redeemed long after the offer
// ends, at a price the salons no longer practise, so the salons asked for them
// to be taken off the gift page (13/11/2026). Gift cards already sold on them
// stay valid: only new purchases are refused.
const PROMOTIONAL_SERVICE_CATEGORY = "offre speciale"

export function isGiftCardEligible(service: { category?: string | null }) {
  const category = (service.category || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
  return category !== PROMOTIONAL_SERVICE_CATEGORY
}

export const GIFT_CARD_INELIGIBLE_MESSAGE =
  "Cette prestation est une offre spéciale à durée limitée : elle ne peut pas être offerte en carte cadeau."

export function getBaseUrl(fallbackOrigin?: string) {
  const vercelUrl =
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL

  const baseUrl =
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    fallbackOrigin ||
    (vercelUrl ? `https://${vercelUrl}` : undefined) ||
    "http://localhost:3000"

  return baseUrl.replace(/\/+$/, "")
}

// Free-amount gift cards (salons' request of 04/12/2026): the buyer types the
// amount, no preset values, 35 € minimum. The recipient spends it on any
// prestation, in one or several visits, until the balance reaches 0 €.
export const GIFT_CARD_MIN_AMOUNT_CENTS = 3500
export const GIFT_CARD_MAX_AMOUNT_CENTS = 100000

export type GiftCardKind = "service" | "amount"

/** Reads a euro amount typed by the buyer ("80", "80,50"); null when it is not a valid amount. */
export function parseGiftCardAmountCents(text: string): number | null {
  const value = (text || "").trim().replace(/\s|€/g, "")
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(value)) return null
  const [whole, decimals = ""] = value.replace(",", ".").split(".")
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, "0"))
  return Number.isSafeInteger(cents) ? cents : null
}

export function giftCardAmountError(cents: number | null): string {
  if (cents === null) return "Saisissez un montant en euros."
  if (cents < GIFT_CARD_MIN_AMOUNT_CENTS) return `Le montant minimum est de ${GIFT_CARD_MIN_AMOUNT_CENTS / 100} €.`
  if (cents > GIFT_CARD_MAX_AMOUNT_CENTS) return `Le montant maximum est de ${GIFT_CARD_MAX_AMOUNT_CENTS / 100} €.`
  return ""
}

const euros = (cents: number) =>
  new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", minimumFractionDigits: cents % 100 === 0 ? 0 : 2 }).format(cents / 100)

/** What the card offers, in words: the prestation, or the amount to spend. Used on the card, in emails and lists. */
export function giftCardLabel(card: { kind?: string | null; amount_cents: number; service?: { name?: string | null } | null; serviceName?: string | null }) {
  if (card.kind === "amount") return `${euros(card.amount_cents)} à valoir sur nos soins`
  return card.service?.name || card.serviceName || "Prestation"
}

/**
 * Balance of a card as stored, with a fallback for rows read before the
 * balance migration: an active card is worth its full value, a used one 0.
 */
export function giftCardBalanceCents(card: { balance_cents?: number | null; amount_cents: number; status?: string | null; used_at?: string | null }) {
  if (typeof card.balance_cents === "number") return card.balance_cents
  return card.status === "active" && !card.used_at ? card.amount_cents : 0
}
