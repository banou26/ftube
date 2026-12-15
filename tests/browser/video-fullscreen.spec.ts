import { installMockPlayback } from './mock-playback'
import { expect, test } from './test'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('the fullscreen button enters and exits video-only presentation on a tap without restarting playback', async ({ page }) => {
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  const root = page.locator('[data-player-root]')
  const video = root.locator('video')
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0)
  await video.evaluate(el => {
    // An inline presentation picker can offer only PiP while the separate native player supports fullscreen.
    Object.defineProperties(document, {
      fullscreenEnabled: { value: false },
      webkitFullscreenEnabled: { value: false },
    })
    const change = (active: boolean) => {
      el.dataset.presentation = active ? 'native' : 'inline'
      el.dispatchEvent(new Event(active ? 'webkitbeginfullscreen' : 'webkitendfullscreen'))
    }
    Object.defineProperties(el, {
      requestFullscreen: { value: undefined },
      webkitRequestFullscreen: { value: undefined },
      webkitSupportsPresentationMode: { value: (mode: string) => mode === 'picture-in-picture' },
      webkitSetPresentationMode: { value: () => { throw new Error('Unsupported mode') } },
      webkitPresentationMode: { value: 'inline' },
      webkitSupportsFullscreen: { value: true },
      webkitDisplayingFullscreen: { get: () => el.dataset.presentation === 'native' },
      webkitEnterFullscreen: { value: () => change(true) },
      webkitExitFullscreen: { value: () => change(false) },
    })
  })
  const enter = root.getByRole('button', { name: 'Full screen', exact: true })
  const before = await video.evaluate(v => (v as HTMLVideoElement).currentTime)
  await enter.tap()
  await expect(video).toHaveAttribute('data-presentation', 'native')
  expect(await page.evaluate(() => document.fullscreenElement)).toBeFalsy()
  await root.getByRole('button', { name: 'Exit full screen', exact: true }).tap()
  await expect(video).toHaveAttribute('data-presentation', 'inline')
  await expect(enter).toBeVisible()
  await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(before)
})
