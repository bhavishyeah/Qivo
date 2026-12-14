import { test, expect } from './helpers/fixtures.ts'
import { loginAs } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

test('institution type is the custom Select and opens as a bottom sheet on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 })
  await page.goto('/organisations/register')
  const trigger = page.getByLabel('Type *', { exact: false })
  await expect(trigger).toHaveAttribute('aria-haspopup', 'listbox')
  await expect(page.locator('select')).toHaveCount(0)
  await trigger.click()
  const sheet = page.getByRole('listbox')
  await expect(sheet).toHaveAttribute('data-sheet', 'true')
  const box = await sheet.boundingBox()
  expect(Math.round(box!.y + box!.height)).toBeGreaterThanOrEqual(735)
  await sheet.getByRole('option', { name: 'University' }).click()
  await expect(trigger).toContainText('University')
})
