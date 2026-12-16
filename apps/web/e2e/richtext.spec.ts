import { readFileSync } from 'node:fs'
import { test, expect } from './helpers/fixtures.ts'
import { loginAs, type MockApi } from './helpers/mockApi.ts'
import type { Locator, Page } from '@playwright/test'

// In-place rich text editing at phone size (375x667) first, then desktop.
const SHOTS = 'c:/Qivo/.agents/tasks/qivo-next-batch/screens'
const vectors = JSON.parse(
  readFileSync(new URL('../../../test-vectors/richText.json', import.meta.url), 'utf8'),
) as { fixtures: { name: string; text: string }[] }
const LONG = vectors.fixtures[0]!.text

test.beforeEach(async ({ page }) => {
  await loginAs(page)
})

function seed(api: MockApi, description: string | null = LONG) {
  return api.addForm({ title: 'Event feedback', description }, [
    { label: 'Your name', type: 'SHORT_TEXT', required: false, description: 'Tell us **who** you are' },
    { label: 'About us', type: 'TEXT_BLOCK', required: false, description: 'Block text' },
    { label: 'Last question', type: 'SHORT_TEXT', required: false },
  ])
}

const desc = (page: Page) => page.getByRole('textbox', { name: 'Form description' })
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Text formatting' })

async function typography(el: Locator) {
  return el.evaluate((node) => {
    const cs = getComputedStyle(node)
    const r = node.getBoundingClientRect()
    return {
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight,
      color: cs.color,
      textAlign: cs.textAlign,
      width: Math.round(r.width),
      height: Math.round(r.height),
      overflowY: cs.overflowY,
      scrolls: (node as HTMLElement).scrollHeight > (node as HTMLElement).clientHeight + 1,
      borderTop: cs.borderTopWidth,
    }
  })
}

