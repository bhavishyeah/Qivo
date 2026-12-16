import { test, expect } from './helpers/fixtures.ts'
import { addPublishedForm, loginAs } from './helpers/mockApi.ts'
import type { Page } from '@playwright/test'

// Title-and-description block gallery at phone size (375x667): builder and live form.
const SHOTS = 'c:/Qivo/.agents/tasks/qivo-next-batch/screens'
const svg = (color: string, text: string) =>
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="${color}"/><text x="400" y="270" font-size="90" text-anchor="middle" fill="#fff">${text}</text></svg>`,
  )}`
const IMAGES = [
  { url: svg('#2563eb', 'One'), caption: 'First hall' },
  { url: svg('#16a34a', 'Two'), caption: 'Second hall' },
  { url: svg('#dc2626', 'Three') },
]

test.use({ viewport: { width: 375, height: 667 } })

async function noOverflow(page: Page) {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(wide).toBe(false)
}

test.describe('builder', () => {
  test.beforeEach(async ({ page }) => {
    await loginAs(page)
  })

  test('shows no label chip, lists thumbnails, reorders, edits a caption and removes', async ({ page, api }) => {
    const form = api.addForm({ title: 'Venue form' }, [
      { label: 'Venues', type: 'TEXT_BLOCK', required: false, description: 'Pick later', settings: { images: IMAGES } },
      { label: 'Name', type: 'SHORT_TEXT', required: false },
    ])
    await page.goto(`/forms/${form.id}/edit`)
    const card = page.locator('article.editor-question').filter({ hasText: 'Venues' })
    await card.click()
    await expect(page.getByTestId('block-gallery-editor')).toBeVisible()
    await expect(card.locator('.editor-badge', { hasText: 'Title and description' })).toHaveCount(0)
    await expect(page.getByText('Title and description', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('list', { name: 'Images in this block' }).getByRole('button')).toHaveCount(3)
    await noOverflow(page)
    await page.screenshot({ path: `${SHOTS}/g5-builder-375.png`, fullPage: true })

    const right = page.getByRole('button', { name: 'Move image right' })
    expect((await right.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await right.click()
    await page.getByLabel('Image caption').fill('Moved hall')
    await expect
      .poll(() => (api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body as { settings?: { images?: { caption?: string }[] } })?.settings?.images?.map((i) => i.caption))
      .toEqual(['Second hall', 'Moved hall', undefined])
    await page.getByRole('button', { name: 'Remove image' }).click()
    await expect(page.getByRole('list', { name: 'Images in this block' }).getByRole('button')).toHaveCount(2)
    await expect
      .poll(() => (api.callsTo('PATCH', /\/questions\/[^/]+$/).at(-1)?.body as { settings?: { images?: unknown[] } })?.settings?.images?.length)
      .toBe(2)
  })

  test('the standalone Image block keeps its own editor', async ({ page, api }) => {
    const form = api.addForm({ title: 'Image form' }, [
      { label: 'Poster', type: 'IMAGE_BLOCK', required: false, imageUrl: svg('#7c3aed', 'Solo'), imageAlign: 'LEFT' },
    ])
    await page.goto(`/forms/${form.id}/edit`)
    await page.locator('article.editor-question').filter({ hasText: 'Poster' }).click()
    await expect(page.getByTestId('block-gallery-editor')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Image menu' })).toBeVisible()
  })
})

test.describe('live form', () => {
  test('shows a gallery that steps by button, dot and swipe, without page overflow', async ({ page, api }) => {
    const form = addPublishedForm(api, { title: 'Venue form' }, [
      { label: 'Venues', type: 'TEXT_BLOCK', required: false, description: 'Look around', settings: { images: IMAGES } },
      { label: 'Solo', type: 'TEXT_BLOCK', required: false, settings: { images: [IMAGES[0]!] } },
      { label: 'Name', type: 'SHORT_TEXT', required: false },
    ])
    await page.goto(`/f/${form.slug}`)
    const gallery = page.getByRole('group', { name: 'Venues images' })
    await expect(gallery).toBeVisible()
    await expect(gallery.getByText('Image 1 of 3')).toBeAttached()
    await expect(gallery.getByText('First hall')).toBeVisible()
    const next = gallery.getByRole('button', { name: 'Next image' })
    expect((await next.boundingBox())!.width).toBeGreaterThanOrEqual(44)
    const box1 = (await gallery.locator('.block-gallery-viewport').boundingBox())!
    await next.click()
    await expect(gallery.getByText('Image 2 of 3')).toBeAttached()
    await expect(gallery.getByText('Second hall')).toBeVisible()
    await gallery.getByRole('button', { name: 'Show image 3 of 3' }).click()
    await expect(gallery.getByText('Image 3 of 3')).toBeAttached()
    await next.click()
    await expect(gallery.getByText('Image 1 of 3')).toBeAttached()
    const box2 = (await gallery.locator('.block-gallery-viewport').boundingBox())!
    expect(box2.height).toBe(box1.height)
    expect(Math.abs(box1.width / box1.height - 1.6)).toBeLessThan(0.02)
    // Swipe left with real pointer events.
    const vp = (await gallery.locator('.block-gallery-viewport').boundingBox())!
    await page.mouse.move(vp.x + vp.width * 0.8, vp.y + vp.height / 2)
    await page.mouse.down()
    await page.mouse.move(vp.x + vp.width * 0.2, vp.y + vp.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect(gallery.getByText('Image 2 of 3')).toBeAttached()
    await gallery.locator('.block-gallery-viewport').focus()
    await page.keyboard.press('ArrowLeft')
    await expect(gallery.getByText('Image 1 of 3')).toBeAttached()
    // One image: no controls.
    await expect(page.getByRole('group', { name: 'Solo images' })).toHaveCount(0)
    await expect(page.locator('.block-gallery-single')).toHaveCount(1)
    await noOverflow(page)
    await page.screenshot({ path: `${SHOTS}/g5-live-375.png`, fullPage: true })
  })
})