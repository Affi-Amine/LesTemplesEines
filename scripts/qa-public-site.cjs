const assert = require("node:assert/strict")
const { chromium } = require("playwright")

// Run against a local build with the public salon catalogue available.
// node scripts/qa-public-site.cjs http://127.0.0.1:3000 [msedge]
const base = new URL(process.argv[2] || "http://127.0.0.1:3000")
assert(["localhost", "127.0.0.1"].includes(base.hostname))

async function checkGrid(page, width) {
  await page.setViewportSize({ width, height: 900 })
  await page.waitForFunction(w => window.innerWidth === w, width)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const cards = page.locator(".salon-grid article")
  await cards.first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  const rows = await cards.evaluateAll(items => {
    const groups = {}
    for (const card of items) {
      const { top, left, right } = card.getBoundingClientRect()
      const action = card.querySelector('a[href^="/book/"]').getBoundingClientRect()
      const row = groups[top] ||= []
      row.push({ left, right, actionTop: action.top })
    }
    return Object.values(groups)
  })
  const columns = width < 640 ? 1 : width < 1024 ? 2 : 3
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  for (const [index, row] of rows.entries()) {
    if (index < rows.length - 1) assert.equal(row.length, columns)
    assert(row.length <= columns)
    assert(Math.abs(row[0].left + row.at(-1).right - width) < 1, 'Off-centre row at ' + width)
    assert(row.every(card => Math.abs(card.actionTop - row[0].actionTop) < 1), 'Misaligned buttons at ' + width)
  }
}

async function run() {
  const browser = await chromium.launch({ channel: process.argv[3] })
  try {
    const page = await browser.newPage({ locale: "fr-FR", reducedMotion: "reduce" })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on("pageerror", error => errors.push({ url: page.url(), message: error.message }))
    await page.goto(base.href, { waitUntil: "domcontentloaded" })
    await page.locator(".salon-grid article").first().locator("span[aria-hidden=true]").waitFor({ state: "detached" })
    for (const width of [1440, 1100, 1024, 820, 640, 390, 320]) await checkGrid(page, width)
    const salons = await page.locator(".salon-grid article").evaluateAll(cards => cards.map(card => ({
      name: card.querySelector("h3").textContent,
      detail: card.querySelector("h3 a").href,
      book: card.querySelector('a[href^="/book/"]').getAttribute("href"),
    })))
    assert(salons.length > 0)
    let checked = 0
    for (const salon of salons) {
      await page.goto(salon.detail, { waitUntil: "domcontentloaded" })
      await page.getByRole("heading", { name: salon.name, exact: true }).waitFor()
      assert.equal(await page.getByRole("link", { name: "Réserver dans ce salon" }).getAttribute("href"), salon.book)
      const gallery = page.locator('main [aria-roledescription="carrousel"]')
      await page.locator("main section").first().locator('span[aria-hidden=true]').waitFor({ state: "detached" })
      const count = await gallery.locator("button[aria-pressed]").count()
      if (count < 2) continue
      await gallery.locator('img').first().evaluate(img => img.decode())
      await gallery.getByRole("button", { name: "Photo suivante" }).click()
      await gallery.getByText("2/" + count, { exact: true }).waitFor()
      await gallery.getByRole("button", { name: "Agrandir la photo" }).click()
      const dialog = page.getByRole("dialog")
      await dialog.getByText("2/" + count, { exact: true }).waitFor()
      await page.keyboard.press("ArrowLeft")
      await dialog.getByText("1/" + count, { exact: true }).waitFor()
      await page.keyboard.press("Escape")
      await dialog.waitFor({ state: "hidden" })
      await gallery.getByText("1/" + count, { exact: true }).waitFor()
      checked++
    }
    assert(checked > 0, "A gallery with at least two images is required")
    assert.deepEqual(errors, [])
    console.log("PASS", salons.length, "salons,", checked, "galleries and seven responsive widths")
  } finally {
    await browser.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
