import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

test('a window opened on a video lies over the header and the bar of a phone', async ({ page }) => {
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.goto('/watch?v=dockvid0001')
  await page.getByRole('button', { name: 'Share', exact: true }).tap()
  const share = page.getByRole('dialog', { name: 'Share', exact: true })
  await expect(share).toBeVisible()
  // what a finger meets in the middle of each
  const met = await share.evaluate(panel => [28, innerHeight - 28].map(y => panel.parentElement!.contains(document.elementFromPoint(innerWidth / 2, y))))
  expect(met).toEqual([true, true])
})
