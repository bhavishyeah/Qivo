import { test, expect } from './helpers/fixtures.ts'
import { choiceOptions, loginAs, type MockApi } from './helpers/mockApi.ts'

// 1x1 transparent GIF, so the image editor renders without a network request.
const PIXEL =
  'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function seedForm(api: MockApi) {
  return api.addForm({ title: 'Lunch survey' }, [
    { label: 'First question', type: 'SHORT_TEXT', required: false },
    { label: 'Second question', type: 'SHORT_TEXT', required: false },
    { label: 'Third question', type: 'SHORT_TEXT', required: false },
  ])
}

const LEAVE_PROMPT =
  'Some changes could not be saved. They are kept on this device and offered for restore next time. Leave anyway?'

const toolbar = (page: import('@playwright/test').Page) => page.getByRole('toolbar', { name: 'Add to form' })
const card = (page: import('@playwright/test').Page, text: string) =>
  page.locator('article.editor-question').filter({ hasText: text })

test('adds a question from the toolbar and shows it open for editing', async ({ page, api }) => {
  const form = api.addForm({ title: 'Empty form' }, [{ label: 'Only question', type: 'SHORT_TEXT', required: false }])
  await page.goto(`/forms/${form.id}/edit`)

  await toolbar(page).getByRole('button', { name: 'Add question', exact: true }).click()

  await expect(page.getByRole('textbox', { name: 'Question title' })).toHaveText('')
  await expect(page.getByRole('textbox', { name: 'Question title' })).toHaveAttribute('data-placeholder', 'Untitled question')
  expect(api.callsTo('POST', /\/questions$/)).toHaveLength(1)
  await expect.poll(() => api.questionsOf(form.id).length).toBe(2)
})

test('typing a multi-letter option keeps focus, then adds Other and toggles required', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await toolbar(page).getByRole('button', { name: 'Add question', exact: true }).click()

  // The new choice question starts with "Option 1". Replace it letter by letter.
  const option = page.getByRole('textbox', { name: 'Option 1' })
  await option.fill('')
  await option.pressSequentially('Vegetarian thali')
  await expect(option).toHaveValue('Vegetarian thali')
  await expect(option).toBeFocused()

  await page.getByRole('button', { name: 'Add option' }).click()
  const second = page.getByRole('textbox', { name: 'Option 2' })
  await second.fill('')
  await second.pressSequentially('Rice bowl')
  await expect(second).toHaveValue('Rice bowl')
  await expect(second).toBeFocused()

  await page.getByRole('button', { name: 'add "Other"' }).click()
  await expect(page.getByText('Other...')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove "Other" option' })).toBeVisible()

  const required = page.getByRole('switch', { name: 'Required' })
  await expect(required).toHaveAttribute('aria-checked', 'false')
  await required.click()
  await expect(required).toHaveAttribute('aria-checked', 'true')

  // Autosave sends the typed labels, the Other flag and the required flag.
  await expect
    .poll(() => api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body)
    .toMatchObject({
      required: true,
      options: [{ label: 'Vegetarian thali' }, { label: 'Rice bowl' }],
      settings: { allowOther: true },
    })
})

test('inserts a new question right after the selected one', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await card(page, 'First question').click()
  await toolbar(page).getByRole('button', { name: 'Add question', exact: true }).click()

  await expect(page.locator('article.editor-question').nth(1)).toHaveClass(/active-card/)
  await expect(page.locator('article.editor-question')).toHaveCount(4)
  await expect
    .poll(() => api.questionsOf(form.id).map((q) => q.label))
    .toEqual(['First question', '', 'Second question', 'Third question'])
})

test('clicking outside the open question collapses it', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await card(page, 'Second question').click()
  await expect(page.getByRole('textbox', { name: 'Question title' })).toHaveText('Second question')

  await page.locator('.editor-form-header-title').click()

  await expect(page.getByRole('textbox', { name: 'Question title' })).toHaveCount(0)
  await expect(card(page, 'Second question')).toHaveClass(/inactive-card/)
})

test('the image menu opens on a question that has an image', async ({ page, api }) => {
  const form = api.addForm({ title: 'Image form' }, [
    {
      label: 'Which logo?',
      type: 'SHORT_TEXT',
      required: false,
      imageUrl: PIXEL,
      imageAlign: 'LEFT',
    },
  ])
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'Which logo?').click()

  await page.getByRole('button', { name: 'Image menu' }).click()

  const menu = page.getByRole('menu', { name: 'Image menu' })
  await expect(menu).toBeVisible()
  await expect(menu.getByRole('menuitemradio', { name: 'Left align' })).toHaveAttribute('aria-checked', 'true')
  await expect(menu.getByRole('menuitem', { name: 'Remove' })).toBeVisible()

  await menu.getByRole('menuitemradio', { name: 'Center align' }).click()
  await expect
    .poll(() => api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body)
    .toMatchObject({ imageAlign: 'CENTER' })
})

