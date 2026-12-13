import { expect, test } from './test'

test('a return without an account offers one check, never an automatic popup', async ({ page, context }) => {
  test.setTimeout(120_000)
  await page.goto('/privacy')
  const button = page.locator('header button.sign-in')
  await expect(button).toBeVisible({ timeout: 45_000 })
  const retry = page.getByRole('button', { name: 'Check again', exact: true })
  await expect(retry).toHaveCount(0)
  await page.evaluate(() => sessionStorage.setItem('ftube:check-sign-in', '1'))
  await page.reload()
  await expect(button).toBeVisible({ timeout: 45_000 })
  await expect(page.getByText('FTube could not confirm your sign-in.')).toBeVisible()
  await expect(retry).toHaveCount(1)
  await Promise.all([page.waitForEvent('domcontentloaded'), retry.click()])
  await expect(button).toBeVisible({ timeout: 45_000 })
  await expect(retry).toHaveCount(0)
  expect(context.pages()).toHaveLength(1)
})
