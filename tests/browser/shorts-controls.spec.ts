import type { Locator, Page } from '@playwright/test'

import type { SeekHandle } from '../../src/theme/seek-handle'

import { holdEnginePlayback } from './mock-engine'
import { answerSong, installMockSong } from './mock-song'
import { expect, test } from './test'

const HARNESS = '/tests/browser/fixtures/shorts-menu-harness.tsx'

type HarnessApi = {
  subscriptionMutations: () => { kind: 'subscribe' | 'level', channelId: string, value: boolean | string }[]
}

const openShortsControlsHarness = async (page: Page, viewport: { width: number, height: number }) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await holdEnginePlayback(page)
  await page.setViewportSize(viewport)
  await page.goto('/privacy')
  // Move pointer onto the main document below the top FKN bar iframe and away from the Shorts rail
  await page.mouse.move(2, 200)

  const root = page.locator('[data-shorts-menu-harness="true"]')
  await expect(async () => {
    if (await root.count() === 0) {
      await page.evaluate(async ([path]) => {
        const harness = await import(path!) as { mountShortsMenuHarness: (m: 'full' | 'tracks') => HarnessApi }
        const state = harness.mountShortsMenuHarness('full')
        ;(window as unknown as { __shortsControlsHarness?: HarnessApi }).__shortsControlsHarness = state
      }, [HARNESS])
    }
    await expect(root).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 30_000 })

  const firstSlide = root.locator('[data-short-id="short-1"]')
  await expect(firstSlide).toBeVisible({ timeout: 15_000 })
  await expect(firstSlide.locator('.short-title')).toHaveText('The AI Model Iceberg', { timeout: 10_000 })
  await page.mouse.move(4, 200)
  return root
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 412, height: 860 },
]) {
  test(`Shorts subscription menu flips above its trigger on ${viewport.width}x${viewport.height} so Unsubscribe stays in view and selectable (APP-1048)`, async ({ page }) => {
    const root = await openShortsControlsHarness(page, viewport)

    await page.keyboard.press('ArrowDown')
    const slide2 = root.locator('[data-short-id="short-2"]')
    await expect(slide2).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
    await expect.poll(() =>
      slide2.evaluate((el) => {
        const scroller = el.closest('main')
        return scroller ? Math.abs(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top) : 0
      }),
    ).toBeLessThanOrEqual(1)
    await expect.poll(() => page.evaluate(() => location.pathname)).toBe('/shorts/short-2')

    const trigger = slide2.getByRole('button', { name: 'Subscribed, notifications: Personalized', exact: true })
    await expect(trigger).toBeVisible({ timeout: 10_000 })

    const triggerBox = (await trigger.boundingBox())!
    expect(triggerBox.y + triggerBox.height).toBeGreaterThan(viewport.height * 0.65)

    await trigger.click()
    const menu = page.getByRole('menu', { name: 'Notifications', exact: true })
    await expect(menu).toBeVisible()

    const panelBox = (await menu.boundingBox())!
    expect(panelBox.y + panelBox.height, 'subscription menu should open above trigger with 8px gap').toBeLessThanOrEqual(triggerBox.y - 7)
    expect(panelBox.y).toBeGreaterThanOrEqual(0)
    expect(panelBox.x).toBeGreaterThanOrEqual(0)
    expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(viewport.width)

    for (const label of ['All', 'Personalized', 'None', 'Unsubscribe']) {
      const item = menu.getByRole('menuitem', { name: label, exact: true })
      await expect(item).toBeVisible()
      const itemBox = (await item.boundingBox())!
      expect(itemBox.y, `${label} clipped above top edge`).toBeGreaterThanOrEqual(0)
      expect(itemBox.y + itemBox.height, `${label} clipped below bottom edge`).toBeLessThanOrEqual(viewport.height)
      const hit = await item.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })
      expect(hit, `${label} center not hittable`).toBe(true)
    }

    // Keyboard navigation and Escape stay on the Short
    await expect(menu.getByRole('menuitem', { name: 'All', exact: true })).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(menu.getByRole('menuitem', { name: 'Personalized', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(trigger).toBeFocused()
    expect(await page.evaluate(() => location.pathname)).toBe('/shorts/short-2')

    // Select a notification level and verify mutation + state update without leaving the Short
    await trigger.click()
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: 'All', exact: true }).click()
    await expect(menu).toBeHidden()
    const allTrigger = slide2.getByRole('button', { name: 'Subscribed, notifications: All', exact: true })
    await expect(allTrigger).toBeVisible()
    expect(await page.evaluate(() => location.pathname)).toBe('/shorts/short-2')

    // Open again and click the last option (Unsubscribe) without leaving the Short
    await allTrigger.click()
    await expect(menu).toBeVisible()
    const unsubItem = menu.getByRole('menuitem', { name: 'Unsubscribe', exact: true })
    await expect(unsubItem).toBeInViewport({ ratio: 1 })
    await unsubItem.click()
    await expect(menu).toBeHidden()

    await expect(slide2.getByRole('button', { name: 'Subscribe', exact: true })).toBeVisible()
    await expect(root.getByText('Unsubscribed')).toBeVisible()
    expect(await page.evaluate(() => location.pathname)).toBe('/shorts/short-2')
    const mutations = await page.evaluate(() =>
      (window as unknown as { __shortsControlsHarness: HarnessApi }).__shortsControlsHarness.subscriptionMutations(),
    )
    expect(mutations).toEqual([
      { kind: 'level', channelId: 'UCtwo', value: 'ALL' },
      { kind: 'subscribe', channelId: 'UCtwo', value: false },
    ])
  })
}

