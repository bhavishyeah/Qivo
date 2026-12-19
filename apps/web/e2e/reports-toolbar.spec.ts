import { test, expect } from './helpers/fixtures.ts'
import { loginAs } from './helpers/mockApi.ts'

const SHOTS = 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens2'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function seed(api: import('./helpers/mockApi.ts').MockApi) {
  const form = api.addForm({ title: 'Annual fest registration', status: 'PUBLISHED' }, [
    { label: 'Full name', type: 'SHORT_TEXT', required: true },
    { label: 'City', type: 'SHORT_TEXT', required: false },
  ])
  const [name, city] = api.questionsOf(form.id).map((q) => q.id)
  api.responses.set(
    form.id,
    Array.from({ length: 3 }, (_, i) => ({
      id: `resp_${i}`,
      submittedAt: new Date(Date.UTC(2026, 9, 15, 0, 8 + i)).toISOString(),
      answers: { [name!]: `Person ${i}`, [city!]: 'Pune' },
      metadata: null,
    })),
  )
  return form
}

const cases = [
  { width: 375, height: 740, maxBar: 44, scheme: 'light' },
  { width: 375, height: 740, maxBar: 44, scheme: 'dark' },
  { width: 1280, height: 800, maxBar: 48, scheme: 'light' },
  { width: 1280, height: 800, maxBar: 48, scheme: 'dark' },
] as const

for (const c of cases) {
  test(`reports toolbar is slim and its overlay does not shift content (${c.width}px, ${c.scheme})`, async ({ page, api }) => {
    await page.setViewportSize({ width: c.width, height: c.height })
    await page.emulateMedia({ colorScheme: c.scheme, reducedMotion: 'reduce' })
    if (c.scheme === 'dark') await page.addInitScript(() => document.documentElement.setAttribute('data-color-scheme', 'dark'))
    const form = seed(api)
    await page.goto(`/forms/${form.id}/reports`)
    const filters = page.getByRole('button', { name: /Filters/ })
    await expect(filters).toBeVisible()
    const heading = page.getByRole('heading', { name: /Views/ })
    await expect(heading).toBeVisible()

    // Closed state: one slim row, no sticky behaviour, at most 12px below it.
    const bar = await page.locator('.rf-bar').boundingBox()
    expect(bar!.height).toBeLessThanOrEqual(c.maxBar)
    const rf = await page.locator('.rf').boundingBox()
    expect(rf!.height).toBeLessThanOrEqual(c.maxBar)
    const rfStyle = await page.locator('.rf').evaluate((e) => {
      const s = getComputedStyle(e)
      return { position: s.position, mb: parseFloat(s.marginBottom) }
    })
    expect(rfStyle.position).not.toBe('sticky')
    expect(rfStyle.mb).toBeLessThanOrEqual(12)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(c.width)
    // No "Showing ..." paragraph below the bar.
    await expect(page.getByText(/^Showing /)).toHaveCount(0)
    const closedY = (await heading.boundingBox())!.y
    await page.screenshot({ path: `${SHOTS}/closed-${c.width}-${c.scheme}.png` })

    // Open state: the overlay floats above the content and moves nothing.
    await filters.click()
    const panel = page.getByRole('dialog', { name: 'Filter responses' })
    await expect(panel).toBeVisible()
    const pb = await panel.boundingBox()
    if (c.width >= 641) expect(pb!.width).toBeLessThanOrEqual(360)
    else expect(pb!.height).toBeLessThanOrEqual(c.height * 0.7 + 1)
    expect((await heading.boundingBox())!.y).toBe(closedY)
    const inputs = await panel.locator('input[type="text"]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))
    expect(inputs.every((h) => Math.round(h) === 36)).toBe(true)
    await page.screenshot({ path: `${SHOTS}/open-${c.width}-${c.scheme}.png` })

    // Escape closes it, and so does an outside click.
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await filters.click()
    await expect(panel).toBeVisible()
    await page.mouse.click(c.width - 5, 5)
    await expect(panel).toHaveCount(0)
    expect((await heading.boundingBox())!.y).toBe(closedY)

    // Active filter: removable chips sit on one scrolling line.
    await filters.click()
    await panel.getByRole('textbox', { name: 'Filter value' }).fill('Pune')
    await panel.getByRole('button', { name: 'Apply filter' }).click()
    const chips = page.locator('.rf-chips')
    await expect(chips).toBeVisible()
    const chipTops = await chips.locator('.rf-chip').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
    expect(new Set(chipTops).size).toBe(1)
    await page.screenshot({ path: `${SHOTS}/filtered-${c.width}-${c.scheme}.png` })
  })
}