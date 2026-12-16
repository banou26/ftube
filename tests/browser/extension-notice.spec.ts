import type { Page } from '@playwright/test'

import { installFakeBar, setFknBar } from './fkn-bar-helper'
import { expect, test } from './test'

/* exposure is simulated through the extension's own page-visible contract, `data-fkn-extension` on <html> plus the content script's event, which is what `@fkn/lib`'s `isExtensionExposed()` reads */

const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

const pillOf = (page: Page) => page.getByRole('button', { name: 'Faster with the FKN extension' })
const panelOf = (page: Page) => page.getByRole('dialog', { name: 'Faster with the FKN extension' })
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

// the dismiss listeners are attached from an effect Preact flushes after paint, so a dismissal issued in the same tick as the open lands before anything is listening
const closesWith = async (page: Page, dismiss: () => Promise<void>) => {
  await expect(async () => {
    await dismiss()
    await expect(panelOf(page)).toHaveCount(0)
  }).toPass({ timeout: 10_000 })
}

const openPanel = async (page: Page) => {
  await pillOf(page).click()
  await expect(panelOf(page)).toBeVisible()
}

test('offers the extension when it is absent', async ({ page }) => {
  await page.goto('/settings?section=advanced')
  await expect(pillOf(page)).toBeVisible()
  await expect(settingsLinkOf(page)).toHaveAttribute('href', 'https://www.fkn.app/#why')

  await openPanel(page)
  await expect(panelOf(page).getByRole('button', { name: 'Get the extension' })).toBeVisible()
})

test('hands installing over to the platform prompt', async ({ page }) => {
  await page.goto('/settings')
  await openPanel(page)
  await panelOf(page).getByRole('button', { name: 'Get the extension' }).click()

  await expect(page.locator('html')).toHaveAttribute('data-extension-prompt', 'open')
  await expect(panelOf(page)).toHaveCount(0)
  expect(page.context().pages()).toHaveLength(1)
})

test('paints the offer on the first render once it has been seen before', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('yt-client:settings', JSON.stringify({ extensionSeen: false }))
  })
  await page.goto('/settings')
  // deliberately under the grace period: only the remembered answer can put the pill on screen this early
  await expect(pillOf(page)).toBeVisible({ timeout: 500 })
})

// Wide enough for the extension pill above the 620 px narrow-phone cutoff, yet under the 656 px narrow header layout.
test('keeps the panel on screen in a narrow window', async ({ page }) => {
  await installFakeBar(page)
  await page.setViewportSize({ width: 640, height: 800 })
  await page.goto('/settings', { waitUntil: 'domcontentloaded' })
  await openPanel(page)
  const header = page.locator('#app header[data-site-header]')
  const panel = (await panelOf(page).boundingBox())!
  const headerBox = (await header.boundingBox())!
  expect(panel.x, 'the panel runs off the left edge').toBeGreaterThanOrEqual(0)
  expect(panel.x + panel.width, 'the panel runs off the right edge').toBeLessThanOrEqual(640)
  expect(Math.round(panel.x + panel.width), 'fixed panel aligns to right edge').toBe(640 - 16)
  expect(Math.round(panel.y), 'folded panel top matches header bottom').toBe(Math.round(headerBox.y + headerBox.height))

  await setFknBar(page, 'docked')
  const dockedHeader = (await header.boundingBox())!
  const dockedPanel = (await panelOf(page).boundingBox())!
  expect(Math.round(dockedHeader.y)).toBe(40)
  expect(Math.round(dockedPanel.y), 'docked panel top matches header bottom').toBe(Math.round(dockedHeader.y + dockedHeader.height))
})

test('closes the panel on escape and on a click outside it', async ({ page }) => {
  await page.goto('/settings')
  await openPanel(page)
  await expect(pillOf(page)).toBeFocused()
  await closesWith(page, () => page.keyboard.press('Escape'))
  await expect(pillOf(page)).toBeFocused()

  await openPanel(page)
  await closesWith(page, () => page.getByRole('heading', { name: 'Settings' }).click())
})

test('stops offering once declined, and settings brings it back', async ({ page }) => {
  await page.goto('/settings?section=advanced')
  await openPanel(page)
  await panelOf(page).getByRole('button', { name: 'Don\'t show this again' }).click()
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
  await expect(page.getByText('Through the FKN extension')).toBeVisible()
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
  await expect(page.getByText('Through the FKN extension')).toBeVisible()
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
