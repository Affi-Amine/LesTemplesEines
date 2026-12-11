/**
 * Which SMS-gateway centre (the dual-SIM phone in a salon) sends a salon's SMS.
 * Ids must exist in the gateway; scripts/sms-create-centres.cjs creates them.
 */
export const SMS_CENTER_BY_SALON: Record<string, string> = {
  "64ca4446-cf6f-43f0-94da-6225a9d190fe": "hanay", // Le Temple Hanay — Saint-Maur-des-Fossés
  "e8a57bdf-9c4e-4d54-b8e5-105663e0e2dd": "nuad", // Le Temple Nuad — Aubervilliers
  "6a275a0a-c5b1-4ca6-a345-a4a287a738ab": "sawan", // Le Temple Sawan — Montmorency
  "b80e34e1-2c50-45c5-be7f-f55fea9a8a75": "praya", // Le Temple Praya — Saint-Germain-en-Laye
  "2ef1a0d8-3040-4b16-b935-4925132f94ac": "yadam", // Le Temple Yadam — Bois-Colombes
  "821f15ea-5651-41b6-8c0d-7f84e7b9de0a": "ayara", // Le Temple Ayara — Meaux
}

/**
 * SMS_CENTER_OVERRIDE sends every SMS through that one centre (while the salon
 * phones are not connected yet, or on the demo). Otherwise the salon's centre;
 * else SMS_CENTER (a salon without its own phone, or a message with no salon).
 */
export function smsCenterFor(salonId?: string | null): string | undefined {
  return process.env.SMS_CENTER_OVERRIDE
    || (salonId && SMS_CENTER_BY_SALON[salonId])
    || process.env.SMS_CENTER
    || undefined
}
