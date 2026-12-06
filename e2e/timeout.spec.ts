import { test, expect, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

// Runs against the 'timeout' project's server: answers kept for 10 seconds without a request, with
// the warning 6 seconds before (so it opens 4 seconds after a page loads).

async function startApplication(page: Page): Promise<void> {
  await page.goto('/applicant-name')
  await page.getByLabel('What is your full name?').fill('Alex Finch')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('heading', { name: 'Which species do you intend to ring?' })).toBeVisible()
}

const warning = (page: Page) => page.getByRole('dialog', { name: 'Your answers will be deleted soon' })

test('warns before the answers are deleted, and "Continue application" keeps them', async ({ page }) => {
  await startApplication(page)
  await expect(warning(page)).toBeHidden()

  await expect(warning(page)).toBeVisible({ timeout: 8_000 })
  // Modal: focus moves into the dialog, onto its first control.
  await expect(page.getByRole('button', { name: 'Continue application' })).toBeFocused()
  await expect(warning(page)).toContainText(/we will delete your answers in\s+\d seconds/)

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(axe.violations.map((v) => v.id)).toEqual([])

  await page.getByRole('button', { name: 'Continue application' }).click()
  await expect(warning(page)).toBeHidden()

  // Past the original limit, the session is still alive (the warning is back, counting from the
  // keep-alive), and the answer is still there.
  await page.waitForTimeout(7_000)
  await expect(page).toHaveURL(/\/species$/)
  await expect(warning(page)).toBeVisible()
  await page.getByRole('button', { name: 'Continue application' }).click()
  await page.goto('/applicant-name')
  await expect(page.getByLabel('What is your full name?')).toHaveValue('Alex Finch')
})

test('Escape means continue, not dismiss', async ({ page }) => {
  await startApplication(page)
  await expect(warning(page)).toBeVisible({ timeout: 8_000 })
  await page.keyboard.press('Escape')
  await expect(warning(page)).toBeHidden()
  await page.waitForTimeout(7_000) // beyond the original limit
  const alive = await page.request.post('/keep-alive')
  expect(alive.status()).toBe(204)
})

test('doing nothing deletes the answers and says why', async ({ page }) => {
  await startApplication(page)
  await expect(page).toHaveURL(/\/answers-deleted\?reason=timeout$/, { timeout: 15_000 })
  await expect(page.getByRole('heading', { name: 'For your security, we deleted your answers' })).toBeVisible()
  await expect(page.getByText('You did not do anything for 10 seconds')).toBeVisible()

  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  expect(axe.violations.map((v) => v.id)).toEqual([])

  await page.getByRole('button', { name: 'Start again' }).click()
  await expect(page.getByLabel('What is your full name?')).toHaveValue('')
})

test('"Delete your answers" deletes them straight away', async ({ page }) => {
  await startApplication(page)
  await expect(warning(page)).toBeVisible({ timeout: 8_000 })
  await page.getByRole('link', { name: 'Delete your answers' }).click()
  await expect(page.getByRole('heading', { name: 'Your answers have been deleted' })).toBeVisible()
  await page.goto('/applicant-name')
  await expect(page.getByLabel('What is your full name?')).toHaveValue('')
})

test.describe('with JavaScript disabled', () => {
  test.use({ javaScriptEnabled: false })

  test('no warning appears, and the session still expires on the server', async ({ page }) => {
    await startApplication(page)
    await page.waitForTimeout(11_000)
    await expect(warning(page)).toBeHidden()
    await page.goto('/applicant-name')
    await expect(page.getByLabel('What is your full name?')).toHaveValue('')
  })
})
