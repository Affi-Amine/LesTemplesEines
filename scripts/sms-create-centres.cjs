#!/usr/bin/env node
/**
 * Creates one SMS-gateway centre per salon (ids from lib/sms/centers.ts).
 * Existing centres are left as they are, so it is safe to run again.
 *
 *   SMS_API_KEY=<gateway PLATFORM_KEY> node scripts/sms-create-centres.cjs
 *
 * SMS_API_URL (default https://sms-ops-dashboard.vercel.app/api/send) gives the gateway.
 * Then connect each salon's phone: dashboard → Centres → 📱 Connecter → scan the QR code.
 */
const fs = require("fs")
const path = require("path")

const key = process.env.SMS_API_KEY
if (!key) {
  console.error("Set SMS_API_KEY to the gateway's PLATFORM_KEY.")
  process.exit(1)
}
const base = new URL(process.env.SMS_API_URL || "https://sms-ops-dashboard.vercel.app/api/send").origin

// Same source as the app: salon id -> centre id, with the salon name in the comment.
const source = fs.readFileSync(path.join(__dirname, "..", "lib", "sms", "centers.ts"), "utf8")
const centres = [...source.matchAll(/"[0-9a-f-]{36}":\s*"([a-z0-9-]+)",\s*\/\/\s*([^—\n]+)/g)]
  .map((m) => ({ id: m[1], label: m[2].trim() }))
if (!centres.length) throw new Error("No centres found in lib/sms/centers.ts")

async function call(method, url, body) {
  const res = await fetch(base + url, {
    method,
    headers: { "Content-Type": "application/json", "X-Api-Key": key },
    body: body ? JSON.stringify(body) : undefined,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`${method} ${url} -> HTTP ${res.status} ${JSON.stringify(data)}`)
  return data
}

;(async () => {
  const existing = (await call("GET", "/api/centers")).centers || {}
  console.log(`Gateway ${base}: ${Object.keys(existing).length} centre(s) already: ${Object.keys(existing).join(", ") || "none"}`)
  for (const c of centres) {
    if (existing[c.id]) {
      console.log(`= ${c.id.padEnd(6)} ${c.label} (already there, ${existing[c.id].online ? "online" : "phone not connected"})`)
      continue
    }
    await call("POST", "/api/centers", { id: c.id, label: c.label })
    console.log(`+ ${c.id.padEnd(6)} ${c.label} (created)`)
  }
  console.log("\nNext: in the dashboard, 📱 Connecter on each centre and scan its QR code with that salon's phone.")
})().catch((e) => {
  console.error(e.message || e)
  process.exit(1)
})
