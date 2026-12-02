// Regenerates public/og-image.png (1200x630) from scripts/og-image.html.
// Run by hand: node apps/web/scripts/make-og-image.mjs (uses the system Chrome). Not part of the build.
import { readFileSync } from 'node:fs'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'

const here = dirname(fileURLToPath(import.meta.url))
const fontsUrl = pathToFileURL(resolve(here, '../public/fonts')).href
const html = readFileSync(resolve(here, 'og-image.html'), 'utf8').replaceAll('__FONTS__', fontsUrl)
const tmp = join(mkdtempSync(join(tmpdir(), 'qivo-og-')), 'og.html')
writeFileSync(tmp, html)

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })
  await page.goto(pathToFileURL(tmp).href)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: resolve(here, '../public/og-image.png'), type: 'png' })
} finally {
  await browser.close()
}
