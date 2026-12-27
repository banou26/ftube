import type { Page } from '@playwright/test'

import { holdEnginePlayback } from './mock-engine'
import { expect, hideFknNotice, test } from './test'

const openSettings = async (page: Page, path = '/settings') => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto(path)
  const main = page.getByRole('main')
  await expect(main.getByRole('navigation', { name: 'Settings' })).toBeVisible({ timeout: 30_000 })
  return main
}

test('one sidebar groups the current pages and preserves the feed selection without resetting filters', async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 780 })
  await page.addInitScript(() => {
    if (window === top && !localStorage.getItem('yt-client:feed-view')) {
      localStorage.setItem('yt-client:feed-view', JSON.stringify({
        hide: { homeMissed: true }, blockedKeywords: ['spoilers'], blockedChannels: ['blocked'],
      }))
    }
  })
  const main = await openSettings(page)
  const nav = main.getByRole('navigation', { name: 'Settings' })
  await expect(main.getByRole('tablist')).toHaveCount(0)
  await expect(nav.getByRole('heading')).toHaveText(['Browsing', 'Watching', 'Account'])
  await expect(nav.getByRole('link')).toHaveText([
    'Home & feeds', 'Appearance', 'Comments & emoji', 'Browser extension',
    'Playback', 'Player controls', 'Subtitles', 'Add-ons',
    'Account & sync', 'Notifications', 'Privacy & sharing',
  ])
  await expect(nav.getByRole('link', { name: 'Home & feeds' })).toHaveAttribute('aria-current', 'page')
  const sidebar = (await nav.boundingBox())!
  expect((await main.locator('.settings-panel').boundingBox())!.x).toBeGreaterThan(sidebar.x + sidebar.width)
  await expect(nav.getByRole('link').last()).toBeInViewport({ ratio: 1 })
  const list = main.getByRole('group', { name: 'Subscriptions layout' }).getByRole('button', { name: 'List' })
  await list.click()
  await expect(list).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(list).toHaveAttribute('aria-pressed', 'true')
  await main.getByRole('button', { name: 'Reset feed display' }).click()
  await expect(list).toHaveAttribute('aria-pressed', 'false')
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:feed-view')!))
  expect(await stored()).toMatchObject({
    layouts: { subscriptions: 'grid' }, hide: { homeMissed: true },
    blockedKeywords: ['spoilers'], blockedChannels: ['blocked'],
  })
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(list).toHaveAttribute('aria-pressed', 'true')
  await nav.getByRole('link', { name: 'Notifications' }).click()
  await expect(main.getByRole('link', { name: 'Sign in' })).toHaveCount(1)
  await nav.getByRole('link', { name: 'Account & sync' }).click()
  await expect(main.getByRole('link', { name: 'Sign in', exact: true })).toHaveAttribute('href', '/signin')
  await expect(main.locator('[data-setting-target="settings-sync"]')).toBeVisible()
  await expect(main.locator('[data-setting-row="open-youtube-links"]')).toHaveCount(0)
  await expect(main.getByLabel('Show tips in the header')).toHaveCount(0)
  await nav.getByRole('link', { name: 'Browser extension' }).click()
  await expect(main.locator('[data-setting-row="open-youtube-links"]')).toBeVisible()
  await expect(main.getByLabel('Show tips in the header')).toBeVisible()
  await expect(main.locator('[data-setting-target="settings-sync"]')).toHaveCount(0)
  await nav.getByRole('link', { name: 'Privacy & sharing' }).click()
  await expect(main.getByRole('link', { name: 'Privacy policy' })).toHaveAttribute('href', '/privacy')
  await expect(main.getByRole('link', { name: 'Watch history' })).toHaveAttribute('href', '/feed/history')
})

