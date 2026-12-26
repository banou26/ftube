import type { Locator, Page } from '@playwright/test'

import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { answerLookups, expect, hideFknNotice, test } from './test'

// it has captions and related videos, so every control is drawn, and no chapters
const VIDEO_ID = 'dockvid0001'

const startPlayback = async (page: Page) => {
  await page.goto(`/watch?v=${VIDEO_ID}`)
  const video = page.locator('video')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect.poll(
    () => video.evaluate(element => (element as HTMLVideoElement).currentTime),
    { message: 'playback did not start' },
  ).toBeGreaterThan(0)
  return video
}

const player = (page: Page) => page.locator('[data-player-root]')

const labels = (page: Page) => player(page).evaluate((root) => {
  const controls = root.querySelector('[aria-label="Seek"]')!.parentElement!
  return [...controls.querySelectorAll('button, input, [role]')].map(control => control.getAttribute('aria-label') ?? '')
})

// the clock is the group that shrinks, so a squeezed bar shows up as a clipped clock long before anything overflows
const fit = (page: Page) => player(page).evaluate((root) => {
  const edge = root.getBoundingClientRect()
  const bar = root.querySelector('.bar')!
  const time = bar.querySelector('.time')!
  const shown = [...bar.querySelectorAll('button, .group')].map(item => item.getBoundingClientRect()).filter(box => box.width > 0)
  return {
    width: Math.round(edge.width),
    overflow: bar.scrollWidth - bar.clientWidth,
    outside: shown.filter(box => box.left < edge.left - 0.5 || box.right > edge.right + 0.5 || box.bottom > edge.bottom + 0.5).length,
    clipped: time.scrollWidth - time.clientWidth > 1,
    chapter: bar.querySelector('.chapter')?.clientWidth ?? 0,
  }
})

// the volume slider opens on a 0.2 s transition, and a measure taken before it ends sees the room it has not taken yet
const settle = (page: Page) => player(page).evaluate(async (root) => {
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  await Promise.all(root.querySelector('.bar')!.getAnimations({ subtree: true }).map(animation => animation.finished))
})

const pointAt = async (page: Page, target: 'player' | 'volume') => {
  if (target === 'volume') await player(page).locator('.volume').hover()
  else {
    const box = (await player(page).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 4)
  }
  await settle(page)
}

const expectFits = async (page: Page, width: number) => {
  await expect.poll(async () => (await fit(page)).width, { message: `the player is not ${width} px wide` }).toBe(width)
  for (const target of ['player', 'volume'] as const) {
    await pointAt(page, target)
    const { overflow, outside, clipped } = await fit(page)
    expect(overflow, `the bar overflows a ${width} px player, pointer on the ${target}`).toBeLessThanOrEqual(0)
    expect(outside, `a control sits outside a ${width} px player, pointer on the ${target}`).toBe(0)
    expect(clipped, `the clock clips in a ${width} px player, pointer on the ${target}`).toBe(false)
  }
}

const phoneBarGeometry = (page: Page) => player(page).evaluate((root) => {
  const edge = root.getBoundingClientRect()
  const bar = root.querySelector('.bar')!
  const left = bar.querySelector('.left')!.getBoundingClientRect()
  const right = bar.querySelector('.right')!.getBoundingClientRect()
  const time = bar.querySelector('.time')!
  const measure = (selector: string) => {
    const box = bar.querySelector(selector)!.getBoundingClientRect()
    return { width: Math.round(box.width), height: Math.round(box.height) }
  }
  const outsideCount = () => [...bar.querySelectorAll('button, .group')]
    .map(item => item.getBoundingClientRect())
    .filter(box => box.width > 0)
    .filter(box => box.left < edge.left - 0.5 || box.right > edge.right + 0.5 || box.top < edge.top - 0.5 || box.bottom > edge.bottom + 0.5)
    .length
  const groupHeights = [...bar.querySelectorAll('.group')]
    .map(item => item.getBoundingClientRect())
    .filter(box => box.width > 0)
    .map(box => Math.round(box.height))

  const durationNode = time.lastChild!
  const savedDuration = durationNode.textContent
  let hourLong = { overflow: 0, outside: 0, clipped: false, overlap: false }
  try {
    durationNode.textContent = '1:23:45'
    const hourLeft = bar.querySelector('.left')!.getBoundingClientRect()
    const hourRight = bar.querySelector('.right')!.getBoundingClientRect()
    hourLong = {
      overflow: bar.scrollWidth - bar.clientWidth,
      outside: outsideCount(),
      clipped: time.scrollWidth - time.clientWidth > 1,
      overlap: hourLeft.right > hourRight.left + 0.5,
    }
  } finally {
    durationNode.textContent = savedDuration
  }

  return {
    barHeight: Math.round(bar.getBoundingClientRect().height),
    play: measure('.play'),
    next: measure('.next'),
    volume: measure('.volume'),
    volumeControl: measure('.volume .control'),
    groupHeights,
    outside: outsideCount(),
    overlap: left.right > right.left + 0.5,
    hourLong,
  }
})