const SHAKA_SHORTS_MOCK_JS = `
const installVideoController = (video, options) => {
  let paused = options.autoPlay === false
  let currentTime = options.startTime || 0
  const duration = 120
  Object.defineProperty(video, 'duration', { configurable: true, get: () => duration })
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => 4 })
  Object.defineProperty(video, 'paused', { configurable: true, get: () => paused })
  Object.defineProperty(video, 'ended', { configurable: true, get: () => false })
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => currentTime,
    set: (v) => {
      currentTime = Number(v) || 0
      video.dispatchEvent(new Event('timeupdate'))
    },
  })
  Object.defineProperty(video, 'buffered', {
    configurable: true,
    get: () => ({ length: 1, start: () => 0, end: () => duration }),
  })
  video.play = async () => {
    if (!paused) return
    paused = false
    video.dispatchEvent(new Event('play'))
    video.dispatchEvent(new Event('playing'))
  }
  video.pause = () => {
    if (paused) return
    paused = true
    video.dispatchEvent(new Event('pause'))
  }
  const timer = setInterval(() => {
    if (!paused) {
      currentTime = Math.min(duration, currentTime + 0.2)
      video.dispatchEvent(new Event('timeupdate'))
    }
  }, 200)
  const controller = {
    player: {
      isLive: () => false,
      seekRange: () => ({ start: 0, end: duration }),
      getVariantTracks: () => [{ active: true, width: 720, height: 1280, frameRate: 30 }],
      getBufferedInfo: () => ({ total: [{ start: 0, end: duration }] }),
      configure: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      destroy: async () => {},
    },
    heights: [720],
    storyboards: [],
    isLive: false,
    audioTracks: [{ id: 'en-audio', languageCode: 'en', label: 'English', isDefault: true }],
    audioTrackId: 'en-audio',
    hasDrc: () => false,
    captionTracks: [{ id: 'en-cap', languageCode: 'en', label: 'English', autoGenerated: false }],
    translationLanguages: [],
    selectQuality: async () => {},
    selectAudio: async () => {},
    selectCaption: async () => {},
    play: async () => video.play(),
    destroy: async () => clearInterval(timer),
  }
  queueMicrotask(() => {
    if (options.signal?.aborted) return
    video.dispatchEvent(new Event('loadedmetadata'))
    video.dispatchEvent(new Event('loadeddata'))
  })
  return controller
}
export const startShakaPlayback = async (options) => installVideoController(options.video, options)
`

const FOCUSABLE_QUERY = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]'

const slideAccessibilityAudit = async (root: ReturnType<Page['locator']>, id: string) =>
  root.locator(`[data-short-id="${id}"]`).evaluate((slide, selector) => {
    const el = slide as HTMLElement
    const candidates = [...el.querySelectorAll<HTMLElement>(selector)]
    const nonNegative = candidates
      .filter(node => node.tabIndex >= 0)
      .map(node => node.getAttribute('aria-label') || node.className || node.tagName)
    return {
      inert: el.inert,
      ariaHidden: el.getAttribute('aria-hidden'),
      topBarButtons: el.querySelectorAll('.top-bar button').length,
      nonNegativeCount: nonNegative.length,
      nonNegative,
    }
  }, FOCUSABLE_QUERY)

const pressTab = async (page: Page, browserName: string) => {
  await page.keyboard.press(process.platform === 'darwin' && browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
}

const walkTabInsideMain = async (page: Page, browserName: string, expectedActiveSlideId: string) => {
  const visited: { slideId: string | null, label: string }[] = []
  for (let step = 0; step < 30; step++) {
    await pressTab(page, browserName)
    const info = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null
      const slide = el?.closest<HTMLElement>('[data-short-id]')
      const inPager = Boolean(el?.closest('.pager'))
      const inMain = Boolean(el?.closest('main'))
      const label = (el?.getAttribute('aria-label') || el?.textContent || el?.className || el?.tagName || '').trim()
      return { slideId: slide?.dataset.shortId ?? null, inPager, inMain, label }
    })
    if (!info.inMain) break
    visited.push({ slideId: info.slideId, label: info.label })
    if (info.slideId) {
      expect(info.slideId, `Tab landed on inactive slide ${info.slideId} (${info.label})`).toBe(expectedActiveSlideId)
    }
    if (info.inPager && info.label === 'Next short') break
  }
  return visited
}

