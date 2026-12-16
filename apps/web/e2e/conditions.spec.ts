import { test, expect } from './helpers/fixtures.ts'
import { choiceOptions, loginAs } from './helpers/mockApi.ts'

// Multi-value / multi-rule conditions on a phone (375x667).
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true })

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function conditionForm(api: import('./helpers/mockApi.ts').MockApi) {
  return api.addForm({ title: 'Logic form' }, [
    { label: 'Pick one', type: 'SINGLE_CHOICE', required: false, options: choiceOptions('Alpha', 'Beta', 'Gamma') },
    { label: 'Your name', type: 'SHORT_TEXT', required: false },
    { label: 'Follow up', type: 'SHORT_TEXT', required: false },
  ])
}

test('builds an "is any of" rule from the options checklist and shows the summary', async ({ page, api }) => {
  const form = conditionForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  const card = page.locator('article.editor-question').filter({ hasText: 'Follow up' }).first()
  await card.click()
  await card.getByRole('button', { name: '+ Add condition' }).click()
  await card.getByRole('button', { name: '+ Add condition' }).click()

  // Point rule 1 at the choice question; the options become a checklist.
  await card.getByRole('button', { name: 'Condition question' }).click()
  await page.getByRole('option', { name: 'Pick one' }).click()
  const group = card.getByRole('group', { name: 'Show when the answer is' })
  await expect(group).toBeVisible()
  await group.getByLabel('Alpha').check()
  await group.getByLabel('Beta').check()

  // No horizontal scroll at 375px.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)

  await card.getByRole('button', { name: '+ Add another condition' }).click()
  await expect(card.getByRole('radio', { name: 'ANY' })).toHaveAttribute('aria-checked', 'true')
  await card.getByRole('radio', { name: 'ALL' }).click()
  await card.getByRole('button', { name: 'Remove condition' }).last().click()
  await card.getByRole('button', { name: 'Done' }).click()
  await expect(card.locator('.editor-condition-summary')).toContainText('Pick one is Alpha or Beta')
})
