import type { Locator, Page } from '@playwright/test'

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { installGeneratedStream } from './generated-stream'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { installQualityPlayback } from './quality-playback'
import { expect, hideFknNotice, test } from './test'

let bundle: string
test.beforeAll(async () => {
  const { build } = await import('vite-plus')
  const result = await build({
    configFile: false, envFile: false, publicDir: false, logLevel: 'error',
    build: {
      write: false, target: 'esnext', modulePreload: false,
      rolldownOptions: {
        input: fileURLToPath(new URL('./fixtures/interface-guest.ts', import.meta.url)),
        output: { format: 'es', codeSplitting: false },
      },
    },
  })
  if (!('output' in result) || result.output.length !== 1 || result.output[0]?.type !== 'chunk') throw new Error('Missing guest entry')
  bundle = result.output[0].code
})

type WatchStream = 'captions' | 'two qualities'

const enter = async (page: Page, { live, manual, stream, script = bundle }: {
  live?: boolean, manual?: boolean, stream?: WatchStream, script?: string
} = {}) => {
  await hideFknNotice(page)
  if (stream === 'two qualities') await installQualityPlayback(page)
  else await installGeneratedStream(page, live ? { windowSeconds: 3_600 } : { duration: 180, captions: stream === 'captions' })
  await installEngineHook(page, () => ({
    call({ method, args, next }) {
      const root = document.documentElement.dataset
      if (method === 'captionCues' && args[0] === 'generated' && args[1] === '.en') {
        return 'WEBVTT\n\n00:00.000 --> 03:00.000\nA train arrives\n'
      }
      if (method === 'session' && root.homeMode) return { signedIn: true, accounts: [] }
      if (method === 'home') {
        if (args[2] !== 'interface') return { items: [], shorts: [], chips: [] }
        root.homeReads = String(Number(root.homeReads ?? 0) + 1)
        if (root.homeMode === 'empty') return { items: [], shorts: [], chips: [] }
        if (root.homeMode === 'failed') throw new Error('Personal feed unavailable')
        const video = { id: 'xVa3FD9c938', title: 'Picked for you', durationSeconds: 180, badges: [] }
        const page = args[1] === 'private-cursor'
          ? { items: [video, { ...video, id: 'nextvideo01', title: 'Next pick' }], chips: [], shorts: [] }
          : {
              items: [video, { ...video, id: 'privateclip', title: 'Members video', isMembersOnly: true }],
              shorts: [{ ...video, id: 'hiddenclip1', title: 'Hidden clip' }], cursor: 'private-cursor', chips: [],
            }
        if (root.homeMode === 'pending') {
          return new Promise(resolve => window.addEventListener('finish-home', () => resolve(page), { once: true }))
        }
        return page
      }
      if (method === 'search') {
        document.documentElement.dataset.nativeQuery = String(args[0])
        return { results: [], refinements: [] }
      }
      if (method === 'openPlayback' && (args[0] === 'xVa3FD9c938' || document.querySelector('dialog[open]'))) {
        root.opens = String(Number(root.opens ?? 0) + 1)
        if (root.holdOpen) {
          return new Promise<void>(resolve => window.addEventListener('release-open', () => resolve(), { once: true }))
            .then(() => next(...args))
        }
      }
      return next(...args)
    },
  }))
  // Keep the real package checks. Prepare the broker substitution before navigation so a cold
  // reload never depends on a second request over Vite's idle connection.
  const response = await page.request.get('/src/interfaces/packages.ts', { maxRetries: 3 })
  expect(response.ok()).toBe(true)
  const code = await response.text()
  const body = code.replace(/\/src\/engine\/platform\.ts[^"']*/, '/tests/browser/fixtures/interface-broker.ts')
  if (code === body) throw new Error('Missing package adapter import')
  await page.route('**/src/interfaces/packages.ts*', route => route.fulfill({ contentType: 'text/javascript', body }))
  await page.route('https://gfixture.sdbx.app/**', route => route.fulfill({
    contentType: 'text/html', body: `<!doctype html><body${manual ? ' data-manual' : ''}><script type="module" src="/index.js"></script>`,
  }))
  await page.route('https://gfixture.sdbx.app/index.js', route => route.fulfill({ contentType: 'text/javascript', body: script }))
  await page.goto('/settings?section=appearance')
  const add = page.getByRole('button', { name: 'Add interface', exact: true })
  await add.click({ timeout: 30_000 })
  const preview = page.getByRole('button', { name: 'Preview interface' })
  await expect(preview).toBeVisible()
  const frame = page.locator('iframe[title="Interface package"]')
  const guest = frame.contentFrame()
  const back = page.getByRole('button', { name: 'Return to FTube' })
  return { preview, frame, guest, back }
}

test('a picked package only gets a sample until approval, and a blank screen cannot hide Return', async ({ page }) => {
  const { preview, frame, guest, back } = await enter(page)
  await expect(frame).toHaveCount(0)
  await preview.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'preview', { timeout: 15_000 })
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
  await expect(frame).toHaveAttribute('referrerpolicy', 'origin')
  const play = guest.getByRole('button', { name: 'Play', exact: true })
  await play.click()
  await expect(play).toHaveAttribute('data-result', 'denied')
  await expect(page.getByRole('button', { name: 'Use for this video' })).toHaveCount(0)
  await back.focus()
  await page.keyboard.press('?')
  await expect(page.locator('[aria-label="Keyboard shortcuts"][role=dialog]')).toHaveCount(0)
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 740 })
    await expect(back).toBeVisible()
    const box = await back.evaluate(button => {
      const host = button.closest('.window')!.getBoundingClientRect()
      const { x, y, width, height } = button.getBoundingClientRect()
      return { left: x - host.x, top: y - host.y, width, height, hit: document.elementFromPoint(x + 24, y + 24) === button }
    })
    expect(box.left).toBeCloseTo(0, 1)
    expect(box.top).toBeCloseTo(0, 1)
    expect(box.width).toBeGreaterThanOrEqual(48)
    expect(box.height).toBeGreaterThanOrEqual(48)
    expect(box.hit).toBe(true)
  }
  await guest.getByRole('button', { name: 'Blank page' }).click()
  await expect(guest.locator('main')).toHaveCount(0)
  await back.click()
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeFocused()
  const heading = page.getByRole('heading', { name: 'Interface', exact: true })
  expect(await heading.evaluate(node => node.clientHeight <= parseFloat(getComputedStyle(node).lineHeight) + 1)).toBe(true)
  await preview.click()
  await expect(guest.getByRole('heading', { name: 'Studio' })).toBeVisible()
  const attempts: string[] = []
  page.on('request', request => {
    if (request.url().startsWith('https://gfixture.sdbx.app/')) attempts.push(request.method())
  })
  await page.reload()
  await expect(page.getByRole('button', { name: 'Add interface' })).toBeVisible({ timeout: 30_000 })
  await expect(preview).toHaveCount(0)
  await expect(frame).toHaveCount(0)
  expect(attempts).toEqual([])
})

const enterWatch = async (page: Page, { holdOpen, stream }: { holdOpen?: boolean, stream?: WatchStream } = {}) => {
  const controls = await enter(page, { stream })
  const { guest } = controls
  await page.evaluate(hold => {
    if (hold) document.documentElement.dataset.holdOpen = 'yes'
    history.pushState(null, '', '/watch?v=xVa3FD9c938')
    dispatchEvent(new PopStateEvent('popstate'))
  }, holdOpen)
  const player = page.locator('main [data-player-root] video')
  const more = page.getByRole('banner').getByRole('button', { name: 'More', exact: true })
  const open = async () => {
    await more.click()
    await page.getByRole('menuitem', { name: /^Appearance:/ }).click()
    await page.getByRole('menuitem', { name: 'Preview interface' }).click()
    await expect(guest.locator('output')).toHaveText('64 / 360', { timeout: 15_000 })
  }
  const use = page.getByRole('button', { name: 'Use for this video' })
  const grant = page.getByRole('button', { name: 'Allow for this video' })
  return { ...controls, player, more, open, use, grant }
}