const expectCompactPhoneBar = async (page: Page, width: number, height: number) => {
  await page.setViewportSize({ width, height })
  await expectFits(page, width)
  await expectLabelled(page)
  const geometry = await phoneBarGeometry(page)
  expect(geometry.barHeight, `bar height at ${width}x${height}`).toBe(48)
  expect(geometry.play, `Play size at ${width}x${height}`).toEqual({ width: 36, height: 36 })
  expect(geometry.next, `Next size at ${width}x${height}`).toEqual({ width: 36, height: 36 })
  expect(geometry.volume, `Volume group size at ${width}x${height}`).toEqual({ width: 36, height: 36 })
  expect(geometry.volumeControl, `Volume button size at ${width}x${height}`).toEqual({ width: 36, height: 36 })
  expect(new Set(geometry.groupHeights), `group heights at ${width}x${height}`).toEqual(new Set([36]))
  expect(geometry.outside, `controls outside player bounds at ${width}x${height}`).toBe(0)
  expect(geometry.overlap, `.left overlaps .right at ${width}x${height}`).toBe(false)
  expect(geometry.hourLong, `hour-long clock layout at ${width}x${height}`).toEqual({
    overflow: 0,
    outside: 0,
    clipped: false,
    overlap: false,
  })
}

const EVERY_CONTROL = [
  /^(Play|Pause)$/,
  /^Next$/,
  /^(Mute|Unmute)$/,
  /^Volume$/,
  /^Seek$/,
  /^Autoplay$/,
  /^Turn (on|off) captions$/,
  /^Settings$/,
  /^Theater mode$/,
  /^(Exit full screen|Full screen)$/,
]

const expectLabelled = async (page: Page) => {
  const named = await labels(page)
  expect(named, 'a control has no label').not.toContain('')
  for (const pattern of EVERY_CONTROL) expect(named.some(label => pattern.test(label)), `no control is labelled ${pattern}`).toBe(true)
}

test('every control keeps its label, and the bar fits a 1920, 1280, 640 and 400 px player', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ theater: true, captionsEnabled: false, captionsChosen: true })))
  await page.setViewportSize({ width: 1920, height: 1080 })
  const video = await startPlayback(page)
  await expect(page.getByRole('button', { name: 'Turn on captions' })).toBeAttached()
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeAttached()
  await video.evaluate(element => (element as HTMLVideoElement).pause())
  // Next comes from the same watch read as the chapters, so their absence here is settled
  await expect(player(page).locator('.chapter')).toHaveCount(0)

  await expectFits(page, 1920)
  await expectLabelled(page)
  // youtube.com's grouping: the play circle on its own, and the right-hand controls sharing one rounded group
  const grouping = await player(page).evaluate((root) => {
    const control = (name: string) => root.querySelector(`.bar [aria-label="${name}"]`)
    const shape = control('Settings')?.closest('.group')
    const style = shape ? getComputedStyle(shape) : undefined
    return {
      shared: Boolean(shape) && control('Full screen')?.closest('.group') === shape,
      radius: style ? Number.parseFloat(style.borderRadius) : 0,
      washed: style !== undefined && style.backgroundColor !== 'rgba(0, 0, 0, 0)',
      circle: control('Play')?.classList.contains('group') ?? false,
      rail: Math.round(root.getBoundingClientRect().bottom - root.querySelector('.rail')!.getBoundingClientRect().bottom),
    }
  })
  // the rail as youtube.com draws it, 57 px up: 1 px above the 56 px row of groups
  expect(grouping).toEqual({ shared: true, radius: 28, washed: true, circle: true, rail: 57 })

  await page.setViewportSize({ width: 1280, height: 800 })
  await expectFits(page, 1280)
  await expectLabelled(page)

  // Verify youtube.com-matched slim volume slider geometry and interactive state
  await pointAt(page, 'volume')
  const volumeSlider = player(page).getByRole('slider', { name: 'Volume' })
  const sliderBox = (await volumeSlider.boundingBox())!
  expect(Math.round(sliderBox.width)).toBe(52)
  expect(Math.round(sliderBox.height)).toBe(40)
  const sliderAppearance = await volumeSlider.evaluate(element => getComputedStyle(element).appearance)
  expect(sliderAppearance).toBe('none')
  await volumeSlider.fill('0.5')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).volume)).toBeCloseTo(0.5, 2)
  await expect(volumeSlider).toHaveAttribute('aria-valuetext', '50%')
  await volumeSlider.fill('0')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(true)
  await expect(volumeSlider).toHaveAttribute('aria-valuetext', '0%')
  await volumeSlider.fill('1')
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).muted)).toBe(false)
  await expect(volumeSlider).toHaveAttribute('aria-valuetext', '100%')

  await page.setViewportSize({ width: 640, height: 800 })
  await expectFits(page, 640)
  await expectLabelled(page)

  // a phone's width: the miniplayer, also 400 px, draws youtube.com's own controls instead of this bar
  await expectCompactPhoneBar(page, 412, 860)
  await expectCompactPhoneBar(page, 400, 800)
  for (const name of ['Play', 'Next', /^(Mute|Unmute)$/, 'Turn on captions', 'Settings', 'Full screen']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('switch', { name: 'Autoplay' })).toBeHidden()
  await expect(page.getByRole('button', { name: 'Theater mode' })).toBeHidden()

  await expectCompactPhoneBar(page, 390, 844)
  await expect(page.getByRole('button', { name: 'Picture in picture', exact: true })).toBeVisible()
  await expectCompactPhoneBar(page, 360, 740)
  await expect(page.getByRole('button', { name: 'Picture in picture', exact: true })).toBeHidden()
})

