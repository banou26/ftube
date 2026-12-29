import type { Page } from '@playwright/test'
import type { WatchHarnessOptions } from './fixtures/watch-harness'

import { contrastRatio } from '../../src/theme/palette'
import { expect, test } from './test'

const watch = async (page: Page, options: WatchHarnessOptions) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await page.evaluate(async ({ path, options }) => {
    const mod = await import(path) as typeof import('./fixtures/watch-harness')
    mod.mountWatchHarness(options)
  }, { path: '/tests/browser/fixtures/watch-harness.tsx', options })
  const host = page.locator('[data-watch-harness]')
  await expect(host.locator('.owner-info')).toBeVisible()
  return host
}

test('a video has one creator row and exact date with keyboard-accessible details and preserved creator links', async ({ page }) => {
  await page.setViewportSize({ width: 1800, height: 1100 })
  const host = await watch(page, { channelLinks: true, longDescription: true, publishedDateText: '20 May 2025' })
  const facts = host.getByRole('group', { name: 'Video information' })
  await expect(facts.locator('.published')).toHaveText('20 May 2025')
  await expect(facts.locator('.views')).toHaveText('12K views')
  await facts.focus()
  await expect(facts.getByRole('tooltip')).toHaveText('12,345 views • 20 May 2025')
  const about = host.locator('.about')
  await about.getByRole('button', { name: 'Show more' }).click()
  await expect(about.getByRole('link', { name: 'Creator site' })).toHaveAttribute('href', 'https://example.org/')
  await expect(about.getByRole('link', { name: 'Videos', exact: true })).toHaveAttribute('href', '/channel/UC-harness/videos')
  await expect(about.locator('.channel-head, .counts')).toHaveCount(0)
  await expect(host.locator('.owner-row .channel-name')).toHaveCount(1)
  await about.getByRole('button', { name: 'Show less' }).click()
  await expect(about.getByRole('link', { name: 'Creator site' })).toHaveCount(0)
})

test('a video without a description still opens and closes its details', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const about = (await watch(page, { noDescription: true })).locator('.about')
  await about.getByRole('button', { name: 'Show more', exact: true }).press('Enter')
  await expect(about.getByRole('region', { name: 'Video details' })).toBeVisible()
  await about.getByRole('button', { name: 'Show less', exact: true }).click()
  await expect(about.getByRole('region')).toHaveCount(0)
})

test('film details open without a description, counts or dates, and an empty list adds no control', async ({ page }) => {
  const empty = {
    noDescription: true, viewCountText: null, shortViewCountText: null, publishedDateText: null, relativeDateText: null,
    likeCount: null, likeCountText: null,
  }
  const about = (await watch(page, {
    ...empty, details: [{ label: 'Audio', runs: [{ text: 'English' }] }],
  })).locator('.about')
  const more = about.getByRole('button', { name: 'Show more', exact: true })
  await expect(more).toBeVisible()
  await more.press('Enter')
  const details = about.getByRole('region', { name: 'Video details' })
  await expect(details.locator('dt')).toHaveText(['Audio'])
  await expect(details.locator('dd')).toHaveText(['English'])
  await about.getByRole('button', { name: 'Show less' }).click()
  await expect(details).toHaveCount(0)

  const blank = await watch(page, { ...empty, details: [] })
  await expect(blank.locator('.about').getByRole('button', { name: 'Show more' })).toHaveCount(0)
})

test('a hashtag in a title leads to its page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const host = await watch(page, { title: 'A talk #333', titleRuns: [{ text: 'A talk ' }, { text: '#333', url: '/hashtag/333' }] })
  const link = host.getByRole('heading', { level: 1, name: 'A talk #333', exact: true }).getByRole('link', { name: '#333' })
  await expect(link).toHaveAttribute('href', '/hashtag/333')
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const color = await link.evaluate((element) => {
    const canvas = document.createElement('canvas').getContext('2d')!
    canvas.fillStyle = getComputedStyle(element).color
    canvas.fillRect(0, 0, 1, 1)
    return `#${Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), value => value.toString(16).padStart(2, '0')).join('')}`
  })
  // the light that a blue picture threw behind a real title
  expect(contrastRatio(color, '#076b8c')).toBeGreaterThan(3)
  await expect(host.locator('h3.title a').first()).toHaveCSS('color', 'rgb(241, 241, 241)')
})

test('the labels of a video stand under its title, and nothing when it has none', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const host = await watch(page, { badges: ['AI', 'Fundraiser'] })
  const labels = host.locator('.labels')
  await expect(labels.locator('span')).toHaveText(['AI', 'Fundraiser'])
  expect(await labels.evaluate((element) => {
    const top = element.getBoundingClientRect().top
    return element.previousElementSibling!.getBoundingClientRect().bottom <= top
      && element.parentElement!.querySelector('.title')!.getBoundingClientRect().bottom <= top
      && element.getBoundingClientRect().bottom <= element.parentElement!.querySelector('.owner-row')!.getBoundingClientRect().top
  })).toBe(true)
  await expect((await watch(page, {})).locator('.labels')).toHaveCount(0)
})

