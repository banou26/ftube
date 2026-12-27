import { readFileSync } from 'node:fs'

import type { DownloadFormatsResult, StartDownloadOptions } from '../../src/frame/protocol'

import { PLAYBACK_REFUSED } from '../../src/frame/protocol'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, plainTest as test, test as madeUp } from './test'

// "Me at the zoo" (jNQXAC9IVRw, 19s): small enough to complete real SABR audio + muxed MP4 downloads in seconds.
const SHORT_VOD = 'jNQXAC9IVRw'

const FORMATS: Omit<DownloadFormatsResult, 'videoId'> = {
  durationMs: 6_000,
  isLive: false,
  videoFormats: [{ key: 'video', itag: 136, kind: 'video', container: 'mp4', mimeType: 'video/mp4; codecs="avc1.64000b"', codec: 'H.264', qualityLabel: '90p', height: 90, bitrate: 16_329 }],
  audioFormats: [{ key: 'audio', itag: 140, kind: 'audio', container: 'm4a', mimeType: 'audio/mp4; codecs="mp4a.40.2"', codec: 'AAC', qualityLabel: '48 kbps', bitrate: 48_000 }],
}

test('downloads audio (M4A) and muxed video (MP4) over SABR and manages them via the floating menu and /downloads', async ({ page }) => {
  test.setTimeout(240_000)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(`/watch?v=${SHORT_VOD}`)

  await expect(page.getByRole('button', { name: /^Downloads:/ })).toHaveCount(0)

  const downloadBtn = page.getByRole('button', { name: 'Download', exact: true })
  await expect(downloadBtn).toBeVisible({ timeout: 120_000 })

  await downloadBtn.click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('tab', { name: 'Audio' }).click()
  const audioSelect = dialog.getByLabel('Audio format')
  await expect(audioSelect).toBeVisible({ timeout: 60_000 })
  const m4aValue = await audioSelect.locator('option', { hasText: /M4A/ }).first().getAttribute('value')
  expect(m4aValue).toBeTruthy()
  await audioSelect.selectOption(m4aValue!)

  const audioDownloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download', exact: true }).click()

  const floatingMenu = page.getByRole('dialog', { name: 'Downloads' })
  await expect(floatingMenu).toBeVisible()
  await expect(floatingMenu.getByText(/M4A/)).toBeVisible()

  const audioDownload = await audioDownloadPromise
  expect(audioDownload.suggestedFilename()).toMatch(/\.m4a$/i)
  const audioPath = await audioDownload.path()
  expect(audioPath).toBeTruthy()
  const audioSize = readFileSync(audioPath!).byteLength
  expect(audioSize).toBeGreaterThan(10_000)

  const audioMeta = await page.evaluate(async (bytesBase64) => {
    const raw = Uint8Array.from(atob(bytesBase64), c => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([raw], { type: 'audio/mp4' }))
    try {
      const el = document.createElement('audio')
      el.src = url
      await new Promise<void>((resolve, reject) => {
        el.onloadedmetadata = () => resolve()
        el.onerror = () => reject(new Error('audio failed to load metadata'))
      })
      return { duration: el.duration, readyState: el.readyState }
    } finally {
      URL.revokeObjectURL(url)
    }
  }, readFileSync(audioPath!).toString('base64'))
  expect(audioMeta.duration).toBeGreaterThan(10)
  expect(audioMeta.readyState).toBeGreaterThanOrEqual(1)

  await page.keyboard.press('Escape')
  await expect(floatingMenu).toBeHidden()
  const trayTrigger = page.getByRole('button', { name: /^Downloads:/ })
  await expect(trayTrigger).toBeVisible()

  await page.setViewportSize({ width: 360, height: 860 })
  // which is in More at this width
  await expect(page.locator('header').getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0)
  const trayBox = (await trayTrigger.boundingBox())!
  const moreBox = (await page.locator('header').getByRole('button', { name: 'More', exact: true }).boundingBox())!
  expect(trayBox.x).toBeGreaterThanOrEqual(0)
  expect(trayBox.x + trayBox.width).toBeLessThanOrEqual(moreBox.x + 0.5)
  expect(moreBox.x + moreBox.width).toBeLessThanOrEqual(360)
  await page.setViewportSize({ width: 1280, height: 900 })

  await downloadBtn.click()
  await expect(dialog).toBeVisible()
  const videoSelect = dialog.getByLabel('Video quality')
  await expect(videoSelect).toBeVisible({ timeout: 60_000 })
  const h264Value = await videoSelect.locator('option', { hasText: /H\.264/ }).last().getAttribute('value')
  expect(h264Value).toBeTruthy()
  await videoSelect.selectOption(h264Value!)

  const videoDownloadPromise = page.waitForEvent('download')
  await dialog.getByRole('button', { name: 'Download', exact: true }).click()
  await expect(floatingMenu).toBeVisible()
  const videoDownload = await videoDownloadPromise
  expect(videoDownload.suggestedFilename()).toMatch(/\.mp4$/i)
  const videoPath = await videoDownload.path()
  expect(videoPath).toBeTruthy()
  const videoBytes = readFileSync(videoPath!)
  expect(videoBytes.byteLength).toBeGreaterThan(20_000)

  const boxTypes: string[] = []
  let offset = 0
  while (offset + 8 <= videoBytes.byteLength) {
    const size = videoBytes.readUInt32BE(offset)
    const type = videoBytes.subarray(offset + 4, offset + 8).toString('latin1')
    boxTypes.push(type)
    offset += size > 0 ? size : videoBytes.byteLength - offset
  }
  expect(boxTypes).toEqual(['ftyp', 'moov', 'mdat'])
  expect(videoBytes.subarray(8, 12).toString('latin1')).toBe('isom')

  const videoMeta = await page.evaluate(async (bytesBase64) => {
    const raw = Uint8Array.from(atob(bytesBase64), c => c.charCodeAt(0))
    const url = URL.createObjectURL(new Blob([raw], { type: 'video/mp4' }))
    try {
      const el = document.createElement('video')
      el.muted = true
      el.playsInline = true
      el.src = url
      document.body.appendChild(el)
      await new Promise<void>((resolve, reject) => {
        el.onloadeddata = () => resolve()
        el.onerror = () => reject(new Error('muxed mp4 failed to load video data'))
      })
      await el.play()
      await new Promise(resolve => setTimeout(resolve, 600))
      const decodedAudio = (el as HTMLVideoElement & { webkitAudioDecodedByteCount?: number }).webkitAudioDecodedByteCount ?? 0
      const out = {
        duration: el.duration,
        videoWidth: el.videoWidth,
        videoHeight: el.videoHeight,
        readyState: el.readyState,
        decodedAudio,
      }
      el.remove()
      return out
    } finally {
      URL.revokeObjectURL(url)
    }
  }, videoBytes.toString('base64'))
  expect(videoMeta.duration).toBeGreaterThan(10)
  expect(videoMeta.videoWidth).toBeGreaterThan(0)
  expect(videoMeta.readyState).toBeGreaterThanOrEqual(2)
  expect(videoMeta.decodedAudio).toBeGreaterThan(0)

  await page.keyboard.press('Escape')
  await page.getByRole('link', { name: 'FTube home' }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(trayTrigger).toBeVisible()
  await trayTrigger.click()
  await expect(floatingMenu).toBeVisible()
  await expect(floatingMenu.getByRole('button', { name: 'Save file' }).first()).toBeVisible()
  await floatingMenu.getByRole('button', { name: 'Clear', exact: true }).click()
  await expect(trayTrigger).toHaveCount(0)

  const downloadsLink = page.getByRole('link', { name: 'Downloads', exact: true })
  if (await downloadsLink.count() === 0) {
    await page.getByRole('button', { name: 'Guide', exact: true }).click()
  }
  await downloadsLink.click()
  await expect(page).toHaveURL(/\/downloads$/)
  await expect(page.getByRole('heading', { name: 'Downloads' })).toBeVisible()
  await expect(page.locator('.row')).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'Save file' }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Clear history' }).click()
  await expect(page.getByText(/No downloads yet/)).toBeVisible()
})

