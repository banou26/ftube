import { dismissFknNotice, expect, pauseFknNoticeDismissal, test } from './test'

/* A fresh profile is signed out of FKN. The guide only lists groups when it is expanded, which needs a viewport wider
   than 1312px. */

test.use({ viewport: { width: 1440, height: 900 } })

test('the More menu offers Sign in to FKN once FKN answered, and groups work signed out of FKN', async ({ page }) => {
  test.setTimeout(150_000)
  // A lookup inside the paused frame would block the very assertions that release it.
  await pauseFknNoticeDismissal(page)
  let releaseBroker!: () => void
  const brokerHeld = new Promise<void>(resolve => releaseBroker = resolve)
  // the broker frame alone, never another page fkn.app embeds as /api?page=<name>
  await page.route(url => url.origin === 'https://fkn.app' && url.pathname === '/api' && !url.searchParams.has('page'), async (route) => {
    await brokerHeld
    await route.continue()
  })

  // the held broker frame holds the page's load event too
  await page.goto('/feed/groups', { waitUntil: 'domcontentloaded' })
  const main = page.locator('main')
  await expect(main.getByText('No groups yet')).toBeVisible({ timeout: 30_000 })

  await page.getByRole('button', { name: 'More', exact: true }).click()
  await expect(page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toHaveCount(0)
  await expect(page.getByRole('menuitem', { name: 'Keyboard shortcuts' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: /FKN/ })).toHaveCount(0)

  releaseBroker()
  await dismissFknNotice(page)
  const login = page.getByRole('menuitem', { name: 'Sign in to FKN', exact: true })
  await expect(login).toBeVisible({ timeout: 60_000 })
  const mark = login.locator('svg[viewBox="0 -30.9 461.9 461.9"]')
  await expect(mark).toBeVisible()
  await expect(mark).toHaveAttribute('aria-hidden', 'true')
  await expect(mark.locator('path')).toHaveCount(3)
  const bannerMark = main.getByRole('button', { name: 'Sign in to FKN', exact: true }).locator('svg')
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    const orange = 'rgb(249, 170, 64)'
    const ink = 'rgb(143, 90, 14)'
    await expect(mark.locator('path').first()).toHaveCSS('fill', colorScheme === 'dark' ? orange : ink)
    await expect(bannerMark.locator('path').first()).toHaveCSS('fill', colorScheme === 'dark' ? ink : orange)
  }
  await expect(page.getByRole('menuitem', { name: /FKN/ })).toHaveCount(1)
  await page.keyboard.press('Escape')

  for (const name of ['Songs', 'Old']) {
    await main.getByRole('button', { name: 'New group' }).click()
    const dialog = page.getByRole('dialog', { name: 'New group' })
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByRole('button', { name: 'Create' }).click()
    await expect(main.getByRole('link', { name: new RegExp(name) })).toBeVisible()
  }
  await main.getByRole('button', { name: 'Delete Old' }).click()
  await page.getByRole('dialog', { name: 'Delete Old?' }).getByRole('button', { name: 'Delete' }).click()
  await expect(main.getByRole('link', { name: /Old/ })).toHaveCount(0)

  // the sync heard FKN answer signed out: it keeps this browser's groups and no record of the deletion
  const syncState = () => page.evaluate(() => localStorage.getItem('yt-client:groups-sync'))
  await expect.poll(syncState, { timeout: 30_000 }).toBe('{"deleted":{}}')

  await page.reload()
  await expect(main.getByRole('link', { name: /Songs/ })).toBeVisible({ timeout: 30_000 })
  const guide = page.getByRole('navigation', { name: 'Guide' })
  // The pending guide, which has Liked videos, moves Groups when the signed-out layout replaces it.
  await expect(guide.getByRole('link', { name: 'History', exact: true })).toBeVisible({ timeout: 30_000 })
  await expect(guide.getByRole('link', { name: 'Liked videos', exact: true })).toHaveCount(0, { timeout: 30_000 })
  const groups = guide.getByRole('button', { name: 'Groups', exact: true })
  await groups.click()
  await expect(groups).toHaveAttribute('aria-expanded', 'true')
  await expect(guide.getByRole('link', { name: 'Songs' })).toBeVisible()
  await expect(main.getByRole('link', { name: /Old/ })).toHaveCount(0)
  expect(await syncState()).toBe('{"deleted":{}}')
})