test('the line on a broadcaster stands above the description, with its source in a tab of its own', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const host = await watch(page, {
    publisherNote: [{ text: 'PBS is an American public broadcast service.' }, { text: ' ' }, { text: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/PBS' }],
  })
  const line = host.getByText('PBS is an American public broadcast service. Wikipedia')
  await expect(line.getByRole('link', { name: 'Wikipedia' })).toHaveAttribute('target', '_blank')
  expect((await line.boundingBox())!.y).toBeLessThan((await host.locator('.about').boundingBox())!.y)
})

test('what stands around a video has a shadow, so that it can be read over the glow of a white one', async ({ page }) => {
  const host = await watch(page, { badges: ['AI'], publisherNote: [{ text: 'PBS is an American public broadcast service.' }] })
  for (const part of ['h1', '.labels', '.publisher-note', '.owner-text', '.watch-facts']) await expect(host.locator(part)).toHaveCSS('text-shadow', /rgba/)
})

test('views and date use white text and icons on dark Watch and dark ink in light mode', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  const host = await watch(page, { publishedDateText: 'Sep 22, 2026' })
  const facts = host.getByRole('group', { name: 'Video information' })
  for (const [theme, color] of [['dark', 'rgb(255, 255, 255)'], ['light', 'rgb(15, 15, 15)']] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    for (const width of [1512, 390]) {
      await page.setViewportSize({ width, height: 800 })
      for (const field of ['.views', '.published']) {
        const text = facts.locator(field)
        await expect(text).toBeVisible()
        await expect(text).toHaveCSS('color', color)
        await expect(text.locator('svg')).toHaveCSS('fill', color)
      }
    }
  }
})

test('zero, omitted counts and disabled discussion stay distinct', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const host = await watch(page, {
    viewCountText: '0 views', shortViewCountText: null, publishedDateText: null, relativeDateText: null,
    likeCount: 0, likeCountText: null,
  })
  await expect(host.locator('.watch-facts .views')).toHaveText('0 views')
  await expect(host.locator('.watch-facts .published, .comment-trigger')).toHaveCount(0)
  await expect(host.locator('.like-pill .like')).toHaveText('0')
  await expect(host).not.toHaveAttribute('data-discussion', 'requested')
})

test('phones open comments only on request, preserve Up next and restore focus on dismissal', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  const host = await watch(page, {
    title: 'A long video title with chapters and a transcript '.repeat(6), comments: '12,345 Comments',
    channelName: 'A channel name '.repeat(12),
  })
  const trigger = host.getByRole('button', { name: 'Comments', exact: true })
  const sheet = page.getByRole('dialog', { name: 'Comments' })
  await expect(trigger).toHaveAccessibleDescription('12,345 comments')
  await expect(trigger).toHaveText('12K')
  const related = host.locator('aside.secondary article').first()
  await expect(related).toBeVisible()
  await expect(host).not.toHaveAttribute('data-discussion', 'requested')
  await expect(host.locator('.comments-slot section')).toHaveCount(0)
  await expect(page.getByText('A spoiler below the video')).toHaveCount(0)
  for (const width of [320, 390, 412, 540, 601, 790, 999]) {
    await page.setViewportSize({ width, height: 740 })
    await expect.poll(() => trigger.evaluate(button => {
      const row = button.closest('.actions')!
      const likes = row.querySelector('.like-pill')!.getBoundingClientRect()
      const bubble = button.getBoundingClientRect()
      const share = row.querySelector('[aria-label="Share"]')!.getBoundingClientRect()
      return likes.right <= bubble.left && bubble.right <= share.left && bubble.height >= 36
        && document.documentElement.scrollWidth <= window.innerWidth
    }), { message: `Watch controls at ${width}px` }).toBe(true)
  }
  await page.setViewportSize({ width: 390, height: 780 })
  await trigger.press('Enter')
  await expect(sheet).toBeVisible()
  await expect(host).toHaveAttribute('data-discussion', 'requested')
  await expect(sheet.getByRole('button', { name: 'Close comments' })).toBeInViewport()
  await expect(sheet.getByText('A spoiler below the video', { exact: true })).toBeVisible()
  expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1)
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await trigger.click()
  await sheet.getByRole('button', { name: 'Close comments' }).click()
  await expect(trigger).toBeFocused()
  await trigger.click()
  await page.setViewportSize({ width: 1250, height: 860 })
  await expect(sheet).toHaveCount(0)
  await expect(trigger).toHaveCount(0)
  await expect(host.locator('.comments-slot').getByText('A spoiler below the video', { exact: true })).toBeVisible()
  await expect(related).toBeVisible()
})