test('playback combines the sleep timer and speed with video defaults and persists changes', async ({ page }) => {
  const main = await openSettings(page, '/settings?section=playback')
  const toggle = main.getByRole('checkbox', { name: 'Enable sleep timer' })
  const timer = main.getByRole('combobox', { name: 'Pause after' })
  await expect(toggle).toBeChecked()
  await timer.selectOption('30')
  await expect(main.getByText('30 min remaining')).toBeVisible()
  await timer.selectOption('end')
  await expect(timer.locator('option:checked')).toHaveText('End of video')
  await timer.selectOption('off')
  await expect(timer).toHaveValue('off')
  await timer.selectOption('15')
  await toggle.uncheck()
  await expect(timer).toHaveCount(0)
  await toggle.check()
  await expect(timer).toHaveValue('off')
  await toggle.uncheck()
  const quality = main.getByRole('combobox', { name: 'Default quality' })
  await quality.selectOption('1080')
  await main.locator('[data-setting-group="speed"] summary').click()
  await expect(main.getByRole('slider', { name: 'Playback speed' })).toBeVisible()
  await expect(main.getByRole('checkbox', { name: 'Autoplay' })).toBeVisible()
  await expect(main.getByRole('checkbox', { name: 'Skip sponsors' })).toHaveCount(0)
  await page.reload()
  await expect(quality).toHaveValue('1080')
  await expect(toggle).not.toBeChecked()
  await expect(timer).toHaveCount(0)
})

test('legacy appearance links open directly on phones and Back returns to the named directory', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  for (const path of ['?tab=appearance', '#custom-appearance']) {
    await page.goto('/settings' + path)
    await expect(page.locator('#custom-appearance')).toBeVisible()
    await page.getByRole('link', { name: 'Back to Settings' }).click()
    await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Appearance' })).toBeFocused()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test('picks a second language in subtitle settings, keeps it on reload, and clears a duplicate', async ({ page }) => {
  const main = await openSettings(page, '/settings?section=subtitles&setting=captions-second-language')
  const second = main.getByLabel('Second language', { exact: true })
  await expect(second).toBeFocused()
  await second.selectOption('en')
  await expect(main.getByRole('checkbox', { name: 'Always show captions' })).toBeChecked()
  const first = main.getByLabel('Preferred subtitle language', { exact: true })
  await first.selectOption('ja')
  await page.reload()
  await expect(first).toHaveValue('ja')
  await expect(second).toHaveValue('en')
  await expect(second.locator('option[value="ja"]')).toHaveCount(0)
  await first.selectOption('en')
  await expect(second).toHaveValue('')
  await second.selectOption('__custom__')
  await main.getByLabel('Custom second language code').fill('pt_br')
  await main.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(second).toHaveValue('pt-BR')
  await second.selectOption('')
  await expect(first).toHaveValue('en')
  await expect(main.getByRole('checkbox', { name: 'Always show captions' })).toBeChecked()
})

