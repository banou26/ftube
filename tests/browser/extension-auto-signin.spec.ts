import type { Page } from '@playwright/test'

import { expect, test } from './test'

const AUTH_SOURCE_KEY = 'yt-client:auth-source'
const SIGNED_IN_KEY = 'yt-client:signed-in'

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
