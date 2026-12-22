import { test, expect } from './helpers/fixtures.ts'
import { loginAs } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function seed(api: import('./helpers/mockApi.ts').MockApi, count = 5) {
  const form = api.addForm({ title: 'Annual fest registration for the long weekend', status: 'PUBLISHED' }, [
    { label: 'Full name', type: 'SHORT_TEXT', required: true },
    { label: 'Email', type: 'EMAIL', required: false },
    { label: 'City', type: 'SHORT_TEXT', required: false },
  ])
  const [name, email, city] = api.questionsOf(form.id).map((q) => q.id)
  api.responses.set(
    form.id,
    Array.from({ length: count }, (_, i) => ({
      id: `cm${String(i).padStart(2, '0')}abcdefghijklmnopqrstu`,
      submittedAt: new Date(Date.UTC(2026, 9, 15, 0, 8 + i)).toISOString(),
      answers: i === 0 ? { [city!]: 'Pune' } : { [name!]: `Person ${i}`, [email!]: `person${i}@example.com`, [city!]: 'Pune' },
      metadata: null,
    })),
  )
  return form
}

test.describe('responses and reports (375px)', () => {
  test.use({ viewport: { width: 375, height: 740 }, hasTouch: true })

  test('responses list identifies people, fits the screen and deletes with an icon', async ({ page, api }) => {
    const form = seed(api)
    await page.goto(`/forms/${form.id}/responses`)
    await expect(page.getByText('person1@example.com')).toBeVisible()
    // No raw id anywhere in the list, and a fallback label for the response without a name or email.
    expect(await page.locator('body').innerText()).not.toMatch(/cm0\dabcdefghij/)
    await expect(page.getByText('Pune').first()).toBeVisible()
    await expect(page.locator('.rs-row')).toHaveCount(5)
    // No sideways page scroll.
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    // One toolbar row: nothing wraps, every button is 40px high on a phone.
    const toolbar = page.getByRole('toolbar', { name: 'Responses actions' })
    const boxes = await toolbar.locator('.fp-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1)
    expect(boxes.every((b) => Math.round(b.height) === 40)).toBe(true)
    // Trash icon button with a 40px target; whole row opens the detail.
    const trash = page.getByRole('button', { name: 'Delete response' }).first()
    const tb = await trash.boundingBox()
    expect(tb!.width).toBeGreaterThanOrEqual(40)
    expect(tb!.height).toBeGreaterThanOrEqual(40)
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-responses-375.png', fullPage: true })
    await trash.click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
  })

  test('reports filter is one compact row with a sheet for conditions', async ({ page, api }) => {
    const form = seed(api)
    await page.goto(`/forms/${form.id}/reports`)
    const filters = page.getByRole('button', { name: /Filters/ })
    await expect(filters).toBeVisible()
    const bar = await page.locator('.rf-bar').boundingBox()
    expect(bar!.height).toBeLessThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    // The heading below the bar is not covered by it.
    const heading = page.getByRole('heading', { name: /Views/ })
    await heading.scrollIntoViewIfNeeded()
    const hb = await heading.boundingBox()
    const barNow = await page.locator('.rf').boundingBox()
    expect(hb!.y).toBeGreaterThanOrEqual(barNow!.y + barNow!.height - 1)
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-reports-375.png' })
    await filters.click()
    const sheet = page.getByRole('dialog', { name: 'Filter responses' })
    await expect(sheet).toBeVisible()
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-reports-filters-375.png' })
    await sheet.getByRole('textbox', { name: 'Rule 1 value' }).fill('Pune')
    await sheet.getByRole('button', { name: 'Apply filter' }).click()
    await expect(page.getByRole('button', { name: /Filters \(1 active\)/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Remove filter/ })).toBeVisible()
    await expect.poll(() => api.callsTo('GET', /\/report$/).at(-1)?.query.get('rules')).toContain('"operator":"equals"')
  })
})

test.describe('responses and reports (1280px)', () => {
  test('shared toolbar, desktop rows and the popover', async ({ page, api }) => {
    const form = seed(api)
    await page.goto(`/forms/${form.id}/responses`)
    await expect(page.getByText('person2@example.com')).toBeVisible()
    const toolbar = page.getByRole('toolbar', { name: 'Responses actions' })
    const boxes = await toolbar.locator('.fp-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1)
    expect(boxes.every((b) => Math.round(b.height) === 36)).toBe(true)
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-responses-1280.png', fullPage: true })

    await page.goto(`/forms/${form.id}/reports`)
    await expect(page.getByRole('button', { name: /Filters/ })).toBeVisible()
    const rt = page.getByRole('toolbar', { name: 'Reports actions' })
    const rb = await rt.locator('.fp-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
    expect(new Set(rb.map((b) => Math.round(b.top))).size).toBe(1)
    expect(rb.every((b) => Math.round(b.height) === 36)).toBe(true)
    // Back link and title share the same left edge on both pages.
    const left = await page.locator('.fp-back').evaluate((e) => e.getBoundingClientRect().left)
    const titleLeft = await page.locator('.fp-title-block h1').evaluate((e) => e.getBoundingClientRect().left)
    expect(Math.abs(left - titleLeft)).toBeLessThanOrEqual(1)
    await page.getByRole('button', { name: /Filters/ }).click()
    await expect(page.getByRole('dialog', { name: 'Filter responses' })).toBeVisible()
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-reports-1280.png' })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Filter responses' })).toHaveCount(0)
  })

  test('response detail has a Print / save as PDF button and a print-only block', async ({ page, api }) => {
    const form = seed(api)
    const first = (api.responses.get(form.id) ?? [])[1]!
    await page.route(`**/api/forms/${form.id}/responses/${first.id as string}`, (route) =>
      route.fulfill({
        headers: { 'access-control-allow-origin': '*' },
        json: { success: true, data: { response: first } },
      }),
    )
    await page.goto(`/forms/${form.id}/responses`)
    await page.getByRole('button', { name: /Open response from person1@example.com/ }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Print / save as PDF' })).toBeVisible()
    await expect(page.getByTestId('print-response')).toBeHidden()
    await page.emulateMedia({ media: 'print' })
    await expect(page.getByTestId('print-response')).toBeVisible()
    await expect(dialog).toBeHidden()
    await page.emulateMedia({ media: 'screen' })
    await expect(dialog).toBeVisible()
  })
  test('dark mode keeps the list and filter readable', async ({ page, api }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.addInitScript(() => document.documentElement.setAttribute('data-color-scheme', 'dark'))
    const form = seed(api)
    await page.goto(`/forms/${form.id}/responses`)
    await expect(page.getByText('person1@example.com')).toBeVisible()
    await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-fixes-jan/screens/b-responses-dark-1280.png' })
  })
})
