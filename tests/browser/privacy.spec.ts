import { expect, hideFknNotice, test } from './test'

import { DIRECT_HOSTS, FKN_DOMAINS } from '../../src/privacy-hosts'

// the guide shows its footer expanded, which needs a viewport wider than 1312px
test.use({ viewport: { width: 1440, height: 900 } })

test('Settings links the privacy page, which lists every server the browser reaches itself', async ({ page }) => {
  await page.goto('/settings')
  await page.locator('main').getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Privacy & sharing', exact: true }).click()
  await page.locator('main').getByRole('link', { name: 'Privacy policy' }).click()
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.locator('main h1')).toHaveText('Privacy')
  await expect(page).toHaveTitle(/^Privacy - /)

  await expect(page.locator('[data-direct-hosts] li')).toHaveText(DIRECT_HOSTS.map(({ what, domain }) => `${what}: ${domain}`))
  const main = page.locator('main')
  await expect(main.getByRole('heading', { name: 'What FTube keeps on your FKN account' })).toBeVisible()
  await expect(main).toContainText('If FKN asks and you allow it, your YouTube sign-in is also kept on your FKN account, encrypted by your browser')
  await expect(main).toContainText('Signing out of FKN, or switching to another FKN account, signs FTube out of YouTube in this browser and leaves the sign-in on your account')
  await expect(main.locator('li', { hasText: 'The channel you picked.' })).toContainText('when you pick the account\'s own channel')
  await expect(main).not.toContainText('switch accounts')
  await expect(main).toContainText(`FKN's own servers (${FKN_DOMAINS.join(' and ')})`)
  await expect(main).toContainText('loads FTube itself from ftube.fkn.app')
  await expect(main.locator('#local-storage')).toContainText('whether to show tips in the header')
  await expect(main.locator('#local-storage')).toContainText('clear watch history or change YouTube accounts')
  await expect(main.locator('#preview-reporting')).toContainText('Loading the next Short in advance sends no start report')
  await expect(main.locator('#requests')).toContainText('YouTube sees your IP address and the video ID')
  await expect(main.locator('#requests')).toContainText('privacy-enhanced mode')
  await expect(main.locator('#shared-sign-in')).toContainText('run code on www.youtube.com for signed-in playback')
  await expect(main).toContainText('The extension keeps your YouTube link choices in this browser')
  await expect(main.getByRole('link', { name: 'Browser extension' })).toHaveAttribute('href', '/settings?section=extension&setting=open-youtube-links')
  await expect(main).toContainText('Signing out in FTube empties that jar. It also signs the other fkn.app apps out of YouTube and Google on this device, since a sign-in you made before FTube had a jar of its own is still in the one they share')
  // tests/unit/frame/lanes.test.ts and index.test.ts: captions and the browser's own titles go direct whatever the session
  await expect(main).toContainText('Signed in, every request to youtube.com except caption files, and titles and descriptions in your browser\'s language, goes from a page FKN runs for FTube, which holds your YouTube session, through WebVPN (or directly through the extension')
  await expect(main).not.toContainText('Signing in goes over WebVPN')
  await expect(main.getByRole('link', { name: 'FKN privacy policy' })).toHaveAttribute('href', 'https://fkn.app/privacy')
  await expect(main.getByRole('link', { name: 'extension privacy policy' })).toHaveAttribute('href', 'https://fkn.app/extension/privacy')
  await expect(main.getByRole('link', { name: 'SponsorBlock' })).toHaveAttribute('href', 'https://sponsor.ajay.app')
  await expect(main.locator('p').filter({ has: page.getByRole('link', { name: 'SponsorBlock' }) })).toHaveText('Skip sponsors: Using SponsorBlock')
  await expect(main.getByRole('link', { name: 'DeArrow' })).toHaveAttribute('href', 'https://dearrow.ajay.app')
  await expect(main.locator('p').filter({ has: page.getByRole('link', { name: 'DeArrow' }) })).toHaveText('Better titles and thumbnails: Using DeArrow')

  const summary = main.getByRole('region', { name: 'Practical summary', exact: true })
  await expect(summary).toBeVisible()
  await expect(summary.getByRole('heading', { name: 'Quick summary', exact: true })).toBeVisible()
  await expect(summary.getByText('What stays on this device?')).toBeVisible()
  await expect(summary.getByText('What does a video play or preview send?')).toBeVisible()
  await expect(summary).toContainText('Play with YouTube')
  await expect(summary.getByText('Which apps does signing out affect?')).toBeVisible()
  await expect(summary).toContainText('signing out in FTube only disconnects FTube and leaves this browser signed in to YouTube')
  await expect(summary).toContainText('Signing out of YouTube in FTube empties it, and signs the other fkn.app apps out of YouTube and Google here too')
  await expect(summary).toContainText('the playlists you make while signed out of YouTube, and a YouTube sign-in you save to it')
  await expect(summary.locator('a[href="#local-storage"]')).toHaveCount(1)
  await expect(summary.locator('a[href="#fkn-account"]')).toHaveCount(2)
  await expect(summary.locator('a[href="#not-done"]')).toHaveCount(1)
  await expect(summary.locator('a[href="#preview-reporting"]')).toHaveCount(1)
  await expect(summary.locator('a[href="#requests"]')).toHaveCount(1)
  await expect(summary.locator('a[href="#direct-servers"]')).toHaveCount(1)
  await expect(summary.locator('a[href="#shared-sign-in"]')).toHaveCount(1)

  for (const id of ['local-storage', 'fkn-account', 'requests', 'shared-sign-in', 'preview-reporting', 'direct-servers', 'not-done']) {
    await expect(main.locator(`#${id}`)).toBeAttached()
  }
  await summary.locator('a[href="#preview-reporting"]').click()
  await expect(page).toHaveURL(/\/privacy#preview-reporting$/)
  await summary.locator('a[href="#shared-sign-in"]').click()
  await expect(page).toHaveURL(/\/privacy#shared-sign-in$/)
  await summary.locator('a[href="#direct-servers"]').click()
  await expect(page).toHaveURL(/\/privacy#direct-servers$/)
})

test('the page leads to the button that deletes all of it', async ({ page }) => {
  await page.goto('/privacy')
  const main = page.locator('main')
  await main.getByRole('link', { name: 'Delete everything in this browser', exact: true }).click()
  await expect(main.getByRole('button', { name: 'Delete everything in this browser', exact: true })).toBeFocused()
})

test("the guide's footer links the privacy page", async ({ page }) => {
  await hideFknNotice(page)
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Guide', exact: true }).click()
  await page.getByRole('dialog', { name: 'Guide' }).getByRole('link', { name: 'Privacy', exact: true }).click()
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.locator('main h1')).toHaveText('Privacy')
})
