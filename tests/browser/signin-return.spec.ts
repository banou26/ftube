import { expect, test } from './test'

test('a return with no saved sign-in never offers a redundant reload or opens a popup', async ({ page, context }) => {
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
  await expect(retry).toHaveCount(0)
  await expect(page.locator('.toast').getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  expect(context.pages()).toHaveLength(1)
  await page.reload()
  await expect(button).toBeVisible({ timeout: 45_000 })
  await expect(retry).toHaveCount(0)
  await expect(page.getByText('FTube could not confirm your sign-in.')).toHaveCount(0)
  expect(context.pages()).toHaveLength(1)
})

// The fixture runs the real header and cache over local responses.
const mountLookup = async (page: import('@playwright/test').Page, failures: number | 'query') => {
  await page.goto('/privacy')
  const header = page.locator('[data-header-harness]')
  await expect(async () => {
    await page.evaluate(async (count) => {
      const path = '/tests/browser/fixtures/header-harness.tsx'
      const { mountHeader } = await import(path) as typeof import('./fixtures/header-harness')
      if (!document.querySelector('[data-header-harness]')) {
        mountHeader(count === 0 ? 'signed-out' : 'signed-in', 0, '/privacy', { lookupFailures: count })
      }
    }, failures)
    await expect(header).toBeAttached({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
  await expect(header).toHaveAttribute('data-reads', '1', { timeout: 45_000 })
  return header
}

test('a signed-out answer is final and keeps Sign in available', async ({ page }) => {
  const header = await mountLookup(page, 0)
  await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  await expect(header.getByRole('button', { name: 'Retry account check' })).toHaveCount(0)
  await page.waitForTimeout(1_250)
  await expect(header).toHaveAttribute('data-reads', '1')
})

test('an application error offers a manual check without repeating the request', async ({ page, context }) => {
  const header = await mountLookup(page, 'query')
  const retry = header.getByRole('button', { name: 'Retry account check' })
  await expect(retry).toBeVisible()
  await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
  await page.waitForTimeout(1_250)
  await expect(header).toHaveAttribute('data-reads', '1')
  await retry.click()
  await expect(header.getByRole('button', { name: 'Account menu' })).toBeVisible()
  await expect(header).toHaveAttribute('data-reads', '2')
  expect(context.pages()).toHaveLength(1)
})

for (const failures of [1, 2]) {
  test(`account lookup fails ${failures} time(s) before a real answer`, async ({ page, context }) => {
    const header = await mountLookup(page, failures)
    await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
    await expect(header).toHaveAttribute('data-reads', '2', { timeout: 10_000 })
    if (failures === 2) {
      const retry = header.getByRole('button', { name: 'Retry account check' })
      await expect(retry).toBeVisible()
      await expect(header.locator('.avatar-button')).toHaveCount(0)
      await expect(header.locator('.sign-in', { hasText: 'Sign in' })).toHaveCount(0)
      await retry.click()
    }
    await expect(header.getByRole('button', { name: 'Account menu' })).toBeVisible()
    await expect(header).toHaveAttribute('data-reads', String(failures + 1))
    expect(context.pages()).toHaveLength(1)
  })
}