test.describe('phone (375px)', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true })

  test('tapping the form description edits it in place with the same look, plus a flat toolbar', async ({ page, api }) => {
    const form = seed(api)
    await page.goto(`/forms/${form.id}/edit`)
    const display = page.getByRole('button', { name: 'Edit form description' })
    await expect(display).toBeVisible()
    const before = await typography(display)
    await page.screenshot({ path: `${SHOTS}/g4-375-desc-display.png`, fullPage: false })
    await display.tap()
    await expect(desc(page)).toBeVisible()
    await expect(desc(page)).toBeFocused()
    const after = await typography(desc(page))
    expect(after.fontFamily).toBe(before.fontFamily)
    expect(after.fontSize).toBe(before.fontSize)
    expect(after.lineHeight).toBe(before.lineHeight)
    expect(after.color).toBe(before.color)
    expect(after.width).toBe(before.width)
    expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(2)
    expect(after.scrolls).toBe(false)
    expect(after.borderTop).toBe('1px')
    expect(before.borderTop).toBe('1px')
    // The numbered lines render as before: plain paragraphs, with the numbers as text.
    await expect(desc(page).locator('ol, ul')).toHaveCount(0)
    await expect(desc(page)).toContainText('1. Anonymous Survey: Your name and email')
    await expect(desc(page).locator('strong').first()).toHaveText('Anonymous Survey')
    await expect(desc(page)).not.toContainText('**')
    // Flat toolbar right under the field: two even rows of five, 44px targets, no pill, no preview.
    const tools = bar(page)
    await expect(tools).toBeVisible()
    const buttons = tools.getByRole('button')
    await expect(buttons).toHaveCount(10)
    const boxes = await buttons.evaluateAll((els) => els.map((e) => e.getBoundingClientRect()))
    expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(2)
    for (const b of boxes) expect(b.height).toBeGreaterThanOrEqual(44)
    expect(await tools.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
    await expect(page.locator('.rt-preview')).toHaveCount(0)
    const editorBox = (await desc(page).boundingBox())!
    expect(boxes[0]!.top).toBeGreaterThanOrEqual(editorBox.y + editorBox.height - 1)
    await page.screenshot({ path: `${SHOTS}/g4-375-desc-editing.png`, fullPage: false })
    await page.screenshot({ path: `${SHOTS}/g4-375-desc-editing-full.png`, fullPage: true })
  })

  test('bullets, numbering and alignment show live and are stored in the v2 format', async ({ page, api }) => {
    const form = seed(api, 'Intro')
    await page.goto(`/forms/${form.id}/edit`)
    await page.getByRole('button', { name: 'Edit form description' }).tap()
    await desc(page).press('Control+End')
    await desc(page).press('Enter')
    await bar(page).getByRole('button', { name: 'Bulleted list' }).tap()
    await page.keyboard.type('first')
    await page.keyboard.press('Enter')
    await page.keyboard.type('second')
    await expect(desc(page).locator('ul > li')).toHaveText(['first', 'second'])
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(desc(page).locator('ul > li')).toHaveCount(2)
    await page.keyboard.type('after')
    await bar(page).getByRole('button', { name: 'Align center' }).tap()
    await expect(desc(page).locator('.rt-align-center')).toHaveText('after')
    await expect(bar(page).getByRole('button', { name: 'Align center' })).toHaveAttribute('aria-pressed', 'true')
    await page.screenshot({ path: `${SHOTS}/g4-375-lists-align.png` })
    await desc(page).blur()
    await expect
      .poll(() => api.callsTo('PATCH', new RegExp(`/api/forms/${form.id}$`)).at(-1)?.body)
      .toMatchObject({ description: '::rt2\nIntro\n- first\n- second\n::center after' })
    // The display shows real lists and alignment.
    const shown = page.getByRole('button', { name: 'Edit form description' })
    await expect(shown.locator('ul > li')).toHaveCount(2)
    await expect(shown.locator('.rt-align-center')).toHaveText('after')
  })

  test('Escape blurs, keeps the text, and a title field does not take Enter', async ({ page, api }) => {
    const form = seed(api, 'Keep me')
    await page.goto(`/forms/${form.id}/edit`)
    await page.getByRole('button', { name: 'Edit form description' }).tap()
    await page.keyboard.type(' now')
    await page.keyboard.press('Escape')
    // Escape cancels the description edit (as before): the original text is back.
    await expect(page.getByRole('button', { name: 'Edit form description' })).toContainText('Keep me')
    await page.locator('article.editor-question').filter({ hasText: 'Your name' }).first().tap()
    const title = page.getByRole('textbox', { name: 'Question title' })
    await title.tap()
    await title.press('Control+End')
    await title.press('Enter')
    await page.keyboard.type('!')
    await expect(title).toHaveText('Your name!')
    await expect(title.locator('.rt-p')).toHaveCount(1)
  })

  test('title toolbar sits between the title and the type dropdown; the description has the full set', async ({ page, api }) => {
    const form = seed(api, 'Intro')
    await page.goto(`/forms/${form.id}/edit`)
    await page.locator('article.editor-question').filter({ hasText: 'Your name' }).first().tap()
    const title = page.getByRole('textbox', { name: 'Question title' })
    await title.tap()
    const tools = bar(page)
    await expect(tools.getByRole('button')).toHaveCount(5)
    const tBox = (await title.boundingBox())!
    const bBox = (await tools.boundingBox())!
    const typeBox = (await page.locator('.question-type-select').boundingBox())!
    expect(bBox.y).toBeGreaterThanOrEqual(tBox.y + tBox.height - 1)
    expect(typeBox.y).toBeGreaterThanOrEqual(bBox.y + bBox.height - 1)
    await page.screenshot({ path: `${SHOTS}/g4-375-title-toolbar.png` })
    const qdesc = page.getByRole('textbox', { name: 'Description' })
    await qdesc.tap()
    await expect(bar(page)).toHaveCount(1)
    await expect(bar(page).getByRole('button')).toHaveCount(10)
    await expect(qdesc.locator('strong')).toHaveText('who')
    await page.screenshot({ path: `${SHOTS}/g4-375-question-desc-toolbar.png` })
  })

  test('pasted HTML and styles are stripped, and typed markers stay literal text', async ({ page, api }) => {
    const form = seed(api, 'Intro')
    await page.goto(`/forms/${form.id}/edit`)
    await page.getByRole('button', { name: 'Edit form description' }).tap()
    await desc(page).press('Control+End')
    await desc(page).evaluate((el) => {
      const dt = new DataTransfer()
      dt.setData('text/html', '<b style="color:red">bold</b><script>1</script>')
      dt.setData('text/plain', ' pasted **x**')
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    })
    await expect(desc(page)).toContainText('Intro pasted **x**')
    await expect(desc(page).locator('b, script, [style*="color: red"]')).toHaveCount(0)
    await expect(desc(page).locator('strong')).toHaveCount(0)
  })

  test('the last question keeps its field and toolbar above the keyboard', async ({ page, api }) => {
    const form = seed(api, 'Intro')
    await page.goto(`/forms/${form.id}/edit`)
    await page.evaluate(() => {
      const vv = window.visualViewport
      void vv
    })
    await page.locator('article.editor-question').filter({ hasText: 'Last question' }).first().tap()
    const title = page.getByRole('textbox', { name: 'Question title' })
    await title.tap()
    await expect(bar(page)).toBeVisible()
    await expect.poll(async () => (await bar(page).boundingBox())!.y + (await bar(page).boundingBox())!.height).toBeLessThanOrEqual(667)
    await page.screenshot({ path: `${SHOTS}/g4-375-last-question.png` })
  })
})

