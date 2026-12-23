import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test('dragged on from 100%, the volume of a video goes up to 200%, for that video only (APP-2014)', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.addInitScript(() => {
    window.AudioContext = class extends AudioContext {
      createGain () {
        const gain = super.createGain()
        const letGo = gain.disconnect.bind(gain)
        gain.disconnect = () => {
          document.documentElement.dataset.soundLetGo = 'true'
          letGo()
        }
        return gain
      }
    }
  })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/watch?v=dockvid0001')
  const slider = page.locator('.group.volume').getByRole('slider', { name: 'Volume' })
  const bezel = page.locator('[data-player-root] [data-bezel="volume"]')
  const reads = (text: string) => expect(slider).toHaveAttribute('aria-valuetext', text)
  await expect.poll(() => page.locator('[data-player-root] video').evaluate(video => (video as HTMLVideoElement).currentTime), { timeout: 60_000 }).toBeGreaterThan(0)

  await page.locator('.group.volume button').hover()
  await expect(page.locator('.volume-slider')).toHaveCSS('width', '52px')
  const { x, y, width, height } = (await slider.boundingBox())!
  const middle = y + height / 2, end = x + width
  const drag = async (from: number, to: number) => {
    await page.mouse.move(from, middle)
    await page.mouse.down()
    await page.mouse.move(to, middle, { steps: 6 })
  }
  // a drag that overshoots ends at 100%
  await drag(x + width / 2, end + 60)
  await reads('100%')
  await page.mouse.up()
  // the next one goes on from there, and back
  await drag(end - 6, end + width)
  await reads('150%')
  await expect(bezel).toContainText('150%')
  await page.mouse.move(end - 3, middle, { steps: 6 })
  await reads('100%')
  await page.mouse.move(end + width, middle, { steps: 6 })
  await page.mouse.up()
  await reads('150%')
  await page.mouse.move(end + width, middle + 1)
  await reads('150%')

  // the slider has the focus
  await page.keyboard.press('ArrowRight')
  await reads('155%')
  await slider.blur()
  await page.keyboard.press('ArrowDown')
  await reads('150%')
  await page.keyboard.press('m')
  await reads('0%')
  await page.keyboard.press('m')
  await reads('150%')
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('yt-client:settings') ?? '{}') as { volume?: number }).volume)).toBe(1)

  // still routed, a closed video would stay in memory
  const html = page.locator('html')
  await expect(html).not.toHaveAttribute('data-sound-let-go')
  await page.locator('main aside').getByRole('link', { name: 'Second Preview Video' }).first().click()
  await expect(page).toHaveURL(/v=prevvid0002/)
  await expect(html).toHaveAttribute('data-sound-let-go', 'true')
  await page.locator('.group.volume button').hover()
  await reads('100%')
  await page.keyboard.press('ArrowUp')
  await expect(bezel).toContainText('100%')
  await reads('100%')
})

test('a video sounds as loud as its volume says (APP-2014)', async ({ page }) => {
  await page.goto('/privacy')
  await page.locator('main').click()
  const loud = await page.evaluate(async (path) => {
    const { endLouder, playLouder } = await import(path) as typeof import('../../src/player/louder')
    // what reaches the speakers
    const heard: AnalyserNode[] = []
    const Context = window.AudioContext
    window.AudioContext = class extends Context {
      ear = this.createAnalyser()
      constructor() {
        super()
        this.ear.connect(super.destination)
        heard.push(this.ear)
      }
      override get destination() { return this.ear as unknown as AudioDestinationNode }
    }
    const level = async () => {
      await new Promise(resolve => setTimeout(resolve, 300))
      const wave = new Float32Array(heard[0]!.fftSize)
      heard[0]!.getFloatTimeDomainData(wave)
      return Math.max(...wave)
    }
    // ten seconds of a tone at a fifth of full loudness
    const rate = 48_000, samples = Int16Array.from({ length: rate * 10 }, (_, at) => Math.sin(at * 2 * Math.PI * 440 / rate) * 0.2 * 32_767)
    const header = new DataView(new ArrayBuffer(44))
    const text = (at: number, value: string) => {
      for (let index = 0; index < value.length; index += 1) header.setUint8(at + index, value.charCodeAt(index))
    }
    text(0, 'RIFF'); header.setUint32(4, 36 + samples.byteLength, true); text(8, 'WAVEfmt ')
    header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true); header.setUint32(24, rate, true)
    header.setUint32(28, rate * 2, true); header.setUint16(32, 2, true); header.setUint16(34, 16, true); text(36, 'data'); header.setUint32(40, samples.byteLength, true)
    const video = document.createElement('video')
    video.src = URL.createObjectURL(new Blob([header, samples], { type: 'audio/wav' }))
    await video.play()
    const levels: number[] = []
    for (const times of [1.01, 1.5, 2]) {
      playLouder(video, times)
      levels.push(await level())
    }
    video.pause()
    await video.play()
    levels.push(await level())
    endLouder(video)
    return levels.map(one => Number(one.toFixed(2)))
  }, '/src/player/louder.ts')
  expect(loud).toEqual([0.2, 0.3, 0.4, 0.4])
})
