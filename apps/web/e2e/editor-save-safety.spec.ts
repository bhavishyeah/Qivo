import { test, expect } from './helpers/fixtures.ts'
import { choiceOptions, loginAs } from './helpers/mockApi.ts'

test.beforeEach(async ({ page }) => {
  await loginAs(page)
  // Leaving with unsaved work raises the beforeunload prompt; accept it so reloads go through.
  page.on('dialog', (dialog) => void (dialog.type() === 'beforeunload' ? dialog.accept() : dialog.dismiss()))
})

const LONG = 'I consent to the processing of my personal data for this event and agree to the terms.'.repeat(2)

function seed(api: import('./helpers/mockApi.ts').MockApi) {
  return api.addForm({ title: 'Annual fest' }, [
    { label: 'Full name', type: 'SHORT_TEXT', required: true },
    { label: 'Consent', type: 'MULTIPLE_CHOICE', required: true, options: choiceOptions('I agree', 'I do not agree') },
  ])
}

test('a 400 too_big on save keeps the form, names the question, and offers the draft after a reload', async ({ page, api }) => {
  const form = seed(api)
  await page.goto(`/forms/${form.id}/edit`)

  // The server rejects the option (simulated cap) with a zod-style 400 and details.
  let reject = true
  await page.route('**/api/forms/*/questions/*', (route) => {
    if (route.request().method() !== 'PATCH' || !reject) return route.fallback()
    return route.fulfill({
      status: 400,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Value: Too big: expected string to have <=100 characters',
          details: { issues: [{ path: ['options', 2, 'value'], code: 'too_big', limit: 100, kind: 'string' }] },
        },
      }),
    })
  })

  await page.locator('article.editor-question').filter({ hasText: 'Consent' }).click()
  await page.getByRole('button', { name: 'Add option' }).click()
  const third = page.getByRole('textbox', { name: 'Option 3' })
  await third.fill(LONG)

  const failure = page.getByTestId('question-save-failure')
  await expect(failure).toContainText('Question 2, option 3 is too long (max 100 characters).')
  await expect(page.getByText(/Too big|expected string/)).toHaveCount(0)
  await expect(page.locator('.editor-save-failed')).toContainText('Not saved:')
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
  // Still in the builder with the typed text and every question.
  await expect(third).toHaveValue(LONG)
  await expect(page.locator('article.editor-question')).toHaveCount(2)
  // Autosave does not loop on the rejected payload.
  const patches = api.callsTo('PATCH', /\/questions\/[^/]+$/).length
  await page.waitForTimeout(3500)
  expect(api.callsTo('PATCH', /\/questions\/[^/]+$/).length).toBe(patches)

  await page.reload()
  const banner = page.getByTestId('draft-banner')
  await expect(banner).toBeVisible()
  await expect(banner.getByRole('button', { name: 'Restore my unsaved changes' })).toBeVisible()
  await expect(banner.getByRole('button', { name: 'Discard' })).toBeVisible()

  // The preview renders the server copy and says so.
  await page.goto(`/forms/${form.id}/preview`)
  await expect(page.getByTestId('preview-unsaved-note')).toHaveText('Preview shows your last saved version. You have unsaved changes.')
  await expect(page.getByText('Full name')).toBeVisible()

  reject = false
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('button', { name: 'Restore my unsaved changes' }).click()
  await expect(banner).toHaveCount(0)
  await expect
    .poll(() => api.questionsOf(form.id)[1]?.options?.map((o) => o.label))
    .toEqual(['I agree', 'I do not agree', LONG])
})

test('an over-limit option shows a counter, is never sent, and the editor points at it', async ({ page, api }) => {
  const form = seed(api)
  await page.goto(`/forms/${form.id}/edit`)
  await page.locator('article.editor-question').filter({ hasText: 'Consent' }).click()
  const before = api.callsTo('PATCH', /\/questions\/[^/]+$/).length
  const option = page.getByRole('textbox', { name: 'Option 1' })
  await option.fill('x'.repeat(512))

  await expect(page.getByText('Option is too long: 512/500')).toBeVisible()
  await expect(option).toHaveAttribute('aria-invalid', 'true')
  await expect(page.getByTestId('question-save-failure')).toContainText('Question 2: Option 1 is too long (max 500 characters).')
  await page.waitForTimeout(2000)
  expect(api.callsTo('PATCH', /\/questions\/[^/]+$/).length).toBe(before)

  await page.getByRole('toolbar', { name: 'Add to form' }).getByRole('button', { name: 'Save now' }).click()
  await expect(page.locator('.toast.toast-error')).toContainText('Not saved: Question 2: Option 1 is too long')
  await expect(option).toBeFocused()
})
