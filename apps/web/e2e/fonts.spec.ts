import { test, expect } from './helpers/fixtures.ts'
import { loginAs, type MockApi } from './helpers/mockApi.ts'
import type { Page } from '@playwright/test'

// Appearance font picker: grouped list, search, self-hosted fonts, no horizontal overflow.
const SHOTS = 'c:/Qivo/.agents/tasks/qivo-next-batch/screens'

async function openAppearance(page: Page, api: MockApi) {
  const form = api.addForm({ title: 'Font form' }, [{ label: 'Name', type: 'SHORT_TEXT', required: false }])
  await page.goto(`/forms/${form.id}/edit`)
  await page.getByRole('button', { name: 'Appearance' }).click()
}

for (const [name, size] of [['375', { width: 375, height: 700 }], ['1280', { width: 1280, height: 800 }]] as const) {
  test(`font picker lists Self-hosted and Google groups, searches and previews at ${name}px`, async ({ page, api }) => {
    await page.setViewportSize(size)
    await loginAs(page)
    await openAppearance(page, api)
    const trigger = page.locator('#a-font')
    await trigger.click()
    const list = page.getByRole('listbox')
    await expect(list.getByRole('group', { name: 'Self-hosted' })).toBeVisible()
    await expect(list.getByRole('group', { name: 'Google' })).toBeVisible()
    await expect(list.getByRole('option', { name: 'Fraunces' }).locator('.select-option-label')).toHaveCSS('font-family', /Fraunces \(self-hosted\)/)
    await page.screenshot({ path: `${SHOTS}/g6-font-picker-${name}.png` })
    await page.getByRole('listbox').press('Escape')
    await expect(page.getByRole('listbox')).toHaveCount(0)

    await page.getByRole('searchbox', { name: 'Search fonts' }).fill('plex')
    await trigger.click()
    await expect(page.getByRole('listbox').getByRole('option')).toHaveCount(2)
    await page.getByRole('listbox').getByRole('option', { name: 'IBM Plex Mono' }).click()
    await expect(page.locator('.appearance-preview > div').first()).toHaveCSS('font-family', /IBM Plex Mono \(self-hosted\)/)
    await expect(page.locator('link[rel="preload"][data-qivo-font="IBM Plex Mono"]')).toHaveAttribute('href', '/fonts/form/IBM-Plex-Mono-400.woff2')
    expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
    await page.screenshot({ path: `${SHOTS}/g6-font-selected-${name}.png`, fullPage: true })
  })
}