const openPlayableShorts = async (page: Page, boards: typeof board[] = []) => {
  const shaka = SHAKA_SHORTS_MOCK_JS.replace('storyboards: []', 'storyboards: ' + JSON.stringify(boards))
  await page.route('**/src/player/shaka.ts*', route =>
    route.fulfill({ status: 200, contentType: 'application/javascript', body: shaka }),
  )
  const root = await openShortsControlsHarness(page, { width: 1280, height: 900 })
  await expect(root.locator('[data-short-id="short-1"] .scrubber')).toBeVisible()
  return root
}

test('a custom seek handle rests inside the Shorts stage, and the default dot shows only under the pointer', async ({ page }) => {
  const root = await openPlayableShorts(page)
  const stage = root.locator('[data-short-id="short-1"] .stage')
  const scrubber = stage.locator('.scrubber')
  const choose = (handle: SeekHandle) => page.evaluate(async ({ path, handle }) => {
    const { updateSettings } = await import(path) as typeof import('../../src/settings')
    updateSettings({ seekHandle: handle })
  }, { path: '/src/settings.ts', handle })
  const width = (knob: Locator) => knob.evaluate(element => element.getBoundingClientRect().width)

  for (const handle of [{ kind: 'emoji', value: '🚀' }, { kind: 'icon', value: 'Star' }] as const) {
    await choose(handle)
    const knob = scrubber.locator(`[data-seek-handle="${handle.kind}"]`)
    await expect(handle.kind === 'icon' ? knob.locator('svg') : knob.filter({ hasText: handle.value })).toBeVisible()
    await expect(stage.locator('.scrubber:hover')).toHaveCount(0)
    // it grows into place
    await expect.poll(() => width(knob), { message: `the ${handle.kind} at rest` }).toBeGreaterThanOrEqual(12)
    const [box, around] = [(await knob.boundingBox())!, (await stage.boundingBox())!]
    expect(box.height).toBeGreaterThanOrEqual(12)
    expect(box.x).toBeGreaterThanOrEqual(around.x)
    expect(box.x + box.width).toBeLessThanOrEqual(around.x + around.width)
    expect(box.y).toBeGreaterThanOrEqual(around.y)
    expect(box.y + box.height).toBeLessThanOrEqual(around.y + around.height)
  }

  await choose({ kind: 'default' })
  const dot = scrubber.locator('[data-seek-handle="default"]')
  await expect.poll(() => width(dot)).toBe(0)
  await scrubber.hover()
  await expect.poll(() => width(dot)).toBeGreaterThan(0)
  await page.mouse.move(4, 200)
  await expect.poll(() => width(dot)).toBe(0)
})

test('the Shorts pager leaves the action rail clear in a tall window without comments', async ({ page }) => {
  const root = await openPlayableShorts(page)
  await page.setViewportSize({ width: 940, height: 1560 })
  await root.evaluate(node => { node.style.marginLeft = '72px' })
  const next = root.getByRole('button', { name: 'Next short' })
  await expect(next).toBeVisible()
  const rail = root.locator('[data-short-id="short-1"] .rail')
  const box = (await rail.boundingBox())!
  expect((await next.boundingBox())!.x - box.x - box.width).toBeGreaterThanOrEqual(12)
})

test('the music note of a Short names its song, and a press in a panel or menu leaves the Short playing in full screen', async ({ page }) => {
  await installMockSong(page)
  const root = await openPlayableShorts(page)
  const slide = root.locator('[data-short-id="short-1"]')
  const paused = () => slide.locator('video').evaluate(element => (element as HTMLVideoElement).paused)
  await expect.poll(paused).toBe(false)
  const note = slide.getByRole('button', { name: 'Identify song', exact: true })
  const panel = page.getByRole('dialog', { name: 'Identify song' })
  await note.click()
  const [stage, box] = [(await slide.locator('.stage').boundingBox())!, (await panel.boundingBox())!]
  expect([box.x >= stage.x, box.x + box.width <= stage.x + stage.width]).toEqual([true, true])
  // a press on the Short closes the panel, or the menu, and nothing more
  await slide.locator('video').click({ position: { x: 60, y: 400 } })
  await expect(panel).toHaveCount(0)
  expect(await paused()).toBe(false)
  await slide.getByRole('button', { name: 'More options', exact: true }).click()
  // between the buttons, clear of the menu
  await slide.locator('video').click({ position: { x: 145, y: 30 } })
  await expect(page.getByRole('menu', { name: 'More options' })).toHaveCount(0)
  expect(await paused()).toBe(false)
  await slide.getByRole('button', { name: 'Full screen', exact: true }).click()
  await expect.poll(() => page.evaluate(() => Boolean(document.fullscreenElement))).toBe(true)

  await note.click()
  await answerSong(page, 'silent')
  await panel.getByRole('status').click()
  await expect(panel.getByRole('status')).toHaveText('No music heard')
  await panel.getByRole('button', { name: 'Try again', exact: true }).click()
  await answerSong(page, { title: 'Never Gonna Give You Up', artist: 'Rick Astley' })
  await expect(panel.getByRole('status')).toContainText('Rick Astley')
  await expect(panel).toBeInViewport({ ratio: 1 })
  expect(await paused()).toBe(false)

  await slide.getByRole('button', { name: 'More options', exact: true }).click()
  await expect(panel).toHaveCount(0)
  const ambient = page.getByRole('menu', { name: 'More options' }).getByRole('menuitemcheckbox', { name: /^Ambient mode/ })
  await ambient.click()
  expect(await paused()).toBe(false)
})