test('shows YouTube\'s own length of a video, and the stream\'s beside a clip', async ({ page }) => {
  await installMockPlayback(page, { lengthSeconds: 181 })
  await page.goto('/watch?v=dockvid0001')
  const clock = page.locator('[data-player-root] [data-control-id="time"]')
  await expect(clock).toHaveText(/ \/ 3:01$/, { timeout: 30_000 })
  await page.goto('/clip/UgkxClip')
  await expect(page.locator('[data-clip-bar]')).toBeVisible({ timeout: 30_000 })
  await expect(clock).toHaveText(/ \/ 3:00$/)
})

test('keeps the picture over the seek bar for as long as one holds the bar, or rests the mouse on it (APP-2467, APP-2518)', async ({ page }) => {
  await installMockPlayback(page)
  await startPlayback(page)
  const controls = player(page).locator('[aria-label="Seek"]').locator('..')
  const bar = (await player(page).getByRole('slider', { name: 'Seek' }).boundingBox())!
  await page.mouse.move(bar.x + bar.width / 3, bar.y + bar.height / 2)
  for (const press of ['down', 'up'] as const) {
    await page.mouse[press]()
    await expect(player(page).locator('.preview-time')).toBeVisible()
    // longer than the buttons stay for a pointer that rests elsewhere
    await page.waitForTimeout(3_500)
    await expect(player(page).locator('.preview-time')).toBeVisible()
    await expect(controls).toHaveCSS('opacity', '1')
  }
  await page.mouse.move(bar.x + bar.width / 3, bar.y - 200)
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 })
})

test('takes the buttons off the picture once a video plays, also when nobody moves the mouse, and keeps them on a paused one (APP-2471)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  const video = await startPlayback(page)
  const controls = player(page).locator('[aria-label="Seek"]').locator('..')
  await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
  await video.evaluate(element => (element as HTMLVideoElement).pause())
  await expect(controls).toHaveClass(/visible/)
  await page.waitForTimeout(3_000)
  await expect(controls).toHaveClass(/visible/)
  await video.evaluate(element => (element as HTMLVideoElement).play())
  await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
})

test('takes the buttons off the picture after a press on one and a key too, and shows them to who goes through them with Tab (APP-2471)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await startPlayback(page)
  const controls = player(page).locator('[aria-label="Seek"]').locator('..')
  await player(page).hover()
  await player(page).getByRole('button', { name: /^Mute/ }).click()
  await page.keyboard.press('ArrowRight')
  await expect(controls).toHaveCSS('opacity', '1')
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 })
  await page.keyboard.press('Tab')
  await expect(controls).toHaveCSS('opacity', '1')
  await expect(controls).toHaveCSS('opacity', '0', { timeout: 10_000 })
  // and to who changes the volume there
  await expect(player(page).getByRole('slider', { name: 'Volume' })).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(controls).toHaveCSS('opacity', '1')
})

test('an iPhone draws the subtitles itself in its own full screen, where nobody sees those of the page', async ({ page }) => {
  await installMockPlayback(page)
  const video = await startPlayback(page)
  for (const [mode, drawn] of [['inline', 1], ['fullscreen', 0], ['inline', 1]] as const) {
    await video.evaluate((element, mode) => {
      Object.defineProperty(element, 'webkitPresentationMode', { configurable: true, value: mode })
      element.dispatchEvent(new Event('webkitpresentationmodechanged'))
    }, mode)
    await expect(page.locator('[data-caption-overlay]')).toHaveCount(drawn)
    await expect(page.locator('.custom-captions')).toHaveCount(drawn)
  }
})