test('configures preferred subtitle language and video-language skip list with aligned controls and persistence', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const main = await openSettings(page, '/settings?section=subtitles')

  const preferredSelect = main.getByLabel('Preferred subtitle language', { exact: true })
  const alwaysCaptions = main.getByRole('checkbox', { name: 'Always show captions', exact: true })
  const skipSelect = main.getByLabel('Skip automatic captions for', { exact: true })
  const [captionRight, prefRight, skipSelectRight] = await Promise.all([
    alwaysCaptions.boundingBox().then(b => b!.x + b!.width),
    preferredSelect.boundingBox().then(b => b!.x + b!.width),
    skipSelect.boundingBox().then(b => b!.x + b!.width),
  ])
  expect(Math.abs(prefRight - captionRight)).toBeLessThanOrEqual(2)
  expect(Math.abs(skipSelectRight - prefRight)).toBeLessThanOrEqual(2)

  await expect(preferredSelect).toHaveValue('')
  await preferredSelect.selectOption('ja')
  await expect(preferredSelect).toHaveValue('ja')

  await preferredSelect.selectOption('__custom__')
  const customInput = main.getByLabel('Custom preferred subtitle language code', { exact: true })
  await expect(customInput).toBeFocused()
  await customInput.press('Escape')
  await expect(preferredSelect).toBeFocused()
  await expect(preferredSelect).toHaveValue('ja')
  await preferredSelect.selectOption('__custom__')
  await customInput.fill('pt_br')
  await main.getByRole('button', { name: 'Apply', exact: true }).click()
  await expect(preferredSelect).toBeFocused()
  await expect(preferredSelect).toHaveValue('pt-BR')

  await main.getByLabel('Skip automatic captions for', { exact: true }).selectOption('en')
  await expect(skipSelect).toHaveValue('')
  await skipSelect.selectOption('__custom__')
  await main.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(skipSelect).toBeFocused()
  await skipSelect.selectOption('__custom__')
  await main.getByLabel('Custom skipped language code', { exact: true }).fill('fr_fr')
  await main.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(skipSelect).toBeFocused()

  await expect(main.getByRole('button', { name: 'Remove English (en) from skipped subtitle languages' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Remove fr-FR from skipped subtitle languages' })).toBeVisible()

  await page.reload()
  await expect(main.getByLabel('Preferred subtitle language', { exact: true })).toHaveValue('pt-BR')
  await expect(main.getByRole('button', { name: 'Remove English (en) from skipped subtitle languages' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'Remove fr-FR from skipped subtitle languages' })).toBeVisible()

  await main.getByRole('button', { name: 'Remove English (en) from skipped subtitle languages' }).click()
  await expect(main.getByRole('button', { name: 'Remove English (en) from skipped subtitle languages' })).toHaveCount(0)
  await expect(skipSelect).toBeFocused()

  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as {
    captionsLanguage?: string
    captionsSkipLanguages?: string[]
  })
  expect(stored.captionsLanguage).toBe('pt-BR')
  expect(stored.captionsSkipLanguages).toEqual(['fr-FR'])
})

test('pushes history entries for deliberate Settings section changes and focuses heading on Back and Forward (APP-1064)', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await holdEnginePlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await hideFknNotice(page)

  await page.goto('/watch?v=dQw4w9WgXcQ')
  const settings = page.getByRole('banner').getByRole('link', { name: 'Settings', exact: true })
  await expect(settings).toBeVisible({ timeout: 30_000 })
  await settings.press('Enter')
  await expect(page).toHaveURL(/\/settings$/)

  const nav = page.getByRole('main').getByRole('navigation', { name: 'Settings' })
  const heading = page.locator('#settings-section-heading')
  const home = nav.getByRole('link', { name: 'Home & feeds' })
  await expect(home).toHaveAttribute('aria-current', 'page')
  const depth = await page.evaluate(() => history.length)
  await home.click()
  expect(await page.evaluate(() => history.length)).toBe(depth)
  await nav.getByRole('link', { name: 'Privacy & sharing' }).click()
  await nav.getByRole('link', { name: 'Playback' }).click()
  await expect(page).toHaveURL(/settings\?section=playback$/)
  await page.goBack()
  await expect(heading).toHaveText('Privacy & sharing')
  await expect(heading).toBeFocused()
  await page.goForward()
  await expect(heading).toHaveText('Playback')
  await expect(heading).toBeFocused()
  await page.goBack()
  await page.goBack()
  await expect(page).toHaveURL(/\/settings$/)
  await expect(home).toHaveAttribute('aria-current', 'page')
  await expect(heading).toBeFocused()
  await page.goBack()
  await expect(page).toHaveURL(/\/watch\?v=dQw4w9WgXcQ$/)
  await page.goForward()
  await nav.getByRole('link', { name: 'Appearance' }).click()
  await nav.getByRole('link', { name: 'Player controls' }).click()
  await expect(page).toHaveURL(/settings\?section=player$/)
  await page.goBack()
  await expect(page).toHaveURL(/settings\?section=appearance$/)
  await expect(heading).toBeFocused()
})

test('subtitle preview uses the saved style and resetting it keeps the languages', async ({ page }) => {
  const main = await openSettings(page, '/settings?section=subtitles')
  const preview = main.locator('.sample span')
  const font = main.getByRole('combobox', { name: 'Font family' })
  const size = main.getByRole('combobox', { name: 'Font size' })
  const language = main.getByLabel('Preferred subtitle language', { exact: true })
  await language.selectOption('ja')
  const initial = await preview.evaluate(el => getComputedStyle(el).fontSize)
  await size.selectOption({ label: '200%' })
  await font.selectOption('Cursive')
  await expect(preview).not.toHaveCSS('font-size', initial)
  await expect(preview).toHaveCSS('font-family', /cursive/i)
  await page.reload()
  await expect(font).toHaveValue('Cursive')
  await main.getByRole('button', { name: 'Reset style' }).click()
  await expect(preview).toHaveCSS('font-size', initial)
  await expect(font).not.toHaveValue('Cursive')
  await expect(language).toHaveValue('ja')
  await expect(main.getByLabel('Skip automatic captions for', { exact: true })).toHaveAccessibleDescription(/manually/)
})
