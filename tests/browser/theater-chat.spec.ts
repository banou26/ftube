import type { WatchHarnessOptions } from './fixtures/watch-harness'
import type { Page } from '@playwright/test'

import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/watch-harness.tsx'

const mountTheaterWatch = async (
  page: Page,
  videoId: string,
  viewport: { width: number, height: number },
  options: Omit<WatchHarnessOptions, 'videoId' | 'longDescription'> = {},
) => {
  await page.setViewportSize(viewport)
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.goto('/privacy')
  await expect(page.locator('#app main')).toBeVisible({ timeout: 30_000 })
  const host = page.locator(`[data-watch-harness="${videoId}"]`)
  await expect(async () => {
    if (await host.count() === 0) {
      await page.evaluate(async ([path, opts]) => {
        const mod = await import(path) as typeof import('./fixtures/watch-harness')
        mod.mountWatchHarness(opts)
      }, [HARNESS, { ...options, theater: options.theater ?? 'fullscreen', videoId, longDescription: true }] as const)
    }
    await expect(host.locator('main.theater .stage [data-player-root]')).toBeVisible({ timeout: 5_000 })
    await expect(host.getByRole('heading', { name: `Harness Video ${videoId}` })).toBeAttached({ timeout: 5_000 })
  }).toPass({ timeout: 120_000 })
  return host
}

const expectRailClearOfPlayer = async (host: ReturnType<Page['locator']>, at?: string) => {
  const metrics = await host.evaluate((el) => {
    const rail = el.querySelector<HTMLElement>('aside.theater-chat-rail')!.getBoundingClientRect()
    const player = el.querySelector<HTMLElement>('main.theater .stage [data-player-root]')!.getBoundingClientRect()
    const columns = el.querySelector<HTMLElement>('main.theater .columns')!.getBoundingClientRect()
    return {
      top: rail.top,
      bottom: rail.bottom,
      left: rail.left,
      right: rail.right,
      playerRight: player.right,
      columnsRight: columns.right,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
    }
  })
  expect(metrics.scrollWidth, at).toBeLessThanOrEqual(metrics.innerWidth)
  expect(metrics.playerRight, at).toBeLessThanOrEqual(metrics.left + 1)
  expect(metrics.columnsRight, at).toBeLessThanOrEqual(metrics.left + 1)
  expect(Math.abs(metrics.right - metrics.innerWidth), at).toBeLessThanOrEqual(2)
  expect(Math.abs(metrics.top - 56), at).toBeLessThanOrEqual(2)
  expect(Math.abs(metrics.bottom - metrics.innerHeight), at).toBeLessThanOrEqual(2)
  return metrics
}

test('docks live chat full-height on the right in theater mode without overlapping player or horizontal overflow', async ({ page }) => {
  const sizes = [{ width: 1440, height: 900 }, { width: 1280, height: 800 }, { width: 1000, height: 800 }]
  const host = await mountTheaterWatch(page, 'theater-live', sizes[0]!, { isLive: true })
  const rail = host.locator('aside.theater-chat-rail')
  await expect(rail).toBeVisible()
  await expect(rail.getByRole('region', { name: 'Live chat' })).toBeVisible()
  await expect(host.locator('aside.secondary [aria-label="Live chat"]')).toHaveCount(0)

  for (const size of sizes) {
    const at = `${size.width}x${size.height}`
    await page.setViewportSize(size)
    await page.evaluate(() => scrollTo(0, 0))
    await expect(async () => { await expectRailClearOfPlayer(host, at) }).toPass({ timeout: 10_000 })
    await page.evaluate(() => scrollTo(0, 600))
    await expect.poll(() => page.evaluate(() => scrollY), at).toBeGreaterThanOrEqual(400)
    await expectRailClearOfPlayer(host, `${at}, scrolled`)
  }

  await rail.getByRole('button', { name: 'Hide chat' }).click()
  await expect(rail).toHaveCount(0)
  await host.locator('aside.secondary').getByRole('button', { name: 'Show chat' }).click()
  await expect(rail).toBeVisible()
})