test('option choices are listed in the editor for a choice question', async ({ page, api }) => {
  const form = api.addForm({ title: 'Choice form' }, [
    { label: 'Pick one', type: 'SINGLE_CHOICE', required: false, options: choiceOptions('Tea', 'Coffee') },
  ])
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'Pick one').click()

  await expect(page.getByRole('textbox', { name: 'Option 1' })).toHaveValue('Tea')
  await expect(page.getByRole('textbox', { name: 'Option 2' })).toHaveValue('Coffee')
})

test('confirms adding a title block with a toast, not a pinned banner', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await toolbar(page).getByRole('button', { name: 'Add title and description' }).click()

  await expect(page.locator('.toast', { hasText: 'Title and description added.' })).toBeVisible()
  await expect(page.locator('.editor-message')).toHaveCount(0)
})

test('shows offline and back-online toasts with a dot instead of a chip', async ({ page, api, context }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Offline' })).toHaveCount(0)

  await context.setOffline(true)
  await expect(page.locator('.toast', { hasText: "You're offline. Changes will sync when you're back online." })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Offline' })).toBeVisible()
  await expect(page.getByText('Offline ⚠')).toHaveCount(0)

  await context.setOffline(false)
  await expect(page.locator('.toast').getByText('Back online', { exact: true })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Offline' })).toHaveCount(0)
})

test('the header has labelled undo, redo and preview controls and no bottom tab bar', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await expect(page.getByRole('button', { name: 'Undo' })).toBeDisabled()
  await expect(page.getByRole('button', { name: 'Redo' })).toBeDisabled()
  await expect(page.getByRole('link', { name: 'Preview' })).toBeVisible()
  await expect(page.locator('.app-bottom-nav')).toHaveCount(0)
})
test('the header card has an icon-only cover button in its top-right corner', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  const button = page.getByRole('button', { name: 'Add cover image' })
  await expect(button).toBeVisible()
  await expect(button).toHaveText('')
  const cardBox = (await page.locator('.editor-form-header-card').boundingBox())!
  const box = (await button.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(40)
  expect(cardBox.x + cardBox.width - (box.x + box.width)).toBeLessThanOrEqual(10)
  expect(box.y - cardBox.y).toBeLessThanOrEqual(10)
  const style = await button.evaluate((el) => {
    const s = getComputedStyle(el)
    return { border: s.borderTopWidth, bg: s.backgroundColor }
  })
  expect(style.border).toBe('0px')
  expect(style.bg).toBe('rgba(0, 0, 0, 0)')
  // The title starts close to the top of the card (no empty banner row above it).
  const titleBox = (await page.locator('.editor-form-header-title').boundingBox())!
  expect(titleBox.y - cardBox.y).toBeLessThan(40)
})

test('each section row is one line: name, + and trash icon buttons', async ({ page, api }) => {
  const form = api.addForm({ title: 'Two sections', extraSections: ['Second section'] }, [
    { label: 'Alpha', type: 'SHORT_TEXT', required: false },
    { label: 'Beta', type: 'SHORT_TEXT', required: false },
  ])
  api.questionsOf(form.id)[1]!.sectionId = 'section_2'
  await page.goto(`/forms/${form.id}/edit`)

  await expect(page.getByRole('button', { name: 'Add question', exact: true })).toHaveCount(2 + 1)
  const row = page.locator('.editor-section-row').nth(1)
  const input = (await row.getByRole('textbox', { name: 'Section title' }).boundingBox())!
  const plus = (await row.getByRole('button', { name: 'Add question' }).boundingBox())!
  const trash = (await row.getByRole('button', { name: 'Delete section' }).boundingBox())!
  expect(plus.width).toBe(40)
  expect(trash.width).toBe(40)
  expect(Math.abs(plus.y + plus.height / 2 - (input.y + input.height / 2))).toBeLessThanOrEqual(2)
  expect(Math.abs(trash.y + trash.height / 2 - (plus.y + plus.height / 2))).toBeLessThanOrEqual(1)
  expect(plus.x).toBeLessThan(trash.x)
  await expect(page.getByRole('button', { name: '+ Question in this section' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: '+ Add question' })).toHaveCount(0)

  // No selected question: the + appends to the end of THIS section.
  await row.getByRole('button', { name: 'Add question' }).click()
  await expect.poll(() => api.callsTo('POST', /\/questions$/).at(-1)?.body).toMatchObject({ sectionId: 'section_2' })
})

test('the + in a section row inserts after the selected question of that section', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await card(page, 'First question').click()
  await page.locator('.editor-section-row').first().getByRole('button', { name: 'Add question' }).click()

  await expect
    .poll(() => api.questionsOf(form.id).map((q) => q.label))
    .toEqual(['First question', '', 'Second question', 'Third question'])
})

