import type { Page } from '@playwright/test'

import { installMockPartyRooms, readPartyRoomCreates } from './mock-party-rooms'
import { expect, exposeExtension, hideFknNotice, test, visitedBefore } from './test'

/* exposure is simulated through the extension's own page-visible contract, `data-fkn-extension` on <html> plus the content script's event, which is what `@fkn/lib`'s `isExtensionExposed()` reads */

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

const pillOf = (page: Page) => page.getByRole('button', { name: 'Faster with the FKN extension' })
const toggleOf = (page: Page) => page.getByLabel('Show tips in the header')
const settingsLinkOf = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Get the extension' })

test('is not offered on a first visit, also not in its second tab', async ({ page }) => {
  await visitedBefore(page, 0)
  // left by the first tab, a second after it opened
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ extensionSeen: false })))
  await page.goto('/settings?section=extension')
  // it stands there as soon as the page knows that there is no extension
  await expect(settingsLinkOf(page)).toBeVisible()
  await expect(pillOf(page)).toHaveCount(0)
})

test('hands installing over to the platform prompt directly', async ({ page }) => {
  await visitedBefore(page)
  await page.goto('/settings')
  await pillOf(page).click()

  await expect(page.locator('html')).toHaveAttribute('data-extension-prompt', 'open')
  await expect(page.getByRole('dialog', { name: 'Faster with the FKN extension' })).toHaveCount(0)
  const frame = page.frameLocator('iframe[title="FKN"]')
  const notNow = frame.getByRole('button', { name: 'Not now' })
  await expect(notNow).toBeVisible({ timeout: 30_000 })
  expect(page.context().pages()).toHaveLength(1)

  // FKN clips its frame to the card. Both controls must receive a click there.
  await frame.getByRole('link', { name: /Chrome Web Store|Firefox Add-ons/ }).click({ trial: true })
  // FKN ignores presses during the first 500 ms after revealing a question, including Not now.
  await page.waitForTimeout(600)
  await notNow.click()
  await expect(page.locator('html')).not.toHaveAttribute('data-extension-prompt', 'open')
  await expect(notNow).toBeHidden()
})

test('paints the offer on the first render once it has been seen before, for somebody signed in too', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    new MutationObserver((_, observer) => {
      const header = document.querySelector('header')
      if (!header) return
      observer.disconnect()
      document.documentElement.dataset.firstOffer = header.querySelector('.pill')?.getAttribute('aria-label') ?? 'missing'
    }).observe(document, { childList: true, subtree: true })
    localStorage.setItem('yt-client:settings', JSON.stringify({ extensionSeen: false }))
    localStorage.setItem('yt-client:signed-in', '1')
    localStorage.setItem('yt-client:auth-source', 'synced')
  })
  await page.goto('/settings')
  await expect(page.locator('html')).toHaveAttribute('data-first-offer', 'Faster with the FKN extension')
  await expect(pillOf(page)).toBeVisible()
})

test('offers the extension while it is absent and settings do not turn the offer off', async ({ page }) => {
  await visitedBefore(page)
  await page.goto('/settings?section=extension')
  await expect(pillOf(page)).toBeVisible()
  await expect(pillOf(page)).not.toHaveAttribute('aria-haspopup')
  await expect(settingsLinkOf(page)).toHaveAttribute('href', 'https://www.fkn.app/#why')

  await toggleOf(page).uncheck()
  await expect(pillOf(page)).toHaveCount(0)
  await expect(toggleOf(page)).not.toBeChecked()

  await page.reload()
  await expect(toggleOf(page)).toBeVisible()
  await expect(pillOf(page)).toHaveCount(0)

  await toggleOf(page).check()
  await expect(pillOf(page)).toBeVisible()

  // the extension appears while the page is open, past the grace period, after which only its event tells
  await page.waitForTimeout(1_000)
  await page.evaluate((event) => {
    document.documentElement.dataset.fknExtension = 'true'
    document.dispatchEvent(new CustomEvent(event, { detail: { enabled: true } }))
  }, EXPOSURE_EVENT)
  await expect(pillOf(page)).toHaveCount(0)
  await expect(page.getByText('FKN extension connected')).toBeVisible()
})

test('keeps the tips switch without offering to install an extension that is present', async ({ page }) => {
  await visitedBefore(page)
  await exposeExtension(page)
  await page.goto('/settings?section=extension')
  await expect(page.getByText('FKN extension connected')).toBeVisible()
  await expect(pillOf(page)).toHaveCount(0)
  await expect(toggleOf(page)).toBeChecked()
  await expect(settingsLinkOf(page)).toHaveCount(0)
})

