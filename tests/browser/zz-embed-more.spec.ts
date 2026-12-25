import { plainTest as test } from './test'

const base = process.env.LIVE!.replace(/\/$/, '')

test('the start of a stream beside the link', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1000, height: 560 })
  const sizes = [[640, 360], [320, 180], [250, 200], [200, 200]]
  await page.route('https://a-site.example/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><body style="margin:8px;display:flex;flex-wrap:wrap;gap:8px">${sizes.map(([width, height]) => `<iframe width="${width}" height="${height}" style="border:0" src="${base}/embed/PhI1EBqEcmc" allow="autoplay"></iframe>`).join('')}` }))
  await page.goto('https://a-site.example/')
  const frames = page.frames().filter(frame => frame.url().includes('/embed/'))
  for (const frame of frames) await frame.locator('.refusal-slate').waitFor({ timeout: 60_000 }).catch(() => {})
  await page.waitForTimeout(2_000)
  const boxes = () => Promise.all(frames.map(frame => frame.evaluate(() => {
    const box = (selector: string) => { const node = document.querySelector(selector); if (!node) return; const { left, right, top, bottom } = node.getBoundingClientRect(); return [left, right, top, bottom].map(Math.round) }
    return { wide: innerWidth, slate: box('.refusal-slate'), link: box('.embed-brand') }
  })))
  console.log('MORE short', JSON.stringify(await boxes()))
  await page.screenshot({ path: 'look/last-short.png' })
  for (const frame of frames) await frame.evaluate(() => { document.querySelector('.refusal-title')!.textContent = 'Waiting for a channel with quite a long name' })
  console.log('MORE long', JSON.stringify(await boxes()))
  await page.screenshot({ path: 'look/last-long.png' })
})
