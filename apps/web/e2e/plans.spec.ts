import { test, expect } from './helpers/fixtures.ts'

test.describe('plans page', () => {
  test('renders all three plan cards with honest copy', async ({ page }) => {
    await page.goto('/plans')

    await expect(page.getByRole('heading', { name: 'Plans', level: 1 })).toBeVisible()
    await expect(page.getByText('Qivo Free')).toBeVisible()
    await expect(page.getByText('Qivo Pass')).toBeVisible()
    await expect(page.getByText('Qivo for Institutions')).toBeVisible()
    await expect(page.getByText('Billing opens soon').first()).toBeVisible()

    // Honest copy: free limits spelled out.
    await expect(page.getByText(/4 published forms/i).first()).toBeVisible()
    await expect(page.getByText(/99/).first()).toBeVisible()
  })

  test('shows the comparison table and the fairness note', async ({ page }) => {
    await page.goto('/plans')

    const table = page.getByRole('table')
    await expect(table).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Free' })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Pass' })).toBeVisible()
    await expect(table.getByRole('columnheader', { name: 'Institutions' })).toBeVisible()
    await expect(table.getByRole('rowheader', { name: 'Webhooks' })).toBeVisible()

    await expect(page.getByRole('heading', { name: 'How we keep it fair' })).toBeVisible()
  })

  test('the landing footer links to /plans', async ({ page }) => {
    await page.goto('/')
    const footer = page.locator('footer').last()
    await expect(footer.getByRole('link', { name: 'Plans' })).toHaveAttribute('href', '/plans')
  })
})
