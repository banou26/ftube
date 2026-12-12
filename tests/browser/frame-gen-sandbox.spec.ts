import { existsSync } from 'node:fs'

import { startSandboxServer } from './npm-sandbox-server'
import { expect, test } from './test'

const nixChrome = '/etc/profiles/per-user/banou/bin/google-chrome'

test.use({
  launchOptions: {
    ...(existsSync(nixChrome) ? { executablePath: nixChrome } : {}),
    args: [
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-unsafe-webgpu',
      ...(process.platform === 'darwin' ? ['--use-angle=metal'] : ['--enable-features=Vulkan']),
    ],
  },
})

test('interpolates a real YouTube video to 60 fps in the published package under the FKN sandbox CSP (APP-1443)', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'FlyHigh Engine is tested on Chromium')
  test.setTimeout(240_000)
  const sandbox = await startSandboxServer()
  const failedSameOrigin: string[] = []
  const pageErrors: string[] = []
  const warnings: string[] = []
  page.on('response', (response) => {
    if (response.url().startsWith(sandbox.origin) && response.status() >= 400) failedSameOrigin.push(`${response.status()} ${response.url()}`)
  })
  page.on('pageerror', (error) => {
    if (/^(TypeError: )?Failed to fetch$/.test(error.message.trim())) return
    pageErrors.push(error.message)
  })
  page.on('console', (message) => {
    if (message.type() === 'warning' && message.text().includes('frame generation')) warnings.push(message.text())
  })
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      ;(window as unknown as { __cspViolations?: string[] }).__cspViolations ??= []
      ;(window as unknown as { __cspViolations: string[] }).__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`)
    })
    // as in frame-gen.spec.ts: headless animation frames are too uneven for the Pacer to measure a display from
    const raf = window.requestAnimationFrame.bind(window)
    const period = 1000 / 60
    window.requestAnimationFrame = callback => raf(() => callback(Math.round(performance.now() / period) * period))
    localStorage.setItem('yt-client:settings', JSON.stringify({ frameGeneration: true }))
  })

  try {
    await page.goto(`${sandbox.origin}/privacy`)
    const adapter = await page.evaluate(async () => Boolean(await navigator.gpu?.requestAdapter()))
    test.skip(!adapter, 'no WebGPU adapter in this browser')

    await page.goto(`${sandbox.origin}/watch?v=dQw4w9WgXcQ`)
    const player = page.locator('[data-player-root]')
    const canvas = player.locator('[data-frame-gen-canvas]')
    await expect(canvas).toHaveAttribute('data-presenting', 'true', { timeout: 150_000 })
    await expect(canvas).toHaveAttribute('data-interpolating', 'true', { timeout: 30_000 })
    await expect.poll(async () => Number(await canvas.getAttribute('data-output-fps')), { timeout: 30_000 }).toBeGreaterThanOrEqual(45)
    // the published build fetched its engine, wasm and weights from its own assets
    const assets = await page.evaluate(() => performance.getEntriesByType('resource').map(entry => new URL(entry.name).pathname).filter(path => /flyhigh|frame-gen/.test(path)))
    expect(assets.some(path => /^\/assets\/flyhigh_web_bg-[\w-]+\.wasm$/.test(path))).toBe(true)
    expect(assets.some(path => /^\/assets\/flyhighfg-[\w-]+\.bin$/.test(path))).toBe(true)
    expect(assets.some(path => /^\/assets\/frame-gen-[\w-]+\.js$/.test(path))).toBe(true)

    await player.hover()
    await expect(player.locator('[data-frame-gen-badge]')).toHaveText('Interpolated to 60 fps')

    const violations = await page.evaluate(() => (window as unknown as { __cspViolations?: string[] }).__cspViolations ?? [])
    expect(violations).toEqual([])
    expect(failedSameOrigin).toEqual([])
    expect(pageErrors).toEqual([])
    expect(warnings).toEqual([])
  } finally {
    await sandbox.close()
  }
})
