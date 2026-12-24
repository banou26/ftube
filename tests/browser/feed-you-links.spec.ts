import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/you-harness.tsx'

const COLLECTIONS = [
  { region: 'History', linkName: 'View all history', href: '/feed/history' },
  { region: 'Playlists', linkName: 'View all playlists', href: '/feed/playlists' },
  { region: 'Watch later', linkName: 'View all watch later', href: '/playlist?list=WL' },
  { region: 'Liked videos', linkName: 'View all liked videos', href: '/playlist?list=LL' },
] as const

const mountLibrary = async (page: import('@playwright/test').Page, watchLater = true, signedIn = true) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const you = page.locator('[data-you-harness]')
  await expect(async () => {
    if (await you.count() === 0) {
      await page.evaluate(async ({ path, watchLater, signedIn }) => {
        const { mountYou } = await import(path) as typeof import('./fixtures/you-harness')
        mountYou({ watchLater, signedIn, playlists: true, routed: true })
      }, { path: HARNESS, watchLater, signedIn })
    }
    await expect(you).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  if (!signedIn) return you
  for (const { region } of COLLECTIONS) {
    if (region === 'Watch later' && !watchLater) continue
    await expect(you.getByRole('region', { name: region, exact: true })).toBeVisible({ timeout: 15_000 })
  }
  return you
}

test('Library puts watch and like rows before ordinary playlists on phones, and names each View all link after its collection', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  const library = await mountLibrary(page)
  await expect(page).toHaveTitle('Library - FTube')
  const shelves = library.getByRole('heading', { level: 2 })
  const destinations = library.locator('a.view-all')
  await expect(shelves).toHaveText(['History', 'Watch later', 'Liked videos', 'Playlists'])
  expect(await destinations.evaluateAll(links => links.map(link => link.getAttribute('href'))))
    .toEqual(['/feed/history', '/playlist?list=WL', '/playlist?list=LL', '/feed/playlists'])
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(shelves).toHaveText(['History', 'Playlists', 'Watch later', 'Liked videos'])
  // All four links keep concise visible text while exposing distinct accessible names in the tree.
  await expect(library.locator('main')).toMatchAriaSnapshot(`
    - region "History":
      - heading "History" [level=2]
      - link "View all history"
    - region "Playlists":
      - heading "Playlists" [level=2]
      - link "View all playlists"
    - region "Watch later":
      - heading "Watch later" [level=2]
      - link "View all watch later"
    - region "Liked videos":
      - heading "Liked videos" [level=2]
      - link "View all liked videos"
  `)
  await expect(library.getByRole('link', { name: 'View all', exact: true })).toHaveCount(0)

  for (const item of COLLECTIONS) {
    const link = library.getByRole('link', { name: item.linkName, exact: true })
    await expect(link).toHaveAttribute('href', item.href)
    await expect(link).toHaveText('View all')
  }

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(shelves).toHaveText(['History', 'Watch later', 'Liked videos', 'Playlists'])
  const empty = await mountLibrary(page, false)
  await expect(empty.getByRole('heading', { level: 2 })).toHaveText(['History', 'Liked videos', 'Playlists'])
  await empty.getByRole('link', { name: 'View all liked videos' }).press('Enter')
  await expect(page).toHaveURL('/playlist?list=LL')
  const guest = await mountLibrary(page, false, false)
  await expect(guest.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible()
  // FTube's own playlists need no account
  await expect(guest.locator('a.view-all')).toHaveAccessibleName('View all playlists')
})