const openFromWatch = async (page: Page, stream?: WatchStream) => {
  const controls = await enterWatch(page, { stream })
  const { player, open } = controls
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.5)
  const before = await player.elementHandle()
  await page.keyboard.press('k')
  await expect(player).toHaveJSProperty('paused', true)
  await open()
  return { ...controls, before }
}

test('Watch offers playback once the video finishes loading during preview', async ({ page }) => {
  const { player, open, use, grant, guest } = await enterWatch(page, { holdOpen: true })
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1', { timeout: 30_000 })
  await open()
  await expect(use).toHaveCount(0)
  await page.evaluate(() => dispatchEvent(new Event('release-open')))
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.5)
  await expect(use).toBeVisible()
  await expect(guest.locator('output')).toHaveText('64 / 360')
  await use.click()
  await grant.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'player')
})

const playerOptions = (page: Page) => page.getByRole('checkbox', {
  name: 'See and change speed, captions and quality for this video', exact: true,
})

test('playback alone does not grant an interface player options, even on a direct request', async ({ page }) => {
  const { guest, use, grant, frame, back } = await openFromWatch(page)
  const speed = guest.locator('#rate')
  await expect(guest.getByRole('combobox')).toHaveCount(0)
  await use.click()
  await expect(playerOptions(page)).not.toBeChecked()
  await grant.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'player')
  await expect(frame).toHaveJSProperty('inert', false)
  await expect(guest.getByRole('combobox')).toHaveCount(0)
  await speed.evaluate((field: HTMLSelectElement) => {
    field.add(new Option('Double', '2', true, true))
    field.dispatchEvent(new Event('change'))
  })
  await expect(speed).toHaveAttribute('data-result', 'denied')
  await expect(page.locator('dialog [data-player-root] video')).toHaveJSProperty('playbackRate', 1)
  await back.click()
})

test('approved player options update a paused Watch and survive Return without changing defaults', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => {
    if (window !== top) return
    sessionStorage.setItem('yt-client:tab-playback', JSON.stringify({ playbackRate: 1.25 }))
    localStorage.setItem('yt-client:settings', JSON.stringify({
      captionsEnabled: false, captionsChosen: true, maxPlaybackRate: 1.5, playbackRate: 1, quality: 'auto',
    }))
  })
  const { guest, use, grant, frame, back, player, before } = await openFromWatch(page, 'captions')
  const preferences = () => page.evaluate(() => {
    const { captionsEnabled, captionsLanguage, playbackRate, quality } = JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}')
    return { captionsEnabled, captionsLanguage, playbackRate, quality, tab: sessionStorage.getItem('yt-client:tab-playback') }
  })
  const saved = await preferences()
  await use.click()
  await playerOptions(page).check()
  await grant.click()
  await expect(frame).toHaveJSProperty('inert', false)
  const movie = page.locator('dialog [data-player-root] video')
  await expect(movie).toHaveJSProperty('paused', true)
  const speed = guest.getByRole('combobox', { name: 'Speed' })
  const captions = guest.getByRole('combobox', { name: 'Captions' })
  const quality = guest.getByRole('combobox', { name: 'Quality' })
  await expect(speed).toHaveValue('1.25')
  await expect(speed.locator('option').last()).toHaveAttribute('value', '1.5')
  await speed.selectOption('1.5')
  await expect(movie).toHaveJSProperty('playbackRate', 1.5)
  await expect(speed).toHaveValue('1.5')
  await expect(quality).toHaveValue('auto')
  const root = page.locator('html')
  await expect(root).not.toHaveAttribute('data-selected-format')
  await quality.selectOption('72')
  await expect(root).toHaveAttribute('data-selected-format', '278:')
  await expect(quality).toHaveValue('72')
  await expect(captions).toHaveValue('')
  await captions.selectOption({ label: 'English' })
  await expect(captions).not.toHaveValue('')
  expect(await captions.inputValue()).not.toBe('.en')
  await expect(page.locator('dialog [data-caption-cue]')).toHaveText('A train arrives')
  await expect(movie).toHaveJSProperty('paused', true)
  await back.click()
  await expect(frame).toHaveCount(0)
  expect(await player.evaluate((v, original) => v === original, before!)).toBe(true)
  await expect(player).toHaveJSProperty('paused', true)
  await expect(player).toHaveJSProperty('playbackRate', 1.5)
  await expect(page.locator('main [data-caption-cue]')).toHaveText('A train arrives')
  const nativeQuality = page.locator('main [data-player-root]').getByRole('button', { name: 'Quality', exact: true })
  await expect(nativeQuality).toHaveAccessibleDescription('72p')
  expect(await preferences()).toEqual(saved)
  await nativeQuality.press('Enter')
  const auto = page.getByRole('menu', { name: 'Quality', exact: true }).getByRole('menuitem', { name: /^Auto/ })
  await expect(auto).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nativeQuality).toHaveAccessibleDescription(/^Auto/)
  await expect(player).toHaveJSProperty('playbackRate', 1.5)
  await expect(player).toHaveJSProperty('defaultPlaybackRate', 1.5)
  await page.locator('main [data-player-root]').getByRole('button', { name: 'Settings', exact: true }).press('Enter')
  await page.getByRole('menuitem', { name: /Playback speed/ }).press('Enter')
  await page.getByRole('menu', { name: 'Playback speed', exact: true }).getByRole('button', { name: '1.25', exact: true }).press('Enter')
  await expect(player).toHaveJSProperty('playbackRate', 1.25)
  await expect(player).toHaveJSProperty('defaultPlaybackRate', 1.25)
})

test('an interface can switch the picture to HD without changing the tab preference', async ({ page }) => {
  await page.addInitScript(() => {
    if (window !== top) return
    sessionStorage.setItem('yt-client:tab-playback', JSON.stringify({ quality: 144 }))
    localStorage.setItem('yt-client:settings', JSON.stringify({ muted: true, volume: 0.4 }))
  })
  const { guest, use, grant, frame, back, player, before } = await openFromWatch(page, 'two qualities')
  await expect(player).toHaveJSProperty('videoHeight', 144)
  await use.click()
  await playerOptions(page).check()
  await grant.click()
  await expect(frame).toHaveJSProperty('inert', false)
  const movie = page.locator('dialog [data-player-root] video')
  const quality = guest.getByRole('combobox', { name: 'Quality' })
  await expect(quality).toHaveValue('144')
  await quality.selectOption('720')
  await expect(quality).toHaveValue('720')
  await expect(movie).toHaveJSProperty('paused', true)
  await page.getByRole('button', { name: 'Unmute', exact: true }).click()
  await page.getByRole('button', { name: 'Play in FTube', exact: true }).click()
  await expect(movie).toHaveJSProperty('videoHeight', 720, { timeout: 10_000 })
  const at = await movie.evaluate((v: HTMLVideoElement) => v.currentTime)
  await back.click()
  await expect(frame).toHaveCount(0)
  expect(await player.evaluate((v, original) => v === original, before!)).toBe(true)
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(at + 0.3)
  await expect(player).toHaveJSProperty('videoHeight', 720)
  await expect(player).toHaveJSProperty('muted', false)
  expect(await player.evaluate((v: HTMLVideoElement) => v.volume)).toBeGreaterThan(0)
  expect(await page.evaluate(() => sessionStorage.getItem('yt-client:tab-playback'))).toBe(JSON.stringify({ quality: 144 }))
})

