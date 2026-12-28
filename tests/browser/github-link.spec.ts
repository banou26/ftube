import { expect, hideFknNotice, test } from './test'

const REPO_URL = 'https://github.com/banou26/ftube'

for (const width of [1440, 390]) {
  test(`keeps the GitHub and Discord links in the guide footer at ${width}px`, async ({ page }) => {
    await hideFknNotice(page)
    await page.route('https://fkn.app/**', route => route.abort())
    await page.route('https://*.sdbx.app/**', route => route.abort())
    await page.route('https://www.youtube.com/**', route => route.abort())
    await page.route('**/__yt_engine__/**', route => route.abort())
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/privacy', { waitUntil: 'domcontentloaded' })
    const header = page.locator('header[data-site-header]')
    await expect(header.getByRole('link', { name: 'FTube home' })).toBeVisible({ timeout: 30_000 })
    await expect(header.locator('a[href*="github.com"], [aria-label="Powered by FKN"]')).toHaveCount(0)

    if (width === 390) await header.getByRole('button', { name: 'Guide' }).click()
    const guide = page.getByRole(width === 390 ? 'dialog' : 'navigation', { name: 'Guide', exact: true })
    const footer = guide.locator('.footer-links')
    await expect(footer.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy')
    const discord = footer.getByRole('link', { name: 'Discord', exact: true })
    await expect(discord).toHaveAttribute('href', 'https://discord.gg/ng6MtBRjUV')
    await expect(discord).toHaveAttribute('title', 'The Orange Room on Discord')
    await expect(discord).toHaveAttribute('target', '_blank')
    await expect(discord).toHaveAttribute('rel', /\bnoreferrer\b/)
    await discord.click({ trial: true })
    await expect(discord.locator('svg[aria-hidden="true"]')).toBeInViewport()
    const link = footer.getByRole('link', { name: 'GitHub', exact: true })
    await expect(link).toHaveAttribute('href', REPO_URL)
    await expect(link).toHaveAttribute('target', '_blank')
    expect((await link.getAttribute('rel'))?.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']))
    await link.scrollIntoViewIfNeeded()
    await expect(link.locator('svg[aria-hidden="true"]')).toBeInViewport()
  })
}
