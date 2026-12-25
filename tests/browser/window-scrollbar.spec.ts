import { expect, hideFknNotice, test } from './test'

// the scrollbar takes room there, which Playwright hides from every other test
test('the page stays in its place as a window opens over it', async ({ playwright, launchOptions, headless, baseURL }) => {
  test.skip(process.platform === 'darwin', 'the scrollbar takes no room there')
  const browser = await playwright.chromium.launch({
    ...launchOptions,
    headless,
    args: ['--mute-audio'],
    ignoreDefaultArgs: ['--hide-scrollbars'],
  })
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 1000, height: 600 } })
    await hideFknNotice(page)
    await page.goto('/privacy')
    const header = page.locator('header')
    // by its label alone, since an open window hides the page behind it from screen readers
    const more = header.locator('button[aria-label=More]')
    // the watch page takes some of its widths from the window's, which Chrome counts with or without the scrollbar
    const place = () => more.evaluate((button) => {
      const wide = document.body.appendChild(document.createElement('div'))
      wide.style.width = '100vw'
      const { width } = wide.getBoundingClientRect()
      wide.remove()
      return { right: button.getBoundingClientRect().right, width }
    })
    const scroll = async () => {
      await page.mouse.move(500, 400)
      await page.mouse.wheel(0, 200)
      await page.waitForTimeout(300)
      return page.evaluate(() => scrollY)
    }
    await expect(more).toBeVisible()
    await expect.poll(() => page.evaluate(() => innerWidth - document.documentElement.clientWidth)).toBeGreaterThan(5)
    const before = await place()

    for (const [name, open] of [
      ['Keyboard shortcuts', () => page.keyboard.press('?')],
      ['Guide', () => header.getByRole('button', { name: 'Guide', exact: true }).click()],
    ] as const) {
      await open()
      const opened = page.getByRole('dialog', { name, exact: true })
      await expect(opened).toBeVisible()
      expect(await place()).toEqual(before)
      expect(await scroll()).toBe(0)
      await page.keyboard.press('Escape')
      await expect(opened).toHaveCount(0)
      expect(await place()).toEqual(before)
    }
    expect(await scroll()).toBeGreaterThan(0)

    await header.evaluate(element => element.requestFullscreen())
    await expect.poll(() => header.evaluate(element => element.getBoundingClientRect().width)).toBe(1000)
  } finally {
    await browser.close()
  }
})