test('the seek bar glides for somebody who sees it, and stands right as it comes back (APP-2473)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  const video = await startPlayback(page)
  const controls = player(page).locator('[aria-label="Seek"]').locator('..')
  // how often the bar and its knob set out for a new place within two seconds
  const glides = () => controls.evaluate(async (element) => {
    let count = 0
    const tell = (event: Event) => { count += Number(['width', 'left'].includes((event as TransitionEvent).propertyName)) }
    element.addEventListener('transitionrun', tell)
    await new Promise(resolve => setTimeout(resolve, 2_000))
    element.removeEventListener('transitionrun', tell)
    return count
  })
  await player(page).hover()
  expect(await glides()).toBeGreaterThan(8)
  await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
  expect(await glides()).toBe(0)
  await video.evaluate(element => (element as HTMLVideoElement).pause())
  await expect(controls).toHaveClass(/visible/)
  await expect.poll(async () => {
    const [rail, played] = await Promise.all([controls.locator('.rail').boundingBox(), controls.locator('.played').boundingBox()])
    return played!.width / rail!.width
  }).toBeCloseTo(await video.evaluate((element: HTMLVideoElement) => element.currentTime / element.duration), 2)
})

test('names the chapter the playhead is in, beside the clock', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, () => ({
    call: async ({ method, args, next }) => method === 'watch'
      ? {
        ...await next(...args) as object,
        chapters: [{ title: 'Intro', startSeconds: 0 }, { title: 'The cool thing', startSeconds: 5 }, { title: 'End', startSeconds: 17 }, { title: 'A last chapter whose title is longer than the room for it', startSeconds: 19 }],
      }
      : next(...args),
  }))
  const video = await startPlayback(page)
  const seek = (seconds: number) => video.evaluate((element, to) => {
    const media = element as HTMLVideoElement
    media.pause()
    media.currentTime = to
  }, seconds)
  const chapter = player(page).locator('.chapter')

  await seek(1)
  await expect(chapter).toHaveText('Intro')
  await seek(6)
  await expect(chapter).toHaveText('The cool thing')
  await seek(18)
  await expect(chapter).toHaveText('End')

  const [clock, title] = await Promise.all([player(page).locator('.time').boundingBox(), chapter.boundingBox()])
  expect(title!.x).toBeGreaterThanOrEqual(clock!.x + clock!.width)
  expect(title!.y).toBeCloseTo(clock!.y, 0)
  expect((await fit(page)).overflow).toBeLessThanOrEqual(0)

  // narrower, the title goes before the clock would clip, rather than shrinking to an empty pill
  await seek(6)
  await expect(chapter).toHaveText('The cool thing')
  // 808, 728 and 608 px players, edge to edge in one column: each window is narrower than the last, so the poll waits
  // for the resize
  let previous = (await fit(page)).width
  for (const width of [808, 728, 608]) {
    await page.setViewportSize({ width, height: 800 })
    await expect.poll(async () => (await fit(page)).width).toBeLessThan(previous)
    for (const target of ['player', 'volume'] as const) {
      await pointAt(page, target)
      const measured = await fit(page)
      const where = `a ${measured.width} px player, pointer on the ${target}`
      expect(measured.clipped, `the clock clips in ${where}`).toBe(false)
      expect(measured.overflow, `the bar overflows ${where}`).toBeLessThanOrEqual(0)
      expect(measured.chapter === 0 || measured.chapter >= 80, `the chapter is a ${measured.chapter} px sliver in ${where}`).toBe(true)
      previous = measured.width
    }
  }

  // on a laptop's watch page a long title gives way before a button does
  await seek(19.5)
  await expect(chapter).toHaveText(/^A last chapter/)
  for (const width of [1280, 1366]) {
    await page.setViewportSize({ width, height: 768 })
    await expect.poll(async () => (await fit(page)).width).toBeGreaterThan(previous)
    for (const target of ['player', 'volume'] as const) {
      await pointAt(page, target)
      const measured = await fit(page)
      expect(measured.outside, `buttons outside a ${measured.width} px player, pointer on the ${target}`).toBe(0)
      previous = measured.width
    }
  }
})

