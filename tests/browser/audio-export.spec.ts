import { readFileSync } from 'node:fs'

import { FILES } from './fixtures/kept-files'
import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('Audio downloads convert the selected clip to decodable MP3 and WAV and remember the format', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await installEngineHook(page, audio => ({
    call: ({ method, args, next }) => {
      if (method === 'downloadFormats') return {
        videoId: args[0], isLive: false, durationMs: 16_000, videoFormats: [],
        audioFormats: ['en', 'es'].map(id => ({
          key: `249:${id}`, itag: 249, kind: 'audio', codec: 'Opus', qualityLabel: '18 kbps',
          container: 'webm', mimeType: 'audio/webm; codecs="opus"', bitrate: 18_000,
          audioTrackId: id, language: id, isOriginal: id === 'en',
        })),
      }
      if (method === 'startDownload') {
        const request = args[0] as { audioKey: string, startMs: number, endMs: number }
        if (request.audioKey !== '249:es' || request.startMs !== 3_500 || request.endMs !== 12_000) throw new Error('Wrong stream or trim')
        return { downloadId: 'audio-test', container: 'webm', mimeType: 'audio/webm' }
      }
      if (method === 'pollDownload') {
        const bytes = Uint8Array.from(atob(audio), c => c.charCodeAt(0))
        return { videoChunks: [], audioChunks: [bytes.slice(0, 128).buffer, bytes.slice(128).buffer], loadedBytes: bytes.length, done: true }
      }
      return next(...args)
    },
  }), FILES.audio)

  await page.goto('/results?search_query=test', { waitUntil: 'domcontentloaded' })
  const dialog = page.getByRole('dialog', { name: 'Download', exact: true })
  const select = dialog.getByLabel('Audio format')
  const open = async () => {
    await page.locator('article').getByRole('button', { name: /^More actions for / }).first().click()
    await page.getByRole('menuitem', { name: 'Download', exact: true }).click()
    await expect(select).toBeVisible()
  }
  for (const format of ['MP3', 'WAV']) {
    await open()
    await expect(select.locator('option:checked')).toContainText(format === 'WAV' ? 'MP3' : 'WEBM')
    const choice = select.locator('option').filter({ hasText: new RegExp('^' + format) })
    await expect(choice).toHaveCount(1)
    await select.selectOption({ label: await choice.innerText() })
    await expect(dialog.getByLabel('Audio language')).toHaveValue('en')
    await dialog.getByLabel('Audio language').selectOption('es')
    await expect(select).toHaveValue(`${format.toLowerCase()}:249:es`)
    await dialog.getByLabel('Start timestamp').fill('3.5')
    await dialog.getByLabel('Start timestamp').blur()
    await dialog.getByLabel('End timestamp').fill('12')
    await dialog.getByLabel('End timestamp').blur()
    await expect(dialog.locator('.dl-summary')).toContainText('0:04 - 0:12')
    await expect(dialog.locator('.dl-summary')).toContainText(format)
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 40_000 }),
      dialog.getByRole('button', { name: 'Download', exact: true }).click(),
    ])
    expect(file.suggestedFilename()).toMatch(new RegExp('\\.' + format.toLowerCase() + '$'))
    const bytes = readFileSync((await file.path())!)
    if (format === 'WAV') {
      expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
      expect(bytes.readUInt32LE(4)).toBe(bytes.length - 8)
      expect(bytes.toString('ascii', 8, 12)).toBe('WAVE')
      expect(bytes.readUInt16LE(34)).toBe(16)
    } else {
      expect(bytes.length).toBeLessThan(240_000)
      expect(bytes.toString('ascii', 0, 3) === 'ID3' || (bytes[0] === 255 && (bytes[1]! & 0xe0) === 0xe0)).toBe(true)
    }
    // The fixture is a generated 330 Hz tone. Decode the saved file and measure the middle second.
    const result = await page.evaluate(async data => {
      const ctx = new OfflineAudioContext(2, 1, 48_000)
      const buffer = await ctx.decodeAudioData(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer)
      const samples = buffer.getChannelData(0)
      let rising = 0
      for (let i = 48_000; i < 96_000; i++) if (samples[i]! > 0 && samples[i - 1]! <= 0) rising++
      return { duration: buffer.duration, rising }
    }, bytes.toString('base64'))
    expect(Math.abs(result.duration - 8.5)).toBeLessThan(0.06)
    expect(Math.abs(result.rising - 330)).toBeLessThan(4)
    await page.reload({ waitUntil: 'domcontentloaded' })
  }
  await open()
  await expect(select.locator('option:checked')).toContainText('WAV')
})
