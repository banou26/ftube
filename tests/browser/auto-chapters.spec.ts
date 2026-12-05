import type { EngineHook } from './mock-engine'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

const AUTO_CHAPTER_TRANSCRIPT = [
  { startSeconds: 0, timestamp: '0:00', text: 'Hey everyone welcome back to the hardware lab today' },
  { startSeconds: 10, timestamp: '0:10', text: 'we are measuring OLED display brightness and peak HDR highlights' },
  { startSeconds: 20, timestamp: '0:20', text: 'Anti reflective glass keeps matte colors accurate under studio panels' },
  { startSeconds: 30, timestamp: '0:30', text: 'Text sharpness at high scaling makes OLED panel readability crisp' },
  { startSeconds: 40, timestamp: '0:40', text: 'Viewing angles hold contrast across the entire display surface' },
  { startSeconds: 50, timestamp: '0:50', text: 'Display factory calibration hits full DCI P3 coverage smoothly' },
  { startSeconds: 60, timestamp: '1:00', text: 'Moving on to battery endurance and fast charging thermal performance' },
  { startSeconds: 70, timestamp: '1:10', text: 'Fourteen hours of mixed workloads drain barely half the battery pack' },
  { startSeconds: 80, timestamp: '1:20', text: 'Fast charging adapters hit eighty percent battery capacity in half an hour' },
  { startSeconds: 90, timestamp: '1:30', text: 'Thermal cooling fans stay whisper quiet on sustained battery power' },
  { startSeconds: 100, timestamp: '1:40', text: 'Overnight sleep drain loses under two percent charge per evening' },
  { startSeconds: 110, timestamp: '1:50', text: 'Thermal efficiency stays cool across the keyboard deck under load' },
  { startSeconds: 120, timestamp: '2:00', text: 'Next up camera optics gimbal stabilization and retail pricing tiers' },
  { startSeconds: 130, timestamp: '2:10', text: 'Optical zoom lenses deliver clean 4K frames with steady stabilization' },
  { startSeconds: 140, timestamp: '2:20', text: 'Entry storage configuration pricing starts at nine hundred ninety dollars' },
  { startSeconds: 150, timestamp: '2:30', text: 'Higher memory pricing tiers double SSD speed for raw camera footage' },
  { startSeconds: 162, timestamp: '2:42', text: 'Compare regional retail pricing and bundle discounts before ordering' },
  { startSeconds: 174, timestamp: '2:54', text: 'Final buying verdict favors the mid tier pricing bundle for creators' },
]