test('sound-only playback hides Picture in picture even on a supporting browser', async ({ page }) => {
  // The generated stream only has a video track.
  await installMockPlayback(page)
  await page.addInitScript(() => {
    if (window !== top) return
    sessionStorage.setItem('yt-client:tab-playback', JSON.stringify({ quality: 'sound' }))
    Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true })
    HTMLVideoElement.prototype.requestPictureInPicture = async () => { throw new Error('No picture') }
  })
  const { use, grant, guest } = await openFromWatch(page)
  await expect(page.locator('main [data-player-root] [aria-label="Quality"]')).toHaveAccessibleDescription('Sound only')
  await use.click()
  await playerOptions(page).check()
  await grant.click()
  await expect(page.locator('dialog [data-player-root] video')).toBeAttached()
  await expect(guest.getByRole('combobox', { name: 'Speed' })).toBeVisible()
  await expect(guest.getByRole('combobox', { name: 'Quality' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Picture in picture' })).toHaveCount(0)
})

test('the approved interface uses the one Watch player and returns it paused at the selected time', async ({ page }) => {
  const { frame, guest, back, before, player, more, open, use, grant } = await openFromWatch(page)
  await guest.locator('#seek').click()
  expect(await before!.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeLessThan(10)
  await use.click()
  await expect(frame).toHaveJSProperty('inert', true)
  await expect(grant).toBeEnabled()
  await grant.dispatchEvent('click')
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'preview')
  await page.getByRole('button', { name: 'Not now' }).click()
  await expect(frame).toHaveCount(0)
  await expect(more).toBeFocused()
  const queue = (initialize = false) => page.evaluate(async setup => {
    const { replaceQueue, getQueue } = await import('/src/player/queue.ts' as string) as typeof import('../../src/player/queue')
    if (setup) {
      const { updateSettings } = await import('/src/settings.ts' as string) as typeof import('../../src/settings')
      updateSettings({ logoClosesMiniplayer: true })
      const items = [{ id: 'xVa3FD9c938', title: 'First' }, { id: 'dockvid0001', title: 'Second' }]
      replaceQueue({ items, resumeIndex: 0 }, 'xVa3FD9c938')
    }
    return getQueue()
  }, initialize)
  const queued = await queue(true)
  await open()
  await use.click()
  await grant.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'player')
  await expect(page.locator('header[role=banner], #app > div > header, .comments-slot')).toHaveCount(0)
  const playing = page.locator('dialog [data-player-root] video')
  await expect(playing).toHaveCount(1)
  expect(await playing.evaluate((v, original) => v === original, before!)).toBe(true)
  await expect(page.locator('dialog [data-control-id="play"]')).toHaveCount(0)
  await guest.getByRole('button', { name: 'Notes', exact: true }).click()
  await expect(guest.getByRole('button', { name: 'Close notes' })).toBeVisible()
  await guest.locator('#seek').click()
  await expect(guest.locator('output')).toHaveText('64 / 180')
  await expect(playing).toHaveJSProperty('paused', true)
  await guest.locator('#toggle').click()
  await expect.poll(() => playing.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(65)
  await guest.locator('#toggle').click()
  await expect(playing).toHaveJSProperty('paused', true)
  const pausedAt = await playing.evaluate((v: HTMLVideoElement) => v.currentTime)
  await back.focus()
  await page.keyboard.press('Enter')
  await expect(frame).toHaveCount(0)
  await expect(more).toBeFocused()
  await expect(player).toHaveCount(1)
  expect(await player.evaluate((v, original) => v === original, before!)).toBe(true)
  await expect(player).toHaveJSProperty('paused', true)
  expect(await player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(pausedAt, 1)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938')
  expect(await queue()).toEqual(queued)
})

test('Return restores Watch while the interface still owes a playback reply', async ({ page }) => {
  const { use, grant, frame, guest, back, player, before, more } = await openFromWatch(page)
  await use.click()
  await grant.click()
  await expect(frame).toHaveJSProperty('inert', false)
  const body = page.locator('body')
  await body.evaluate(el => { el.dataset.holdEventAt = '64' })
  const seek = guest.locator('#seek')
  await seek.press('Enter')
  await expect(seek).toBeFocused()
  await expect(body).toHaveAttribute('data-held-event', 'pending')
  await expect(guest.locator('output')).toHaveText('64 / 180')
  // Include the click handler itself. The five-second watchdog can remove the frame too.
  await back.evaluate(button => {
    button.addEventListener('pointerdown', event => {
      if (!event.isTrusted || document.body.dataset.heldEvent !== 'pending') return
      const start = performance.now()
      const restored = () => {
        if (!document.activeElement?.matches('header button[aria-label="More"]')) return
        document.removeEventListener('focusin', restored)
        document.body.dataset.returnMs = String(performance.now() - start)
      }
      document.addEventListener('focusin', restored)
    }, { once: true })
  })
  await back.click({ timeout: 2_000 })
  await expect(frame).toHaveCount(0, { timeout: 1_000 })
  await expect(body).toHaveAttribute('data-held-event', 'aborted')
  await expect(more).toBeFocused()
  // Sample once. Waiting for a failure toast to disappear would accept a timeout.
  expect(await page.getByText('Interface unavailable. Try again.').count()).toBe(0)
  expect(Number(await body.getAttribute('data-return-ms') ?? NaN)).toBeLessThan(1_000)
  expect(await player.evaluate((v, original) => v === original, before!)).toBe(true)
  await expect(player).toHaveJSProperty('paused', true)
  expect(await player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(64, 1)
  await page.locator('main [data-player-root] [data-control-id="play"]').click()
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(64.5)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
})

test('reloading an active Watch starts built-in FTube without requesting the interface again', async ({ page }) => {
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().startsWith('https://gfixture.sdbx.app/')) requests.push(request.method())
  })
  const { use, grant, frame, guest, back, more, player } = await openFromWatch(page)
  await use.click()
  await playerOptions(page).check()
  await grant.click()
  await expect(frame).toHaveJSProperty('inert', false)
  await guest.getByRole('combobox', { name: 'Speed' }).selectOption('1.5')
  await expect(page.locator('dialog [data-player-root] video')).toHaveJSProperty('playbackRate', 1.5)
  expect(requests.length).toBeGreaterThan(0)
  requests.length = 0
  await page.reload()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938')
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1', { timeout: 30_000 })
  await expect.poll(() => player.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0.5)
  await expect(player).toHaveJSProperty('playbackRate', 1)
  await expect(frame).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await more.click()
  await page.getByRole('menuitem', { name: /^Appearance:/ }).click()
  await expect(page.getByRole('menuitem', { name: 'Custom appearance' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Preview interface' })).toHaveCount(0)
  expect(requests).toEqual([])
})

test('keyboard focus stays in the interface after approval and host Undo stays in FTube', async ({ page }) => {
  const { use, grant, back, more } = await openFromWatch(page)
  await use.click()
  await grant.click()
  await expect(page.locator('dialog [data-player-root] video')).toBeVisible()
  await expect(back).toBeFocused()
  await back.evaluate(button => button.blur())
  await page.evaluate(async () => {
    const { pushUndo } = await import('/src/undo.ts' as string) as typeof import('../../src/undo')
    pushUndo({ label: 'Test', undo: () => { document.documentElement.dataset.undone = 'yes' } })
  })
  await page.keyboard.press('Control+z')
  await expect(page.locator('html')).not.toHaveAttribute('data-undone', 'yes')
  await back.focus()
  await page.keyboard.press('Space')
  await expect(more).toBeFocused()
  await page.keyboard.press('Control+z')
  await expect(page.locator('html')).toHaveAttribute('data-undone', 'yes')
})

test('the host owns the scrolling surface, fullscreen and a usable way out during playback', async ({ page, browserName }) => {
  const { use, grant, guest, back, player, more } = await openFromWatch(page)
  await use.click()
  await grant.click()
  const movie = page.locator('dialog [data-player-root] video')
  const hole = guest.locator('.screen')
  await expect(movie).toBeVisible()
  const drift = async () => {
    const [a, b] = await Promise.all([movie.boundingBox(), hole.boundingBox()])
    return a && b ? Math.max(Math.abs(a.y - b.y), Math.abs(a.x - b.x), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) : Infinity
  }
  await expect.poll(drift).toBeLessThanOrEqual(2)
  await page.mouse.move(300, 300)
  await page.mouse.wheel(0, 120)
  await expect.poll(() => page.locator('dialog .scroll').evaluate(node => node.scrollTop)).toBeGreaterThan(0)
  await expect.poll(drift).toBeLessThanOrEqual(2)
  await page.setViewportSize({ width: 390, height: 720 })
  await expect.poll(drift).toBeLessThanOrEqual(2)
  await movie.evaluate((video: HTMLVideoElement) => {
    video.volume = 0
    video.muted = true
  })
  await page.getByRole('button', { name: 'Unmute', exact: true }).click()
  await expect(movie).toHaveJSProperty('muted', false)
  expect(await movie.evaluate((video: HTMLVideoElement) => video.volume)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Play in FTube' }).click()
  await expect(movie).toHaveJSProperty('paused', false)
  if (browserName === 'chromium') {
    const rotated = await page.evaluate(() => {
      const targets: string[] = []
      const video = document.querySelector('dialog video')!
      const root = video.closest<HTMLElement>('[data-player-root]')!
      root.requestFullscreen = async () => { targets.push('player') }
      Object.defineProperty(screen, 'width', { value: 390, configurable: true })
      Object.defineProperty(screen.orientation, 'type', { value: 'landscape-primary', configurable: true })
      screen.orientation.dispatchEvent(new Event('change'))
      Reflect.deleteProperty(screen, 'width')
      Reflect.deleteProperty(screen.orientation, 'type')
      Reflect.deleteProperty(root, 'requestFullscreen')
      return targets
    })
    expect(rotated).toEqual([])
    // If the browser refuses to fullscreen the whole interface, a bare video would lose the exit.
    await page.evaluate(() => {
      const stage = document.querySelector<HTMLElement>('dialog .window')!
      const video = stage.querySelector('video')!
      stage.requestFullscreen = async () => {
        stage.dataset.tried = 'yes'
        throw new Error('Fullscreen declined')
      }
      video.requestFullscreen = async () => { stage.dataset.videoOnly = 'yes' }
    })
    const stage = page.locator('dialog .window')
    await page.getByRole('button', { name: 'Full screen', exact: true }).click()
    await expect(stage).toHaveAttribute('data-tried', 'yes')
    await expect(stage).not.toHaveAttribute('data-video-only', 'yes')
    await stage.evaluate(node => {
      Reflect.deleteProperty(node, 'requestFullscreen')
      Reflect.deleteProperty(node.querySelector('video')!, 'requestFullscreen')
    })
    await page.getByRole('button', { name: 'Full screen', exact: true }).click()
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.contains(document.querySelector('dialog .return')))).toBe(true)
  }
  await back.click()
  await expect(more).toBeFocused()
  await expect(player).toHaveJSProperty('paused', false)
  await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
})

test('returning from a hidden tab resyncs even a paused player', async ({ page }) => {
  const { use, grant, guest } = await openFromWatch(page)
  await use.click()
  await grant.click()
  const video = page.locator('dialog [data-player-root] video')
  await expect(video).toHaveJSProperty('paused', true)
  const visibility = (hidden: boolean) => page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { configurable: true, value })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await visibility(true)
  await page.setViewportSize({ width: 390, height: 720 })
  const screen = guest.locator('.screen')
  await expect.poll(() => screen.evaluate(element => element.clientWidth)).toBeLessThan(390)
  await guest.locator('#toggle').click()
  await expect(guest.locator('#toggle')).toHaveAttribute('data-result', 'denied')
  await video.evaluate((el: HTMLVideoElement) => { el.currentTime = 41 })
  await expect(video).toHaveJSProperty('seeking', false)
  await expect(guest.locator('output')).not.toHaveText('41 / 180')
  await visibility(false)
  await expect(guest.locator('output')).toHaveText('41 / 180')
  await expect.poll(() => video.evaluate(element => element.clientWidth)).toBe(await screen.evaluate(element => element.clientWidth))
  await video.evaluate((el: HTMLVideoElement) => el.dispatchEvent(new Event('ended')))
  await expect(page.locator('iframe[title="Interface package"]')).toHaveCount(0)
})

test('an approved frame loses control on a change of account or route', async ({ page }) => {
  const { frame, use, grant, more, open, player } = await openFromWatch(page)
  const approve = async () => {
    await use.click()
    await grant.click()
    await expect(page.locator('dialog [data-player-root] video')).toBeVisible()
  }
  await approve()
  await page.evaluate(() => {
    localStorage.setItem('yt-client:authuser', '2')
    dispatchEvent(new StorageEvent('storage', { key: 'yt-client:authuser', newValue: '2' }))
  })
  await expect(frame).toHaveCount(0)
  await expect(more).toBeFocused()
  await expect(player).toHaveJSProperty('paused', true)
  await open()
  await approve()
  await page.evaluate(async () => {
    const account = await import('/src/engine/signed-in.ts' as string) as typeof import('../../src/engine/signed-in')
    account.noteAccount(!account.usesAccount())
  })
  await expect(frame).toHaveCount(0)
  await open()
  await approve()
  await page.evaluate(() => dispatchEvent(new Event('interface-account-switch')))
  await expect(frame).toHaveCount(0)
  await expect(more).toBeFocused()
  await open()
  await approve()
  await page.goBack()
  await expect(frame).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add interface' })).toBeVisible()
})

test('a lost connection, revoked install and canceled boot all return to Appearance', async ({ page }) => {
  const { preview, frame, guest, back } = await enter(page)
  await preview.click()
  await expect(guest.locator('output')).toHaveText('64 / 360', { timeout: 15_000 })
  await page.evaluate(() => dispatchEvent(new Event('interface-lost')))
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeFocused()
  await page.evaluate(() => document.body.setAttribute('data-retired', ''))
  await preview.click()
  await expect(page.getByText('Interface unavailable. Try again.').first()).toBeVisible()
  await expect(frame).toHaveCount(0)
  await page.evaluate(() => document.body.removeAttribute('data-retired'))
  const release = Promise.withResolvers<void>()
  await page.route('https://gfixture.sdbx.app/index.js', async route => {
    await release.promise
    await route.fallback()
  })
  try {
    const loading = page.waitForRequest('https://gfixture.sdbx.app/index.js')
    await preview.click()
    await loading
    await back.click({ timeout: 2_000 })
    await expect(frame).toHaveCount(0)
    await expect(preview).toBeFocused()
  } finally {
    release.resolve()
  }
  await preview.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'preview')
  await back.click()
})

