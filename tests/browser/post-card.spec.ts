import type { Page } from '@playwright/test'

import { expect, hideFknNotice, test } from './test'

const HARNESS = '/tests/browser/fixtures/post-card-harness.tsx'

const mountVariant = async (page: Page, variant: 'single' | 'multi' | 'text-only' | 'video' | 'shelf') => {
  await hideFknNotice(page)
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
    await expect(host.locator('article.post').first()).toBeVisible({ timeout: 5_000 })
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

test('renders channel Home Posts shelf cards matching YouTube compact horizontal card layout (APP-1262)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => {
    const copied: string[] = []
    Object.assign(window, { __copiedPostUrls: copied })
    Object.defineProperty(Navigator.prototype, 'clipboard', {
      configurable: true,
      get: () => ({
        writeText: async (text: string) => {
          copied.push(text)
        },
      }),
    })
  })
  const host = await mountVariant(page, 'shelf')

  const cards = host.locator('article.post')
  await expect(cards).toHaveCount(5)

  const card0 = cards.nth(0)
  const card0Metrics = await card0.evaluate((el) => {
    const style = getComputedStyle(el)
    const rect = el.getBoundingClientRect()
    const head = el.querySelector('.post-head')!
    const avatar = head.querySelector('.post-avatar-link')?.getBoundingClientRect()
    const dot = head.querySelector('.post-dot')?.textContent?.trim()
    const textRect = el.querySelector('.post-text')!.getBoundingClientRect()
    return {
      bg: style.backgroundColor,
      width: rect.width,
      height: rect.height,
      hasAvatarInHead: Boolean(avatar),
      avatarW: avatar?.width ?? 0,
      avatarH: avatar?.height ?? 0,
      dot,
      textW: textRect.width,
    }
  })

  expect(card0Metrics.bg).not.toBe('rgba(0, 0, 0, 0)')
  expect(card0Metrics.width).toBeGreaterThanOrEqual(432)
  expect(card0Metrics.width).toBeLessThanOrEqual(440)
  expect(card0Metrics.height).toBeGreaterThanOrEqual(206)
  expect(card0Metrics.height).toBeLessThanOrEqual(214)
  expect(card0Metrics.hasAvatarInHead).toBe(true)
  expect(card0Metrics.avatarW).toBeGreaterThanOrEqual(23)
  expect(card0Metrics.avatarW).toBeLessThanOrEqual(25)
  expect(card0Metrics.avatarH).toBeGreaterThanOrEqual(23)
  expect(card0Metrics.avatarH).toBeLessThanOrEqual(25)
  expect(card0Metrics.dot).toBe('•')
  expect(card0Metrics.textW).toBeGreaterThan(360)

  await expect(card0.locator('.post-head .post-date')).toHaveAttribute('href', '/post/post-shelf-text')
  await expect(card0.locator('.post-image-btn')).toHaveCount(0)
  await expect(card0.getByRole('button', { name: 'Like post', exact: true })).toBeVisible()
  await expect(card0.locator('.post-vote-count')).toHaveText('125')
  await expect(card0.getByRole('button', { name: 'Dislike post', exact: true })).toBeVisible()
  await expect(card0.getByRole('button', { name: 'Share post', exact: true })).toBeVisible()
  await expect(card0.locator('.post-comments')).toHaveAttribute('href', '/post/post-shelf-text')
  await expect(card0.locator('.post-comments')).toContainText('62')

  const card1 = cards.nth(1)
  const card1ImgBtn = card1.locator('.post-image-btn')
  await expect(card1ImgBtn).toBeVisible()
  const [card1Box, card1ImgBox] = await Promise.all([card1.boundingBox(), card1ImgBtn.boundingBox()])
  expect(card1Box).not.toBeNull()
  expect(card1ImgBox).not.toBeNull()
  expect(card1ImgBox!.width).toBeGreaterThanOrEqual(114)
  expect(card1ImgBox!.width).toBeLessThanOrEqual(118)
  expect(card1ImgBox!.height).toBeGreaterThanOrEqual(114)
  expect(card1ImgBox!.height).toBeLessThanOrEqual(118)
  expect(card1ImgBox!.x).toBeGreaterThan(card1Box!.x + card1Box!.width / 2)

  await card1ImgBtn.click()
  const viewer = page.getByRole('dialog', { name: 'Post image viewer' })
  await expect(viewer).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)

  const card2 = cards.nth(2)
  const [card2TextBox, card2ImgBox] = await Promise.all([
    card2.locator('.post-text').boundingBox(),
    card2.locator('.post-image-btn').boundingBox(),
  ])
  expect(card2TextBox).not.toBeNull()
  expect(card2ImgBox).not.toBeNull()
  expect(card2TextBox!.x + card2TextBox!.width).toBeLessThanOrEqual(card2ImgBox!.x + 1)

  await card0.getByRole('button', { name: 'More actions', exact: true }).click()
  const menu = page.getByRole('menu', { name: 'Post actions' })
  await expect(menu.getByRole('menuitem', { name: 'View post' })).toHaveAttribute('href', '/post/post-shelf-text')
  const copyLinkItem = menu.getByRole('menuitem', { name: 'Copy link' })
  await expect(copyLinkItem).toBeVisible()
  await copyLinkItem.click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __copiedPostUrls: string[] }).__copiedPostUrls)).toEqual([
    'https://ftube.fkn.app/post/post-shelf-text',
  ])
})

test('a post in a row says how many voted, between its text and the buttons, and opens its playlist', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const cards = (await mountVariant(page, 'shelf')).locator('article.post')
  const poll = cards.nth(3)
  await expect(poll.locator('.poll-total')).toHaveText('74K votes')
  const [text, votes, footer] = await Promise.all(['.post-text', '.poll-total', '.post-footer'].map(part => poll.locator(part).boundingBox()))
  expect(text!.height).toBe(100)
  expect(votes!.y).toBeGreaterThanOrEqual(text!.y + text!.height)
  expect(votes!.y + votes!.height).toBeLessThanOrEqual(footer!.y)
  await expect(cards.nth(4).getByRole('link', { name: 'Every fight' })).toHaveAttribute('href', '/playlist?list=PLshelf')
})

test('browser Back closes a gallery in one step and Forward restores its last image', async ({ page }) => {
  await page.goto('/settings')
  const host = await mountVariant(page, 'multi')
  const url = page.url()
  const historySize = await page.evaluate(() => history.length)
  const trigger = host.getByRole('button', { name: 'View image 2 of 3 full size' })
  await trigger.focus()
  await trigger.press('Enter')
  const viewer = page.getByRole('dialog', { name: 'Post image viewer' })
  await expect(viewer).toBeVisible()
  await page.keyboard.press('ArrowRight')
  await expect(viewer).toContainText('3 / 3')
  await page.goBack()
  await expect(page).toHaveURL(url)
  await expect(viewer).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(await page.evaluate(() => document.documentElement.style.overflow)).not.toBe('hidden')
  await page.goForward()
  await expect(viewer).toContainText('3 / 3')
  await page.keyboard.press('Escape')
  await expect(viewer).toHaveCount(0)
  await expect(page).toHaveURL(url)
  expect(await page.evaluate(() => history.length)).toBe(historySize + 1)
  await page.goBack()
  await expect(page).toHaveURL(/\/settings$/)
})
