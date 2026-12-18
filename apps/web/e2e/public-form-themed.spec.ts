import { test, expect } from './helpers/fixtures.ts'
import { addPublishedForm, type MockApi } from './helpers/mockApi.ts'

// 375px: the phone the respondents use.
test.use({ viewport: { width: 375, height: 740 } })

const ACCENT = '#7c3aed'
const ACCENT_RGB = 'rgb(124, 58, 237)'
const theme = { accentColor: ACCENT, backgroundColor: '#f5efe6' }

function longForm(api: MockApi) {
  const form = addPublishedForm(
    api,
    {
      title: 'Farewell',
      description: 'A long description that sits above the first section.',
      settings: { collectEmail: false, allowMultipleResponses: true, theme },
      extraSections: ['Details'],
    },
    [
      ...Array.from({ length: 8 }, (_, i) => ({ label: `Question ${i + 1}`, type: 'SHORT_TEXT', required: false })),
      { label: 'Second thing', type: 'SHORT_TEXT', required: false },
    ],
  )
  const qs = api.questionsOf(form.id)
  qs[qs.length - 1]!.sectionId = 'section_2'
  return form
}

test.describe('public form themed controls (375px)', () => {
  test('TIME question is a full-width themed field with a bottom sheet picker', async ({ page, api }) => {
    const form = addPublishedForm(api, { title: 'Timing', settings: { collectEmail: false, allowMultipleResponses: true, theme } }, [
      { label: 'Start time', type: 'TIME', required: true },
    ])
    await page.goto(`/f/${form.slug}`)
    const trigger = page.getByRole('button', { name: /Start time/ })
    const box = await trigger.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
    expect(box!.width).toBeGreaterThan(280)
    await trigger.click()
    const hour = page.getByRole('listbox', { name: 'Hour' })
    await expect(hour).toBeVisible()
    const row = await hour.getByRole('option', { name: '04' }).boundingBox()
    expect(row!.height).toBeGreaterThanOrEqual(48)
    await hour.getByRole('option', { name: '04' }).click()
    await page.getByRole('listbox', { name: 'Minute' }).locator('[data-value="24"]').click()
    await page.getByRole('radio', { name: 'PM' }).click()
    const selected = await hour.locator('.is-selected').evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(selected).toBe(ACCENT_RGB)
    await page.screenshot({ path: '../../.agents/tasks/qivo-fixes-jan/screens/time-375.png' })
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(trigger).toContainText('04:24 PM')
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    const [post] = api.callsTo('POST', /\/responses$/)
    expect(JSON.stringify(post?.body?.answers)).toContain('16:24')
  })

  test('star rating uses the exact accent and keeps 44px targets', async ({ page, api }) => {
    const form = addPublishedForm(api, { title: 'Rate', settings: { collectEmail: false, allowMultipleResponses: true, theme } }, [
      { label: 'How was it?', type: 'RATING', required: false, settings: { min: 1, max: 5 } },
    ])
    await page.goto(`/f/${form.slug}`)
    const items = page.locator('.star-rating-item')
    expect((await items.first().boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await page.getByRole('radio', { name: '3 of 5 stars' }).check({ force: true })
    const fill = (n: number) => items.nth(n).locator('path').evaluate((el) => getComputedStyle(el).fill)
    await expect.poll(() => fill(0)).toBe(ACCENT_RGB)
    await expect.poll(() => fill(2)).toBe(ACCENT_RGB)
    expect(await fill(3)).not.toBe(ACCENT_RGB)
    expect(await items.nth(3).locator('path').evaluate((el) => getComputedStyle(el).stroke)).not.toBe('none')
    await expect(page.getByText('3 of 5 stars selected')).toBeAttached()
  })

  test('header card has a 1px accent border; later sections show a slim header and scroll to it', async ({ page, api }) => {
    const form = longForm(api)
    await page.goto(`/f/${form.slug}`)
    const card = page.locator('.pf-header-card')
    const css = await card.evaluate((el) => {
      const s = getComputedStyle(el)
      return { w: s.borderTopWidth, c: s.borderTopColor, r: s.borderTopLeftRadius }
    })
    expect(css.w).toBe('1px')
    expect(css.c).toBe(ACCENT_RGB)
    await expect(page.getByText('A long description')).toBeVisible()
    await page.screenshot({ path: '../../.agents/tasks/qivo-fixes-jan/screens/header-375.png' })

    await page.getByRole('button', { name: /next/i }).click()
    await expect(page.getByText('Section 2 of 2')).toBeVisible()
    await expect(page.getByText('A long description')).toHaveCount(0)
    await expect.poll(async () => Math.round((await card.boundingBox())!.y), { timeout: 5000 }).toBeLessThanOrEqual(40)
    expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(-2)
    await expect(page.getByText('Section 2 of 2')).toBeFocused()
    await page.screenshot({ path: '../../.agents/tasks/qivo-fixes-jan/screens/section2-375.png' })

    await page.getByRole('button', { name: /back/i }).click()
    await expect(page.getByText('A long description')).toBeVisible()
  })

  test('thank-you screen is themed, keeps the message whitespace and has no emoji', async ({ page, api }) => {
    const message = 'Thanks a lot!\n\n    Indented by four\nSee https://example.com/next for more.'
    const form = addPublishedForm(
      api,
      { title: 'Done', confirmationMessage: message, settings: { collectEmail: false, allowMultipleResponses: true, theme } },
      [{ label: 'Name', type: 'SHORT_TEXT', required: false }],
    )
    await page.goto(`/f/${form.slug}`)
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    await expect(page.locator('canvas[data-confetti]')).toBeAttached()
    const msg = page.getByTestId('confirmation-message')
    expect(await msg.evaluate((el) => (el as HTMLElement).innerText)).toBe(message)
    const style = await msg.evaluate((el) => {
      const s = getComputedStyle(el)
      return { ws: s.whiteSpace, align: s.textAlign, size: parseFloat(s.fontSize) }
    })
    expect(style.ws).toBe('pre-wrap')
    expect(style.align).toMatch(/left|start/)
    expect(style.size).toBeGreaterThanOrEqual(16)
    await expect(page.getByRole('link', { name: 'https://example.com/next' })).toHaveAttribute('rel', 'noopener noreferrer')
    const card = page.locator('.pf-status')
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe(ACCENT_RGB)
    expect(await page.locator('.public-form-shell').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(245, 239, 230)')
    const chrome = await page.locator('.pf-status').evaluate((el) => {
      const c = el.cloneNode(true) as HTMLElement
      c.querySelector('[data-testid="confirmation-message"]')?.remove()
      return c.textContent ?? ''
    })
    expect(chrome).not.toMatch(/\p{Extended_Pictographic}/u)
    await page.screenshot({ path: '../../.agents/tasks/qivo-fixes-jan/screens/thanks-375.png' })
  })

  test('no confetti under reduced motion', async ({ page, api }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const form = addPublishedForm(api, { title: 'Done', settings: { collectEmail: false, allowMultipleResponses: true } }, [
      { label: 'Name', type: 'SHORT_TEXT', required: false },
    ])
    await page.goto(`/f/${form.slug}`)
    await page.getByRole('button', { name: 'Submit response' }).click()
    await expect(page.getByRole('heading', { name: 'Response submitted' })).toBeVisible()
    await expect(page.locator('canvas[data-confetti]')).toHaveCount(0)
  })
})