const publicResults = (page: Page) => page.route('**/src/interfaces/public-source.ts*', route => route.fulfill({
  contentType: 'text/javascript',
  body: 'export { createPublicSource } from "/tests/browser/fixtures/interface-public-source.ts"',
}))

test('the packed SDK example searches after approval and asks FTube to open a result', async ({ page }, info) => {
  test.setTimeout(150_000)
  const build = fileURLToPath(new URL('../../scripts/interface-sdk.mjs', import.meta.url))
  execFileSync(process.execPath, [build, info.outputPath('sdk')], { stdio: 'inherit', timeout: 110_000 })
  const script = readFileSync(info.outputPath('sdk/example/index.js'), 'utf8')
  await publicResults(page)
  const { preview, guest, frame, back } = await enter(page, { script })
  const root = page.locator('html')
  const input = guest.getByRole('textbox', { name: 'Search videos' })
  await preview.click()
  await expect(guest.getByRole('button', { name: 'A walk in the woods' })).toBeDisabled({ timeout: 15_000 })
  await expect(input).toBeDisabled()
  await expect(root).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Browse videos', exact: true }).click()
  const allow = page.getByRole('button', { name: 'Allow browsing' })
  await expect(allow).toBeEnabled()
  await expect(page.locator('.permission').getByRole('checkbox')).toHaveCount(0)
  await allow.click()
  await expect(input).toBeEnabled()
  expect(await root.getAttribute('data-browse-reads')).toBeNull()

  await input.fill('Maps & trails? #2')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await input.press('Enter')
  const result = guest.getByRole('button', { name: 'Route 13', exact: true })
  await expect(result).toBeVisible()
  const height = await guest.locator('main').evaluate(node => node.clientHeight)
  await expect.poll(() => frame.evaluate(node => node.clientHeight)).toBeGreaterThanOrEqual(height)
  await result.click()
  await expect(root).toHaveAttribute('data-browse-reads', 'search')
  await expect(frame).toHaveJSProperty('inert', true)
  await expect(page.locator('.permission p')).toHaveText('Route 13')
  await page.getByRole('button', { name: 'Not now' }).click()
  await input.fill('pending')
  await guest.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(root).toHaveAttribute('data-browse-reads', 'search,search')
  await back.click()
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeFocused()
  expect(await root.getAttribute('data-home-reads')).toBeNull()
  expect(await root.getAttribute('data-opens')).toBeNull()
})