test('docks live chat replay full-height on the right in theater mode without overlapping player', async ({ page }) => {
  const host = await mountTheaterWatch(page, 'theater-replay-1280', { width: 1280, height: 800 }, {
    isLive: false,
    hasChatReplay: true,
  })

  await expect(host.locator('aside.theater-chat-rail')).toHaveCount(0)
  const openBtn = host.getByRole('region', { name: 'Live chat replay' }).getByRole('button', { name: 'Open panel' })
  await openBtn.scrollIntoViewIfNeeded()
  await openBtn.click()

  const rail = host.locator('aside.theater-chat-rail')
  await expect(rail).toBeVisible()
  await expect(rail.getByRole('region', { name: 'Chat replay' })).toBeVisible()
  await expect(host.locator('aside.secondary [aria-label="Chat replay"]')).toHaveCount(0)
  await expectRailClearOfPlayer(host)

  await rail.getByRole('button', { name: 'Close' }).click()
  await expect(host.locator('aside.theater-chat-rail')).toHaveCount(0)
})

test('docks live chat full-height on the right in normal YouTube theater mode too', async ({ page }) => {
  const host = await mountTheaterWatch(page, 'theater-yt-live-1280', { width: 1280, height: 800 }, {
    isLive: true,
    theater: 'theater',
  })

  await expect(host.locator('main')).toHaveClass(/\btheater\b/)
  await expect(host.locator('main')).not.toHaveClass(/\btheater-fullscreen\b/)
  const rail = host.locator('aside.theater-chat-rail')
  await expect(rail).toBeVisible()
  await expectRailClearOfPlayer(host)
})

test('keeps live chat session and over-screen messages alive across hide and show in theater mode', async ({ page }) => {
  const host = await mountTheaterWatch(page, 'theater-overscreen-1280', { width: 1280, height: 800 }, {
    isLive: true,
  })

  const rail = host.locator('aside.theater-chat-rail')
  await expect(rail).toBeVisible()
  const toggleBtn = rail.getByRole('button', { name: 'Over-screen chat messages', exact: true })
  await toggleBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')

  const draftInput = rail.locator('form.compose input')
  await draftInput.fill('Unsent theater draft')

  const initialCounts = await page.evaluate(() => ({
    initial: window.__watchHarness?.liveChatInitialCalls ?? 0,
    closed: window.__watchHarness?.closeLiveChatCalls ?? 0,
  }))
  expect(initialCounts).toEqual({ initial: 1, closed: 0 })

  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'theater-before-hide',
        kind: 'TEXT',
        text: 'Before hiding in theater',
        runs: [{ text: 'Before hiding in theater' }],
        author: { id: 'UC-a', name: 'Alice', handle: '@alice' },
      }],
    })
  })
  const overlay = page.locator('[data-over-screen-overlay="true"]')
  const beforeItem = overlay.locator('[data-overlay-item="theater-before-hide"]')
  await expect(beforeItem).toBeVisible()
  await beforeItem.evaluate((el) => {
    el.setAttribute('data-persist-marker', 'same-node')
  })

  // Hiding the chat rail moves the slot to secondary without remounting LiveChat or OverScreenOverlay
  await rail.getByRole('button', { name: 'Hide chat', exact: true }).click()
  await expect(host.locator('aside.theater-chat-rail')).toHaveCount(0)
  const showBtn = host.locator('aside.secondary').getByRole('button', { name: 'Show chat', exact: true })
  await expect(showBtn).toBeVisible()
  await expect(overlay).toBeVisible()
  await expect(beforeItem).toHaveCount(1)
  await expect(beforeItem).toHaveAttribute('data-persist-marker', 'same-node')
  expect(await page.evaluate(() => ({
    initial: window.__watchHarness?.liveChatInitialCalls ?? 0,
    closed: window.__watchHarness?.closeLiveChatCalls ?? 0,
  }))).toEqual({ initial: 1, closed: 0 })

  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'theater-while-hidden',
        kind: 'TEXT',
        text: 'Arrived while theater rail hidden',
        runs: [{ text: 'Arrived while theater rail hidden' }],
        author: { id: 'UC-b', name: 'Bob', handle: '@bob' },
      }],
    })
  })
  await expect(overlay.locator('[data-overlay-item="theater-while-hidden"]')).toContainText('Arrived while theater rail hidden')

  // Showing chat again re-docks into theater rail with state and draft intact
  await showBtn.click()
  await expect(rail).toBeVisible()
  await expectRailClearOfPlayer(host)
  await expect(rail.getByRole('button', { name: 'Over-screen chat messages', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(rail.locator('form.compose input')).toHaveValue('Unsent theater draft')
  await expect(rail.locator('.log')).toContainText('Hello theater chat!')
  await expect(rail.locator('.log')).toContainText('Before hiding in theater')
  await expect(rail.locator('.log')).toContainText('Arrived while theater rail hidden')
  expect(await page.evaluate(() => ({
    initial: window.__watchHarness?.liveChatInitialCalls ?? 0,
    closed: window.__watchHarness?.closeLiveChatCalls ?? 0,
  }))).toEqual({ initial: 1, closed: 0 })

  // Turning Over-screen off and hiding closes the live chat session cleanly
  await rail.getByRole('button', { name: 'Over-screen chat messages', exact: true }).click()
  await expect(overlay).toHaveCount(0)
  await rail.getByRole('button', { name: 'Hide chat', exact: true }).click()
  await expect.poll(() => page.evaluate(() => window.__watchHarness?.closeLiveChatCalls ?? 0)).toBe(1)
})

const makeBusyMessages = (start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, idx) => {
    const num = start + idx
    const text = num % 3 === 0
      ? `Message #${num}: detailed commentary wrapping across multiple lines when chat width changes between layouts`
      : `Message #${num}: quick reaction`
    return {
      id: `msg-${num}`,
      kind: 'TEXT',
      text,
      runs: [{ text }],
      author: { id: `UC-${num}`, name: `Chatter${num}`, handle: `@chatter${num}` },
    }
  })