test('a full Shorts toolbar and open comments fit the actual stage as the laptop window shrinks', async ({ page, browserName }) => {
  await page.addInitScript(() => {
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true })
    if (!HTMLVideoElement.prototype.requestPictureInPicture) {
      Object.defineProperty(HTMLVideoElement.prototype, 'requestPictureInPicture', { configurable: true, value: async () => {} })
    }
  })
  const root = await openPlayableShorts(page)
  const slide = root.locator('[data-short-id="short-1"]')
  const bar = slide.locator('.top-bar')
  const mute = bar.getByRole('button', { name: /^(Mute|Unmute)$/ })
  const slider = bar.getByRole('slider', { name: 'Volume' })
  const full = bar.getByRole('button', { name: 'Full screen', exact: true })
  // Safari has no music note, since a page cannot listen to its own video there
  await expect(bar.getByRole('button')).toHaveCount(browserName === 'webkit' ? 6 : 7)
  await slide.getByRole('button', { name: 'Comments', exact: true }).click()
  const panel = slide.getByRole('complementary', { name: 'Comments' })
  await expect(panel.getByRole('tablist')).toBeVisible()

  for (const [width, height, guide] of [
    [1512, 780, 240], [1440, 810, 240], [1366, 700, 240], [1280, 720, 72],
    // Exercise both sides of the pager cutoff with each Guide width.
    [1171, 1000, 72], [1172, 1000, 72], [1320, 1000, 240], [1339, 1000, 240],
    [1340, 1000, 240], [1340, 800, 240], [1440, 1190, 240],
    [1024, 650, 72], [960, 960, 72], [901, 1050, 72],
    [1280, 560, 72], [915, 412, 72], [740, 360, 0], [390, 844, 0], [320, 640, 0],
  ] as const) {
    if (width <= 900 && await panel.count()) await panel.getByRole('button', { name: 'Close comments' }).click()
    await page.setViewportSize({ width, height })
    await root.evaluate((host, px) => { host.style.marginLeft = px + 'px' }, guide)
    await mute.hover()
    await expect(slider).toHaveCSS('opacity', '1')
    await bar.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(a => a.finished.catch(() => {}))))
    const result = await slide.evaluate(node => {
      const rect = (selector: string) => node.querySelector(selector)!.getBoundingClientRect()
      const stage = rect('.stage')
      const controls = [...node.querySelectorAll<HTMLElement>('.top-bar button, .top-bar input')]
      const boxes = controls.map(button => button.getBoundingClientRect())
      const failures = controls.flatMap((button, index) => {
        const box = boxes[index]!
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        const overlap = boxes.slice(0, index).some(r =>
          r.right > box.left + 1 && box.right > r.left + 1 && r.bottom > box.top + 1 && box.bottom > r.top + 1)
        return box.left < stage.left || box.right > stage.right || box.width < 26 || box.height < 26
          || overlap || !button.contains(hit) ? [button.getAttribute('aria-label')] : []
      })
      const comments = node.querySelector('.comments-panel')
      const tabs = comments?.querySelector('[role="tablist"]')
      const panel = comments?.getBoundingClientRect()
      const pager = node.closest('main')!.querySelector('.pager')!.getBoundingClientRect()
      return {
        failures,
        stageWidth: stage.width,
        meetsRail: !!panel && panel.left < rect('.rail').right,
        pagerWidth: pager.width,
        meetsPager: !!panel && !!pager.width && panel.right + 12 > pager.left,
        panelFits: !panel || (panel.right <= innerWidth && panel.width >= 380),
        tabsFit: !tabs || tabs.scrollWidth === tabs.clientWidth,
        volume: rect('.volume-slider').width,
        overflow: document.documentElement.scrollWidth - innerWidth,
      }
    })
    expect(result, `${width} x ${height}`).toMatchObject({
      failures: [], meetsRail: false, meetsPager: false, panelFits: true, tabsFit: true, overflow: 0,
    })
    if (width > 900) expect(result.pagerWidth > 0, `pager at ${width}px`).toBe(width - guide >= 1100)
    expect(result.volume).toBeGreaterThan(40)
    await expect(full).toBeInViewport({ ratio: 1 })
    await slider.focus()
    await page.mouse.move(1, 1)
    await expect(slider).toHaveCSS('opacity', '1')
    if (width === 1512) {
      const volume = await slider.inputValue()
      await slider.press('ArrowLeft')
      await expect(slider).not.toHaveValue(volume)
      await bar.getByRole('button', { name: 'More options' }).click()
      const menu = page.getByRole('menu', { name: 'More options' })
      await expect(menu).toBeInViewport({ ratio: 1 })
      await expect(menu.getByRole('menuitem', { name: /Open in the full player/ })).toBeInViewport()
      await page.keyboard.press('Escape')
    }
  }
})