test('a browse-only interface can wait for a click without a browseReady callback', async ({ page }) => {
  await publicResults(page)
  const { preview, guest, frame, back } = await enter(page, { manual: true })
  await preview.click()
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Browse videos', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Read public comments' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Allow browsing' }).click()
  await expect(frame).toHaveJSProperty('inert', false)
  const input = guest.getByRole('textbox', { name: 'Search videos' })
  await input.fill('Transit')
  expect(await page.locator('html').getAttribute('data-browse-reads')).toBeNull()
  await guest.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(guest.getByRole('link', { name: 'Transit in public search' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'search')
  await back.click()
  await expect(preview).toBeFocused()
})

const startBrowse = async (page: Page, { comments, live, navigation, home }: {
  comments?: boolean, live?: boolean, navigation?: boolean, home?: 'skip' | 'allow' | 'empty' | 'failed' | 'pending'
} = {}) => {
  await page.addInitScript(() => {
    if (window === top) localStorage.setItem('yt-client:settings', JSON.stringify({ hideShorts: true }))
  })
  await publicResults(page)
  const trial = await enter(page, { live })
  const { preview, guest, frame } = trial
  if (home) {
    await page.waitForFunction(() => document.documentElement.dataset.engine === 'ready')
    await page.evaluate(async mode => {
      document.documentElement.dataset.homeMode = mode
      const account = await import('/src/engine/signed-in.ts' as string) as typeof import('../../src/engine/signed-in')
      account.noteAccount(true)
    }, home)
  }
  await preview.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'preview', { timeout: 15_000 })
  await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 20_000 })
  await page.getByRole('button', { name: 'Browse videos', exact: true }).click()
  const consent = page.getByRole('checkbox', { name: 'Read public comments' })
  await expect(consent).not.toBeChecked()
  if (comments) await consent.check()
  const personal = page.getByRole('checkbox', { name: 'Read my Home recommendations' })
  if (home) {
    await expect(personal).toBeVisible()
    await expect(personal).not.toBeChecked()
    if (home !== 'skip') await personal.check()
  } else await expect(personal).toHaveCount(0)
  const history = page.getByRole('checkbox', { name: 'Add pages to browser history' })
  await expect(history).not.toBeChecked()
  if (navigation) await history.check()
  const allow = page.getByRole('button', { name: 'Allow browsing' })
  await expect(allow).toBeEnabled()
  await allow.dispatchEvent('click')
  await expect(frame).toHaveJSProperty('inert', true)
  expect(await page.locator('html').getAttribute('data-browse-reads')).toBeNull()
  expect(await page.locator('html').getAttribute('data-home-reads')).toBeNull()
  await allow.click()
  if (home === 'pending') {
    await expect(page.locator('html')).toHaveAttribute('data-home-reads', '1')
    return trial
  }
  await expect(guest.getByRole('link', { name: home === 'allow' ? 'Picked for you' : 'Public discovery' })).toBeVisible()
  await expect(page).toHaveURL(navigation ? home === 'allow' ? '/' : '/hashtag/technology' : '/settings?section=appearance')
  await expect(page.locator('[data-settings-page], header button[aria-label="More"]')).toHaveCount(0)
  return trial
}

test('signed-in browsing stays public unless Home is explicitly approved', async ({ page }) => {
  const { guest, back } = await startBrowse(page, { home: 'skip' })
  await expect(guest.getByRole('button', { name: 'Home', exact: true })).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore')
  expect(await page.locator('html').getAttribute('data-home-reads')).toBeNull()
  await back.click()
})