test('keeps MediaSession metadata and playbackState across track handler changes and guards native iOS transitions', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    const log: { kind: string, action?: string, value: unknown }[] = []
    Object.defineProperty(window, '__msLog', { value: log, writable: true, configurable: true })
    const ms = navigator.mediaSession
    if (!ms) return
    const proto = Object.getPrototypeOf(ms) as MediaSession
    const metaDesc = Object.getOwnPropertyDescriptor(proto, 'metadata') ?? Object.getOwnPropertyDescriptor(ms, 'metadata')
    const stateDesc = Object.getOwnPropertyDescriptor(proto, 'playbackState') ?? Object.getOwnPropertyDescriptor(ms, 'playbackState')
    const origSetActionHandler = ms.setActionHandler.bind(ms)
    if (metaDesc?.get && metaDesc?.set) {
      Object.defineProperty(ms, 'metadata', {
        configurable: true,
        get () {
          return metaDesc.get!.call(this)
        },
        set (value) {
          ;(window as unknown as { __msLog: typeof log }).__msLog.push({ kind: 'metadata', value: value ? value.title : null })
          metaDesc.set!.call(this, value)
        },
      })
    }
    if (stateDesc?.get && stateDesc?.set) {
      Object.defineProperty(ms, 'playbackState', {
        configurable: true,
        get () {
          return stateDesc.get!.call(this)
        },
        set (value) {
          ;(window as unknown as { __msLog: typeof log }).__msLog.push({ kind: 'playbackState', value })
          stateDesc.set!.call(this, value)
        },
      })
    }
    ms.setActionHandler = ((action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      ;(window as unknown as { __msLog: typeof log }).__msLog.push({ kind: 'handler', action, value: handler !== null })
      return origSetActionHandler(action, handler)
    }) as MediaSession['setActionHandler']
  })

  await page.setViewportSize({ width: 1280, height: 800 })
  const video = await startPlayback(page)
  await expect(page.getByRole('button', { name: 'Next', exact: true })).toBeAttached()

  await expect.poll(async () => page.evaluate(() => ({
    title: navigator.mediaSession?.metadata?.title ?? '',
    playbackState: navigator.mediaSession?.playbackState ?? 'none',
  }))).toEqual({ title: expect.stringMatching(/\S/), playbackState: 'playing' })

  const readLog = () => page.evaluate(() => (window as unknown as { __msLog: { kind: string, action?: string, value: unknown }[] }).__msLog)

  // Flip hasPrevious false -> true via the session queue without remounting VideoPlayer
  await page.evaluate(async ({ queuePath, videoId }) => {
    ;(window as unknown as { __msLog: unknown[] }).__msLog = []
    const queue = await import(queuePath) as typeof import('../../src/player/queue')
    queue.appendQueueEntry({ id: 'prev-vid-id', title: 'Previous Video' })
    queue.appendQueueEntry({ id: videoId, title: 'Current Video' })
    queue.setQueueIndex(1)
  }, { queuePath: '/src/player/queue.ts', videoId: VIDEO_ID })

  await expect.poll(async () => (await readLog()).some(entry => entry.kind === 'handler' && entry.action === 'previoustrack' && entry.value === true)).toBe(true)
  const addLog = await readLog()
  expect(addLog).not.toContainEqual({ kind: 'metadata', value: null })
  expect(addLog).not.toContainEqual({ kind: 'playbackState', value: 'none' })
  await expect.poll(async () => page.evaluate(() => ({
    title: navigator.mediaSession?.metadata?.title ?? '',
    playbackState: navigator.mediaSession?.playbackState ?? 'none',
  }))).toEqual({ title: expect.stringMatching(/\S/), playbackState: 'playing' })

  // Flip hasPrevious true -> false again
  await page.evaluate(async (queuePath) => {
    ;(window as unknown as { __msLog: unknown[] }).__msLog = []
    const queue = await import(queuePath) as typeof import('../../src/player/queue.ts')
    queue.clearQueue()
  }, '/src/player/queue.ts')

  await expect.poll(async () => (await readLog()).some(entry => entry.kind === 'handler' && entry.action === 'previoustrack' && entry.value === false)).toBe(true)
  const removeLog = await readLog()
  expect(removeLog).not.toContainEqual({ kind: 'metadata', value: null })
  expect(removeLog).not.toContainEqual({ kind: 'playbackState', value: 'none' })
  await expect.poll(async () => page.evaluate(() => ({
    title: navigator.mediaSession?.metadata?.title ?? '',
    playbackState: navigator.mediaSession?.playbackState ?? 'none',
  }))).toEqual({ title: expect.stringMatching(/\S/), playbackState: 'playing' })

  // Involuntary pause inside a native transition recovers automatically
  await video.evaluate((element) => {
    const media = element as HTMLVideoElement
    media.dispatchEvent(new Event('webkitbeginfullscreen'))
    media.pause()
  })
  await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(false)

  const ensurePlaying = async () => {
    await video.evaluate(async (element) => {
      const media = element as HTMLVideoElement
      if (!media.paused) return
      await new Promise<void>((resolve) => {
        media.addEventListener('playing', () => resolve(), { once: true })
        void media.play()
      })
    })
  }
  const fireNativeTransition = () => video.evaluate(element => element.dispatchEvent(new Event('webkitbeginfullscreen')))

  // 1. PlayerControls Pause button inside transition window stays paused past the 100ms retry
  await ensurePlaying()
  await pointAt(page, 'player')
  const pauseButton = player(page).getByRole('button', { name: 'Pause', exact: true })
  await expect(pauseButton).toBeVisible()
  await fireNativeTransition()
  await pauseButton.click()
  await page.waitForTimeout(250)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)

  // 2. Clicking the video surface (togglePlay) inside transition window stays paused
  await ensurePlaying()
  const videoBox = (await video.boundingBox())!
  await fireNativeTransition()
  await page.mouse.click(videoBox.x + videoBox.width / 2, videoBox.y + videoBox.height * 0.4)
  await page.waitForTimeout(250)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)

  // 3. Keyboard shortcut ('k') inside transition window stays paused
  await ensurePlaying()
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.())
  await fireNativeTransition()
  await page.keyboard.press('k')
  await page.waitForTimeout(250)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)

  // 4. MiniplayerControls Pause button inside transition window stays paused
  await ensurePlaying()
  await page.evaluate(() => {
    history.pushState(null, '', '/settings')
    dispatchEvent(new PopStateEvent('popstate'))
  })
  const mini = page.getByRole('complementary', { name: 'Miniplayer' })
  await expect(mini).toBeVisible({ timeout: 30_000 })
  const miniBox = (await video.boundingBox())!
  await page.mouse.move(miniBox.x + miniBox.width / 2, miniBox.y + miniBox.height / 2)
  const miniPause = mini.getByRole('button', { name: 'Pause', exact: true })
  await expect(miniPause).toBeVisible()
  await fireNativeTransition()
  await miniPause.click()
  await page.waitForTimeout(250)
  expect(await video.evaluate(element => (element as HTMLVideoElement).paused)).toBe(true)
})