test.describe('desktop (1280px)', () => {
  test('edit and display typography match for every field, and the public form renders the same text', async ({ page, api }) => {
    const form = seed(api, '::rt2\nIntro **bold**\n- one\n- two\n1. a\n2. b\n::right right aligned')
    await page.goto(`/forms/${form.id}/edit`)
    const display = page.getByRole('button', { name: 'Edit form description' })
    await expect(display.locator('ul > li')).toHaveCount(2)
    await expect(display.locator('ol > li')).toHaveCount(2)
    await page.screenshot({ path: `${SHOTS}/g4-1280-desc-display.png` })
    await display.click()
    await expect(desc(page).locator('ul > li')).toHaveCount(2)
    await expect(desc(page).locator('.rt-align-right')).toHaveText('right aligned')
    await expect(bar(page).getByRole('button')).toHaveCount(10)
    expect(await typography(desc(page)).then((t) => t.scrolls)).toBe(false)
    await page.screenshot({ path: `${SHOTS}/g4-1280-desc-editing.png` })
    await desc(page).blur()

    form.status = 'PUBLISHED'
    await page.goto(`/f/${form.slug}`)
    await expect(page.locator('.public-form-description ul > li')).toHaveCount(2)
    await expect(page.locator('.public-form-description ol > li')).toHaveCount(2)
    await expect(page.locator('.public-form-description .rt-align-right')).toHaveText('right aligned')
    await expect(page.locator('.public-form-description a')).toHaveCount(0)
    await page.screenshot({ path: `${SHOTS}/g4-1280-public.png` })
  })

  test('question title, question description and block fields look like their displays', async ({ page, api }) => {
    const form = seed(api, 'Intro')
    await page.goto(`/forms/${form.id}/edit`)
    await page.locator('article.editor-question').filter({ hasText: 'Your name' }).first().click()
    const title = page.getByRole('textbox', { name: 'Question title' })
    const t = await typography(title)
    expect(t.scrolls).toBe(false)
    expect(t.fontSize).toBe('16px')
    await page.getByRole('textbox', { name: 'Description' }).click()
    const d = await typography(page.getByRole('textbox', { name: 'Description' }))
    expect(d.fontSize).toBe('14.4px')
    expect(d.scrolls).toBe(false)
    await page.screenshot({ path: `${SHOTS}/g4-1280-question.png` })
  })
})