test('keeps inactive Shorts controls out of keyboard tab order and accessibility tree across paused advance and end of feed (APP-1077)', async ({ page, browserName }) => {
  const root = await openPlayableShorts(page)
  const slide1 = root.locator('[data-short-id="short-1"]')
  const slide2 = root.locator('[data-short-id="short-2"]')
  const slide3 = root.locator('[data-short-id="short-3"]')
  await expect(slide1).toHaveAttribute('data-active', 'true', { timeout: 15_000 })
  await expect(slide1.locator('.short-title')).toHaveText('The AI Model Iceberg', { timeout: 10_000 })

  // 1. Initial state: inactive slides are inert, aria-hidden, have 0 top-bar buttons and 0 nonnegative tabIndex nodes
  expect(await slideAccessibilityAudit(root, 'short-1')).toMatchObject({
    inert: false,
    ariaHidden: null,
  })
  for (const inactiveId of ['short-2', 'short-3']) {
    expect(await slideAccessibilityAudit(root, inactiveId), `initial inactive ${inactiveId}`).toEqual({
      inert: true,
      ariaHidden: 'true',
      topBarButtons: 0,
      nonNegativeCount: 0,
      nonNegative: [],
    })
  }
  // Accessible buttons only reflect active short-1 + Next short pager
  await expect(root.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(1)

  // sequential Tab walk from first active button reaches Next short without hitting any inactive slide
  const firstBtn = slide1.getByRole('button', { name: /^(Play|Pause)$/ })
  await firstBtn.focus()
  await expect(firstBtn).toBeFocused()
  const walk1 = await walkTabInsideMain(page, browserName, 'short-1')
  expect(walk1.some(entry => entry.label === 'Next short')).toBe(true)

  // 2. Pause active short-1 while its Play/Pause button holds focus, then advance via ArrowDown
  const pauseBtn1 = slide1.getByRole('button', { name: 'Pause', exact: true })
  await pauseBtn1.focus()
  await pauseBtn1.click()
  const playBtn1 = slide1.getByRole('button', { name: 'Play', exact: true })
  await expect(playBtn1).toBeVisible()
  await playBtn1.focus()
  await expect(playBtn1).toBeFocused()
  await expect(slide2.locator('.paused-glyph')).toHaveCount(0)

  await page.keyboard.press('ArrowDown')
  await expect(slide2).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
  await expect(slide2.locator('.byline .name')).toHaveText('Second Channel', { timeout: 10_000 })
  await expect(slide2.locator('.paused-glyph')).toHaveCount(0)

  // Focus transferred cleanly into active short-2 (never stranded on short-1 or document.body)
  const focusAfterDown = await page.evaluate(() => ({
    slideId: (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-short-id]')?.dataset.shortId ?? null,
    isBody: document.activeElement === document.body,
  }))
  expect(focusAfterDown).toEqual({ slideId: 'short-2', isBody: false })

  for (const inactiveId of ['short-1', 'short-3']) {
    expect(await slideAccessibilityAudit(root, inactiveId), `after down inactive ${inactiveId}`).toEqual({
      inert: true,
      ariaHidden: 'true',
      topBarButtons: 0,
      nonNegativeCount: 0,
      nonNegative: [],
    })
  }
  // Even though short-1 was paused before leaving, no inactive Play button remains in the accessibility tree
  await expect(root.getByRole('button', { name: /^(Play|Pause)$/ })).toHaveCount(1)

  const walk2 = await walkTabInsideMain(page, browserName, 'short-2')
  expect(walk2.some(entry => entry.label === 'Next short')).toBe(true)

  // 3. Advance to end of feed (short-3) via Next short pager button -> disabled Next hands focus to Previous short
  const nextBtn = root.locator('.pager button[aria-label="Next short"]')
  await nextBtn.focus()
  await expect(nextBtn).toBeFocused()
  await page.keyboard.press('Enter')

  await expect(slide3).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
  await expect(slide3.locator('.byline .name')).toHaveText('Third Channel', { timeout: 10_000 })
  await expect(nextBtn).toBeDisabled()

  const prevBtn = root.locator('.pager button[aria-label="Previous short"]')
  await expect(prevBtn).toBeFocused()
  for (const inactiveId of ['short-1', 'short-2']) {
    expect(await slideAccessibilityAudit(root, inactiveId), `at end inactive ${inactiveId}`).toEqual({
      inert: true,
      ariaHidden: 'true',
      topBarButtons: 0,
      nonNegativeCount: 0,
      nonNegative: [],
    })
  }

  // Pressing Enter on focused Previous short returns cleanly to short-2
  await page.keyboard.press('Enter')
  await expect(slide2).toHaveAttribute('data-active', 'true', { timeout: 10_000 })
  await expect(prevBtn).toBeFocused()
  expect(await slideAccessibilityAudit(root, 'short-3')).toMatchObject({
    inert: true,
    ariaHidden: 'true',
    topBarButtons: 0,
    nonNegativeCount: 0,
  })
})

const samplePoints = async (page: Page, points: readonly { x: number, y: number }[]) => {
  const png = await page.screenshot()
  const url = `data:image/png;base64,${png.toString('base64')}`
  return page.evaluate(async ({ imageUrl, coords }) => {
    const img = new Image()
    img.src = imageUrl
    await img.decode()
    const dpr = window.devicePixelRatio || 1
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth
    canvas.height = img.naturalHeight
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return coords.map(({ x, y }) => {
      const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x * dpr)))
      const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y * dpr)))
      const [r = 0, g = 0, b = 0] = ctx.getImageData(px, py, 1, 1).data
      return { r, g, b }
    })
  }, { imageUrl: url, coords: points })
}

