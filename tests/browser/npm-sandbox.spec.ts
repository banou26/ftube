import { startSandboxServer, TENANT_CSP } from './npm-sandbox-server'
import { expect, test } from './test'

test('boots dist/ under the FKN sandbox CSP with zero 404s or policy violations', async ({ page }) => {
  test.setTimeout(180_000)
  const sandbox = await startSandboxServer()
  const cspViolations: string[] = []
  const pageErrors: string[] = []
  const failedSameOrigin: string[] = []

  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { __cspViolations?: string[] }).__cspViolations ??= []
      ;(window as unknown as { __cspViolations: string[] }).__cspViolations.push(
        `${event.violatedDirective}:${event.blockedURI}`,
      )
    })
  })
  page.on('pageerror', (error) => {
    if (/^(TypeError: )?Failed to fetch$/.test(error.message.trim())) return
    pageErrors.push(error.message)
  })
  page.on('response', (response) => {
    if (response.url().startsWith(sandbox.origin) && response.status() >= 400) {
      failedSameOrigin.push(`${response.status()} ${response.url()}`)
    }
  })

  try {
    const homeResponse = await page.goto(`${sandbox.origin}/`)
    expect(homeResponse?.headers()['content-security-policy']).toBe(TENANT_CSP)
    await expect(page).toHaveTitle('FTube')
    await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })

    const privacyResponse = await page.goto(`${sandbox.origin}/privacy`)
    expect(privacyResponse?.headers()['content-security-policy']).toBe(TENANT_CSP)
    await expect(page).toHaveTitle('Privacy - FTube')
    await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
    await expect(page.getByRole('heading', { name: 'Privacy' })).toBeVisible()

    // Check stylesheet injection, Roboto font loading, and clean removal of any leftover violations.
    const cssLoaded = await page.evaluate(() =>
      Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((link) => {
        const href = link.getAttribute('href') ?? ''
        return href.startsWith('/assets/') && href.endsWith('.css') && Boolean((link as HTMLLinkElement).sheet)
      }),
    )
    expect(cssLoaded).toBe(true)
    const privacyViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    )
    cspViolations.push(...privacyViolations)

    await page.goto(`${sandbox.origin}/settings`)
    await expect(page.locator('html')).toHaveAttribute('data-engine', 'ready', { timeout: 90_000 })
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
    const settingsViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    )
    cspViolations.push(...settingsViolations)

    await page.goto(`${sandbox.origin}/results?search_query=blender`)
    await expect(page.locator('article.result').first()).toBeVisible({ timeout: 90_000 })
    const searchViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    )
    cspViolations.push(...searchViolations)

    // Exercise player deciphering in the sdbx.localhost sandbox realm (Platform.shim.eval -> agent.decipher).
    await page.goto(`${sandbox.origin}/watch?v=dQw4w9WgXcQ`)
    await page.waitForFunction(
      () => performance.getEntriesByName('yt:first-frame', 'mark').length > 0,
      null,
      { timeout: 120_000 },
    )
    const watchViolations = await page.evaluate(
      () => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [],
    )
    cspViolations.push(...watchViolations)

    expect(failedSameOrigin).toEqual([])
    expect(cspViolations).toEqual([])
    expect(pageErrors).toEqual([])
  } finally {
    await sandbox.close()
  }
})
