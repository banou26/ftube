import { installEngineHook } from './mock-engine'
import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

type Request = { id: string, params: string, height: number, pin?: number, stable: boolean }
type Starts = { prewarm?: Request, open?: Request }

for (const [width, dpr, quality] of [[390, 2, 'auto'], [430, 3, 'auto'], [481, 2, 'auto'], [390, 2, 1080]] as const) {
  test.describe(`card tap at ${width}px and ${dpr}x with ${quality} quality`, () => {
    test.use({ viewport: { width, height: 844 }, hasTouch: true })

    test('prepares the same session that Watch requests on first playback', async ({ page }) => {
      await page.addInitScript(({ dpr, quality }) => {
        if (window !== top) return
        // Keep the same screen density from pointerdown through navigation and the first frame.
        Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: dpr })
        localStorage.setItem('yt-client:settings', JSON.stringify({ quality }))
      }, { dpr, quality })
      await installMockPlayback(page)
      await installEngineHook(page, () => {
        const starts: Starts = {}
        Object.assign(window, { starts })
        return {
          call: ({ method, args, next }) => {
            if (method === 'prefetchPlayback') {
              const pre = (args[2] as { prewarmSession?: { maxHeight: number, pinnedHeight?: number, stableVolume: boolean } })?.prewarmSession
              if (pre) starts.prewarm = {
                id: String(args[0]), params: String(args[1]), height: pre.maxHeight, pin: pre.pinnedHeight, stable: pre.stableVolume,
              }
            }
            if (method === 'openPlayback') starts.open = {
              id: String(args[0]), params: String(args[2]), height: Number(args[1]),
              pin: (args[4] as { pinnedHeight?: number })?.pinnedHeight, stable: Boolean(args[3]),
            }
            return next(...args)
          },
        }
      })
      await page.goto('/results?search_query=first')
      await page.locator('article.result a.thumb[href*="dockvid0001"]').first().tap()
      const video = page.locator('[data-player-root] video')
      await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
      const { prewarm, open } = await page.evaluate(() => (window as unknown as { starts: Starts }).starts)
      const height = await video.evaluate(v => Math.ceil(v.getBoundingClientRect().height))
      expect(open?.height).toBe(quality === 'auto' ? Math.min(720, height * dpr) : quality)
      expect(open?.id).toBe('dockvid0001')
      expect(open?.pin).toBe(quality === 'auto' ? undefined : quality)
      expect(prewarm).toEqual(open)
    })
  })
}
