import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/post-card-harness.tsx'

const mountVariant = async (page: Page, variant: 'single' | 'multi' | 'members' | 'text-only' | 'video') => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  const host = page.locator(`[data-post-card-harness="${variant}"]`)
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, kind]) => {
        const mod = await import(path) as typeof import('./fixtures/post-card-harness')
        mod.mountPostCardHarness(kind)
      }, [HARNESS, variant] as const)
    }
    await expect(host.locator('article.post')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return host
}

test('clicking a post single image opens full-size lightbox and closes via Escape, close button, and backdrop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const host = await mountVariant(page, 'single')

  const trigger = host.getByRole('button', { name: 'View image full size' })
  await expect(trigger).toBeVisible()
  await trigger.click()

  const viewer = page.getByRole('dialog', { name: 'Post image viewer' })
  await expect(viewer).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('hidden')
  await expect(viewer.locator('img')).toHaveAttribute('src', /Single%20Full%20Size/)
  await expect(viewer.getByRole('button', { name: 'Next image' })).toHaveCount(0)

  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[aria-label="Post image viewer"]') !== null)).toBe(true)

  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => document.documentElement.style.overflow)).toBe('')

  await trigger.click()
  await expect(viewer).toBeVisible()
  await viewer.getByRole('button', { name: 'Close image' }).click()
  await expect(viewer).toHaveCount(0)

  await trigger.click()
  await expect(viewer).toBeVisible()
  await viewer.click({ position: { x: 8, y: 8 } })
  await expect(viewer).toHaveCount(0)
})

test('clicking a multi-image post thumbnail opens lightbox and navigates with buttons and arrow keys', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const host = await mountVariant(page, 'multi')

  await host.getByRole('button', { name: 'View image 2 of 3 full size' }).click()
  const viewer = page.getByRole('dialog', { name: 'Post image viewer' })
  await expect(viewer).toBeVisible()
  await expect(viewer.locator('img')).toHaveAttribute('src', /Slide%20Two/)
  await expect(viewer).toContainText('2 / 3')

  await viewer.getByRole('button', { name: 'Next image' }).click()
  await expect(viewer.locator('img')).toHaveAttribute('src', /Slide%20Three/)
  await expect(viewer).toContainText('3 / 3')

  await page.keyboard.press('ArrowLeft')
  await expect(viewer.locator('img')).toHaveAttribute('src', /Slide%20Two/)
  await expect(viewer).toContainText('2 / 3')

  await page.keyboard.press('ArrowRight')
  await expect(viewer.locator('img')).toHaveAttribute('src', /Slide%20Three/)
})

test('displays members-only badge pill on members-only posts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const host = await mountVariant(page, 'members')
  await expect(host.locator('.members-only-pill')).toContainText('Members only')
})

test('lays out text-only and video posts cleanly without duplicate video thumbnails (APP-1049)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })

  const textHost = await mountVariant(page, 'text-only')
  await expect(textHost.getByText('Just a short status update with no media attached.')).toBeVisible()
  await expect(textHost.locator('.post-image')).toHaveCount(0)
  await expect(textHost.getByRole('button', { name: /View image/ })).toHaveCount(0)
  await expect(textHost.locator('img')).toHaveCount(0)

  const videoHost = await mountVariant(page, 'video')
  await expect(videoHost.getByText('Check out our newest breakdown video!')).toBeVisible()
  await expect(videoHost.getByText('GTA 6 First Two Hours Breakdown')).toBeVisible()
  await expect(videoHost.locator('.post-image')).toHaveCount(0)
  await expect(videoHost.getByRole('button', { name: /View image/ })).toHaveCount(0)
  await expect(videoHost.locator('.post-avatar')).toBeVisible()

  const gutterLayout = await videoHost.locator('article.post').evaluate((article) => {
    const avatar = article.querySelector<HTMLElement>('.post-avatar')!.getBoundingClientRect()
    const head = article.querySelector<HTMLElement>('.post-head')!.getBoundingClientRect()
    const channelLink = article.querySelector<HTMLElement>('.channel-name .name')!
    const channelFontSize = Number.parseFloat(getComputedStyle(channelLink).fontSize)
    return {
      avatarLeftOfHead: avatar.right <= head.left,
      channelFontSize,
    }
  })
  expect(gutterLayout.avatarLeftOfHead).toBe(true)
  expect(gutterLayout.channelFontSize).toBeLessThanOrEqual(16)
})
