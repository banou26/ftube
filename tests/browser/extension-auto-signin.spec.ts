import type { Page } from '@playwright/test'

import { expect, test } from './test'

const AUTH_SOURCE_KEY = 'yt-client:auth-source'
const SIGNED_IN_KEY = 'yt-client:signed-in'
const EXPOSURE_EVENT = 'FKN_WEB_EXTENSION_MAIN_WORLD_CONTENT_SCRIPT_ENABLED_EVENT_KEY'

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

test('first visit stays signed out even when the FKN extension is exposed', async ({ page }) => {
  await exposeExtension(page)
  await page.goto('/privacy')
  await expect(page.locator('html')).toHaveAttribute('data-fkn-extension', 'true')
  await expect(page.locator('header button.sign-in')).toBeVisible()
  expect(await page.evaluate(([signedIn, authSource]) => ({
    signedIn: localStorage.getItem(signedIn),
    authSource: localStorage.getItem(authSource),
  }), [SIGNED_IN_KEY, AUTH_SOURCE_KEY] as const)).toEqual({ signedIn: null, authSource: null })
})

test('Account page shows browser-session disconnect note when signed in via the extension', async ({ page }) => {
  await page.goto('/privacy')
  await page.evaluate(([key, value]) => localStorage.setItem(key, value), [AUTH_SOURCE_KEY, 'browser'] as const)
  await page.evaluate(async () => {
    const harness = '/tests/browser/fixtures/account-harness.tsx'
    const { mountAccountPage } = await import(harness) as typeof import('./fixtures/account-harness')
    mountAccountPage('own', 1)
  })
  const pageHost = page.locator('[data-account-harness="page"]')
  await expect(pageHost.locator('.sign-out-note')).toHaveText(
    "Disconnects FTube from your browser's YouTube session. Your browser stays signed in to YouTube.",
  )
})

test('offers a Sign in toast when the extension is installed mid-session while signed out', async ({ page }) => {
  await page.goto('/settings')
  await page.getByRole('button', { name: 'Faster with the FKN extension' }).click()
  const panel = page.getByRole('dialog', { name: 'Faster with the FKN extension' })
  await panel.getByRole('button', { name: 'Get the extension' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-extension-prompt', 'open')
  // Wait for `@fkn/lib`'s `promptInstall()` to await `apiPromise` and register its `statuschange` listener.
  await expect(page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Not now' })).toBeVisible({ timeout: 30_000 })

  await page.evaluate((event) => {
    document.documentElement.dataset.fknExtension = 'true'
    document.dispatchEvent(new CustomEvent(event, { detail: { enabled: true } }))
  }, EXPOSURE_EVENT)

  await expect(page.locator('html')).not.toHaveAttribute('data-extension-prompt', 'open')
  const toast = page.locator('.toast', { hasText: 'FKN extension is ready.' })
  await expect(toast).toBeVisible()
  await expect(toast.getByRole('button', { name: 'Sign in' })).toBeVisible()
})

test('does not offer a Sign in toast after mid-session extension install when already signed in', async ({ page }) => {
  await page.goto('/settings')
  const trigger = page.getByRole('button', { name: 'Faster with the FKN extension' })
  await expect(trigger).toBeVisible()
  await page.evaluate((key) => {
    localStorage.setItem(key, '1')
  }, SIGNED_IN_KEY)
  await trigger.click()
  const panel = page.getByRole('dialog', { name: 'Faster with the FKN extension' })
  await panel.getByRole('button', { name: 'Get the extension' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-extension-prompt', 'open')
  await expect(page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Not now' })).toBeVisible({ timeout: 30_000 })

  await page.evaluate((event) => {
    document.documentElement.dataset.fknExtension = 'true'
    document.dispatchEvent(new CustomEvent(event, { detail: { enabled: true } }))
  }, EXPOSURE_EVENT)

  await expect(page.locator('html')).not.toHaveAttribute('data-extension-prompt', 'open')
  await expect(page.locator('.toast', { hasText: 'FKN extension is ready.' })).toHaveCount(0)
})