test('matches native YouTube header button sizing, monochrome icon contrast, and responsive collapse (APP-1123)', async ({ page }) => {
  await visitedBefore(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  const trigger = pillOf(page)

  for (const width of [1920, 1916]) {
    await page.setViewportSize({ width, height: 900 })
    if (width === 1920) {
      await page.goto('/settings')
      await expect(trigger).toBeVisible({ timeout: 30_000 })
    }
    await expect(trigger).toContainText('Faster with the FKN extension')
    const wide = await trigger.evaluate((button) => {
      const icon = button.querySelector('svg')!
      const btnCs = getComputedStyle(button)
      const iconCs = getComputedStyle(icon)
      const box = button.getBoundingClientRect()
      const searchBox = document.querySelector('header form[role="search"]')!.getBoundingClientRect()
      return {
        height: Math.round(box.height),
        clipped: button.querySelector('.label')!.scrollWidth > button.querySelector('.label')!.clientWidth,
        btnColor: btnCs.color,
        iconColor: iconCs.color,
        searchOffset: Math.abs(searchBox.x + searchBox.width / 2 - window.innerWidth / 2),
      }
    })
    expect(wide.height).toBe(36)
    expect(wide.clipped).toBe(false)
    expect(wide.iconColor).toBe(wide.btnColor)
    expect(wide.searchOffset, `off centre at ${width}`).toBeLessThanOrEqual(10)
  }

  for (const width of [1600, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await expect(trigger).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const compact = await trigger.evaluate((button) => {
      const label = button.querySelector('.label')!
      const btnCs = getComputedStyle(button)
      const box = button.getBoundingClientRect()
      const searchBox = document.querySelector('header form[role="search"]')!.getBoundingClientRect()
      return {
        width: Math.round(box.width),
        height: Math.round(box.height),
        borderRadius: btnCs.borderTopLeftRadius,
        labelDisplay: getComputedStyle(label).display,
        searchOffset: Math.abs(searchBox.x + searchBox.width / 2 - window.innerWidth / 2),
      }
    })
    expect(compact.labelDisplay).toBe('none')
    expect([compact.width, compact.height]).toEqual([40, 40])
    expect(compact.borderRadius).toMatch(/^(50%|20px)$/)
    expect(compact.searchOffset, `off centre at ${width}`).toBeLessThanOrEqual(10)
  }
})

const playerTip = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Customize your player' })
const speedTip = (page: Page) => page.getByRole('banner').getByRole('button', { name: 'Set speed by channel' })

test('header tips rotate in one space, stay put under the pointer or keyboard, and open their settings', async ({ page, browserName }) => {
  await visitedBefore(page)
  await hideFknNotice(page)
  await page.clock.install()
  await page.setViewportSize({ width: 1920, height: 900 })
  await page.goto('/privacy')
  const offer = pillOf(page)
  await expect(offer).toBeVisible({ timeout: 30_000 })
  const together = page.getByRole('banner').getByRole('button', { name: 'Watch together', exact: true })
  await expect(together).toHaveCount(0)
  const initial = await offer.boundingBox()
  const search = page.getByRole('search')
  const before = await search.boundingBox()
  const hovered = page.locator('header .pill:hover')
  const advance = async () => {
    // Moving to the screen corner can leave the button hovered in Chrome.
    await search.hover()
    await expect(hovered).toHaveCount(0)
    await page.clock.fastForward(16_000)
  }

  await offer.hover()
  await expect(hovered).toBeVisible()
  await page.clock.fastForward(16_000)
  await expect(offer).toBeVisible()
  await advance()
  const player = playerTip(page)
  await expect(player).toBeVisible()
  expect(await player.boundingBox()).toEqual(initial)
  expect(await search.boundingBox()).toEqual(before)
  await player.focus()
  await page.clock.fastForward(16_000)
  await expect(player).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/settings\?section=player&setting=edit-player-layout$/)
  await expect(page.locator('[data-setting-target="edit-player-layout"]')).toBeFocused({ timeout: 30_000 })
  await advance()
  const speed = speedTip(page)
  await expect(speed).toBeVisible()
  await speed.click()
  await expect(page).toHaveURL(/\/settings\?section=playback&setting=channel-speeds$/)
  const speeds = page.locator('[data-setting-target="channel-speeds"]')
  await expect(speeds).toBeFocused()
  await expect(speeds).toBeInViewport()

  const searchSettings = page.getByRole('combobox', { name: 'Search settings' })
  await searchSettings.fill('captions')
  await advance()
  await page.getByRole('banner').getByRole('button', { name: 'Pick an accent color' }).click()
  await expect(searchSettings).toHaveValue('')
  await expect(page.locator('[data-setting-target="custom-theme-color-hex"]')).toBeFocused()
  await advance()
  await expect(together).toBeVisible()
  expect(await together.boundingBox()).toEqual(initial)
  expect(await search.boundingBox()).toEqual(before)
  await together.focus()
  await page.keyboard.press('Enter')
  const room = page.getByRole('dialog', { name: 'Watch together' })
  await expect(room).toBeFocused()
  await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(room.getByRole('button', { name: 'Start a room' })).toBeFocused()
  await advance()
  await expect(together).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(together).toBeFocused()
  await searchSettings.focus()
  await advance()
  await expect(offer).toBeVisible()
  await expect(together).toHaveCount(0)
})

test('More opens Watch together in place with tips off, and room controls stay available', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPartyRooms(page)
  await visitedBefore(page)
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ suggestExtension: false })))
  await page.goto('/privacy')
  const header = page.getByRole('banner')
  const more = header.getByRole('button', { name: 'More', exact: true })
  await expect(more).toBeVisible({ timeout: 30_000 })
  await expect(header.getByRole('button', { name: 'Watch together' })).toHaveCount(0)
  await page.setViewportSize({ width: 390, height: 844 })
  await more.focus()
  await page.keyboard.press('Enter')
  const item = page.getByRole('menuitem', { name: 'Watch together' })
  await expect(item).toHaveAttribute('href', '/party')
  await item.press('Enter')
  const room = page.getByRole('dialog', { name: 'Watch together' })
  await expect(room).toBeFocused()
  await expect(page).toHaveURL(/\/privacy$/)
  expect(await readPartyRoomCreates(page)).toBe(0)
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await more.click()
  await item.click()
  await room.getByRole('button', { name: 'Start a room' }).click()
  const hosting = header.getByRole('button', { name: /Hosting/ })
  await expect(hosting).toBeInViewport()
  await expect(room.getByRole('textbox', { name: 'Invite link' })).toBeVisible()
  await page.keyboard.press('Escape')
  await hosting.click()
  await room.getByRole('button', { name: 'Leave room' }).click()
  await expect(room).toHaveCount(0)
  await expect(hosting).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Party ended' })).toHaveCount(0)
  await expect(header.getByRole('button', { name: 'Watch together' })).toHaveCount(0)
  await expect(more).toBeInViewport()
})