test('the floating toolbar starts with Home and Save now', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)

  await expect(toolbar(page).getByRole('button')).toHaveCount(6)
  const names = await toolbar(page).getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
  expect(names).toEqual([
    'Back to forms',
    'Save now',
    'Add question',
    'Add title and description',
    'Add image',
    'Add section',
  ])
})

test('Save now flushes pending edits at once and confirms with a toast', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'First question').click()
  await page.getByRole('textbox', { name: 'Question title' }).fill('Renamed question')

  await toolbar(page).getByRole('button', { name: 'Save now' }).click()

  await expect(page.locator('.toast', { hasText: 'Saved' })).toBeVisible()
  expect(api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body).toMatchObject({ label: 'Renamed question' })
})

test('Home saves pending edits first, then returns to the dashboard', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'First question').click()
  await page.getByRole('textbox', { name: 'Question title' }).fill('Saved before leaving')

  await toolbar(page).getByRole('button', { name: 'Back to forms' }).click()

  await expect(page).toHaveURL(/\/dashboard$/)
  expect(api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body).toMatchObject({ label: 'Saved before leaving' })
})

test('Home asks before leaving when the save fails', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'First question').click()
  await page.getByRole('textbox', { name: 'Question title' }).fill('Unsaved')
  await page.route('**/api/forms/*/questions/*', (route) =>
    route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ success: false, error: { code: 'SERVER', message: 'Boom' } }),
        })
      : route.fallback(),
  )
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })

  await toolbar(page).getByRole('button', { name: 'Back to forms' }).click()

  await expect.poll(() => dialogs).toEqual([LEAVE_PROMPT])
  await expect(page).toHaveURL(/\/edit$/)
  await expect(page.locator('.toast.toast-error')).toBeVisible()
})

test('a failed description save is retried by Save now and still blocks Home', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  let failing = true
  await page.route(new RegExp(`/api/forms/${form.id}$`), (route) =>
    failing && route.request().method() === 'PATCH'
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          headers: { 'access-control-allow-origin': '*' },
          body: JSON.stringify({ success: false, error: { code: 'SERVER', message: 'Boom' } }),
        })
      : route.fallback(),
  )
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  await page.getByRole('button', { name: 'Add a description' }).click()
  await page.getByRole('textbox', { name: 'Form description' }).fill('Needs saving')
  await page.getByRole('textbox', { name: 'Form description' }).blur()
  await expect(page.locator('.editor-save-failed')).toContainText('Not saved: The form description: Boom')

  await toolbar(page).getByRole('button', { name: 'Save now' }).click()
  await expect(page.locator('.toast.toast-error')).toBeVisible()
  await expect(page.locator('.toast', { hasText: /^Saved$/ })).toHaveCount(0)

  await toolbar(page).getByRole('button', { name: 'Back to forms' }).click()
  await expect.poll(() => dialogs).toEqual([LEAVE_PROMPT])
  await expect(page).toHaveURL(/\/edit$/)

  failing = false
  await toolbar(page).getByRole('button', { name: 'Save now' }).click()
  await expect(page.locator('.toast', { hasText: /^Saved$/ })).toBeVisible()
  expect(api.callsTo('PATCH', new RegExp(`/api/forms/${form.id}$`)).at(-1)?.body).toMatchObject({ description: 'Needs saving' })
})

test('on a phone the toolbar is a bottom bar that stays clear of the open card footer', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'Third question').click()

  const bar = (await toolbar(page).boundingBox())!
  expect(bar.x).toBeGreaterThanOrEqual(0)
  expect(bar.x + bar.width).toBeLessThanOrEqual(375)
  await expect(toolbar(page).getByRole('button')).toHaveCount(6)
  await expect.poll(async () => {
    const footer = (await page.locator('article.active-card .editor-question-footer').boundingBox())!
    const current = (await toolbar(page).boundingBox())!
    return footer.y + footer.height <= current.y + 1
  }).toBe(true)
})
test('Appearance colours use the custom picker: preset, hex and Escape', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('button', { name: 'Appearance' }).click()
  await expect(page.locator('input[type="color"]')).toHaveCount(0)

  await page.getByRole('button', { name: 'Accent color: pick a colour' }).click()
  const dialog = page.getByRole('dialog', { name: 'Accent color picker' })
  await expect(dialog).toBeVisible()
  await expect(dialog).not.toHaveClass(/is-sheet/)
  await dialog.getByRole('radio', { name: 'Violet #7c3aed' }).click()
  await expect(page.getByRole('textbox', { name: 'Accent color hex value' })).toHaveValue('#7c3aed')
  await expect(dialog.getByRole('status')).toHaveText('Good contrast with white text')
  await dialog.getByLabel('Hex').fill('12')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Accent color: pick a colour' })).toBeFocused()
})

