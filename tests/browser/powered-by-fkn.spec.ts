import { expect, hideFknNotice, test } from './test'

const resolvedTokenRgb = async (page: import('@playwright/test').Page, token: string) =>
  page.evaluate((name) => {
    const probe = document.createElement('div')
    probe.style.backgroundColor = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
    document.body.append(probe)
    const color = getComputedStyle(probe).backgroundColor
    probe.remove()
    return color
  }, token)

const barState = (page: import('@playwright/test').Page) => page.evaluate(() => {
  // the broker frame exactly: fkn.app serves its other embedded pages as /api?page=<name>
  const frame = document.querySelector('iframe[src="https://fkn.app/api"], iframe[src="https://fkn.app/api?coi=1"]')
  if (!frame) return 'absent'
  if (document.elementFromPoint(1, 20) === frame) return 'out'
  return document.elementFromPoint(document.documentElement.clientWidth / 2, 4) === frame ? 'folded' : 'hidden'
})

test('displays Powered by FKN badge beside FTube header logo with themed popover and phone hiding', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('/settings?tab=appearance')

  const header = page.locator('header')
  const logo = header.getByRole('link', { name: 'FTube home', exact: true })
  const poweredButton = header.getByRole('button', { name: 'Powered by FKN', exact: true })
  await expect(logo).toBeVisible({ timeout: 30_000 })
  await expect(poweredButton).toBeVisible()
  await expect(poweredButton).toHaveAttribute('aria-expanded', 'false')

  const [logoBox, poweredBox] = [await logo.boundingBox(), await poweredButton.boundingBox()]
  expect(logoBox).toBeTruthy()
  expect(poweredBox).toBeTruthy()
  expect(poweredBox!.x).toBeGreaterThan(logoBox!.x + logoBox!.width)
  expect(Math.abs(poweredBox!.y + poweredBox!.height / 2 - (logoBox!.y + logoBox!.height / 2))).toBeLessThan(8)

  await poweredButton.click()
  await expect(poweredButton).toHaveAttribute('aria-expanded', 'true')
  const popover = page.getByRole('group', { name: 'Powered by FKN' })
  await expect(popover).toBeVisible()
  const docsLink = popover.getByRole('link', { name: 'How it works', exact: true })
  await expect(docsLink).toHaveAttribute('href', 'https://docs.fkn.dev/user/')
  await expect(docsLink).toHaveAttribute('target', '_blank')
  await expect(docsLink).toHaveAttribute('rel', 'noreferrer')

  // Matches dark, light, and custom themes via --bg-menu
  const darkBg = await resolvedTokenRgb(page, '--bg-menu')
  await expect(popover.locator('> div')).toHaveCSS('background-color', darkBg)

  await page.locator('#custom-appearance').getByRole('button', { name: 'Emerald' }).click()
  const emeraldBg = await resolvedTokenRgb(page, '--bg-menu')
  expect(emeraldBg).not.toBe(darkBg)
  await poweredButton.click()
  await expect(popover).toBeVisible()
  await expect(popover.locator('> div')).toHaveCSS('background-color', emeraldBg)

  await page.getByRole('button', { name: 'Light', exact: true }).click()
  const lightBg = await resolvedTokenRgb(page, '--bg-menu')
  expect(lightBg).not.toBe(emeraldBg)
  await poweredButton.click()
  await expect(popover).toBeVisible()
  await expect(popover.locator('> div')).toHaveCSS('background-color', lightBg)

  await poweredButton.focus()
  await page.keyboard.press('Escape')
  await expect(poweredButton).toHaveAttribute('aria-expanded', 'false')
  await expect(popover).toBeHidden()

  // Hides cleanly at narrow phone widths
  for (const width of [412, 360]) {
    await page.setViewportSize({ width, height: 800 })
    await expect(poweredButton).toBeHidden()
  }
})

test('slides FKN\'s live bar out on click and closes the popover while connected', async ({ page, request }) => {
  test.setTimeout(180_000)
  const reachable = await request.get('https://fkn.app/api', { timeout: 15_000 }).then(response => response.ok(), () => false)
  test.skip(!reachable, 'fkn.app is unreachable, so FKN\'s live bar cannot be checked')

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/settings?tab=appearance')

  const header = page.locator('#app header[data-site-header]')
  const poweredButton = header.getByRole('button', { name: 'Powered by FKN', exact: true })
  const popover = page.getByRole('group', { name: 'Powered by FKN' })
  await expect(poweredButton).toBeVisible({ timeout: 60_000 })

  // Keep the pointer clear of the top edge so FKN-1607 does not hold the bar open.
  await page.mouse.move(720, 450)
  await expect(async () => {
    expect(await barState(page), 'FKN\'s bar is folded').toBe('folded')
  }).toPass({ timeout: 120_000, intervals: [500] })

  await poweredButton.hover()
  await expect(poweredButton).toHaveAttribute('aria-expanded', 'true')
  await expect(popover).toBeVisible()

  await poweredButton.click()
  await expect(poweredButton).toHaveAttribute('aria-expanded', 'false')
  await expect(popover).toBeHidden()
  await page.mouse.move(720, 450)
  await expect.poll(() => barState(page), { timeout: 15_000 }).toBe('out')
})
