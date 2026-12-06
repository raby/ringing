import { test, expect, type Page } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

const WCAG_AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

async function expectAccessible(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(WCAG_AA).analyze()
  expect(results.violations.map((v) => `${v.id} (${v.nodes.length})`)).toEqual([])
}

/** Answer the name, choose a species, then save from the species page. Returns the return link. */
async function saveAfterTwoAnswers(page: Page, checkAccessibility = false): Promise<string> {
  await page.goto('/applicant-name')
  await page.getByLabel('What is your full name?').fill('Alex Finch')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Kingfisher').check()
  await page.getByRole('button', { name: 'Save and come back later' }).click()

  await expect(page.getByRole('heading', { name: 'Save your answers and come back later' })).toBeVisible()
  if (checkAccessibility) await expectAccessible(page)
  await page.getByLabel('What was the name of your first pet?').check()
  await page.getByLabel('Your answer', { exact: true }).fill('Pip')
  await page.getByRole('button', { name: 'Save my answers' }).click()

  await expect(page.getByRole('heading', { name: 'Your answers have been saved' })).toBeVisible()
  if (checkAccessibility) await expectAccessible(page)
  return (await page.getByRole('link', { name: /\/return\// }).getAttribute('href'))!
}

for (const javaScriptEnabled of [true, false]) {
  test.describe(`with JavaScript ${javaScriptEnabled ? 'on' : 'off'}`, () => {
    test.use({ javaScriptEnabled })

    test('save, then come back in a fresh browser and carry on where you left off', async ({ page, browser }) => {
      const link = await saveAfterTwoAnswers(page, javaScriptEnabled)

      // Somewhere else entirely: a new context has none of the first one's cookies.
      const elsewhere = await browser.newContext({ javaScriptEnabled })
      const later = await elsewhere.newPage()
      await later.goto(link)
      await expect(later.getByRole('heading', { name: 'What was the name of your first pet?' })).toBeVisible()
      if (javaScriptEnabled) await expectAccessible(later)

      await later.getByLabel('What was the name of your first pet?').fill('Rex')
      await later.getByRole('button', { name: 'Continue' }).click()
      await expect(later.locator('.govuk-error-summary')).toContainText('You have 4 more tries')
      if (javaScriptEnabled) {
        await expect(later.locator('.govuk-error-summary')).toBeFocused()
        await expectAccessible(later)
      }

      await later.getByLabel('What was the name of your first pet?').fill(' PIP ')
      await later.getByRole('button', { name: 'Continue' }).click()
      // Name and species were saved, so the journey resumes at the reserve question.
      await expect(later.getByRole('heading', { name: 'At which reserve will you be ringing?' })).toBeVisible()
      await later.getByRole('link', { name: 'Back' }).click()
      await expect(later.getByLabel('Kingfisher')).toBeChecked()

      // The link has been used.
      await later.goto(link)
      await expect(later.getByRole('heading', { name: 'This link does not work' })).toBeVisible()
      await elsewhere.close()
    })
  })
}

test('the link-does-not-work page is accessible', async ({ page }) => {
  await page.goto('/return/not-a-real-link-at-all-123')
  await expect(page.getByRole('heading', { name: 'This link does not work' })).toBeVisible()
  await expectAccessible(page)
})