test('Watch touch taps handle slow touches, caption window taps, explicit buttons, and immediate post-touch mouse clicks (APP-923)', async ({ browser }) => {
  test.setTimeout(120_000)
  const context = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } })
  const page = await context.newPage()
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = (query: string) => {
      if (query === '(pointer: coarse)' || query === '(hover: none)') {
        return {
          media: query,
          matches: true,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList
      }
      return match(query)
    }
  })
  // moved to the middle, since the hidden bar lies over the captions' usual place and takes every tap there
  await page.addInitScript(() => localStorage.setItem('yt-client:settings', JSON.stringify({ captionPosition: { x: 0.5, y: 0.5 } })))
  await hideFknNotice(page)
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(page)

  try {
    await page.goto('/watch?v=dockvid0001')
    const video = page.locator('[data-player-root] video')
    await expect(video).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => video.evaluate(el => !(el as HTMLVideoElement).paused && (el as HTMLVideoElement).currentTime > 0)).toBe(true)

    const surface = page.locator('[data-player-surface]')
    const controls = player(page).locator('[aria-label="Seek"]').locator('..')

    // Mobile matchMedia triggers initial auto-hide after idle.
    await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
    await expect(surface).toHaveClass(/idle/)

    const box = (await video.boundingBox())!
    const tapX = Math.round(box.x + box.width * 0.25)
    const tapY = Math.round(box.y + box.height * 0.35)

    // 1. Tap reveals controls without pausing; second tap hides controls without pausing.
    await page.touchscreen.tap(tapX, tapY)
    await expect(controls).toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    await page.touchscreen.tap(tapX, tapY)
    await expect(controls).not.toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // 2. Slow tap (> 950ms between touchstart/pointerdown and touchend + compat click) with slight pointer jitter or pointercancel never pauses.
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) as HTMLElement
      target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true }))
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y }))
    }, { x: tapX, y: tapY })
    await page.waitForTimeout(950)
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) as HTMLElement
      target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', clientX: x, clientY: y }))
      target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true }))
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }))
    }, { x: tapX, y: tapY })
    await expect(controls).toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // Caption window tap hides visible controls without pausing and slow caption tap reveals without pausing.
    await page.evaluate(async () => {
      const vid = document.querySelector('[data-player-root] video') as HTMLVideoElement
      const track = vid.addTextTrack('captions', 'English', 'en')
      track.mode = 'showing'
      Object.defineProperty(track, 'activeCues', {
        configurable: true,
        get: () => [{ text: 'Tap caption line' }],
      })
      vid.textTracks.dispatchEvent(new Event('change'))
    })
    const captionWindow = page.locator('[data-caption-window]')
    await expect(captionWindow).toBeVisible()
    await captionWindow.tap()
    await expect(controls).not.toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // Slow tap directly on caption window reveals controls without pausing.
    // They slide down a little as the controls go, and a press beside them is none on the captions.
    await page.locator('[data-caption-overlay]').evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
    const capBox = (await captionWindow.boundingBox())!
    const capX = Math.round(capBox.x + capBox.width / 2)
    const capY = Math.round(capBox.y + capBox.height / 2)
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) as HTMLElement
      target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true }))
      target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 2, pointerType: 'touch', button: 0, clientX: x, clientY: y }))
    }, { x: capX, y: capY })
    await page.waitForTimeout(950)
    await page.evaluate(({ x, y }) => {
      const target = document.elementFromPoint(x, y) as HTMLElement
      target.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true }))
      target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, pointerId: 2, pointerType: 'touch', button: 0, clientX: x, clientY: y }))
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }))
    }, { x: capX, y: capY })
    await expect(controls).toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // 3. Explicit Pause / Play buttons toggle playback on touch, and an immediate mouse click toggles playback cleanly.
    await player(page).getByRole('button', { name: 'Pause', exact: true }).tap()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)

    await page.mouse.click(tapX, tapY)
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
    await player(page).getByRole('button', { name: 'Pause', exact: true }).tap()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
    await player(page).getByRole('button', { name: 'Play', exact: true }).tap()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
    await page.mouse.click(tapX, tapY)
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  } finally {
    await context.close()
  }
})