test('on a phone the colour picker is a bottom sheet with a backdrop', async ({ page, api }) => {
  await page.setViewportSize({ width: 375, height: 700 })
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('button', { name: 'Appearance' }).click()

  await page.getByRole('button', { name: 'Background color: pick a colour' }).click()
  const sheet = page.getByRole('dialog', { name: 'Background color picker' })
  await expect(sheet).toHaveClass(/is-sheet/)
  // The sheet slides in; wait for it to settle on the bottom edge.
  await expect.poll(async () => {
    const box = (await sheet.boundingBox())!
    return [box.x, box.width, Math.round(box.y + box.height)]
  }).toEqual([0, 375, 700])
  await sheet.getByRole('radio', { name: 'Mint #d7f2e3' }).click()
  await page.locator('.cp-backdrop').click({ position: { x: 20, y: 20 } })
  await expect(sheet).toHaveCount(0)
  await expect(page.getByRole('textbox', { name: 'Background color hex value' })).toHaveValue('#d7f2e3')
})
test('rich text toolbar formats the question title in place and keeps focus', async ({ page, api }) => {
  const form = seedForm(api)
  await page.goto(`/forms/${form.id}/edit`)
  await card(page, 'First question').click()
  const title = page.getByRole('textbox', { name: 'Question title' })
  const bar = page.getByRole('toolbar', { name: 'Text formatting' })
  await title.click()
  await expect(bar).toBeVisible()
  await expect(bar.getByRole('button')).toHaveCount(5)
  await title.press('Control+a')
  await bar.getByRole('button', { name: 'Bold' }).click()
  // The text is bold right where it is edited; no markers and no separate preview.
  await expect(title.locator('strong')).toHaveText('First question')
  await expect(title).not.toContainText('**')
  await expect(page.locator('.rt-preview')).toHaveCount(0)
  await expect(title).toBeFocused()
  await expect(bar.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true')
  // Ctrl+I adds italic around the selection that the toolbar left in place.
  await title.press('Control+i')
  await expect(title.locator('strong em, em strong')).toHaveText('First question')
  await bar.getByRole('button', { name: 'Clear formatting' }).click()
  await expect(title.locator('strong, em')).toHaveCount(0)
  await expect(title).toHaveText('First question')
  // Link: URL gets https:// when missing, bad schemes are rejected inline.
  await title.press('Control+a')
  await bar.getByRole('button', { name: 'Link' }).click()
  const url = page.getByRole('textbox', { name: 'Link URL' })
  await url.fill('javascript:alert(1)')
  await url.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a web' })).toBeVisible()
  await url.fill('example.com')
  await url.press('Enter')
  await expect(title.locator('a')).toHaveAttribute('href', 'https://example.com')
  await expect(title).toBeFocused()
  // Autosave stores the markup string in the label.
  await expect
    .poll(() => api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body)
    .toMatchObject({ label: '[First question](https://example.com)' })
})

test('the public form renders formatted labels, descriptions and safe links', async ({ page, api }) => {
  const form = api.addForm({ title: 'Rich form', status: 'PUBLISHED', description: 'Read the **rules** at [site](https://example.com)' }, [
    { label: 'Your **bold** *italic* __underlined__ name', description: 'See [docs](https://docs.example.com) or [bad](javascript:alert(1))', type: 'SHORT_TEXT', required: true },
    { label: 'Rate (1*5) and file_name_here', type: 'SHORT_TEXT', required: false },
  ])
  await page.goto(`/f/${form.slug}`)

  const label = page.locator('.question-label').first()
  await expect(label.locator('strong')).toHaveText('bold')
  await expect(label.locator('em')).toHaveText('italic')
  await expect(label.locator('u')).toHaveText('underlined')
  await expect(label.locator('.required-mark')).toBeVisible()
  await expect(page.getByLabel(/Your bold italic underlined name/)).toBeVisible()
  const link = page.getByRole('link', { name: 'docs' })
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer nofollow')
  await expect(page.getByRole('link', { name: 'bad' })).toHaveCount(0)
  await expect(page.locator('.public-form-description a')).toHaveAttribute('href', 'https://example.com')
  await expect(page.locator('.question-label').nth(1)).toContainText('Rate (1*5) and file_name_here')
})