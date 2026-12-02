import { test, expect } from './helpers/fixtures.ts'

test.describe('legal pages', () => {
  for (const [path, heading] of [
    ['/privacy', 'Privacy Policy'],
    ['/terms', 'Terms of Service'],
  ] as const) {
    test(`${path} renders`, async ({ page }) => {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
      await expect(page.getByText(/Last updated:/)).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Contents' })).toBeVisible()
    })
  }

  test('landing footer and signup consent link to the pages', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.l-footer-links').getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    await expect(page.locator('.l-footer-links').getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
    await page.goto('/signup')
    await expect(page.locator('.auth-consent').getByRole('link', { name: 'Terms' })).toHaveAttribute('href', '/terms')
    await expect(page.locator('.auth-consent').getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
  })
})