const topVisibleRowText = (log: Element) => {
  const logRect = log.getBoundingClientRect()
  const rows = Array.from(log.querySelectorAll<HTMLElement>('.row'))
  const first = rows.find((row) => row.getBoundingClientRect().bottom > logRect.top + 4)
  return first?.textContent ?? ''
}

test('preserves live chat reading position when leaving theater mode and keeps pinned viewers at bottom', async ({ page }) => {
  const host = await mountTheaterWatch(page, 'theater-scroll-1440', { width: 1440, height: 900 }, {
    isLive: true,
    initialLiveChatMessages: makeBusyMessages(1, 80),
  })

  const rail = host.locator('aside.theater-chat-rail')
  const railLog = rail.locator('.log')
  await expect(railLog).toContainText('Message #80:')
  await expect.poll(() => railLog.evaluate((el) => el.scrollHeight > el.clientHeight + 500)).toBe(true)

  // Scroll up to Message #30 in Theater mode
  await railLog.evaluate((el) => {
    const target = Array.from(el.querySelectorAll<HTMLElement>('.row')).find((r) => r.textContent?.includes('Message #30:'))
    if (!target) throw new Error('Message #30 row not found')
    el.scrollTop = target.offsetTop + 6
    el.dispatchEvent(new Event('scroll'))
  })
  await expect(rail.getByRole('button', { name: 'Jump to latest', exact: true })).toBeVisible()
  await expect.poll(() => railLog.evaluate(topVisibleRowText)).toContain('Message #30:')

  // Return to Default view while chat is open: width/height change must keep Message #30 visible
  await page.evaluate(() => window.__watchHarness?.setTheater('default'))
  await expect(host.locator('aside.theater-chat-rail')).toHaveCount(0)
  const secondaryChat = host.locator('aside.secondary').getByRole('region', { name: 'Live chat' })
  await expect(secondaryChat).toBeVisible()
  const secondaryLog = secondaryChat.locator('.log')
  await expect(secondaryChat.getByRole('button', { name: 'Jump to latest', exact: true })).toBeVisible()
  await expect.poll(() => secondaryLog.evaluate(topVisibleRowText)).toContain('Message #30:')

  // Re-enter theater mode, then push new messages right as leaving theater mode
  await page.evaluate(() => window.__watchHarness?.setTheater('fullscreen'))
  await expect(rail).toBeVisible()
  await expect.poll(() => railLog.evaluate(topVisibleRowText)).toContain('Message #30:')

  const burst = makeBusyMessages(81, 90)
  await page.evaluate((items) => {
    window.__watchHarness?.pushLiveChatPage({ items })
    window.__watchHarness?.setTheater('default')
  }, burst)
  await expect(secondaryLog).toContainText('Message #90:')
  await expect.poll(() => secondaryLog.evaluate(topVisibleRowText)).toContain('Message #30:')

  // Returning to pinned bottom keeps pinned viewers glued to newest messages across mode changes
  await secondaryChat.getByRole('button', { name: 'Jump to latest', exact: true }).click()
  await expect(secondaryChat.getByRole('button', { name: 'Jump to latest', exact: true })).toHaveCount(0)
  await expect.poll(() => secondaryLog.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(36)

  await page.evaluate(() => window.__watchHarness?.setTheater('fullscreen'))
  await expect(railLog).toContainText('Message #90:')
  await expect.poll(() => railLog.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(36)

  const latest = makeBusyMessages(91, 91)
  await page.evaluate((items) => {
    window.__watchHarness?.pushLiveChatPage({ items })
    window.__watchHarness?.setTheater('default')
  }, latest)
  await expect(secondaryLog).toContainText('Message #91:')
  await expect.poll(() => secondaryLog.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(36)
})

test('hides over-screen messages while live stream is paused and resumes on play', async ({ page }) => {
  const host = await mountTheaterWatch(page, 'theater-paused-1440', { width: 1440, height: 900 }, { isLive: true })
  const rail = host.locator('aside.theater-chat-rail')
  await expect(rail).toBeVisible()

  const toggleBtn = rail.getByRole('button', { name: 'Over-screen chat messages', exact: true })
  await toggleBtn.click()
  await expect(toggleBtn).toHaveAttribute('aria-pressed', 'true')

  const overlay = page.locator('[data-over-screen-overlay="true"]')
  await expect(overlay).toBeVisible()

  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'before-pause',
        kind: 'TEXT',
        text: 'Before pausing live stream',
        runs: [{ text: 'Before pausing live stream' }],
        author: { id: 'UC-1', name: 'Alice', handle: '@alice' },
      }],
    })
  })
  await expect(overlay.locator('[data-overlay-item="before-pause"]')).toBeVisible()

  // Pausing playback hides and clears active overlay messages.
  await page.evaluate(() => window.__watchHarness?.setPaused(true))
  await expect(overlay).toHaveCount(0)

  // Messages arriving while paused stay in chat log without displaying over screen.
  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'during-pause',
        kind: 'TEXT',
        text: 'Arrived while paused',
        runs: [{ text: 'Arrived while paused' }],
        author: { id: 'UC-2', name: 'Bob', handle: '@bob' },
      }],
    })
  })
  await expect(rail.locator('.log')).toContainText('Arrived while paused')
  await expect(overlay).toHaveCount(0)

  // Also verify when chat panel is hidden while paused, paused messages stay hidden and do not replay on resume.
  await rail.getByRole('button', { name: 'Hide chat', exact: true }).click()
  const showBtn = host.getByRole('button', { name: 'Show chat', exact: true })
  await expect(showBtn).toBeVisible()
  await expect(overlay).toHaveCount(0)

  await expect.poll(() => page.evaluate(() => window.__watchHarness?.liveChatPollReady ?? false)).toBe(true)
  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'during-pause-hidden',
        kind: 'TEXT',
        text: 'Arrived while paused and hidden',
        runs: [{ text: 'Arrived while paused and hidden' }],
        author: { id: 'UC-3', name: 'Cara', handle: '@cara' },
      }],
    })
  })
  await expect.poll(() => page.evaluate(() => window.__watchHarness?.liveChatPollReady ?? false)).toBe(true)
  await expect(overlay).toHaveCount(0)

  // Resuming playback restores the overlay without replaying missed messages from while paused.
  await page.evaluate(() => window.__watchHarness?.setPaused(false))
  await expect(overlay).toBeVisible()
  await expect(overlay.locator('[data-overlay-item]')).toHaveCount(0)

  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'after-resume',
        kind: 'TEXT',
        text: 'Resumed live message',
        runs: [{ text: 'Resumed live message' }],
        author: { id: 'UC-4', name: 'Dan', handle: '@dan' },
      }],
    })
  })
  await expect(overlay.locator('[data-overlay-item="after-resume"]')).toContainText('Resumed live message')

  // Preview messages still works while paused, while live incoming messages remain suppressed.
  await showBtn.click()
  await expect(rail).toBeVisible()
  await page.evaluate(() => window.__watchHarness?.setPaused(true))
  await expect(overlay).toHaveCount(0)

  await rail.getByRole('button', { name: 'Customize over-screen messages', exact: true }).click()
  const dialog = rail.getByRole('dialog', { name: 'Over-screen chat messages' })
  await dialog.getByRole('button', { name: 'Preview messages', exact: true }).click()
  await expect(overlay.locator('[data-overlay-item="preview-short"]')).toBeVisible()

  await page.evaluate(() => {
    window.__watchHarness?.pushLiveChatPage({
      items: [{
        id: 'during-paused-preview',
        kind: 'TEXT',
        text: 'Live msg skipped during paused preview',
        runs: [{ text: 'Live msg skipped during paused preview' }],
        author: { id: 'UC-5', name: 'Eve', handle: '@eve' },
      }],
    })
  })
  await expect(rail.locator('.log')).toContainText('Live msg skipped during paused preview')
  await expect(overlay.locator('[data-overlay-item="during-paused-preview"]')).toHaveCount(0)
})