const board = {
  templateUrl: 'https://i.ytimg.com/sb/fixture/M$M.jpg',
  thumbnailWidth: 90, thumbnailHeight: 160, thumbnailCount: 8,
  intervalMs: 15000, columns: 2, rows: 2, sheetCount: 2,
}
const sheet = '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="320">'
  + '<rect width="180" height="320" fill="red"/><rect x="90" width="90" height="160" fill="lime"/>'
  + '<rect y="160" width="90" height="160" fill="blue"/><rect x="90" y="160" width="90" height="160" fill="white"/></svg>'

test('hover previews the exact storyboard tile and time, clamped to the Short, without seeking or autoplay', async ({ page }) => {
  const sheets: string[] = []
  await page.route('https://i.ytimg.com/sb/fixture/*', route => {
    sheets.push(new URL(route.request().url()).pathname.split('/').at(-1)!)
    return route.fulfill({ contentType: 'image/svg+xml', body: sheet })
  })
  const root = await openPlayableShorts(page, [board])
  const slide = root.locator('[data-short-id="short-1"]')
  const video = slide.locator('video')
  await video.evaluate(el => {
    const v = el as HTMLVideoElement
    v.pause()
    v.currentTime = 7
  })
  const bar = slide.getByRole('slider', { name: 'Seek', exact: true })
  const frame = bar.locator('.preview-frame')
  const preview = bar.locator('.short-preview')
  const bounds = (await bar.boundingBox())!
  const hover = (ratio: number) => page.mouse.move(bounds.x + bounds.width * ratio, bounds.y + 8)
  expect(sheets).toEqual([])
  for (const [second, stamp, r, g, b] of [
    [1, '0:01', 255, 0, 0], [19, '0:19', 0, 255, 0], [33, '0:33', 0, 0, 255], [118, '1:58', 255, 255, 255],
  ] as const) {
    // WebKit rounds the pointer to a whole pixel. Aim at the middle of each second.
    await hover((second + 0.5) / 120)
    await expect(preview).toHaveText(stamp)
    await expect(frame).toBeVisible()
    const box = (await frame.boundingBox())!
    expect(box.x).toBeGreaterThan(bounds.x)
    expect(box.x + box.width).toBeLessThan(bounds.x + bounds.width)
    expect(box.height / box.width).toBeCloseTo(16 / 9, 1)
    expect(box.y + box.height).toBeLessThan(bounds.y)
    const sample = await samplePoints(page, [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }])
    expect(sample[0]).toEqual({ r, g, b })
    await expect(video).toHaveJSProperty('currentTime', 7)
    await expect(video).toHaveJSProperty('paused', true)
  }
  expect(sheets).toEqual(['M0.jpg', 'M1.jpg'])
  await page.mouse.move(2, 200)
  await expect(preview).toHaveCount(0)
  await hover(0.3)
  await page.mouse.down()
  await hover(0.7)
  await page.mouse.up()
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeCloseTo(84, 0)
  await expect(video).toHaveJSProperty('paused', true)
  await page.mouse.move(2, 200)
  await bar.press('Home')
  await expect(bar).toHaveAttribute('aria-valuenow', '0')
  await bar.press('ArrowRight')
  await expect(preview).toHaveText('0:05')
  await bar.blur()
  await expect(preview).toHaveCount(0)
  await hover(0.5)
  await page.keyboard.press('ArrowDown')
  await expect(root.locator('[data-short-id="short-2"]')).toHaveAttribute('data-active', 'true')
  await expect(slide.locator('.short-preview')).toHaveCount(0)
})

test('a failed sheet leaves the time usable and a later sheet still loads', async ({ page }) => {
  await page.route('https://i.ytimg.com/sb/fixture/*', route => route.request().url().endsWith('M0.jpg')
    ? route.abort() : route.fulfill({ contentType: 'image/svg+xml', body: sheet }))
  const root = await openPlayableShorts(page, [board])
  const bar = root.locator('.scrubber')
  const box = (await bar.boundingBox())!
  await bar.hover({ position: { x: box.width / 4, y: 8 } })
  const preview = bar.locator('.short-preview')
  await expect(preview).toHaveText(/^0:(29|30)$/)
  await expect(preview.locator('img')).toHaveJSProperty('complete', true)
  await expect(preview.locator('.preview-frame')).toBeHidden()
  await bar.hover({ position: { x: box.width * 0.75, y: 8 } })
  await expect(preview.locator('.preview-frame')).toBeVisible()
})

