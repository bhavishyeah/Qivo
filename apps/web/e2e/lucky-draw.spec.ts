import { test, expect } from './helpers/fixtures.ts'
import { loginAs } from './helpers/mockApi.ts'
import type { Page } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function seed(api: import('./helpers/mockApi.ts').MockApi) {
  const form = api.addForm({ title: 'Annual fest', status: 'PUBLISHED' }, [
    { label: 'Full name', type: 'SHORT_TEXT', required: true },
    { label: 'City', type: 'SHORT_TEXT', required: false },
  ])
  const [name, city] = api.questionsOf(form.id).map((q) => q.id)
  api.responses.set(
    form.id,
    Array.from({ length: 10 }, (_, i) => ({
      id: `resp_${i}`,
      submittedAt: new Date(Date.UTC(2026, 11, 1, 10, i)).toISOString(),
      answers: { [name!]: `Person ${i}`, [city!]: 'Pune' },
      metadata: null,
    })),
  )
  return form
}

// The Lucky draw action lives in the Reports filter popover (bottom sheet on phones).
async function openLuckyDraw(page: Page) {
  await page.getByRole('button', { name: /Filters/ }).click()
  await page.getByRole('button', { name: 'Lucky draw' }).click()
}

test('lucky draw: pick 6 winners, reveal, CSV, winners badge and past draws', async ({ page, api }) => {
  const form = seed(api)
  await page.goto(`/forms/${form.id}/reports`)
  await openLuckyDraw(page)

  const dialog = page.getByRole('dialog', { name: 'Lucky draw' })
  await expect(dialog.getByText(/picks winners at random from the eligible responses/)).toBeVisible()
  await expect(dialog.getByTestId('lucky-eligible')).toHaveText('10 eligible responses')
  await expect(dialog.getByLabel('Number of winners')).toHaveValue('6')
  await dialog.getByRole('button', { name: 'Draw winners' }).click()
  await expect(dialog.getByText(/^Response #\d+ \u00b7/)).toHaveCount(6, { timeout: 15_000 })
  await expect(dialog.getByRole('status')).toHaveText('6 winners drawn')
  await expect(dialog.getByText('City: Pune').first()).toBeVisible()
  await expect(dialog.getByText('Saved', { exact: true })).toBeVisible()
  expect(api.callsTo('POST', /\/draws$/).at(-1)?.body).toMatchObject({ winnerCount: 6 })
  const download = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download winners CSV' }).click()
  expect((await download).suggestedFilename()).toBe('annual-fest-winners.csv')
  await dialog.getByRole('button', { name: 'Draw again' }).click()
  await expect(dialog.getByRole('region', { name: 'Past draws' }).getByText('6 of 10')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close dialog' }).click()

  // The Responses page no longer has the button, but still shows the badges and the filter.
  await page.goto(`/forms/${form.id}/responses`)
  await expect(page.getByRole('button', { name: 'Lucky draw' })).toHaveCount(0)
  await expect(page.locator('.winner-badge')).toHaveCount(6)
  await page.getByLabel('Winners only').check()
  await expect(page.locator('.rs-row')).toHaveCount(6)

  // Reopen a saved draw from the Reports page.
  await page.goto(`/forms/${form.id}/reports`)
  await openLuckyDraw(page)
  await dialog.getByRole('region', { name: 'Past draws' }).getByRole('button', { name: /6 of 10/ }).click()
  await expect(dialog.getByText(/^Response #\d+ \u00b7/)).toHaveCount(6)
})

test('lucky draw dialog is a bottom sheet on a phone screen', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const form = seed(api)
  await page.goto(`/forms/${form.id}/reports`)
  await openLuckyDraw(page)
  const dialog = page.getByRole('dialog', { name: 'Lucky draw' })
  await expect(dialog.getByTestId('lucky-eligible')).toHaveText('10 eligible responses')
  await dialog.getByRole('button', { name: 'Draw winners' }).click()
  await expect(dialog.getByText(/^Response #\d+ \u00b7/)).toHaveCount(6)
  const box = await dialog.boundingBox()
  expect(box!.width).toBeLessThanOrEqual(375)
  expect(box!.y + box!.height).toBeGreaterThan(730)
  expect(box!.height).toBeLessThanOrEqual(740 * 0.9 + 1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
})