test('approved Home pages keep only visible cards and restore without refetching', async ({ page }) => {
  const { guest, back } = await startBrowse(page, { home: 'allow', navigation: true, comments: true })
  await expect(guest.getByText('Members video')).toHaveCount(0)
  await expect(guest.getByText('Hidden clip')).toHaveCount(0)
  await guest.getByRole('button', { name: 'More results' }).click()
  const more = guest.getByRole('link', { name: 'Next pick' })
  await expect(more).toBeVisible()
  const first = guest.getByRole('link', { name: 'Picked for you' })
  await expect(first).toHaveCount(1)
  await first.click()
  await expect(guest.getByRole('link', { name: '1:04' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'video,comments')
  await page.goBack()
  await expect(more).toBeVisible()
  const input = guest.getByRole('textbox', { name: 'Search videos' })
  await input.fill('Transit')
  await input.press('Enter')
  await expect(guest.getByRole('link', { name: 'Transit in public search' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'video,comments,search')
  await page.goBack()
  await expect(more).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-home-reads', '2')
  await back.click()
  await expect(page).toHaveURL('/')
})

for (const home of ['empty', 'failed'] as const) {
  test(`public Explore remains available when Home ${home === 'empty' ? 'is empty' : 'fails'}`, async ({ page }) => {
    const { guest, back } = await startBrowse(page, { home, navigation: true })
    await expect(guest.getByRole('button', { name: 'Home', exact: true })).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('data-home-reads', '1')
    await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore')
    await back.click()
  })
}

test('a change of channel while a Home read is pending closes the interface', async ({ page }) => {
  const { frame, preview } = await startBrowse(page, { home: 'pending', navigation: true })
  await page.evaluate(async () => {
    const account = await import('/src/engine/signed-in.ts' as string) as typeof import('../../src/engine/signed-in')
    account.storeChannel('42')
    account.noteAccount(true)
    window.dispatchEvent(new Event('finish-home'))
  })
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeVisible()
  await expect(page).toHaveURL('/settings?section=appearance')
  expect(await page.locator('html').getAttribute('data-browse-reads')).toBeNull()
})

test('Return discards the Home grant and pending reply before reopening the same interface', async ({ page }) => {
  const { frame, back, preview, guest } = await startBrowse(page, { home: 'pending' })
  await back.click()
  await expect(frame).toHaveCount(0)
  await preview.click()
  await expect(guest.locator('main')).toHaveAttribute('data-mode', 'preview')
  await page.evaluate(() => window.dispatchEvent(new Event('finish-home')))
  await page.getByRole('button', { name: 'Browse videos', exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Read my Home recommendations' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Allow browsing' }).click()
  await expect(guest.getByRole('link', { name: 'Public discovery' })).toBeVisible()
  await expect(guest.getByText('Picked for you')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-home-reads', '1')
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore')
  await back.click()
})

test('public browsing filters results, pages through Search and opens only a confirmed timestamp in FTube', async ({ page }) => {
  const { guest, frame } = await startBrowse(page, { comments: true })
  const before = await page.evaluate(() => window.history.length)
  const search = guest.getByRole('searchbox').or(guest.getByRole('textbox', { name: 'Search videos' }))
  await search.fill('Architecture')
  await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await search.press('Enter')
  await expect(guest.getByRole('link', { name: 'Architecture in public search' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,search')
  await expect(guest.getByText('Hidden clip')).toHaveCount(0)
  await guest.getByRole('button', { name: 'More results' }).click()
  await expect(guest.getByRole('link', { name: 'Second result' })).toBeVisible()
  await guest.getByRole('link', { name: 'Sample creator' }).first().click()
  await guest.getByRole('link', { name: 'From the channel' }).click()
  await expect(guest.getByText('A public description')).toBeVisible()
  const time = guest.getByRole('link', { name: '1:04' })
  await expect(time).toHaveAttribute('href', 'https://ftube.fkn.app/watch?v=xVa3FD9c938&t=64')
  await guest.getByRole('button', { name: 'More results' }).click()
  await expect(guest.getByRole('link', { name: '0:00' })).toHaveAttribute('href', 'https://ftube.fkn.app/watch?v=xVa3FD9c938&t=0')
  expect(await page.evaluate(() => window.history.length)).toBe(before)
  await time.click()
  await expect(frame).toHaveJSProperty('inert', true)
  await expect(page.getByText('Watch in FTube?', { exact: true })).toBeVisible()
  const open = page.getByRole('button', { name: 'Open video' })
  await expect(open).toBeEnabled()
  await open.dispatchEvent('click')
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await open.click()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938&t=64')
  await expect(frame).toHaveCount(0)
  const playing = page.locator('main [data-player-root] video')
  await expect.poll(() => playing.evaluate((video: HTMLVideoElement) => video.currentTime), { timeout: 30_000 }).toBeGreaterThanOrEqual(64)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
  await page.goBack()
  await expect(page.getByRole('button', { name: 'Preview interface' })).toBeVisible()
  await expect(frame).toHaveCount(0)
})

test('zero in a comment is an explicit 0:00 in the Watch confirmation', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page, { comments: true })
  await guest.getByRole('link', { name: 'Public discovery' }).click()
  await guest.getByRole('button', { name: 'More results' }).click()
  await guest.getByRole('link', { name: '0:00' }).click()
  await expect(page.locator('.permission p').first()).toHaveText('Public discovery · 0:00')
  await back.click()
  await expect(frame).toHaveCount(0)
})

test('a modified timestamp opens the issued FTube address only after a trusted host press', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page, { comments: true, navigation: true })
  const first = guest.getByRole('link', { name: 'Public discovery' })
  await expect(first).toHaveAttribute('href', 'https://ftube.fkn.app/watch?v=xVa3FD9c938')
  await first.press('Enter')
  const time = guest.getByRole('link', { name: '1:04' })
  const url = 'https://ftube.fkn.app/watch?v=xVa3FD9c938&t=64'
  await expect(time).toHaveAttribute('href', url)
  const before = await page.evaluate(() => [location.href, history.length, history.state])
  const context = page.context()
  const visits: string[] = []
  await context.route('https://ftube.fkn.app/**', route => {
    visits.push(route.request().url())
    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Destination</title>' })
  })
  // The displayed target belongs to FTube even if the guest changes the anchor.
  await time.evaluate(a => a.setAttribute('href', 'https://different.example/'))
  await time.click({ modifiers: ['Shift'] })
  const open = page.getByRole('button', { name: 'Open in new tab', exact: true })
  await expect(page.getByText(url, { exact: true })).toBeVisible()
  await expect(frame).toHaveJSProperty('inert', true)
  await expect(back).toBeVisible()
  await expect(page.getByRole('button', { name: 'Not now' })).toBeFocused()
  await expect(open).toBeEnabled()
  await open.dispatchEvent('click')
  expect(context.pages()).toHaveLength(1)
  expect(visits).toEqual([])
  const opened = context.waitForEvent('page', { timeout: 10_000 })
  await open.click()
  const tab = await opened
  try {
    await expect(tab).toHaveTitle('Destination')
    await expect(tab).toHaveURL(url)
    expect(await tab.evaluate(() => [window.opener === null, document.referrer])).toEqual([true, ''])
    expect(visits).toEqual([url])
  } finally {
    await tab.close()
  }
  await expect(frame).toHaveJSProperty('inert', false)
  expect(await page.evaluate(() => [location.href, history.length, history.state])).toEqual(before)
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await expect(time).toBeVisible()
  await back.click()
  await expect(frame).toHaveCount(0)
})

test('middle-click asks about the creator in FTube and Escape dismisses only the request', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page)
  const author = guest.getByRole('link', { name: 'Sample creator' })
  const url = 'https://ftube.fkn.app/channel/UC1234567890123456789012'
  await expect(author).toHaveAttribute('href', url)
  await author.click({ button: 'middle' })
  await expect(page.getByText(url, { exact: true })).toBeVisible()
  await expect(frame).toHaveJSProperty('inert', true)
  await page.keyboard.press('Escape')
  await expect(frame).toHaveJSProperty('inert', false)
  await expect(back).toBeFocused()
  expect(page.context().pages()).toHaveLength(1)
  await author.click()
  await expect(guest.getByRole('link', { name: 'From the channel' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,channel')
  await back.click()
})

test('an account change invalidates an outstanding link without opening a tab', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page)
  await guest.getByRole('link', { name: 'Public discovery' }).click()
  await guest.getByRole('button', { name: 'Open in new tab' }).click()
  await expect(page.getByRole('button', { name: 'Open in new tab' })).toBeEnabled()
  await expect(back).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('interface-account-switch')))
  await expect(frame).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open in new tab' })).toHaveCount(0)
  await expect(page).toHaveURL('/settings?section=appearance')
  expect(page.context().pages()).toHaveLength(1)
})

test('Return stays available while a new-tab request waits for the installation check', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page, { navigation: true })
  const search = guest.getByRole('textbox', { name: 'Search videos' })
  await search.fill('Transit')
  await search.press('Enter')
  const card = guest.getByRole('link', { name: 'Transit in public search' })
  await expect(card).toBeVisible()
  await page.evaluate(() => { document.body.dataset.holdCheck = '' })
  await card.click({ modifiers: ['Control'] })
  const open = page.getByRole('button', { name: 'Open in new tab', exact: true })
  await expect(open).toBeVisible()
  await expect(page.locator('body')).not.toHaveAttribute('data-hold-check', '')
  await page.waitForTimeout(450)
  await expect(open).toBeDisabled()
  await back.click()
  await expect(frame).toHaveCount(0)
  await page.evaluate(() => window.dispatchEvent(new Event('release-check')))
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(page).toHaveURL('/results?search_query=Transit')
  expect(page.context().pages()).toHaveLength(1)
})