test('without sheets, hovering still reads the time and a cancelled drag releases the video', async ({ page }) => {
  const root = await openPlayableShorts(page)
  const bar = root.locator('.scrubber')
  const video = root.locator('[data-short-id="short-1"] video')
  await video.evaluate(el => (el as HTMLVideoElement).pause())
  const box = (await bar.boundingBox())!
  await bar.hover()
  await expect(bar.locator('.short-preview')).toHaveText(/^(0:59|1:00)$/)
  await expect(bar.locator('img')).toHaveCount(0)
  await bar.evaluate(node => node.addEventListener('pointerdown', event => {
    node.setAttribute('data-active-pointer', String((event as PointerEvent).pointerId))
  }, { once: true }))
  await page.mouse.down()
  await expect(bar).toHaveClass(/scrubbing/)
  const id = Number(await bar.getAttribute('data-active-pointer'))
  await bar.dispatchEvent('pointercancel', { pointerId: id, pointerType: 'mouse', isPrimary: true })
  await expect(bar).not.toHaveClass(/scrubbing/)
  await expect(bar.locator('.short-preview')).toHaveCount(0)
  const current = await video.evaluate(el => (el as HTMLVideoElement).currentTime)
  await page.mouse.move(box.x + 10, box.y + 5)
  await page.mouse.up()
  await expect(video).toHaveJSProperty('currentTime', current)
})

test.describe('touch timeline', () => {
  test.use({ hasTouch: true })

  test('tapping the track seeks once and releases the preview without changing playback state', async ({ page }) => {
    const root = await openPlayableShorts(page)
    await page.setViewportSize({ width: 390, height: 844 })
    const slide = root.locator('[data-short-id="short-1"]')
    const video = slide.locator('video')
    await video.evaluate(el => {
      const v = el as HTMLVideoElement
      v.pause()
      v.addEventListener('timeupdate', () => { v.dataset.updates = String(Number(v.dataset.updates ?? 0) + 1) })
    })
    const bar = slide.getByRole('slider', { name: 'Seek' })
    const rect = (await bar.boundingBox())!
    await page.touchscreen.tap(rect.x + 0.75 * rect.width, rect.y + 9)
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeCloseTo(90, 0)
    await expect(video).toHaveAttribute('data-updates', '1')
    await expect(video).toHaveJSProperty('paused', true)
    await expect(bar).not.toHaveClass(/scrubbing/)
    await expect(bar.locator('.short-preview')).toHaveCount(0)
  })
})

const SHORT_RAIL_ACTIONS = ['Like', 'Dislike', 'Comments', 'Share', 'More actions'] as const

