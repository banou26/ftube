import { installFakeBar } from './fkn-bar-helper'
import { expect, hideFknNotice, test } from './test'

// FKN's own notice shows only once the day's free data is used, so a frame of the same shape stands in for it
test('dismissing FKN\'s notice leaves the box being typed in focused', async ({ page }) => {
  await page.setContent('<input aria-label="Search">')
  const input = page.getByRole('textbox', { name: 'Search' })
  await input.pressSequentially('rick a')
  await page.evaluate(() => new Promise((resolve) => {
    const frame = document.createElement('iframe')
    frame.title = 'FKN'
    frame.srcdoc = '<button title="Dismiss" onclick="this.remove()"><span aria-hidden="true">x</span></button>'
    frame.addEventListener('load', resolve, { once: true })
    document.body.append(frame)
  }))
  await input.press('s')
  await expect(page.frameLocator('iframe[title="FKN"]').getByRole('button', { name: 'Dismiss' }), 'the notice was not dismissed').toHaveCount(0)
  await expect(input).toHaveValue('rick as')
  await expect(input).toBeFocused()
})

for (const [name, hide] of [['hideFknNotice', hideFknNotice], ['installFakeBar', installFakeBar]] as const) {
  test(`${name} keeps FKN's own frame out of sight once its library has started`, async ({ page }) => {
    await page.route('https://fkn.app/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
    await hide(page)
    await page.goto('/settings')
    // the library names the frame after it wrote its style
    await expect(page.locator('iframe[src^="https://fkn.app/"][title="FKN"]')).toHaveCSS('visibility', 'hidden', { timeout: 30_000 })
  })
}
