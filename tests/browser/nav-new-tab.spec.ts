import { holdEnginePlayback } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const NEW_TAB_MODIFIER = process.platform === 'darwin' ? 'Meta' : 'Control'
const SHORTS_HARNESS = '/tests/browser/fixtures/shorts-menu-harness.tsx'

test('uses real links across header menu, settings navigation, guide, search filters, and Shorts full player for new-tab clicks (APP-1124)', async ({ page, context }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await hideFknNotice(page)
  await holdEnginePlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/privacy')

  // 1. The Settings gear and More menu destinations are native links.
  const moreBtn = page.getByRole('button', { name: 'More', exact: true })
  await expect(moreBtn).toBeVisible({ timeout: 30_000 })
  const settingsItem = page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })
  await expect(settingsItem).toHaveAttribute('href', '/settings')
  expect(await settingsItem.evaluate(el => el.tagName)).toBe('A')

  const [settingsTab] = await Promise.all([
    context.waitForEvent('page'),
    settingsItem.click({ modifiers: [NEW_TAB_MODIFIER] }),
  ])
  await expect(settingsTab).toHaveURL(/\/settings$/)
  await settingsTab.close()
  expect(new URL(page.url()).pathname).toBe('/privacy')

  await moreBtn.click()
  await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toHaveCount(0)
  const partyItem = page.getByRole('menuitem', { name: 'Watch together', exact: true })
  await expect(partyItem).toHaveAttribute('href', '/party')
  expect(await partyItem.evaluate(el => el.tagName)).toBe('A')
  const [partyTab] = await Promise.all([
    context.waitForEvent('page'),
    partyItem.click({ modifiers: [NEW_TAB_MODIFIER] }),
  ])
  await expect(partyTab).toHaveURL(/\/party$/)
  await partyTab.close()
  await expect(page).toHaveURL(/\/privacy$/)
  await expect(page.getByRole('dialog', { name: 'Watch together' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: /Appearance:/ }).click()
  const customItem = page.getByRole('menuitem', { name: 'Custom appearance', exact: true })
  await expect(customItem).toHaveAttribute('href', '/settings?section=appearance')
  expect(await customItem.evaluate(el => el.tagName)).toBe('A')

  await page.keyboard.press('Escape')
  await expect(moreBtn).toBeFocused()
  await settingsItem.click()
  await expect(page).toHaveURL(/\/settings$/)

  // 2. Settings sidebar sections are real links supporting Cmd/Ctrl-click and arrow keys
  const playbackNav = page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Playback', exact: true })
  const appearanceNav = page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Appearance', exact: true })
  await expect(playbackNav).toHaveAttribute('href', '/settings?section=playback')
  await expect(appearanceNav).toHaveAttribute('href', '/settings?section=appearance')

  const [playbackTab] = await Promise.all([
    context.waitForEvent('page'),
    playbackNav.click({ modifiers: [NEW_TAB_MODIFIER] }),
  ])
  await expect(playbackTab).toHaveURL(/\/settings\?section=playback$/)
  await playbackTab.close()
  expect(new URL(page.url()).search).toBe('')

  await appearanceNav.click()
  await expect(page).toHaveURL(/\/settings\?section=appearance$/)

  const playerNav = page.getByRole('link', { name: 'Player controls', exact: true })
  await expect(playerNav).toHaveAttribute('href', '/settings?section=player')
  expect(await playerNav.evaluate(el => el.tagName)).toBe('A')

  const [playerPage] = await Promise.all([
    context.waitForEvent('page'),
    playerNav.click({ modifiers: [NEW_TAB_MODIFIER] }),
  ])
  await expect(playerPage).toHaveURL(/\/settings\?section=player$/)
  await playerPage.close()
  await expect(appearanceNav).toHaveAttribute('aria-current', 'page')

  // Keyboard navigation between Settings nav items remains intact
  await appearanceNav.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator('#settings-nav-comments')).toBeFocused()
  await expect(page).toHaveURL(/\/settings\?section=comments$/)

  // 3. Search filter chips and menu options are real links
  await page.goto('/results?search_query=mock')
  const videosChip = page.locator('.filter-chips a.filter-chip', { hasText: 'Videos' })
  await expect(videosChip).toHaveAttribute('href', /\/results\?/)
  await page.getByRole('button', { name: /^Type/ }).click()
  const firstFilterOption = page.getByRole('menu', { name: 'Type', exact: true }).getByRole('menuitemradio').first()
  await expect(firstFilterOption).toHaveAttribute('href', /\/results\?/)
  await page.keyboard.press('Escape')

  // 4. Guide drawer navigation entries remain real links
  const guideBtn = page.getByRole('button', { name: 'Guide', exact: true })
  await guideBtn.click()
  await expect(page.locator('nav a.item[href="/"]').first()).toBeVisible()
  await expect(page.locator('nav a.item[href="/shorts"]').first()).toBeVisible()

  // 5. Shorts More options "Open in the full player" exposes a real watch link
  await page.goto('/privacy')
  const root = page.locator('[data-shorts-menu-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async (path) => {
        const harness = await import(path) as { mountShortsMenuHarness: (m: 'full' | 'tracks') => unknown }
        harness.mountShortsMenuHarness('full')
      }, SHORTS_HARNESS)
    }
    await expect(root).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 20_000 })

  const activeSlide = root.locator('[data-short-id="short-1"]')
  await activeSlide.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
  const fullPlayerItem = page.getByRole('menu', { name: 'More options', exact: true }).getByRole('menuitem', { name: 'Open in the full player', exact: true })
  await expect(fullPlayerItem).toHaveAttribute('href', '/watch?v=short-1')
  expect(await fullPlayerItem.evaluate(el => el.tagName)).toBe('A')
})
