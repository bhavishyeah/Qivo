import { test, expect } from './helpers/fixtures.ts'
import { loginAs, orgBillingEntitlements } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

test.describe('grace and lapse banners', () => {
  test('a GRACE billing state shows the grace banner on the dashboard', async ({ page, api }) => {
    api.entitlements = orgBillingEntitlements('GRACE')
    api.addForm({ title: 'Campus fest' })

    await page.goto('/dashboard')

    const banner = page.locator('.plan-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toHaveText(/past due/)
    await expect(banner).toHaveText(/keeps working|Everything keeps working/)

    // Dismissal is per day: the banner can be closed.
    await banner.getByRole('button', { name: 'Dismiss banner' }).click()
    await expect(banner).toHaveCount(0)
  })

  test('a LAPSED billing state shows the lapsed banner', async ({ page, api }) => {
    api.entitlements = orgBillingEntitlements('LAPSED')
    api.addForm({ title: 'Campus fest' })

    await page.goto('/dashboard')

    const banner = page.locator('.plan-banner')
    await expect(banner).toBeVisible()
    await expect(banner).toHaveText(/has lapsed/)
    await expect(banner).toHaveText(/still live/i)
  })

  test('an OK billing state shows no banner', async ({ page, api }) => {
    api.addForm({ title: 'Campus fest' })
    await page.goto('/dashboard')
    await expect(page.locator('.plan-banner')).toHaveCount(0)
  })
})