test('declining comments and playback keeps the viewer in the guest until Return', async ({ page }) => {
  const { guest, frame, back, preview } = await startBrowse(page)
  await guest.getByRole('link', { name: 'Public discovery' }).click()
  await guest.getByRole('button', { name: 'Watch in FTube' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,video')
  await page.getByRole('button', { name: 'Not now' }).click()
  await expect(frame).toHaveJSProperty('inert', false)
  await expect(page).toHaveURL('/settings?section=appearance')
  await guest.getByRole('textbox', { name: 'Search videos' }).fill('pending')
  await guest.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,video,search')
  await back.click()
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeFocused()
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
})

test('interface history restores paged results, scroll and same-address details without refetching', async ({ page }) => {
  const { guest, frame, back } = await startBrowse(page, { navigation: true })
  const text = 'Maps & trails? #2'
  const results = '/results?search_query=Maps+%26+trails%3F+%232'
  const channel = '/channel/UC1234567890123456789012/videos'
  const search = guest.getByRole('textbox', { name: 'Search videos' })
  await guest.locator('html').evaluate(node => { node.dataset.visit = 'original' })
  await search.fill(text)
  await search.press('Enter')
  await expect(page).toHaveURL(results)
  await guest.getByRole('button', { name: 'More results' }).click()
  const second = guest.getByRole('link', { name: 'Second result' })
  await expect(second).toBeVisible()
  const scroll = page.locator('dialog .scroll')
  const height = await guest.locator('main').evaluate((el: HTMLElement) => el.offsetHeight)
  await expect.poll(() => scroll.evaluate(el => el.scrollHeight)).toBe(height)
  const offset = await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  expect(offset).toBeGreaterThan(100)
  await guest.getByRole('link', { name: 'Sample creator' }).last().click()
  await expect(page).toHaveURL(channel)
  const card = guest.getByRole('link', { name: 'From the channel' })
  await card.click()
  const details = guest.getByText('A public description')
  await expect(details).toBeVisible()
  await expect(page).toHaveURL(channel)
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  const state = await page.evaluate(() => JSON.stringify(history.state))
  expect(state).not.toMatch(/Sample creator|Maps|UC1234567890123456789012|xVa3FD9c938|ftube-ui-fixture|A public description/)
  await page.goBack()
  await expect(card).toBeVisible()
  await expect(page).toHaveURL(channel)
  await page.goForward()
  await expect(details).toBeVisible()
  await page.goBack()
  await expect(card).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(results)
  await expect(second).toBeVisible()
  await expect(search).toHaveValue(text)
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(offset, 0)
  // A second Back before the list paints must not replace the saved offset with the channel's.
  await page.goForward()
  await expect(card).toBeVisible()
  await page.evaluate(() => document.body.setAttribute('data-hold-check', ''))
  try {
    await page.goBack()
    await expect(page).toHaveURL(results)
    await expect(page.locator('body')).not.toHaveAttribute('data-hold-check', '')
    await expect(frame).toHaveJSProperty('inert', true)
    await page.goBack()
    await expect(guest.getByRole('link', { name: 'Public discovery' })).toBeVisible()
  } finally {
    await page.evaluate(() => dispatchEvent(new Event('release-check')))
  }
  await page.goForward()
  await expect(second).toBeVisible()
  await expect.poll(() => scroll.evaluate(el => el.scrollTop)).toBeCloseTo(offset, 0)
  await expect(guest.locator('html')).toHaveAttribute('data-visit', 'original')
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,search,search,channel,video')
  expect(await page.locator('html').getAttribute('data-native-query')).toBeNull()
  await back.click()
  await expect(frame).toHaveCount(0)
  await expect(page).toHaveURL(results)
  await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toHaveValue(text)
  await expect(page.locator('html')).toHaveAttribute('data-native-query', text)
})

test('interface history walks back from Watch through the same comments and exits before the first page', async ({ page }) => {
  const { guest, frame } = await startBrowse(page, { navigation: true, comments: true })
  const first = guest.getByRole('link', { name: 'Public discovery' })
  await first.click()
  await guest.getByRole('button', { name: 'More results' }).click()
  const zero = guest.getByRole('link', { name: '0:00' })
  await expect(zero).toBeVisible()
  await guest.getByRole('link', { name: '1:04' }).click()
  await expect(page).toHaveURL('/hashtag/technology')
  await page.getByRole('checkbox', { name: 'Use this interface for playback' }).check()
  await page.getByRole('button', { name: 'Open video' }).click()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938&t=64')
  await expect(guest.locator('#toggle')).toHaveText('Pause', { timeout: 30_000 })
  await zero.click({ modifiers: ['Shift'] })
  await expect(page.getByText('https://ftube.fkn.app/watch?v=xVa3FD9c938&t=0', { exact: true })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('Open this link?', { exact: true })).toHaveCount(0)
  await expect(page).toHaveURL('/hashtag/technology')
  await expect(guest.getByRole('button', { name: 'Watch in FTube' })).toBeVisible()
  await expect(zero).toBeVisible()
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await page.goBack()
  await expect(first).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,video,comments,comments')
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
  await page.goBack()
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(frame).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL('/hashtag/technology')
  await expect(page.getByRole('banner')).toBeVisible()
  await expect(frame).toHaveCount(0)
})

test('interface history never revives a package after an outside route or reload', async ({ page }) => {
  const { guest, frame } = await startBrowse(page, { navigation: true })
  const search = guest.getByRole('textbox', { name: 'Search videos' })
  await search.fill('Architecture')
  await search.press('Enter')
  await expect(page).toHaveURL('/results?search_query=Architecture')
  await page.evaluate(() => history.pushState(history.state, '', '/privacy'))
  await expect(page.getByRole('heading', { name: 'Privacy', exact: true })).toBeVisible()
  await expect(frame).toHaveCount(0)
  const requests: string[] = []
  page.on('request', request => {
    if (request.url().startsWith('https://gfixture.sdbx.app/')) requests.push(request.method())
  })
  await page.goBack()
  await expect(page).toHaveURL('/results?search_query=Architecture')
  await expect(frame).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-native-query', 'Architecture')
  await page.reload()
  await expect(page.getByRole('combobox', { name: 'Search', exact: true })).toHaveValue('Architecture', { timeout: 30_000 })
  await expect(page.locator('html')).toHaveAttribute('data-native-query', 'Architecture')
  await expect(frame).toHaveCount(0)
  expect(requests).toEqual([])
})

test('interface history leaves the public search out of a replacement account', async ({ page }) => {
  const { guest, frame, preview } = await startBrowse(page, { navigation: true })
  const input = guest.getByRole('textbox', { name: 'Search videos' })
  await input.fill('Public request only')
  await input.press('Enter')
  await expect(page).toHaveURL('/results?search_query=Public+request+only')
  await page.evaluate(() => dispatchEvent(new Event('interface-account-switch')))
  await expect(frame).toHaveCount(0)
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(preview).toBeVisible()
  expect(await page.locator('html').getAttribute('data-native-query')).toBeNull()
})

test('interface history stops the approved player on Back when its details have expired', async ({ page }) => {
  const { guest, frame } = await startBrowse(page, { navigation: true })
  await guest.getByRole('link', { name: 'Public discovery' }).click()
  await guest.getByRole('button', { name: 'Watch in FTube' }).click()
  await page.getByRole('checkbox', { name: 'Use this interface for playback' }).check()
  await page.getByRole('button', { name: 'Open video' }).click()
  await expect(guest.locator('#toggle')).toHaveText('Pause', { timeout: 30_000 })
  await expect(frame).toHaveJSProperty('inert', false)
  await page.evaluate(() => dispatchEvent(new Event('load-shelves')))
  await expect(page.locator('body')).toHaveAttribute('data-loaded-shelves', 'done')
  await page.goBack()
  await expect(frame).toHaveCount(0)
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
})

test('interface history offers a fresh read after an interrupted continuation', async ({ page }) => {
  const { guest, frame } = await startBrowse(page, { navigation: true })
  const input = guest.getByRole('textbox', { name: 'Search videos' })
  await input.fill('Transit')
  await input.press('Enter')
  const first = guest.getByRole('link', { name: 'Transit in public search' })
  const more = guest.getByRole('button', { name: 'More results' })
  const second = guest.getByRole('link', { name: 'Second result' })
  await expect(first).toBeVisible()
  await page.evaluate(() => document.body.setAttribute('data-hold-page', ''))
  try {
    await more.click()
    await expect(page.locator('body')).not.toHaveAttribute('data-hold-page', '')
    await page.goBack()
    await expect(guest.getByRole('link', { name: 'Public discovery' })).toBeVisible()
    await page.goForward()
    await expect(first).toBeVisible()
    await expect(frame).toHaveJSProperty('inert', false)
  } finally {
    await page.evaluate(() => dispatchEvent(new Event('release-page')))
  }
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,search,search')
  await expect(second).toHaveCount(0)
  await guest.getByRole('button', { name: 'Reload results' }).click()
  await more.click()
  await expect(second).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,search,search,search,search')
})

// Chrome can send a press to the parent while a resized or newly interactive frame paints.
// Confirm the pointer reached the guest before sending a single click.
const clickInGuest = async (target: Locator, button: 'left' | 'middle' = 'left') => {
  await expect.poll(async () => {
    await target.hover()
    return target.evaluate(element => element.matches(':hover'))
  }).toBe(true)
  await target.click({ button })
}

const requestInterfacePlayback = async (page: Page, timestamp: boolean, live = false) => {
  const trial = await startBrowse(page, { comments: timestamp, live })
  const { guest, frame } = trial
  const query = guest.getByRole('textbox', { name: 'Search videos' })
  await query.fill('Architecture')
  await query.press('Enter')
  await guest.getByRole('link', { name: 'Architecture in public search' }).click()
  await guest.locator('html').evaluate(node => { node.dataset.visit = 'original' })
  if (timestamp) {
    await guest.getByRole('link', { name: '1:04' }).click()
  } else {
    await guest.getByRole('button', { name: 'Watch in FTube' }).click()
  }
  await expect(frame).toHaveJSProperty('inert', true)
  const keep = page.getByRole('checkbox', { name: 'Use this interface for playback' })
  await expect(keep).toBeVisible()
  await expect(keep).not.toBeChecked()
  await keep.check()
  const open = page.getByRole('button', { name: 'Open video' })
  await expect(open).toBeEnabled()
  await open.dispatchEvent('click')
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  return { ...trial, open, query, movie: page.locator('dialog [data-player-root] video') }
}

test('in-place Watch keeps the guest and returns the same paused video after a comment seek to zero', async ({ page }) => {
  // Keep the comment and player together. Headless Chrome can route a click at the bottom
  // of a scrolled cross-origin frame to the parent, even when Playwright sees the link.
  await page.setViewportSize({ width: 900, height: 1100 })
  const { guest, frame, back, open, movie } = await requestInterfacePlayback(page, true)
  await open.click()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938&t=64')
  await expect(movie).toBeVisible({ timeout: 30_000 })
  await expect(guest.locator('html')).toHaveAttribute('data-visit', 'original')
  await expect(guest.getByText('A public description')).toBeVisible()
  await expect.poll(() => movie.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(64)
  const playing = await movie.elementHandle()
  await expect(guest.locator('#toggle')).toHaveText('Pause')
  await expect(frame).toHaveJSProperty('inert', false)
  await clickInGuest(guest.locator('#toggle'))
  await expect(movie).toHaveJSProperty('paused', true)
  await clickInGuest(guest.getByRole('button', { name: 'More results' }))
  const zero = guest.getByRole('link', { name: '0:00' })
  const url = 'https://ftube.fkn.app/watch?v=xVa3FD9c938&t=0'
  await expect(zero).toHaveAttribute('href', url)
  await clickInGuest(zero, 'middle')
  await expect(page.getByText(url, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Open in new tab' })).toBeEnabled()
  expect(await movie.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeGreaterThan(64)
  // A media key can move the paused player while the guest is inert.
  await movie.evaluate((v: HTMLVideoElement) => new Promise<void>(resolve => {
    v.addEventListener('seeked', () => resolve(), { once: true })
    v.currentTime = 32
  }))
  await page.getByRole('button', { name: 'Not now' }).click()
  await expect(movie).toHaveJSProperty('paused', true)
  await expect(guest.locator('output')).toHaveText('32 / 180', { timeout: 2_000 })
  await clickInGuest(zero)
  await expect(guest.locator('output')).toHaveText('0 / 180')
  await expect(movie).toHaveJSProperty('paused', true)
  await expect(movie).toHaveJSProperty('seeking', false)
  await expect(page.getByRole('button', { name: 'Open video' })).toHaveCount(0)
  await back.click()
  await expect(frame).toHaveCount(0)
  const restored = page.locator('main [data-player-root] video')
  await expect(restored).toBeVisible()
  expect(await restored.evaluate((node, before) => node === before, playing!)).toBe(true)
  await expect(restored).toHaveJSProperty('paused', true)
  expect(await restored.evaluate((v: HTMLVideoElement) => v.currentTime)).toBeCloseTo(0, 1)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
})

test('in-place Watch returns to the same public details on Back and never renews playback access on Forward', async ({ page }) => {
  const { guest, frame, open, query, movie } = await requestInterfacePlayback(page, false)
  await open.click()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938')
  await expect(movie).toBeVisible({ timeout: 30_000 })
  await expect(guest.locator('#toggle')).toHaveText('Pause', { timeout: 30_000 })
  await page.goBack()
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(guest.locator('html')).toHaveAttribute('data-visit', 'original')
  await expect(query).toHaveValue('Architecture')
  await expect(guest.getByText('A public description')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('data-browse-reads', 'explore,search,video')
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await page.goForward()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938')
  await expect(frame).toHaveCount(0)
  await expect(page.locator('main [data-player-root] video')).toBeVisible({ timeout: 30_000 })
})

test('in-place Watch asks for player options again after withdrawing playback or going Back', async ({ page }) => {
  const { guest, frame, open, movie } = await requestInterfacePlayback(page, false)
  const keep = page.getByRole('checkbox', { name: 'Use this interface for playback' })
  const options = playerOptions(page)
  await expect(options).not.toBeChecked()
  await options.check()
  await keep.uncheck()
  await expect(options).toHaveCount(0)
  await keep.check()
  await expect(options).not.toBeChecked()
  await options.check()
  await open.click()
  const speed = guest.getByRole('combobox', { name: 'Speed' })
  await expect(speed).toBeVisible({ timeout: 30_000 })
  await expect(frame).toHaveJSProperty('inert', false)
  await speed.selectOption('1.5')
  await expect(movie).toHaveJSProperty('playbackRate', 1.5)
  await page.goBack()
  await expect(page.getByRole('dialog', { name: 'Browse videos' })).toBeVisible()
  await expect(frame).toHaveJSProperty('inert', false)
  await clickInGuest(guest.getByRole('button', { name: 'Watch in FTube' }))
  await expect(keep).toBeVisible()
  await expect(keep).not.toBeChecked()
  await expect(options).toHaveCount(0)
  await keep.check()
  await expect(options).not.toBeChecked()
  await open.click()
  await expect(guest.locator('#toggle')).toHaveText('Pause', { timeout: 30_000 })
  await expect(frame).toHaveJSProperty('inert', false)
  await expect(speed).toHaveCount(0)
  await expect(movie).toHaveJSProperty('playbackRate', 1)
})

test('in-place Watch rechecks the installed package before starting playback', async ({ page }) => {
  const { open, frame, preview } = await requestInterfacePlayback(page, false)
  await page.evaluate(() => document.body.setAttribute('data-retired', ''))
  await open.click()
  await expect(frame).toHaveCount(0)
  await expect(preview).toBeFocused()
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  expect(await page.locator('html').getAttribute('data-opens')).toBeNull()
})

test('in-place Watch hands the player to built-in FTube if the selected video turns out to be live', async ({ page }) => {
  const { open, frame } = await requestInterfacePlayback(page, false, true)
  await open.click()
  await expect(page).toHaveURL('/watch?v=xVa3FD9c938')
  await expect(frame).toHaveCount(0, { timeout: 15_000 })
  const movie = page.locator('main [data-player-root] video')
  await expect(movie).toHaveJSProperty('paused', false)
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1')
})

test('in-place Watch keeps the guest painting at startup and cancels a late player on Back', async ({ page }) => {
  const { open, guest, frame, back, query } = await requestInterfacePlayback(page, false)
  await page.evaluate(() => { document.documentElement.dataset.holdOpen = 'yes' })
  await open.click()
  await expect(page.locator('html')).toHaveAttribute('data-opens', '1', { timeout: 30_000 })
  await expect(frame).toHaveJSProperty('inert', true)
  // A hidden frame can stop receiving the very animation frames its display acknowledgement needs.
  await expect(frame).toBeVisible()
  await guest.locator('main').evaluate(node => {
    requestAnimationFrame(() => requestAnimationFrame(() => { node.dataset.painted = 'twice' }))
  })
  await expect(guest.locator('main')).toHaveAttribute('data-painted', 'twice')
  await page.goBack()
  await expect(query).toHaveValue('Architecture')
  await expect(frame).toHaveJSProperty('inert', false)
  await page.evaluate(() => dispatchEvent(new Event('release-open')))
  await guest.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(guest.getByRole('link', { name: 'Architecture in public search' })).toBeVisible()
  await expect(page.locator('[data-player-root] video')).toHaveCount(0)
  await back.click()
  await expect(page).toHaveURL('/settings?section=appearance')
  await expect(frame).toHaveCount(0)
})
