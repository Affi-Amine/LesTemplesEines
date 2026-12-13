const assert = require("node:assert/strict")
const { chromium } = require("playwright")

// Run against a local build with the public salon catalogue available.
// node scripts/qa-public-site.cjs http://127.0.0.1:3000 [msedge]
const base = new URL(process.argv[2] || "http://127.0.0.1:3000")
assert(["localhost", "127.0.0.1"].includes(base.hostname))

async function checkGrid(page, width, slider = false) {
  await page.setViewportSize({ width, height: 900 })
  await page.waitForFunction(w => window.innerWidth === w, width)
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const cards = page.locator(slider ? ".salon-viewport article:not([inert])" : ".salon-grid article")
  await cards.first().waitFor()
  await page.evaluate(() => document.fonts.ready)
  const columns = width < 640 ? 1 : width < 1024 ? 2 : 3
  if (slider) {
    await page.waitForFunction(count =>
      document.querySelectorAll(".salon-viewport article:not([inert])").length ===
        Math.min(count, document.querySelectorAll(".salon-viewport article").length), columns)
  }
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
  if (slider) assert.equal(rows.length, 1)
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
    const page = await browser.newPage({ locale: "fr-FR", reducedMotion: "reduce", hasTouch: true })
    page.setDefaultTimeout(15000)
    const errors = []
    page.on("pageerror", error => errors.push({ url: page.url(), message: error.message }))
    await page.goto(base.href, { waitUntil: "domcontentloaded" })
    await page.locator(".salon-grid article").first().locator("span[aria-hidden=true]").waitFor({ state: "detached" })
    const widths = [1440, 1100, 1024, 820, 640, 390, 320]
    await page.locator('.salon-viewport[data-ready="true"]').waitFor()
    assert.deepEqual(await page.locator(".hero-actions a").evaluateAll(links => links.map(link => link.pathname)),
      ["/book", "/gift", "/forfaits"])
    assert.equal(await page.locator("main").evaluate(el => getComputedStyle(el).colorScheme), "dark")
    for (const width of widths) await checkGrid(page, width, true)
    const salons = await page.locator(".salon-grid article").evaluateAll(cards => cards.map(card => ({
      name: card.querySelector("h3").textContent,
      detail: card.querySelector("h3 a").href,
      book: card.querySelector('a[href^="/book/"]').getAttribute("href"),
    })))
    assert(salons.length > 0)
    if (salons.length > 1) {
      const current = page.locator(".salon-viewport article:not([inert]) h3")
      const expectActive = async index => {
        await current.filter({ hasText: salons[index].name }).waitFor()
        assert.deepEqual(await current.allTextContents(), [salons[index].name])
      }
      await page.getByRole("button", { name: "Faire défiler les salons" }).waitFor()
      await expectActive(0)
      const next = page.getByRole("button", { name: "Salon suivant" })
      await next.tap()
      await expectActive(1)
      await next.press("ArrowLeft")
      await expectActive(0)
      await page.getByRole("button", { name: "Salon précédent" }).click()
      await expectActive(salons.length - 1)
      await next.click()
      await expectActive(0)
    }
    await page.getByRole("link", { name: "Voir tous les salons" }).click()
    await page.waitForURL("**/nos-temples")
    for (const width of widths) await checkGrid(page, width)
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
    console.log("PASS", salons.length, "salons,", checked, "galleries, dark theme, controls, carousel and grid at seven widths")
  } finally {
    await browser.close()
  }
}

run().catch(error => {
  console.error(error)
  process.exitCode = 1
})