test('makes Shorts action button backgrounds transparent in ambient mode, keeps focus ring and clickability, and restores solid chip backgrounds when ambient mode is off (APP-1073)', async ({ page, browserName }) => {
  const root = await openShortsControlsHarness(page, { width: 1280, height: 900 })
  const slide = root.locator('[data-short-id="short-1"]')
  const rail = slide.locator('.rail')
  const pressAmbientMode = async () => {
    await slide.locator('.top-bar').getByRole('button', { name: 'More options', exact: true }).click()
    await page.getByRole('menu', { name: 'More options', exact: true }).getByRole('menuitemcheckbox', { name: /Ambient mode/ }).click()
    await page.keyboard.press('Escape')
  }

  for (const [index, scenario] of ([
    { name: 'desktop-dark', width: 1280, height: 900, theme: 'dark', expectedSolidBg: 'rgb(39, 39, 39)', minOpacity: 0.68, minGreenLead: 4 },
    { name: 'desktop-light', width: 1280, height: 900, theme: 'light', expectedSolidBg: 'rgb(242, 242, 242)', minOpacity: 0.22, minGreenLead: 1 },
    { name: 'landscape-dark', width: 915, height: 412, theme: 'dark', expectedSolidBg: 'rgb(39, 39, 39)', minOpacity: 0.68, minGreenLead: 4 },
  ] as const).entries()) {
    await page.emulateMedia({ colorScheme: scenario.theme })
    await page.setViewportSize({ width: scenario.width, height: scenario.height })
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme
      document.documentElement.style.colorScheme = theme
    }, scenario.theme)

    if (index > 0) await pressAmbientMode()
    await expect(rail).toHaveAttribute('data-ambient', 'true')
    await expect(slide.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'true')

    // The held video has no frames. Its startup clears the bitmap, so use a stable color on
    // the same canvas to test the mask, opacity, stacking order and rail transparency.
    await slide.locator('[data-ambient-glow] canvas').evaluate(el => { el.style.backgroundColor = '#00ff00' })
    await expect.poll(
      () => slide.locator('[data-ambient-glow]').evaluate(el => Number(getComputedStyle(el).opacity)),
      { timeout: 5_000 },
    ).toBeGreaterThanOrEqual(scenario.minOpacity)

    const sampleCoords: { name: string, x: number, y: number }[] = []
    for (const label of SHORT_RAIL_ACTIONS) {
      const btn = slide.getByRole('button', { name: label, exact: true })
      const glyph = btn.locator('.glyph')
      await expect(glyph, `${scenario.name} ${label} transparent glyph`).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      const box = (await glyph.boundingBox())!
      sampleCoords.push({
        name: label,
        x: Math.round(box.x + Math.min(8, box.width * 0.2)),
        y: Math.round(box.y + box.height / 2),
      })
    }

    const glowPixels = await samplePoints(page, sampleCoords)
    for (let i = 0; i < sampleCoords.length; i++) {
      const px = glowPixels[i]!
      const lead = Math.min(px.g - px.r, px.g - px.b)
      expect(lead, `${scenario.name} ${sampleCoords[i]!.name} did not let green ambient glow through: ${JSON.stringify(px)}`).toBeGreaterThanOrEqual(scenario.minGreenLead)
    }

    // what the keyboard and a press do is the same in each
    if (index === 0) {
      // Keyboard focus via Tab reaches each rail button with a visible focus ring
      await slide.locator('.meta .subscribe').focus()
      for (const label of SHORT_RAIL_ACTIONS) {
        const btn = slide.getByRole('button', { name: label, exact: true })
        for (let step = 0; step < 4; step++) {
          if (await btn.evaluate(el => el === document.activeElement)) break
          await pressTab(page, browserName)
        }
        expect(await btn.evaluate(el => el === document.activeElement), `${scenario.name} ${label} not keyboard-focused`).toBe(true)
        const focusRing = await btn.evaluate((el) => {
          const s = getComputedStyle(el)
          return {
            outlineStyle: s.outlineStyle,
            outlineWidth: parseFloat(s.outlineWidth) || 0,
          }
        })
        expect(focusRing.outlineStyle, `${scenario.name} ${label} missing focus outline`).not.toBe('none')
        expect(focusRing.outlineWidth, `${scenario.name} ${label} focus outline too thin`).toBeGreaterThanOrEqual(2)
      }

      // Buttons stay clickable
      await slide.getByRole('button', { name: 'Comments', exact: true }).click()
      await expect(slide.getByRole('complementary', { name: 'Comments', exact: true })).toBeVisible()
      await slide.getByRole('button', { name: 'Close comments', exact: true }).click()
      await expect(slide.getByRole('complementary', { name: 'Comments', exact: true })).toHaveCount(0)

      await slide.getByRole('button', { name: 'More actions', exact: true }).click()
      await expect(page.getByRole('menu', { name: 'More actions', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')
    }

    // Turn Ambient mode off via More options and verify solid chip backgrounds are restored
    await pressAmbientMode()
    await expect(rail).not.toHaveAttribute('data-ambient', 'true')
    await expect(slide.locator('[data-ambient-glow]')).toHaveAttribute('data-active', 'false')

    for (const label of SHORT_RAIL_ACTIONS) {
      await expect(
        slide.getByRole('button', { name: label, exact: true }).locator('.glyph'),
        `${scenario.name} ${label} restored solid bg`,
      ).toHaveCSS('background-color', scenario.expectedSolidBg)
    }

    await expect.poll(
      () => slide.locator('[data-ambient-glow]').evaluate(el => Number(getComputedStyle(el).opacity)),
      { timeout: 5_000 },
    ).toBeLessThanOrEqual(0.05)

    const offPixels = await samplePoints(page, sampleCoords)
    for (let i = 0; i < sampleCoords.length; i++) {
      const px = offPixels[i]!
      expect(
        Math.max(Math.abs(px.g - px.r), Math.abs(px.g - px.b)),
        `${scenario.name} ${sampleCoords[i]!.name} solid chip was not neutral grey: ${JSON.stringify(px)}`,
      ).toBeLessThanOrEqual(1)
    }
  }
})

test('a press on a notice in full screen leaves the Short behind it alone', async ({ page }) => {
  const root = await openShortsControlsHarness(page, { width: 1280, height: 800 })
  const player = root.locator('[data-short-id="short-1"] [data-shorts-player-root]')
  await page.keyboard.press('f')
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true)
  const presses = await player.locator('video').evaluateHandle((video: HTMLVideoElement) => {
    const presses: string[] = []
    video.play = async () => { presses.push('play') }
    video.pause = () => { presses.push('pause') }
    return presses
  })
  await page.evaluate(async () => {
    const path = '/src/components/ui/toast.tsx'
    const { showToast } = await import(path) as typeof import('../../src/components/ui/toast')
    showToast('Mika asks to join you', [{ label: 'Join', onAction: () => {} }, { label: 'Not now', onAction: () => {} }], { durationMs: Infinity })
  })
  await player.getByRole('button', { name: 'Not now', exact: true }).click()
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(await presses.jsonValue()).toEqual([])
  // a press beside it plays or pauses
  await player.click({ position: { x: 640, y: 400 } })
  await expect.poll(() => presses.jsonValue()).toHaveLength(1)
})
