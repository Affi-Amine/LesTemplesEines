export const runtime = "nodejs"
export const dynamic = "force-dynamic"
// A first live run can create a large backlog; later runs touch a handful of bookings.
export const maxDuration = 300

import { type NextRequest, NextResponse } from "next/server"
import { formatInTimeZone } from "date-fns-tz"

import { isCronAuthorised } from "@/lib/auth/cron"
import { runPlatformSync, type SyncMode } from "@/lib/sync/engine"
import type { Platform } from "@/lib/sync/types"

/**
 * Planity / Treatwell synchronisation (lib/sync/engine.ts).
 *
 * Writes only happen when PLATFORM_SYNC_MODE=live; otherwise every run is a
 * dry run that reports what it would do. `?mode=dry-run` forces a dry run even
 * when live, `?platform=planity` limits the run to one platform.
 *
 * `?days=N` syncs only today and the next N-1 days. The near days are where a
 * double booking happens, so vercel.json runs them every few minutes and the
 * full 60-day window (which takes minutes) only a few times an hour.
 */
export async function GET(request: NextRequest) {
  if (!isCronAuthorised(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const params = request.nextUrl.searchParams
  const mode: SyncMode = process.env.PLATFORM_SYNC_MODE === "live" && params.get("mode") !== "dry-run" ? "live" : "dry-run"
  const requested = params.get("platform")
  const platforms = requested === "planity" || requested === "treatwell" ? [requested as Platform] : undefined
  const days = Number(params.get("days"))
  const window = Number.isInteger(days) && days >= 1 && days <= 60
    ? {
        from: formatInTimeZone(new Date(), "Europe/Paris", "yyyy-MM-dd"),
        to: formatInTimeZone(new Date(Date.now() + (days - 1) * 86_400_000), "Europe/Paris", "yyyy-MM-dd"),
      }
    : undefined

  try {
    const report = await runPlatformSync({ mode, platforms, window })
    if ("skipped" in report) return NextResponse.json(report, { status: 409 })

    const summary = Object.fromEntries(
      Object.entries(report.platforms).map(([platform, r]) => [platform, { status: r?.status, message: r?.message, counts: r?.counts, warnings: r?.warnings.length }])
    )
    console.log("[cron/platform-sync] Run complete", { mode, durationMs: report.durationMs, ...summary })
    return NextResponse.json(report)
  } catch (error) {
    console.error("[cron/platform-sync] Run failed", error)
    return NextResponse.json({ error: error instanceof Error ? error.message : "Synchronisation impossible" }, { status: 500 })
  }
}