madeUp('opens the Download dialog from a video card menu', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await installMockPlayback(page)
  await installEngineHook(page, formats => ({
    call: ({ method, args, next }) => method === 'downloadFormats' ? { ...formats, videoId: args[0] } : next(...args),
  }), FORMATS)
  await page.goto('/results?search_query=test')
  const more = page.locator('article').getByRole('button', { name: /^More actions for / }).first()
  await expect(more).toBeVisible({ timeout: 30_000 })
  await more.click()
  await page.getByRole('menuitem', { name: 'Download' }).click()
  const dialog = page.getByRole('dialog', { name: 'Download' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Video quality')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(dialog).toBeHidden()
})

madeUp('says in words why a video that YouTube refuses has nothing to download', async ({ page }) => {
  await installMockPlayback(page)
  await installEngineHook(page, reply => ({
    call: ({ method, args, next }) => method === 'downloadFormats' ? Promise.reject(new Error(reply)) : next(...args),
  }), PLAYBACK_REFUSED + JSON.stringify({ status: 'LOGIN_REQUIRED', title: 'Private video', signIn: true, final: true }))
  await page.goto('/results?search_query=test')
  await page.locator('article').getByRole('button', { name: /^More actions for / }).first().click()
  await page.getByRole('menuitem', { name: 'Download' }).click()
  await expect(page.getByRole('dialog', { name: 'Download' }).locator('.state')).toHaveText('Could not load formats: Private videoRetry')
})

madeUp('an interrupted save offers another try without showing an engine error', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, formats => {
    let first = true
    return {
      call: ({ method, args, next }) => {
        if (method === 'downloadFormats') {
          if (!first) return { ...formats, videoId: args[0] }
          first = false
          throw new Error('yt-client: downloadFormats timed out after 90s of inactivity')
        }
        if (method === 'startDownload') return { downloadId: 'test', container: 'mp4', mimeType: 'video/mp4' }
        if (method === 'pollDownload') throw new Error('yt-client: requestSegment timed out after 20s of inactivity')
        if (method === 'cancelDownload') return
        return next(...args)
      },
    }
  }, FORMATS)
  await page.goto('/watch?v=dockvid0001')
  await page.getByRole('button', { name: 'Download', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Download', exact: true })
  await expect(dialog.locator('.state > div')).toHaveText('Could not load formats.')
  await dialog.getByRole('button', { name: 'Retry' }).click()
  await dialog.getByRole('button', { name: 'Download', exact: true }).click()
  const tray = page.getByRole('dialog', { name: 'Downloads', exact: true })
  const message = 'Download interrupted. Try again.'
  await expect(tray.locator('.error-text')).toHaveText(message)
  await expect(page.locator('.toast')).toContainText(message)
  await tray.getByRole('button', { name: 'Download again' }).click()
  await expect(dialog.getByLabel('Video quality')).toBeVisible()
  await page.goto('/downloads')
  await expect(page.locator('main .error-text')).toHaveText(message)
  await expect(page.locator('main')).not.toContainText('yt-client:')
})

madeUp('crops video and audio downloads at the selected timestamps', async ({ page }) => {
  // Give the worker the complete six-second tracks. Only the app can trim them to the requested ranges.
  const sample = (name: string) => readFileSync(`tests/unit/fixtures/sample-av-fmp4-${name}`).toString('base64')
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, ({ formats, video, audio }) => {
    const bytes = (base64: string) => Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer
    return {
      call: ({ method, args, next }) => {
        if (method === 'downloadFormats') return { ...formats, videoId: args[0] }
        if (method === 'startDownload') {
          const request = args[0] as StartDownloadOptions
          const movie = request.mode === 'video'
          Object.assign(window, { lastDownload: request })
          return { downloadId: request.mode, container: movie ? 'mp4' : 'm4a', mimeType: movie ? 'video/mp4' : 'audio/mp4' }
        }
        if (method === 'pollDownload') {
          const videoChunks = args[0] === 'video' ? [bytes(video)] : []
          const sound = bytes(audio)
          const loadedBytes = sound.byteLength + (videoChunks[0]?.byteLength ?? 0)
          return { videoChunks, audioChunks: [sound], loadedBytes, done: true }
        }
        return next(...args)
      },
    }
  }, { formats: FORMATS, video: sample('video.mp4'), audio: sample('audio.m4a') })

  await page.goto('/watch?v=dockvid0001')
  const dialog = page.getByRole('dialog', { name: 'Download', exact: true })
  const tray = page.getByRole('dialog', { name: 'Downloads', exact: true })
  for (const [format, start, end, duration] of [['mp4', '02', '05', 3], ['m4a', '01', '03', 2]] as const) {
    await page.getByRole('button', { name: 'Download', exact: true }).click()
    const movie = format === 'mp4'
    if (!movie) await dialog.getByRole('tab', { name: 'Audio' }).click()
    const select = dialog.getByLabel(movie ? 'Video quality' : 'Audio format')
    const choice = select.locator('option', { hasText: movie ? /H\.264/ : /M4A/ })
    await expect(choice).toHaveCount(1)
    await select.selectOption({ label: await choice.innerText() })
    const summary = dialog.locator('.dl-summary')
    await expect(summary).toContainText('0:06')
    for (const [name, time] of [['Start timestamp', start], ['End timestamp', end]] as const) {
      const input = dialog.getByLabel(name)
      await input.fill('0:' + time)
      await input.blur()
    }
    const range = `0:${start} - 0:${end}`
    await expect(summary).toContainText(range)
    await expect(summary.locator('strong')).toContainText('0:0' + duration)
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 20_000 }),
      dialog.getByRole('button', { name: 'Download', exact: true }).click(),
    ])
    await expect(tray.getByText(range, { exact: true })).toBeVisible()
    const request = await page.evaluate(() => (window as unknown as { lastDownload: StartDownloadOptions }).lastDownload)
    expect(request).toMatchObject({
      videoId: 'dockvid0001', mode: movie ? 'video' : 'audio', audioKey: 'audio',
      startMs: Number(start) * 1000, endMs: Number(end) * 1000,
    })
    expect(request.videoKey).toBe(movie ? 'video' : undefined)
    expect(file.suggestedFilename()).toContain(`(0m${start}s-0m${end}s).${format}`)
    const bytes = readFileSync((await file.path())!)
    expect(bytes.length).toBeGreaterThan(10_000)
    const meta = await page.evaluate(async ({ movie, data }) => {
      const raw = Uint8Array.from(atob(data), c => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([raw], { type: movie ? 'video/mp4' : 'audio/mp4' }))
      const el = document.createElement(movie ? 'video' : 'audio')
      el.muted = true
      if (el instanceof HTMLVideoElement) el.playsInline = true
      document.body.appendChild(el)
      try {
        el.src = url
        await el.play()
        for (let i = 0; i < 50 && el.currentTime < 0.1; i++) await new Promise(resolve => setTimeout(resolve, 50))
        return { duration: el.duration, width: el instanceof HTMLVideoElement ? el.videoWidth : 0, ready: el.readyState, time: el.currentTime }
      } finally {
        el.remove()
        URL.revokeObjectURL(url)
      }
    }, { movie, data: bytes.toString('base64') })
    expect(meta.time).toBeGreaterThan(0)
    expect(meta.ready).toBeGreaterThanOrEqual(2)
    expect(meta.width).toBe(movie ? 160 : 0)
    expect(meta.duration).toBeCloseTo(duration, 1)
    await page.keyboard.press('Escape')
    await expect(tray).toBeHidden()
  }
})
