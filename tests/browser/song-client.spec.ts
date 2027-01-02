import type { SongPackages } from './fixtures/song-packages'

import { fileURLToPath } from 'node:url'
import { installKeptPlayback } from './kept-playback'
import { useFramePlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('Identify song cancels a pending install and reuses the hosted plugin in full screen', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium captures both the picture and the generated audio track.')
  // Bundle the published client with only its package transport replaced. FTube loads it on the first press.
  const { build } = await import('vite-plus')
  const bundle = await build({
    configFile: false, envFile: false, publicDir: false, logLevel: 'error',
    resolve: { alias: { '@fkn/lib/packages': fileURLToPath(new URL('./fixtures/song-packages.ts', import.meta.url)) } },
    build: {
      write: false, target: 'esnext', modulePreload: false,
      lib: { entry: fileURLToPath(import.meta.resolve('@banou/magni')), formats: ['es'], fileName: 'client' },
      rolldownOptions: { output: { codeSplitting: false } },
    },
  })
  const output = Array.isArray(bundle) ? bundle[0]?.output : undefined
  if (output?.length !== 1 || output[0]?.type !== 'chunk') throw Error('Missing Magni client')
  const body = output[0].code
  await page.route(/\/(?:@banou_magni|@banou\/magni\/client\/npm)\.js(?:\?|$)/, route =>
    route.fulfill({ contentType: 'text/javascript', body }))
  await hideFknNotice(page)
  await useFramePlayback(page)
  await installKeptPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('[data-player-root] video')
  const note = page.getByRole('button', { name: 'Identify song', exact: true })
  const panel = page.getByRole('dialog', { name: 'Identify song' })
  const packages = () => page.evaluate(() => (window as unknown as { songPackages?: SongPackages }).songPackages)
  const fullscreen = () => video.evaluate(v => Boolean(document.fullscreenElement?.contains(v)))
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.currentTime), { timeout: 30_000 }).toBeGreaterThan(0)
  await page.keyboard.press('f')
  await expect.poll(fullscreen).toBe(true)
  const captures = await video.evaluateHandle(element => {
    const player = element as HTMLVideoElement & { captureStream: () => MediaStream }
    const tracks: MediaStreamTrack[] = []
    const streams: { stream: MediaStream, added: MediaStreamTrack[] }[] = []
    const capture = player.captureStream.bind(player)
    player.captureStream = () => {
      const stream = capture()
      tracks.push(...stream.getTracks())
      const added: MediaStreamTrack[] = []
      stream.addEventListener('addtrack', ({ track }) => {
        if (!tracks.includes(track) && track.readyState === 'live') added.push(track)
      })
      streams.push({ stream, added })
      return stream
    }
    return { tracks, streams, capture }
  })
  const released = () => captures.evaluate(({ tracks }) => tracks.map(track => track.readyState))
  expect(await packages()).toBeUndefined()
  await video.hover()
  await note.click()
  const uri = 'https:magni.fkn.app'
  const install = { uri, noConfirm: true, fullscreen: true }
  await expect.poll(async () => (await packages())?.installs, { timeout: 12_000 }).toEqual([install])
  await expect(panel.getByRole('status')).toHaveText('Listening...')
  await note.click()
  await expect.poll(packages).toMatchObject({ cancelled: 1, installed: false, clips: [] })
  await expect.poll(released).toEqual(['ended', 'ended'])
  await expect(panel).toHaveCount(0)

  await video.hover()
  await note.click()
  await expect(panel).toContainText('Tone 1', { timeout: 20_000 })
  expect(await fullscreen()).toBe(true)
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false)
  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = 0 })
  await panel.getByRole('button', { name: 'Listen again' }).click()
  await expect(panel).toContainText('Tone 2', { timeout: 20_000 })
  expect(await fullscreen()).toBe(true)
  const state = (await packages())!
  expect(state.installs).toEqual([install, install])
  expect(state.connections).toEqual(Array(4).fill({ uri, protocol: 'magni@1' }))
  expect(state.clips).toHaveLength(2)
  for (const clip of state.clips) {
    expect(clip).toMatchObject({ provider: 'shazam', audible: true })
    expect(clip.source).toBeUndefined()
    expect(clip.length).toBeGreaterThanOrEqual(3 * 16_000)
    expect(clip.length).toBeLessThanOrEqual(8 * 16_000)
  }
  await expect.poll(released).toEqual(Array(6).fill('ended'))

  await video.evaluate((v: HTMLVideoElement) => { v.currentTime = v.duration - 0.25 })
  await expect.poll(() => video.evaluate((v: HTMLVideoElement) => v.ended)).toBe(true)
  await video.evaluate((v: HTMLVideoElement) => v.play())
  await captures.evaluate(({ streams, capture }) => {
    for (const { stream, added } of streams) {
      // Chromium 149 does not yet add new tracks on replay. Deliver the same event with live player tracks there.
      if (added.length) continue
      for (const track of capture().getTracks()) {
        stream.addTrack(track)
        stream.dispatchEvent(new MediaStreamTrackEvent('addtrack', { track }))
      }
    }
  })
  await expect.poll(() => captures.evaluate(({ streams }) => streams.map(({ added }) =>
    added.length > 0 && added.every(track => track.readyState === 'ended'),
  ))).toEqual([true, true, true])
  expect(await fullscreen()).toBe(true)
})