test('blocks clicks and double-clicks across the bottom control bar even when hidden (APP-1169)', async ({ browser }) => {
  test.setTimeout(120_000)

  // Desktop: hidden .bar is a non-pass-through dead zone while hidden buttons stay unclickable and hover still reveals controls.
  const desktopContext = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await answerLookups(desktopContext)
  const desktopPage = await desktopContext.newPage()
  await hideFknNotice(desktopPage)
  await desktopPage.route('https://*.sdbx.app/**', route => route.abort())
  await desktopPage.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(desktopPage)

  try {
    await desktopPage.goto('/watch?v=dockvid0001')
    const video = desktopPage.locator('[data-player-root] video')
    await expect(video).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => video.evaluate(el => !(el as HTMLVideoElement).paused && (el as HTMLVideoElement).currentTime > 0)).toBe(true)

    const surface = desktopPage.locator('[data-player-surface]')
    const controls = desktopPage.locator('[aria-label="Seek"]').locator('..')
    const bar = desktopPage.locator('[data-player-root] .bar')
    const pauseBtn = bar.getByRole('button', { name: 'Pause', exact: true })
    const spacer = bar.locator('.spacer')

    const pauseBox = (await pauseBtn.boundingBox())!
    const spacerBox = (await spacer.boundingBox())!
    const barBox = (await bar.boundingBox())!

    const pauseCenter = { x: Math.round(pauseBox.x + pauseBox.width / 2), y: Math.round(pauseBox.y + pauseBox.height / 2) }
    const spacerCenter = { x: Math.round(spacerBox.x + spacerBox.width / 2), y: Math.round(spacerBox.y + spacerBox.height / 2) }
    const leftEdge = { x: Math.round(barBox.x + 4), y: spacerCenter.y }
    const rightEdge = { x: Math.round(barBox.x + barBox.width - 4), y: spacerCenter.y }

    // Park pointer over empty .bar space and wait for auto-hide.
    await desktopPage.mouse.move(spacerCenter.x, spacerCenter.y)
    await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
    await expect(surface).toHaveClass(/idle/)

    const hitWhenHidden = await desktopPage.evaluate((pts) => {
      const barEl = document.querySelector('[data-player-root] .bar')
      const hitIsBar = (p: { x: number, y: number }) => document.elementFromPoint(p.x, p.y) === barEl
      const pauseEl = document.querySelector('[data-player-root] .bar button[aria-label="Pause"]') as HTMLElement | null
      return {
        pausePointIsBar: hitIsBar(pts.pauseCenter),
        spacerPointIsBar: hitIsBar(pts.spacerCenter),
        leftEdgeIsBar: hitIsBar(pts.leftEdge),
        rightEdgeIsBar: hitIsBar(pts.rightEdge),
        pausePointerEvents: pauseEl ? getComputedStyle(pauseEl).pointerEvents : null,
      }
    }, { pauseCenter, spacerCenter, leftEdge, rightEdge })

    expect(hitWhenHidden.pausePointIsBar).toBe(true)
    expect(hitWhenHidden.spacerPointIsBar).toBe(true)
    expect(hitWhenHidden.leftEdgeIsBar).toBe(true)
    expect(hitWhenHidden.rightEdgeIsBar).toBe(true)
    expect(hitWhenHidden.pausePointerEvents).toBe('none')

    // Single and double clicks in place over hidden empty .bar space must neither pause nor enter fullscreen.
    await desktopPage.mouse.down()
    await desktopPage.mouse.up()
    await desktopPage.waitForTimeout(150)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)
    await expect(controls).not.toHaveClass(/visible/)

    await desktopPage.mouse.down()
    await desktopPage.mouse.up()
    await desktopPage.mouse.down()
    await desktopPage.mouse.up()
    await desktopPage.waitForTimeout(150)
    expect(await desktopPage.evaluate(() => document.fullscreenElement === null)).toBe(true)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // Park pointer directly over the Pause button, wait for auto-hide, then click in place: must not pause or click Pause.
    await desktopPage.mouse.move(pauseCenter.x, pauseCenter.y)
    await expect(controls).toHaveClass(/visible/)
    await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })
    await desktopPage.mouse.down()
    await desktopPage.mouse.up()
    await desktopPage.waitForTimeout(150)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    // Hovering over .bar still reveals controls; clicking empty .spacer stays a dead zone while Pause works again.
    await desktopPage.mouse.move(spacerCenter.x + 8, spacerCenter.y)
    await expect(controls).toHaveClass(/visible/)
    const pausePointVisible = await desktopPage.evaluate((pt) => {
      const target = document.elementFromPoint(pt.x, pt.y)
      return Boolean(target?.closest('.bar button[aria-label="Pause"]'))
    }, pauseCenter)
    expect(pausePointVisible).toBe(true)

    await desktopPage.mouse.click(spacerCenter.x, spacerCenter.y)
    await desktopPage.waitForTimeout(150)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    await pauseBtn.click()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)
  } finally {
    await desktopContext.close()
  }

  // Touch: tapping hidden .bar never pauses or activates hidden buttons, while tapping video surface reveals controls.
  const touchContext = await browser.newContext({ hasTouch: true, viewport: { width: 390, height: 844 } })
  await answerLookups(touchContext)
  const touchPage = await touchContext.newPage()
  await touchPage.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.matchMedia = (query: string) => {
      if (query === '(pointer: coarse)' || query === '(hover: none)') {
        return {
          media: query,
          matches: true,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList
      }
      return match(query)
    }
  })
  await hideFknNotice(touchPage)
  await touchPage.route('https://*.sdbx.app/**', route => route.abort())
  await touchPage.route('https://www.youtube.com/**', route => route.abort())
  await installMockPlayback(touchPage)

  try {
    await touchPage.goto('/watch?v=dockvid0001')
    const video = touchPage.locator('[data-player-root] video')
    await expect(video).toBeVisible({ timeout: 30_000 })
    await expect.poll(() => video.evaluate(el => !(el as HTMLVideoElement).paused && (el as HTMLVideoElement).currentTime > 0)).toBe(true)

    const controls = touchPage.locator('[aria-label="Seek"]').locator('..')
    const bar = touchPage.locator('[data-player-root] .bar')
    const pauseBtn = bar.getByRole('button', { name: 'Pause', exact: true })
    const spacer = bar.locator('.spacer')

    await expect(controls).not.toHaveClass(/visible/, { timeout: 10_000 })

    const spacerBox = (await spacer.boundingBox())!
    const pauseBox = (await pauseBtn.boundingBox())!
    const videoBox = (await video.boundingBox())!

    await touchPage.touchscreen.tap(spacerBox.x + spacerBox.width / 2, spacerBox.y + spacerBox.height / 2)
    await touchPage.waitForTimeout(150)
    await expect(controls).not.toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    await touchPage.touchscreen.tap(pauseBox.x + pauseBox.width / 2, pauseBox.y + pauseBox.height / 2)
    await touchPage.waitForTimeout(150)
    await expect(controls).not.toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    await touchPage.touchscreen.tap(videoBox.x + videoBox.width * 0.25, videoBox.y + videoBox.height * 0.3)
    await expect(controls).toHaveClass(/visible/)
    expect(await video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(false)

    await pauseBtn.tap()
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).paused)).toBe(true)

    await touchPage.setViewportSize({ width: 320, height: 740 })
    const compactMetrics = await touchPage.evaluate(() => {
      const surface = document.querySelector('[data-player-surface]')!.getBoundingClientRect()
      const barEl = document.querySelector('[data-player-root] .bar')!
      const barRect = barEl.getBoundingClientRect()
      return {
        overflow: barEl.scrollWidth - barEl.clientWidth,
        leftDelta: Math.abs(barRect.left - surface.left),
        rightDelta: Math.abs(barRect.right - surface.right),
      }
    })
    expect(compactMetrics.overflow).toBeLessThanOrEqual(0)
    expect(compactMetrics.leftDelta).toBeLessThanOrEqual(1)
    expect(compactMetrics.rightDelta).toBeLessThanOrEqual(1)
  } finally {
    await touchContext.close()
  }
})
