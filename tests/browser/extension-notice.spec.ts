import type { Page } from '@playwright/test'

import { expect, test } from './test'

/* exposure is simulated through the extension's own page-visible contract, `data-fkn-extension` on <html> plus the content script's event, which is what `@fkn/lib`'s `isExtensionExposed()` reads */

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

const pillOf = (page: Page) => page.getByRole('button', { name: 'Faster with the FKN extension' })
const toggleOf = (page: Page) => page.getByLabel('Offer the extension in the header')
const settingsLinkOf = (page: Page) => page.getByRole('main').getByRole('link', { name: 'Get the extension' })

// an init script can run before the parser has created <html> at all, so it cannot simply assign: `document.documentElement` is null and the assignment throws
const exposeExtension = (page: Page) =>
  page.addInitScript(() => {
    const mark = () => {
      document.documentElement.dataset.fknExtension = 'true'
    }
    if (document.documentElement) return mark()
    new MutationObserver((_, observer) => {
      if (!document.documentElement) return
      mark()
      observer.disconnect()
    }).observe(document, { childList: true })
  })

test('offers the extension when it is absent', async ({ page }) => {
  await page.goto('/settings?section=advanced')
  await expect(pillOf(page)).toBeVisible()
  await expect(pillOf(page)).not.toHaveAttribute('aria-haspopup')
  await expect(settingsLinkOf(page)).toHaveAttribute('href', 'https://www.fkn.app/#why')
})

test('hands installing over to the platform prompt directly', async ({ page }) => {
  await page.goto('/settings')
  await pillOf(page).click()

  await expect(page.locator('html')).toHaveAttribute('data-extension-prompt', 'open')
  await expect(page.getByRole('dialog', { name: 'Faster with the FKN extension' })).toHaveCount(0)
  const notNow = page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Not now' })
  await expect(notNow).toBeVisible({ timeout: 30_000 })
  expect(page.context().pages()).toHaveLength(1)

  await expect.poll(
    () => page.locator('iframe[title="FKN"]').evaluate(el => getComputedStyle(el).clipPath),
    { timeout: 10_000 },
  ).toBe('none')

  await expect(async () => {
    if (await notNow.isVisible()) await notNow.click()
    await expect(page.locator('html')).not.toHaveAttribute('data-extension-prompt', 'open', { timeout: 2_000 })
  }).toPass({ timeout: 15_000 })
  await expect(notNow).toBeHidden()
})

test('paints the offer on the first render once it has been seen before', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ extensionSeen: false }))
  })
  await page.goto('/settings')
  // deliberately under the grace period: only the remembered answer can put the pill on screen this early
  await expect(pillOf(page)).toBeVisible({ timeout: 500 })
})

test('stops offering when disabled in settings, and settings brings it back', async ({ page }) => {
  await page.goto('/settings?section=advanced')
  await expect(pillOf(page)).toBeVisible()
  await toggleOf(page).uncheck()
  await expect(pillOf(page)).toHaveCount(0)
  await expect(toggleOf(page)).not.toBeChecked()

  await page.reload()
  await expect(toggleOf(page)).toBeVisible()
  await expect(pillOf(page)).toHaveCount(0)

  await toggleOf(page).check()
  await expect(pillOf(page)).toBeVisible()
})

test('says nothing at all when the extension is installed', async ({ page }) => {
  await exposeExtension(page)
  await page.goto('/settings?section=advanced')
  await expect(page.getByText('FKN extension connected')).toBeVisible()
  await expect(pillOf(page)).toHaveCount(0)
  await expect(toggleOf(page)).toHaveCount(0)
  await expect(settingsLinkOf(page)).toHaveCount(0)
})

test('withdraws the offer when the extension appears mid-session', async ({ page }) => {
  await page.goto('/settings?section=advanced')
  await expect(pillOf(page)).toBeVisible()

  await page.evaluate((event) => {
    document.documentElement.dataset.fknExtension = 'true'
    document.dispatchEvent(new CustomEvent(event, { detail: { enabled: true } }))
  }, EXPOSURE_EVENT)

  await expect(pillOf(page)).toHaveCount(0)
  await expect(page.getByText('FKN extension connected')).toBeVisible()
})

test('matches native YouTube header button sizing, monochrome icon contrast, and responsive collapse (APP-1123)', async ({ page }) => {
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
        btnColor: btnCs.color,
        iconColor: iconCs.color,
        searchOffset: Math.abs(searchBox.x + searchBox.width / 2 - window.innerWidth / 2),
      }
    })
    expect(wide.height).toBe(36)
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
