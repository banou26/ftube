import { expect, hideFknNotice, test } from './test'

test.beforeEach(async ({ page, context }) => {
  await hideFknNotice(page)
  await context.route('https://**', route => route.abort())
  // A failed frame navigation leaves an opaque error document in the broker slot.
  await context.route('https://fkn.app/api*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
})

test('an unavailable account list reaches the header through the session query and can be retried', async ({ page, context }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    localStorage.setItem('yt-client:signed-in', '1')
    localStorage.setItem('yt-client:auth-source', 'synced')
    sessionStorage.setItem('ftube:check-sign-in', '1')
  })
  // Exercise the production source, worker, cache and header with a failed
  // lookup followed by a successful empty response.
  await page.route('**/__yt_engine__/local.ts*', route => route.fulfill({
    contentType: 'text/javascript',
    body: `
      import { createYoutubeSource } from '/src/sources/youtube/index.ts'
      export const startLocalEngine = async () => {
        let reads = 0
        const source = createYoutubeSource({
          signedIn: () => true,
          fetch: async () => { throw Error('Unexpected fetch') },
          createClient: async () => ({ actions: { execute: async () => {
            document.documentElement.dataset.accountReads = String(++reads)
            if (reads === 1) throw new TypeError('Account service unavailable')
            return { actions_memo: new Map() }
          } } }),
        })
        return { signedIn: true, close() {}, api: {
          session: source.session,
          unseenNotificationCount: async () => 0,
          subscriptions: async () => ({ items: [] }),
        } }
      }
    `,
  }))
  await page.goto('/privacy')
  const header = page.locator('header[data-site-header]')
  const retry = header.getByRole('button', { name: 'Retry account check' })
  await expect(retry).toBeVisible({ timeout: 20_000 })
  await expect(header.getByRole('button', { name: 'Account menu' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-account-reads', '1')
  await retry.click()
  await expect(header.getByRole('button', { name: 'Account menu' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-account-reads', '2')
  await expect(page.getByText('FTube could not confirm your sign-in.')).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem('yt-client:signed-in'))).toBe('1')
  expect(context.pages()).toHaveLength(1)
})

test('a return with no saved sign-in never offers a redundant reload or opens a popup', async ({ page, context }) => {
  test.setTimeout(120_000)
  // where the page asks to sign in once the session has answered
  await page.goto('/feed/you')
  const button = page.getByRole('main').getByRole('button', { name: 'Sign in', exact: true })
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
        // with the extension the header has Sign in
        document.documentElement.dataset.fknExtension = 'true'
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
