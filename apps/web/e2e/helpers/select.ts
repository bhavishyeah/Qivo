import type { Locator, Page } from '@playwright/test'

/**
 * Picks an option in the custom Select (components/Select.tsx): opens the combobox trigger,
 * then clicks the option by its visible label. Replaces Playwright's selectOption for app chrome.
 */
export async function chooseOption(page: Page, trigger: Locator, optionLabel: string | RegExp): Promise<void> {
  await trigger.click()
  await page.getByRole('listbox').getByRole('option', { name: optionLabel }).click()
}
