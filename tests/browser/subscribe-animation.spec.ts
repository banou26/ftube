import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/subscribe-harness.tsx'

const openHarness = async (page: Page, options: { subscribed?: boolean, compact?: boolean } = {}) => {
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())

  let status = 200
  let hold: (() => void) | undefined
  let heldPromise: Promise<void> | undefined
  const calls: string[] = []
  await page.route('**/subscribe-harness/**', async (route) => {
    calls.push(new URL(route.request().url()).pathname)
    if (heldPromise) await heldPromise
    return route.fulfill({ status, body: status === 200 ? 'ok' : 'error' })
  })

  await page.addInitScript(() => {
    const started: string[] = []
    Object.assign(window, { subscribeAnimations: started })
    document.addEventListener('animationstart', (event) => {
      const target = event.target as HTMLElement
      if (target.closest('[data-subscribe-harness]')) {
        started.push(event.animationName)
      }
    })
  })

  await page.goto('/privacy')
  await expect(page.getByRole('heading', { name: 'Privacy', level: 1 })).toBeVisible({ timeout: 30_000 })

  const expectedLabel = options.subscribed ? 'Subscribed' : 'Subscribe'
  const root = page.locator('[data-subscribe-harness]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as { mountSubscribe: (options?: { subscribed?: boolean, compact?: boolean }) => void }
        mod.mountSubscribe(opts)
      }, [HARNESS, options] as const)
    }
    await expect(root.getByRole('button', { name: expectedLabel, exact: true })).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })

  const animations = () => page.evaluate(() => [...(window as unknown as { subscribeAnimations: string[] }).subscribeAnimations])
  const clearAnimations = () => page.evaluate(() => {
    (window as unknown as { subscribeAnimations: string[] }).subscribeAnimations.length = 0
  })

  return {
    root,
    calls,
    setStatus: (next: number) => { status = next },
    holdNext: () => {
      heldPromise = new Promise<void>((resolve) => {
        hold = () => {
          heldPromise = undefined
          resolve()
        }
      })
    },
    releaseHold: () => { hold?.() },
    animations,
    clearAnimations,
  }
}

test('plays particle burst once on Subscribe -> Subscribed while keeping controls interactive, and skips burst on unsubscribe, failure, or loaded subscribed state', async ({ page }) => {
  const { root, calls, setStatus, animations, clearAnimations } = await openHarness(page, { subscribed: false })
  const burst = root.locator('[data-subscribe-burst="true"]')
  const subscribeBtn = root.getByRole('button', { name: 'Subscribe', exact: true })

  for (const [colorScheme, fill, ink] of [
    ['dark', 'rgb(255, 194, 26)', 'rgb(22, 22, 22)'], ['light', 'rgb(22, 22, 22)', 'rgb(255, 194, 26)'],
  ] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(page.locator('html')).toHaveCSS('color-scheme', colorScheme)
    await expect(subscribeBtn).toHaveCSS('background-color', fill)
    await expect(subscribeBtn).toHaveCSS('color', ink)
  }

  // 1. Failed subscribe keeps Subscribe label, re-enables cleanly, and never starts burst or CSS animation
  setStatus(500)
  await subscribeBtn.click()
  await expect.poll(() => calls.length).toBe(1)
  await expect(subscribeBtn).toBeEnabled()
  await expect(burst).toHaveCount(0)
  expect(await animations()).toEqual([])

  // 2. Successful subscribe triggers Subscribed + particle burst and keeps Notifications menu interactive
  clearAnimations()
  setStatus(200)
  await subscribeBtn.click()

  const subscribedBtn = root.getByRole('button', { name: 'Subscribed', exact: true })
  await expect(subscribedBtn).toBeVisible()
  await expect(burst).toBeAttached()
  await expect(subscribedBtn).toHaveClass(/bursting/)
  await expect.poll(async () => new Set(await animations())).toEqual(new Set(['subscribe-pop', 'subscribe-ring', 'subscribe-spark']))

  // Overlay is pointer-events: none so opening Notifications works immediately mid-animation
  expect(await burst.evaluate(el => getComputedStyle(el).pointerEvents)).toBe('none')
  await subscribedBtn.click()
  const menu = page.getByRole('menu', { name: 'Notifications', exact: true })
  await expect(menu).toBeVisible()

  // Animation clears after ~750ms
  await expect(burst).toHaveCount(0, { timeout: 3_000 })
  await expect(subscribedBtn).not.toHaveClass(/bursting/)

  // 3. Unsubscribing transitions back to Subscribe with zero animation
  clearAnimations()
  await menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true }).click()
  await expect(subscribeBtn).toBeVisible()
  await expect(burst).toHaveCount(0)
  expect(await animations()).toEqual([])
})

test('does not trigger animation when channel opens already subscribed or under prefers-reduced-motion: reduce', async ({ page }) => {
  // Already-subscribed channel does not play burst on initial load
  const initial = await openHarness(page, { subscribed: true })
  const initialBtn = initial.root.getByRole('button', { name: 'Subscribed', exact: true })
  await expect(initialBtn).toBeVisible()
  await expect(initial.root.locator('[data-subscribe-burst="true"]')).toHaveCount(0)
  await expect(initialBtn).not.toHaveClass(/bursting/)
  expect(await initial.animations()).toEqual([])

  // Reduced motion transitions cleanly without particle animation
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const reduced = await openHarness(page, { subscribed: false })
  await reduced.root.getByRole('button', { name: 'Subscribe', exact: true }).click()
  const reducedBtn = reduced.root.getByRole('button', { name: 'Subscribed', exact: true })
  await expect(reducedBtn).toBeVisible()
  await expect(reduced.root.locator('[data-subscribe-burst="true"]')).toHaveCount(0)
  await expect(reducedBtn).not.toHaveClass(/bursting/)
  expect(await reduced.animations()).toEqual([])
})

test('does not burst a newly opened already-subscribed channel if an earlier subscribe finishes after navigation', async ({ page }) => {
  const { root, holdNext, releaseHold, animations } = await openHarness(page, { subscribed: false })
  holdNext()
  await root.getByRole('button', { name: 'Subscribe', exact: true }).click()

  // Navigate to a different subscribed channel before channel-0's mutation resolves
  await page.evaluate(async ([path]) => {
    const mod = await import(path) as { switchSubscribeTarget: (id: string, subscribed: boolean) => void }
    mod.switchSubscribeTarget('channel-1', true)
  }, [HARNESS] as const)

  const subscribedBtn = root.getByRole('button', { name: 'Subscribed', exact: true })
  await expect(subscribedBtn).toBeVisible()

  releaseHold()
  await page.waitForTimeout(100)
  await expect(root.locator('[data-subscribe-burst="true"]')).toHaveCount(0)
  await expect(subscribedBtn).not.toHaveClass(/bursting/)
  expect(await animations()).toEqual([])
})
