import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/account-settings-harness.tsx'

test('loads YouTube notification and privacy settings when signed in, saves toggles and dropdowns, and rolls back on failure (APP-1181)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-account-settings-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path!) as typeof import('./fixtures/account-settings-harness')
        const handle = mod.mountAccountSettingsHarness({ signedIn: true, initialUrl: '/settings?section=notifications' })
        ;(window as unknown as { __accountSettingsHarness?: typeof handle }).__accountSettingsHarness = handle
      }, [HARNESS])
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  const subsToggle = host.getByRole('checkbox', { name: 'Subscriptions', exact: true })
  const emailSelect = host.getByRole('combobox', { name: 'Email frequency', exact: true })
  await expect(subsToggle).toBeChecked()
  await expect(emailSelect).toHaveValue('0')

  // Toggling Subscriptions dispatches disable token and persists unchecked state
  await subsToggle.click()
  await expect(subsToggle).not.toBeChecked()
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { __accountSettingsHarness: { mutatedTokens: () => string[] } }).__accountSettingsHarness.mutatedTokens()),
  ).toEqual(['tok-subs-off'])

  // Changing dropdown dispatches selected option's token
  await emailSelect.selectOption('1')
  await expect(emailSelect).toHaveValue('1')
  await expect.poll(() =>
    page.evaluate(() => (window as unknown as { __accountSettingsHarness: { mutatedTokens: () => string[] } }).__accountSettingsHarness.mutatedTokens()),
  ).toEqual(['tok-subs-off', 'tok-email-all'])

  // Switching to Privacy loads SPaccount_privacy settings while keeping existing privacy links intact
  await host.getByRole('link', { name: 'Privacy & sharing', exact: true }).click()
  await expect(host.getByRole('link', { name: 'Privacy policy' })).toBeVisible()
  const privSubsToggle = host.getByRole('checkbox', { name: 'Keep all my subscriptions private', exact: true })
  await expect(privSubsToggle).toBeChecked()

  // Simulated failure rolls back toggle state and displays a toast
  await page.evaluate(() => {
    ;(window as unknown as { __accountSettingsHarness: { setFailNext: (value: boolean) => void } }).__accountSettingsHarness.setFailNext(true)
  })
  await privSubsToggle.click()
  await expect(page.locator('.toast', { hasText: 'Upstream rejected setting update' })).toBeVisible()
  await expect(privSubsToggle).toBeChecked()

  // Settings search discovers both YouTube notification and privacy items and focuses live controls after loading
  const searchInput = host.getByRole('combobox', { name: 'Search settings', exact: true })
  await searchInput.fill('subscriptions private')
  await expect(host.getByRole('option', { name: /YouTube privacy preferences/i })).toBeVisible()
  await searchInput.fill('YouTube notification')
  const notifOption = host.getByRole('option', { name: /YouTube notification preferences/i })
  await expect(notifOption).toBeVisible()
  await notifOption.click()
  await expect(host.getByRole('checkbox', { name: 'Subscriptions', exact: true })).toBeFocused()
  await expect(host.getByRole('checkbox', { name: 'Subscriptions', exact: true })).not.toBeChecked()

  // Single refetch per successful write without duplicate /browse calls
  const fetched = await page.evaluate(() =>
    (window as unknown as { __accountSettingsHarness: { fetchedPages: () => string[] } }).__accountSettingsHarness.fetchedPages(),
  )
  expect(fetched.filter(p => p === 'PRIVACY')).toHaveLength(1)

  // Optimistic toggle prunes back to server truth when a successful mutation is unchanged on refetch (Graphcache stale:true refetch)
  const subsAfterSearch = host.getByRole('checkbox', { name: 'Subscriptions', exact: true })
  await expect(subsAfterSearch).not.toBeChecked()
  await page.evaluate(() => {
    ;(window as unknown as { __accountSettingsHarness: { setIgnoreNext: (value: boolean) => void } }).__accountSettingsHarness.setIgnoreNext(true)
  })
  await subsAfterSearch.click()
  await expect(subsAfterSearch).not.toBeChecked()
})

test('prompts sign-in without fetching YouTube account settings when signed out (APP-1181)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy')

  const host = page.locator('[data-account-settings-harness="true"]')
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path]) => {
        const mod = await import(path!) as typeof import('./fixtures/account-settings-harness')
        const handle = mod.mountAccountSettingsHarness({ signedIn: false, initialUrl: '/settings?section=notifications' })
        ;(window as unknown as { __accountSettingsHarness?: typeof handle }).__accountSettingsHarness = handle
      }, [HARNESS])
    }
    await expect(host).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  await expect(host.getByText('Sign in to manage your YouTube notification preferences')).toBeVisible()
  await host.getByRole('link', { name: 'Privacy & sharing', exact: true }).click()
  await expect(host.getByText('Sign in to manage your YouTube privacy preferences')).toBeVisible()
  // every group after the first has the same space above it
  const groups = host.locator('.setting-row')
  await expect(groups.last()).toContainText('YouTube privacy')
  await expect(groups.last()).toHaveCSS('padding-top', await groups.nth(1).evaluate(group => getComputedStyle(group).paddingTop))

  const fetched = await page.evaluate(() =>
    (window as unknown as { __accountSettingsHarness: { fetchedPages: () => string[] } }).__accountSettingsHarness.fetchedPages(),
  )
  expect(fetched).toEqual([])
})
