import { test, expect } from './helpers/fixtures.ts'
import { loginAs, freeAtFormLimit, passEntitlements } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

test.describe('plan-locked controls', () => {
  test('Free plan at 4/4 forms locks the publish button with a hint', async ({ page, api }) => {
    api.entitlements = freeAtFormLimit()
    const form = api.addForm({ title: 'Fifth form' })

    await page.goto(`/forms/${form.id}/edit`)

    const publish = page.getByRole('button', { name: 'Publish', exact: true })
    await expect(publish).toBeVisible()
    await expect(publish).toHaveAttribute('aria-disabled', 'true')

    // The hint explains the limit and links to the plans page.
    await expect(page.getByText(/Free accounts can have 4 live forms/i)).toBeVisible()
    await expect(page.getByRole('link', { name: 'See plans' }).first()).toHaveAttribute('href', '/plans')

    // Clicking the locked button does not publish.
    await publish.click({ force: true })
    await expect(api.callsTo('POST', /\/publish$/)).toHaveLength(0)
  })

  test('a Pass holder can publish the same form', async ({ page, api }) => {
    api.entitlements = passEntitlements()
    const form = api.addForm({ title: 'Pass form' })

    await page.goto(`/forms/${form.id}/edit`)

    const publish = page.getByRole('button', { name: 'Publish', exact: true })
    await expect(publish).toBeVisible()
    await expect(publish).not.toHaveAttribute('aria-disabled', 'true')

    await publish.click()
    await expect(page.getByRole('heading', { name: 'Your form is published' })).toBeVisible()
    expect(api.callsTo('POST', /\/publish$/)).toHaveLength(1)
  })
})
