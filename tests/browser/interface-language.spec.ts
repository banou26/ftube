import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/interface-language-harness.tsx'

test.describe('interface language under a French browser locale', () => {
  test.use({ locale: 'fr-FR' })

  test('keeps controls and YouTube interface metadata in English while preserving creator titles and French captions', async ({ page }) => {
    await page.route('https://*.sdbx.app/**', route => route.abort())
    await page.route('https://www.youtube.com/**', route => route.abort())
    await page.route('**/__yt_engine__/**', route => route.abort())
    await page.goto('/privacy')

    const host = page.locator('[data-interface-language-harness]')
    await expect(async () => {
      if (await host.count() === 0) {
        await page.evaluate(async (path) => {
          const mod = await import(path) as typeof import('./fixtures/interface-language-harness')
          await mod.mountInterfaceLanguageHarness()
        }, HARNESS)
      }
      await expect(host).toBeAttached({ timeout: 5_000 })
    }).toPass({ timeout: 60_000 })

    // Home renders English controls and English metadata chips/dates alongside verbatim French creator title.
    const home = host.locator('[data-section="home"]')
    await expect(home.getByRole('button', { name: 'All', exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(home.getByRole('button', { name: 'Recently uploaded', exact: true })).toBeVisible()
    await expect(home.getByRole('button', { name: 'Music', exact: true })).toBeVisible()
    await expect(home).toContainText('1.2K views')
    await expect(home).toContainText('2 days ago')
    await expect(home).toContainText('Les Mysteres du Louvre: Visite guidee')
    await expect(home).not.toContainText('Publiees recemment')
    await expect(home).not.toContainText('il y a ')

    // Subscriptions keeps English heading, Manage channels / Manage groups links, and English relative date with verbatim French creator title.
    const subs = host.locator('[data-section="subscriptions"]')
    await expect(subs.getByRole('heading', { name: 'Subscriptions', exact: true })).toBeVisible()
    await expect(subs.getByRole('link', { name: 'Manage channels', exact: true })).toBeVisible()
    await expect(subs.getByRole('link', { name: 'Manage groups', exact: true })).toBeVisible()
    await expect(subs).toContainText('42K views')
    await expect(subs).toContainText('5 hours ago')
    await expect(subs).toContainText('Recette du croissant parfait a la maison')
    await expect(subs).not.toContainText('il y a ')

    // Notifications keeps English header/Dismiss all and English timestamp.
    const notifSection = host.locator('[data-section="notifications"]')
    await notifSection.getByRole('button', { name: 'Notifications', exact: true }).click()
    await expect(page.getByRole('menuitem', { name: 'Dismiss all', exact: true })).toBeVisible()
    await expect(page.getByRole('menu', { name: 'Notifications' })).toContainText('3 hours ago')
    await expect(page.getByRole('menu', { name: 'Notifications' })).toContainText('Les Mysteres du Louvre: Visite guidee')

    // Verify request headers, Innertube hl, caption selection under French locale, and caption button copy.
    const check = await page.evaluate(() => window.__interfaceLanguageCheck!)
    expect(check.navigatorLanguages[0]?.toLowerCase()).toMatch(/^fr/)
    expect(check.innertubeHl).toBe('en')
    expect(check.sessionHeaders).toEqual({
      browse: 'en-US,en;q=0.9',
      notifications: 'en-US,en;q=0.9',
    })
    expect(check.catalogSuggestionsAcceptLanguage).toBe('en-US,en;q=0.9')
    // Watch page keeps browser Accept-Language so YouTube caption recommendations & French captions still apply.
    expect(check.catalogWatchAcceptLanguage?.toLowerCase()).toMatch(/^fr/)
    expect(check.selectedCaptionWithPref).toEqual({ trackId: '.fr' })
    expect(check.selectedCaptionBrowserFallback).toEqual({ trackId: '.fr' })
    expect(check.captionLabels.off.label).toBe('Turn on captions')
    expect(check.captionLabels.on.label).toBe('Turn off captions')
  })
})
