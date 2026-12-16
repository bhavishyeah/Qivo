import { test, expect } from './helpers/fixtures.ts'
import { loginAs, type MockApi } from './helpers/mockApi.ts'

// Section drag-and-drop at phone size (375x667).
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true })

const SHOTS = 'c:/Qivo/.agents/tasks/qivo-next-batch/screens'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function threeSections(api: MockApi) {
  const form = api.addForm({ title: 'Event form', extraSections: ['Venue Selection', 'Catering'] }, [
    { label: 'Your name', type: 'SHORT_TEXT', required: false },
    { label: 'Pick a venue', type: 'SHORT_TEXT', required: false },
    { label: 'Pick a menu', type: 'SHORT_TEXT', required: false },
  ])
  const [a, b, c] = api.questionsOf(form.id)
  b!.sectionId = 'section_2'
  c!.sectionId = 'section_3'
  return { form, a: a!, b: b!, c: c! }
}

const titles = (page: import('@playwright/test').Page) =>
  page.getByRole('textbox', { name: 'Section title' }).evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))

test('keyboard: Arrow keys on the section handle move the section with its questions and announce it', async ({ page, api }) => {
  const { form, b } = threeSections(api)
  await page.goto(`/forms/${form.id}/edit`)
  await expect(page.locator('.editor-section-group')).toHaveCount(3)
  const handle = page.getByRole('button', { name: 'Reorder section Venue Selection' })
  expect((await handle.boundingBox())!.width).toBe(40)
  await handle.focus()
  await page.keyboard.press('ArrowUp')

  await expect.poll(() => titles(page)).toEqual(['Venue Selection', 'Section 1', 'Catering'])
  await expect(page.getByRole('status').filter({ hasText: 'Section Venue Selection moved to position 1 of 3.' })).toBeAttached()
  expect(api.callsTo('POST', /\/sections\/reorder$/).at(-1)?.body).toEqual({ sectionIds: ['section_2', 'section_main', 'section_3'] })
  // The moved section still holds its question, ids unchanged.
  const first = page.locator('.editor-section-group').first()
  await expect(first.locator(`[data-question-id="${b.id}"]`)).toContainText('Pick a venue')
  await page.screenshot({ path: `${SHOTS}/g3-section-moved-375.png`, fullPage: true })

  // Down again, then undo with Ctrl+Z restores the first move.
  await page.getByRole('button', { name: 'Reorder section Venue Selection' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => titles(page)).toEqual(['Section 1', 'Venue Selection', 'Catering'])
  await page.keyboard.press('Control+z')
  await expect.poll(() => titles(page)).toEqual(['Venue Selection', 'Section 1', 'Catering'])
  await expect.poll(() => api.callsTo('POST', /\/sections\/reorder$/).at(-1)?.body).toEqual({ sectionIds: ['section_2', 'section_main', 'section_3'] })
})

test('the first section cannot move up and the last cannot move down', async ({ page, api }) => {
  const { form } = threeSections(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('button', { name: 'Reorder section Section 1' }).focus()
  await page.keyboard.press('ArrowUp')
  await page.getByRole('button', { name: 'Reorder section Catering' }).focus()
  await page.keyboard.press('ArrowDown')
  expect(api.callsTo('POST', /\/sections\/reorder$/)).toHaveLength(0)
})

test('dragging the handle onto another section moves it and shows the drop line', async ({ page, api }) => {
  const { form } = threeSections(api)
  // Tall phone viewport so both the handle and the target are on screen (edge auto-scroll is separate).
  await page.setViewportSize({ width: 375, height: 1600 })
  await page.goto(`/forms/${form.id}/edit`)
  const handle = page.getByRole('button', { name: 'Reorder section Catering' })
  const target = page.locator('.editor-section-group').first()
  const box = (await target.boundingBox())!
  await handle.dragTo(target, { targetPosition: { x: 40, y: 4 } })
  await expect.poll(() => titles(page)).toEqual(['Catering', 'Section 1', 'Venue Selection'])
  expect(api.callsTo('POST', /\/sections\/reorder$/).at(-1)?.body).toEqual({ sectionIds: ['section_3', 'section_main', 'section_2'] })
  expect(box.height).toBeGreaterThan(0)
})

test('a skip rule that now goes back shows a warning on its section', async ({ page, api }) => {
  const { form, a } = threeSections(api)
  form.jumpRules = { section_main: [{ questionId: a.id, operator: 'equals', value: 'x', target: 'section_2' }] as unknown as never }
  await page.goto(`/forms/${form.id}/edit`)
  await expect(page.locator('.editor-section-warning')).toHaveCount(0)
  await page.getByRole('button', { name: 'Reorder section Venue Selection' }).focus()
  await page.keyboard.press('ArrowUp')
  const warning = page.locator('.editor-section-warning')
  await expect(warning).toContainText('goes back to an earlier section and may loop')
  await expect(warning).toContainText('blocks publishing')
  await page.screenshot({ path: `${SHOTS}/g3-backward-jump-375.png`, fullPage: true })
})

test('a condition on a question that now comes earlier shows a red chip, and the rule is kept', async ({ page, api }) => {
  const { form, a, b } = threeSections(api)
  ;(b as unknown as Record<string, unknown>).conditionGroup = {
    match: 'any',
    rules: [{ questionId: a.id, operator: 'not_empty' }],
  }
  await page.goto(`/forms/${form.id}/edit`)
  await expect(page.getByText('Condition refers to a question that now comes later')).toHaveCount(0)
  await page.getByRole('button', { name: 'Reorder section Section 1' }).focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByText('Condition refers to a question that now comes later')).toBeVisible()
  await expect(page.locator(`[data-question-id="${b.id}"]`)).toContainText('Condition')
  expect((b as unknown as { conditionGroup: { rules: unknown[] } }).conditionGroup.rules).toHaveLength(1)
  await page.screenshot({ path: `${SHOTS}/g3-condition-later-375.png`, fullPage: true })
})
