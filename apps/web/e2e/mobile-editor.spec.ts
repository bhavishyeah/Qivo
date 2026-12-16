import { test, expect } from './helpers/fixtures.ts'
import { addPublishedForm, choiceOptions, loginAs } from './helpers/mockApi.ts'
// Phone-sized checks for the group-1 editor fixes (375x667).
test.use({ viewport: { width: 375, height: 667 }, hasTouch: true })
const LONG = 'This is a deliberately long option that goes on and on so it has to wrap onto several lines in the builder '.repeat(2).slice(0, 150)
test.beforeEach(async ({ page }) => {
  await loginAs(page)
})
function choiceForm(api: import('./helpers/mockApi.ts').MockApi) {
  return api.addForm({ title: 'Phone form' }, [
    { label: 'Pick one', type: 'DROPDOWN', required: false, options: choiceOptions('Alpha', 'Beta') },
    { label: 'After', type: 'SHORT_TEXT', required: false },
  ])
}
test('type picker names the radio type "Single choice" with a hint', async ({ page, api }) => {
  const form = choiceForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('article').filter({ hasText: 'Pick one' }).first().click()
  await page.getByRole('button', { name: /Question type/ }).click()
  const list = page.getByRole('listbox', { name: 'Question type' })
  await expect(list.getByRole('option', { name: /Single choice/ })).toContainText('Pick one')
  await expect(list.getByRole('option', { name: /Checkboxes/ })).toContainText('Pick many')
  await expect(list.getByRole('option', { name: /Dropdown/ })).toBeVisible()
  await expect(list.getByRole('option', { name: /^Multiple choice$/ })).toHaveCount(0)
})
test('Add option keeps the new field focused; Enter adds below; Backspace removes', async ({ page, api }) => {
  const form = choiceForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.locator('article.editor-question').filter({ hasText: 'Pick one' }).first().click()
  const first = page.getByRole('textbox', { name: 'Option 1' })
  await first.click()
  await page.getByRole('button', { name: 'Add option' }).click()
  const third = page.getByRole('textbox', { name: 'Option 3' })
  await expect(third).toBeFocused()
  await page.keyboard.type('Gamma')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('textbox', { name: 'Option 4' })).toBeFocused()
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Backspace')
  await expect(page.getByRole('textbox', { name: /^Option \d$/ })).toHaveCount(3)
})
test('a 150-character option wraps inside the card with the remove button at the right edge', async ({ page, api }) => {
  const form = choiceForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.locator('article.editor-question').filter({ hasText: 'Pick one' }).first().click()
  const option = page.getByRole('textbox', { name: 'Option 1' })
  await option.fill(LONG)
  const m = await option.evaluate((el) => ({ h: el.clientHeight, sw: el.scrollWidth, cw: el.clientWidth }))
  expect(m.h).toBeGreaterThan(40)
  expect(m.sw).toBeLessThanOrEqual(m.cw)
  const cardBox = (await page.locator('article.editor-question.active-card').boundingBox())!
  const remove = (await page.getByRole('button', { name: 'Remove option 1' }).boundingBox())!
  expect(remove.x + remove.width).toBeGreaterThan(cardBox.x + cardBox.width - 48)
  expect(remove.width).toBeGreaterThanOrEqual(36)
  await page.locator('article.editor-question').filter({ hasText: 'After' }).click()
  const rows = page.locator('article.editor-question').filter({ hasText: 'Pick one' }).locator('.editor-summary-option')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText('This is a deliberately long')
})
test('a new question has a ghost title, the description row, and a red remove button', async ({ page, api }) => {
  const form = choiceForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('toolbar', { name: 'Add to form' }).getByRole('button', { name: 'Add question', exact: true }).click()
  const title = page.getByRole('textbox', { name: 'Question title' })
  await expect(title).toHaveText('')
  await expect(title).toHaveAttribute('data-placeholder', 'Untitled question')
  await expect(title).toBeFocused()
  const desc = page.getByRole('textbox', { name: 'Description' })
  await expect(desc).toBeVisible()
  await page.getByRole('button', { name: 'Remove description' }).click()
  await expect(desc).toHaveCount(0)
})
test('publishing is blocked while a question has no title', async ({ page, api }) => {
  const form = choiceForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('toolbar', { name: 'Add to form' }).getByRole('button', { name: 'Add question', exact: true }).click()
  await page.getByRole('button', { name: 'Publish' }).first().click()
  await expect(page.getByText(/Question 3 has no title/)).toBeVisible()
  expect(api.callsTo('POST', /\/publish$/)).toHaveLength(0)
})
test('the open card moves below the header and the add bar hides while the keyboard is open', async ({ page, api }) => {
  await page.addInitScript(() => {
    const target = new EventTarget()
    const fake = Object.assign(target, { height: window.innerHeight, offsetTop: 0, width: window.innerWidth, scale: 1, offsetLeft: 0, pageTop: 0, pageLeft: 0 })
    Object.defineProperty(window, 'visualViewport', { value: fake, configurable: true })
    ;(window as unknown as { __kb: (h: number) => void }).__kb = (h: number) => {
      fake.height = window.innerHeight - h
      target.dispatchEvent(new Event('resize'))
    }
  })
  const questions = Array.from({ length: 8 }, (_, i) => ({ label: `Question number ${i + 1}`, type: 'SHORT_TEXT', required: false }))
  const form = api.addForm({ title: 'Long form' }, questions)
  await page.goto(`/forms/${form.id}/edit`)
  const last = page.locator('article.editor-question').filter({ hasText: 'Question number 8' })
  await last.click()
  await expect(last).toHaveClass(/active-card/)
  await page.waitForTimeout(600)
  const top = await last.evaluate((el) => el.getBoundingClientRect().top)
  expect(top).toBeGreaterThan(40)
  expect(top).toBeLessThan(260)
  const toolbar = page.getByRole('toolbar', { name: 'Add to form' })
  await expect(toolbar).toBeVisible()
  await page.getByRole('textbox', { name: 'Question title' }).focus()
  await page.evaluate(() => (window as unknown as { __kb: (h: number) => void }).__kb(290))
  await expect(toolbar).toBeHidden()
  await expect(page.locator('.editor-keyboard-spacer')).toHaveCSS('height', '290px')
  await expect
    .poll(() => page.getByRole('textbox', { name: 'Question title' }).evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(667 - 290)
  await page.evaluate(() => (window as unknown as { __kb: (h: number) => void }).__kb(0))
  await expect(toolbar).toBeVisible()
})
test.describe('live dropdown and exact accent', () => {
  const accents: Array<[string, string, string]> = [
    ['#60003d', 'rgb(96, 0, 61)', 'rgb(255, 255, 255)'],
    ['#ffeb3b', 'rgb(255, 235, 59)', 'rgb(15, 23, 42)'],
    ['#ff0000', 'rgb(255, 0, 0)', 'rgb(255, 255, 255)'],
  ]
  for (const [hex, rgb] of accents) {
    test(`submit button is exactly ${hex}`, async ({ page, api }) => {
      const form = addPublishedForm(api, { title: 'Accent', settings: { collectEmail: false, allowMultipleResponses: true, theme: { accentColor: hex } } }, [
        { label: 'Colour', type: 'DROPDOWN', required: true, options: choiceOptions('Red', LONG) },
      ])
      await page.goto(`/f/${form.slug}`)
      const submit = page.getByRole('button', { name: 'Submit response' })
      await expect(submit).toHaveCSS('background-color', rgb)
      await expect(submit).toHaveCSS('opacity', '1')
      await page.screenshot({ path: `test-results/accent-${hex.slice(1)}.png` })
    })
  }
  test('the dropdown is the custom sheet, wraps long text and submits the option value', async ({ page, api }) => {
    const form = addPublishedForm(api, { title: 'Drop' }, [
      { label: 'Colour', type: 'DROPDOWN', required: true, options: choiceOptions('Red', LONG) },
    ])
    await page.goto(`/f/${form.slug}`)
    await expect(page.locator('select')).toHaveCount(0)
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('alert')).toContainText('Please answer: Colour')
    const trigger = page.getByRole('button', { name: /Colour/ })
    await expect(trigger).toContainText('Choose')
    await trigger.click()
    const sheet = page.getByRole('listbox')
    await expect(sheet).toHaveAttribute('data-sheet', 'true')
    const longOpt = sheet.getByRole('option', { name: /deliberately long/ })
    expect((await longOpt.boundingBox())!.height).toBeGreaterThan(44)
    await longOpt.click()
    await expect(trigger).toContainText('deliberately long')
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    const [post] = api.callsTo('POST', /\/responses$/)
    expect(JSON.stringify(post?.body?.answers)).toContain('this_is_a_deliberately')
  })
})