test('starting from a tip gives the room its own header control and skips that tip while hosting', async ({ page }) => {
  await exposeExtension(page)
  await hideFknNotice(page)
  await installMockPartyRooms(page)
  await page.clock.install()
  await page.goto('/privacy')
  const header = page.getByRole('banner')
  const tip = header.getByRole('button', { name: 'Watch together' })
  const hosting = header.getByRole('button', { name: /Hosting/ })
  await expect(playerTip(page)).toBeVisible({ timeout: 30_000 })
  for (const label of ['Set speed by channel', 'Pick an accent color', 'Watch together']) {
    await page.clock.fastForward(16_000)
    await expect(header.locator('.pill')).toHaveAccessibleName(label)
  }
  await tip.click()
  const room = page.getByRole('dialog', { name: 'Watch together' })
  await room.getByRole('button', { name: 'Start a room' }).click()
  await expect(hosting).toBeVisible()
  await expect(room.getByRole('textbox', { name: 'Invite link' })).toBeVisible()
  await page.keyboard.press('Escape')
  await header.getByRole('search').hover()
  for (const label of ['Customize your player', 'Set speed by channel', 'Pick an accent color', 'Customize your player']) {
    await expect(header.locator('.pill')).toHaveAccessibleName(label)
    await expect(tip).toHaveCount(0)
    await expect(hosting).toBeVisible()
    await page.clock.fastForward(16_000)
  }
})

test('header tips respect reduced motion, the header switch and phone space with an older extension', async ({ page }) => {
  await exposeExtension(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.install()
  await page.goto('/settings?section=extension')
  await expect(playerTip(page)).toBeVisible({ timeout: 30_000 })
  await expect(playerTip(page)).toHaveCSS('animation-name', 'none')
  await page.clock.fastForward(46_000)
  await expect(playerTip(page)).toBeVisible()
  await page.setViewportSize({ width: 390, height: 800 })
  await expect(playerTip(page)).toBeHidden()
  await expect(page.getByRole('banner').getByRole('button', { name: 'Sign in', exact: true })).toBeInViewport()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(playerTip(page)).toBeVisible()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(playerTip(page)).toHaveCSS('animation-name', 'notice-in')
  await page.clock.fastForward(16_000)
  await expect(speedTip(page)).toBeVisible()
  await toggleOf(page).uncheck()
  await expect(page.locator('header .pill')).toHaveCount(0)
  await page.reload()
  await expect(toggleOf(page)).not.toBeChecked()
  await expect(page.locator('header .pill')).toHaveCount(0)
})