test('aligns chat replay bounds with live chat across theater, default, and narrow layouts while preserving view and reading anchor (APP-1133)', async ({ page }) => {
  const liveHost = await mountTheaterWatch(page, 'live-parity', { width: 1280, height: 900 }, {
    isLive: true,
    theater: 'theater',
  })

  const liveRailPanel = liveHost.locator('.theater-chat-rail .live-chat')
  await expect(liveRailPanel).toBeVisible()
  const liveTheaterMetrics = await liveRailPanel.evaluate((el) => {
    const head = el.querySelector<HTMLElement>('.head')!
    const log = el.querySelector<HTMLElement>('.log')!
    const panelBox = el.getBoundingClientRect()
    const headBox = head.getBoundingClientRect()
    const logBox = log.getBoundingClientRect()
    return {
      panelWidth: Math.round(panelBox.width),
      panelHeight: Math.round(panelBox.height),
      headHeight: Math.round(headBox.height),
      logLeftOffset: Math.round(logBox.left - panelBox.left),
      logWidth: Math.round(logBox.width),
      viewFontSize: getComputedStyle(el.querySelector('.head .view')!).fontSize,
      viewFontWeight: getComputedStyle(el.querySelector('.head .view')!).fontWeight,
    }
  })

  await page.setViewportSize({ width: 900, height: 900 })
  await expect(liveHost.locator('.primary .live-chat')).toBeVisible()
  const liveNarrowHeight = await liveHost.locator('.primary .live-chat').evaluate(el => Math.round(el.getBoundingClientRect().height))
  expect(liveNarrowHeight).toBe(480)

  const replayMessages = Array.from({ length: 40 }, (_, i) => ({
    id: `cr-msg-${i}`,
    kind: 'TEXT' as const,
    offsetMs: 0,
    text: `Replay message ${i}: scrolling check across layouts`,
    runs: [{ text: `Replay message ${i}: scrolling check across layouts` }],
    author: { id: `UC-rep-${i}`, name: `Replayer ${i}`, handle: `@rep${i}` },
  }))

  const host = await mountTheaterWatch(page, 'replay-parity', { width: 1280, height: 900 }, {
    hasChatReplay: true,
    initialChatReplayMessages: replayMessages,
    theater: 'theater',
  })
  await host.getByRole('button', { name: 'Open panel', exact: true }).click()

  const replayRailPanel = host.locator('.theater-chat-rail .chat-replay')
  await expect(replayRailPanel).toBeVisible()
  await expect(replayRailPanel.locator('.log')).toContainText('Replay message 39')

  const replayTheaterMetrics = await replayRailPanel.evaluate((el) => {
    const head = el.querySelector<HTMLElement>('.head')!
    const log = el.querySelector<HTMLElement>('.log')!
    const panelBox = el.getBoundingClientRect()
    const headBox = head.getBoundingClientRect()
    const logBox = log.getBoundingClientRect()
    return {
      panelWidth: Math.round(panelBox.width),
      panelHeight: Math.round(panelBox.height),
      headHeight: Math.round(headBox.height),
      logLeftOffset: Math.round(logBox.left - panelBox.left),
      logWidth: Math.round(logBox.width),
      viewFontSize: getComputedStyle(el.querySelector('.head .view')!).fontSize,
      viewFontWeight: getComputedStyle(el.querySelector('.head .view')!).fontWeight,
    }
  })
  expect(replayTheaterMetrics).toEqual(liveTheaterMetrics)
  expect(await replayRailPanel.locator('.log-wrap .log').count()).toBe(1)

  const callsAfterOpen = await page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)
  await replayRailPanel.getByRole('button', { name: /Top chat replay/ }).click()
  await page.getByRole('menu', { name: 'Chat replay view', exact: true }).getByRole('menuitemcheckbox', { name: 'Live chat replay', exact: true }).click()
  await expect(replayRailPanel.getByRole('button', { name: /Live chat replay/ })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)).toBeGreaterThan(callsAfterOpen)
  const callsAfterViewSwitch = await page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)
  await expect(replayRailPanel.locator('.log')).toContainText('Replay message 39')

  const anchorText = await replayRailPanel.locator('.log').evaluate((log) => {
    log.scrollTop = Math.floor((log.scrollHeight - log.clientHeight) * 0.4)
    log.dispatchEvent(new Event('scroll'))
    const logBox = log.getBoundingClientRect()
    const midY = logBox.top + logBox.height / 2
    const midRow = [...log.children].find((row) => {
      const box = row.getBoundingClientRect()
      return box.top <= midY && box.bottom >= midY
    })
    return midRow?.textContent?.trim() ?? ''
  })
  expect(anchorText).toContain('Replay message')
  await expect(replayRailPanel.getByRole('button', { name: 'Jump to latest', exact: true })).toBeVisible()

  const activeReplay = host.locator('.chat-replay')
  const anchorVisible = () => activeReplay.evaluate((panel, text) => {
    const log = panel.querySelector<HTMLElement>('.log')!
    const logBox = log.getBoundingClientRect()
    const row = [...log.children].find(child => child.textContent?.includes(text))
    if (!row) return false
    const box = row.getBoundingClientRect()
    return box.bottom > logBox.top + 4 && box.top < logBox.bottom - 4
  }, anchorText)
  await expect.poll(anchorVisible).toBe(true)

  // Leave Theater -> Default: view ('Live chat replay') and reading anchor survive without refetching.
  await page.evaluate(() => window.__watchHarness?.setTheater('default'))
  const defaultReplay = host.locator('aside.secondary .chat-replay')
  await expect(defaultReplay).toBeVisible()
  await expect(defaultReplay.getByRole('button', { name: /Live chat replay/ })).toBeVisible()
  // Default mode reserves the header, tabs, gap and margins. The rest of the column is available for replay.
  await expect.poll(() => defaultReplay.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(900 - 56 - 76)
  expect(await page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)).toBe(callsAfterViewSwitch)
  await expect.poll(anchorVisible).toBe(true)

  // Resize below 1000px: moves under player at mobile height (480px) and preserves view + anchor.
  await page.setViewportSize({ width: 900, height: 900 })
  const narrowReplay = host.locator('.primary .chat-replay')
  await expect(narrowReplay).toBeVisible()
  expect(await narrowReplay.evaluate(el => Math.round(el.getBoundingClientRect().height))).toBe(480)
  await expect(narrowReplay.getByRole('button', { name: /Live chat replay/ })).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)).toBe(callsAfterViewSwitch)
  await expect.poll(anchorVisible).toBe(true)

  // Resize back to 1280px and return to Theater: panel docks full-height again with view preserved.
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(defaultReplay).toBeVisible()
  await page.evaluate(() => window.__watchHarness?.setTheater('theater'))
  await expect(replayRailPanel).toBeVisible()
  await expect(replayRailPanel.getByRole('button', { name: /Live chat replay/ })).toBeVisible()
  expect(await page.evaluate(() => window.__watchHarness?.chatReplayCalls ?? 0)).toBe(callsAfterViewSwitch)
})
