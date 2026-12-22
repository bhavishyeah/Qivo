import { test, expect } from './helpers/fixtures.ts'
import { choiceOptions, loginAs } from './helpers/mockApi.ts'
test.beforeEach(async ({ page }) => {
  await loginAs(page)
})
test.use({ viewport: { width: 375, height: 740 }, hasTouch: true })
test('reports filter builds several rules with any/all in the 375px sheet', async ({ page, api }) => {
  const form = api.addForm({ title: 'Annual fest registration', status: 'PUBLISHED' }, [
    { label: 'Full name', type: 'SHORT_TEXT', required: true },
    { label: 'City', type: 'SHORT_TEXT', required: false },
    { label: 'Plan', type: 'SINGLE_CHOICE', required: false, options: choiceOptions('Basic', 'Pro', 'Team') },
  ])
  const [, city, plan] = api.questionsOf(form.id).map((q) => q.id)
  api.responses.set(form.id, [
    { id: 'r1', submittedAt: new Date(Date.UTC(2026, 9, 15, 0, 8)).toISOString(), answers: { [city!]: 'Pune', [plan!]: 'Basic' }, metadata: null },
  ])
  await page.goto(`/forms/${form.id}/reports`)
  const filters = page.getByRole('button', { name: /Filters/ })
  await expect(filters).toBeVisible()
  // Closed toolbar stays slim.
  expect((await page.locator('.rf').boundingBox())!.height).toBeLessThanOrEqual(48)
  await filters.click()
  const sheet = page.getByRole('dialog', { name: 'Filter responses' })
  await expect(sheet).toBeVisible()
  // Rule 1: first question equals Pune (set to City below). Rule 2: Plan is one of Basic, Pro.
  await sheet.getByRole('button', { name: /Rule 1 question/ }).click()
  await page.getByRole('option', { name: 'City' }).click()
  await sheet.getByRole('textbox', { name: 'Rule 1 value' }).fill('Pune')
  await sheet.getByRole('button', { name: '+ Add rule' }).click()
  await sheet.getByRole('button', { name: /Rule 2 question/ }).click()
  await page.getByRole('option', { name: 'Plan' }).click()
  await sheet.getByRole('checkbox', { name: 'Basic' }).check()
  await sheet.getByRole('checkbox', { name: 'Pro' }).check()
  await sheet.getByRole('button', { name: 'Any rule' }).click()
  // The rule list is capped at 5.
  for (let i = 0; i < 3; i++) await sheet.getByRole('button', { name: '+ Add rule' }).click()
  await expect(sheet.getByRole('button', { name: /Rule limit reached/ })).toBeDisabled()
  await sheet.getByRole('button', { name: 'Remove rule 5' }).click()
  await sheet.getByRole('button', { name: 'Remove rule 4' }).click()
  await sheet.getByRole('button', { name: 'Remove rule 3' }).click()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  await page.screenshot({ path: 'c:/Qivo/.agents/tasks/qivo-ops-batch/screens/g2-rules-375.png' })
  await sheet.getByRole('button', { name: 'Apply filter' }).click()
  await expect(page.getByRole('button', { name: /Filters \(2 active\)/ })).toBeVisible()
  await expect.poll(() => api.callsTo('GET', /\/report$/).at(-1)?.query.get('match')).toBe('any')
  const rules = JSON.parse(api.callsTo('GET', /\/report$/).at(-1)!.query.get('rules')!)
  expect(rules).toEqual([
    { questionId: city, operator: 'equals', value: 'Pune' },
    { questionId: plan, operator: 'in', values: ['basic', 'pro'] },
  ])
  // Chips (match mode plus one per rule) sit on one scrolling line and the toolbar stays slim.
  const chips = page.locator('.rf-chips .rf-chip')
  await expect(chips).toHaveCount(3)
  const tops = await chips.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(1)
  expect((await page.locator('.rf-bar').boundingBox())!.height).toBeLessThanOrEqual(48)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  // Removing one chip keeps the other rule.
  await page.getByRole('button', { name: /Remove filter: City/ }).click()
  await expect
    .poll(() => JSON.parse(api.callsTo('GET', /\/report$/).at(-1)!.query.get('rules') ?? '[]').length)
    .toBe(1)
})