const createChaptersHook = (lines: typeof AUTO_CHAPTER_TRANSCRIPT): EngineHook => {
  const thumb = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#1e293b"/></svg>',
  )}`
  const baseWatch = (id: string, title: string, hasChannelChapters: boolean) => ({
    id,
    title,
    viewCountText: '120,000 views',
    publishedDateText: 'Dec 4, 2026',
    shortViewCountText: '120K views',
    relativeDateText: '1d ago',
    hashtags: [],
    likeCountText: '5K',
    commentCountText: '0',
    description: `${title} description with enough text to keep the summary clean`,
    descriptionRuns: [{ text: `${title} description` }],
    likeStatus: 'INDIFFERENT',
    channel: {
      id: `UC${id}`,
      name: 'Lab Channel',
      avatar: thumb,
      subscriberCountText: '500K subscribers',
      isSubscribed: false,
      isVerified: true,
    },
    related: [],
    relatedChips: [],
    chapters: hasChannelChapters
      ? [
          { title: 'Creator Intro', startSeconds: 0, thumbnail: thumb },
          { title: 'Creator Deep Dive', startSeconds: 90, thumbnail: thumb },
        ]
      : [],
    transcriptPanel: { panelId: `panel-${id}`, params: `params-${id}` },
    cardTeasers: [],
    commentsHidden: true,
  })

  return {
    call: ({ method, args, next }) => {
      if (method === 'watch') {
        const id = typeof args[0] === 'string' ? args[0] : ''
        if (id === 'autochap1') return baseWatch(id, 'Chapterless Studio Review', false)
        if (id === 'chanchap1') return baseWatch(id, 'Creator Chaptered Video', true)
      }
      if (method === 'transcript') {
        const panelId = typeof args[0] === 'string' ? args[0] : ''
        const tracker = window as unknown as { __transcriptCalls?: string[] }
        tracker.__transcriptCalls ??= []
        tracker.__transcriptCalls.push(panelId)
        return {
          searchToken: `tok-${panelId}`,
          sections: [{ title: undefined, startSeconds: undefined, lines }],
        }
      }
      if (method === 'transcriptSearch') {
        const query = typeof args[1] === 'string' ? args[1].trim().toLowerCase() : ''
        const matched = lines.filter(line => line.text.toLowerCase().includes(query))
        return {
          sections: matched.length > 0 ? [{ title: undefined, startSeconds: undefined, lines: matched }] : [],
        }
      }
      return next(...args)
    },
  }
}

test('Automatic chapters defaults off, shows labels only without notice text, updates summary, persists, and is searchable', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await page.goto('/settings?section=playback')

  const main = page.getByRole('main')
  const row = main.locator('[data-setting-row="auto-chapters"]')
  const checkbox = main.getByRole('checkbox', { name: 'Automatic chapters', exact: true })
  await expect(checkbox).toBeVisible({ timeout: 30_000 })
  await expect(checkbox).not.toBeChecked()

  await expect(row).toHaveText('Automatic chapters')
  await expect(row.locator('.sub-note')).toHaveCount(0)

  const details = main.locator('[data-playback-section="options"]')
  const summaryToggle = details.locator('> summary')
  await summaryToggle.click()
  await expect(details.locator('[data-playback-summary="options"]')).not.toContainText('Automatic chapters')

  await summaryToggle.click()
  await checkbox.check()
  await expect(checkbox).toBeChecked()

  await summaryToggle.click()
  await expect(details.locator('[data-playback-summary="options"]')).toContainText('Automatic chapters')

  await page.reload()
  await expect(main.getByRole('checkbox', { name: 'Automatic chapters', exact: true })).toBeChecked()

  await main.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'General', exact: true }).click()
  await expect(page).toHaveURL(/\/settings(?:\?section=general)?$/)

  const search = main.getByRole('combobox', { name: 'Search settings', exact: true })
  await search.fill('automatic chapters')
  const results = main.getByRole('listbox', { name: 'Matching settings' })
  const option = results.getByRole('option', { name: /Automatic chapters/ })
  await expect(option).toBeVisible()
  await option.click()

  await expect(page).toHaveURL(/\/settings\?section=playback$/)
  await expect(main.getByRole('checkbox', { name: 'Automatic chapters', exact: true })).toBeFocused()
})

test('derives chapters once from transcript when enabled on chapterless videos, while keeping channel chapters intact', async ({ page }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, createChaptersHook, AUTO_CHAPTER_TRANSCRIPT)
  await page.setViewportSize({ width: 1280, height: 800 })

  const player = page.locator('[data-player-root]')
  const video = player.locator('video')
  const currentTime = () => video.evaluate(element => (element as HTMLVideoElement).currentTime)

  // 1. Off by default: no chapter splits and zero transcript fetches on chapterless video.
  await page.goto('/watch?v=autochap1')
  await expect.poll(() => currentTime().catch(() => 0), { timeout: 20_000 }).toBeGreaterThan(0.25)
  await expect(player.locator('.rail .part')).toHaveCount(1)
  await expect(player.locator('.chapter')).toHaveCount(0)
  expect(await page.evaluate(() => (window as unknown as { __transcriptCalls?: string[] }).__transcriptCalls ?? [])).toEqual([])

  // 2. Enable Automatic chapters in Settings -> Playback and performance.
  await page.goto('/settings?section=playback')
  const checkbox = page.getByRole('main').getByRole('checkbox', { name: 'Automatic chapters', exact: true })
  await expect(checkbox).toBeVisible({ timeout: 20_000 })
  await checkbox.check()
  await expect(checkbox).toBeChecked()

  // 3. Revisit chapterless video: transcript fetches once, player bar splits into >= 3 chapters, panels and cards match.
  await page.goto('/watch?v=autochap1')
  await expect.poll(() => player.locator('.rail .part').count(), { timeout: 20_000 }).toBeGreaterThanOrEqual(3)
  const chapterCount = await player.locator('.rail .part').count()
  expect(await page.evaluate(() => (window as unknown as { __transcriptCalls?: string[] }).__transcriptCalls ?? [])).toEqual(['panel-autochap1'])

  const box = (await player.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)
  const chapterPill = player.locator('.chapter')
  await expect(chapterPill).toBeVisible()
  await chapterPill.click()

  const chaptersPanel = page.locator('main aside section[aria-label="Chapters"]')
  await expect(chaptersPanel).toBeVisible()
  await expect(chaptersPanel.getByRole('heading', { name: 'In this video' })).toBeVisible()
  await expect(chaptersPanel.locator('.chapter-row')).toHaveCount(chapterCount)

  const secondTitle = await chaptersPanel.locator('.chapter-row').nth(1).locator('.chapter-name').textContent()
  expect(secondTitle?.trim().length).toBeGreaterThan(2)
  await chaptersPanel.locator('.chapter-row').nth(1).click()
  await expect.poll(() => currentTime()).toBeGreaterThanOrEqual(45)
  await expect(chapterPill).toHaveText(secondTitle!)

  // Switching to Transcript tab displays generated chapter headings, and searching keeps Transcript stable.
  await chaptersPanel.getByRole('tab', { name: 'Transcript' }).click()
  const transcriptPanel = page.locator('main aside section[aria-label="Transcript"]')
  await expect(transcriptPanel).toBeVisible()
  await expect(transcriptPanel.locator('.transcript-chapter-button')).toHaveCount(chapterCount)
  const searchBox = transcriptPanel.getByRole('textbox', { name: 'Search transcript' })
  await searchBox.fill('OLED')
  await searchBox.press('Enter')
  await expect(transcriptPanel.locator('.transcript-line')).toHaveCount(2)
  await expect(transcriptPanel.locator('.transcript-chapter-button')).toHaveCount(0)
  await transcriptPanel.getByRole('button', { name: 'Clear' }).click()
  await expect(transcriptPanel.locator('.transcript-chapter-button')).toHaveCount(chapterCount)
  await transcriptPanel.getByRole('button', { name: 'Close' }).click()

  // Expanding description shows chapter cards for the generated chapters.
  const descBox = page.locator('main div:has(> .snippet)')
  await descBox.click({ position: { x: 20, y: 10 } })
  const descChapters = descBox.locator('section[aria-label="Chapters"]')
  await expect(descChapters).toBeVisible()
  await expect(descChapters.locator('.card')).toHaveCount(chapterCount)

  // Turning Automatic chapters off mid-watch removes derived chapters live.
  await page.evaluate(async (path) => {
    const mod = await import(path) as typeof import('../../src/settings')
    mod.updateSettings({ autoChapters: false })
  }, '/src/settings.ts')
  await expect(player.locator('.rail .part')).toHaveCount(1)
  await expect(descBox.locator('section[aria-label="Chapters"]')).toHaveCount(0)
  await page.evaluate(async (path) => {
    const mod = await import(path) as typeof import('../../src/settings')
    mod.updateSettings({ autoChapters: true })
  }, '/src/settings.ts')
  await expect(player.locator('.rail .part')).toHaveCount(chapterCount)

  // 4. Channel-provided chapters always win and do not trigger an automatic transcript fetch.
  await page.goto('/watch?v=chanchap1')
  await expect(player.locator('.rail .part')).toHaveCount(2, { timeout: 20_000 })
  const chBox = (await player.boundingBox())!
  await page.mouse.move(chBox.x + chBox.width / 2, chBox.y + chBox.height / 3)
  await expect(player.locator('.chapter')).toHaveText('Creator Intro')
  expect(await page.evaluate(() => (window as unknown as { __transcriptCalls?: string[] }).__transcriptCalls ?? [])).toEqual([])
})
