import { expect, hideFknNotice, test } from './test'

const REPO_URL = 'https://github.com/banou26/ftube'

test('links to the FTube GitHub repository from the desktop header and mobile guide footer', async ({ page }) => {
  await hideFknNotice(page)
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
  await page.route('**/__yt_engine__/**', route => route.abort())

  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/privacy', { waitUntil: 'domcontentloaded' })

  const headerLink = page.locator('header[data-site-header] a[aria-label="GitHub repository"]')
  await expect(headerLink).toBeVisible({ timeout: 30_000 })
  await expect(headerLink).toHaveAttribute('href', REPO_URL)
  await expect(headerLink).toHaveAttribute('target', '_blank')
  const rel = await headerLink.getAttribute('rel')
  expect(rel?.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))

  await page.setViewportSize({ width: 390, height: 800 })
  await expect(headerLink).toBeHidden()

  await page.locator('header[data-site-header]').getByRole('button', { name: 'Guide' }).click()
  const drawer = page.getByRole('dialog', { name: 'Guide' })
  await expect(drawer).toBeVisible()
  const footerLink = drawer.locator('.footer-links').getByRole('link', { name: 'GitHub', exact: true })
  await expect(footerLink).toBeVisible()
  await expect(footerLink).toHaveAttribute('href', REPO_URL)
  await expect(footerLink).toHaveAttribute('target', '_blank')
})
