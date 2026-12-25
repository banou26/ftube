import { plainTest as test } from './test'

const LOOKS = ['.ytp-offline-slate', '.ytp-offline-slate-bar', '.ytp-offline-slate-icon', '.ytp-offline-slate-main-text', '.ytp-offline-slate-subtitle-text', '.ytp-offline-slate-buttons',
  '.ytp-error', '.ytp-error-content', '.ytp-error-content-wrap', '.ytp-error-content-wrap-reason', '.ytp-error-content-wrap-subreason', '.ytp-watermark', '.ytp-impression-link', '.ytp-impression-link-text']

const looksOf = (selectors: string[]) => selectors.flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)].map((node) => {
  const box = node.getBoundingClientRect()
  const { color, backgroundColor, backgroundImage, fontSize, fontWeight, lineHeight, padding, borderRadius, bottom, left, right, display, opacity, backdropFilter, textShadow } = getComputedStyle(node)
  return { selector, text: node.innerText?.slice(0, 120), box: [box.x, box.y, box.width, box.height].map(Math.round), color, backgroundColor, backgroundImage: backgroundImage.slice(0, 80), fontSize, fontWeight, lineHeight, padding, borderRadius, bottom, left, right, display, opacity, backdropFilter, textShadow }
}).filter(({ box }) => box[2]! > 0))

for (const id of ['PhI1EBqEcmc', 'RMViH75PhCI']) {
  for (const [name, width, height] of [['wide', 1280, 800], ['narrow', 700, 800]] as const) {
    test(`YouTube's page of ${id}, ${name}`, async ({ page }) => {
      test.setTimeout(120_000)
      await page.setViewportSize({ width, height })
      await page.goto(`https://www.youtube.com/watch?v=${id}&hl=en`)
      await page.locator('.ytp-offline-slate').first().waitFor({ timeout: 60_000 }).catch(() => {})
      await page.waitForTimeout(3_000)
      console.log('SAID page', id, name, JSON.stringify(await page.evaluate(looksOf, LOOKS)))
      console.log('SAID html', id, name, await page.evaluate(() => document.querySelector('.ytp-offline-slate')?.outerHTML.slice(0, 2_500)))
      await page.locator('#movie_player').first().screenshot({ path: `look/yt-page-${id}-${name}.png` }).catch(() => {})
    })
  }
}

const host = (id: string, vars: string) => `<!doctype html><html><body style="margin:0;background:#fff"><div id="player"></div><script>
window.said = []
window.onYouTubeIframeAPIReady = () => { window.player = new YT.Player('player', { width: 640, height: 360, videoId: '${id}', playerVars: ${vars}, events: {
  onReady: (e) => said.push(['ready', e.target.getPlayerState()]), onStateChange: (e) => said.push(['state', e.data]), onError: (e) => said.push(['error', e.data]) } }) }
</script><script src="https://www.youtube.com/iframe_api"></script></body></html>`

for (const [name, id, vars] of [
  ['stream', 'PhI1EBqEcmc', '{ hl: "en" }'], ['stream-auto', 'PhI1EBqEcmc', '{ hl: "en", autoplay: 1, mute: 1 }'], ['premiere', 'RMViH75PhCI', '{ hl: "en" }'],
  ['gone', 'aaaaaaaaaaa', '{ hl: "en" }'], ['gone-auto', 'aaaaaaaaaaa', '{ hl: "en", autoplay: 1, mute: 1 }'], ['ended', 'jfKfPfyJRdk', '{ hl: "en" }'], ['film', 'YF0lpFHGO-M', '{ hl: "en" }'],
  ['age', 'HtVdAasjOgU', '{ hl: "en" }'], ['video', 'dQw4w9WgXcQ', '{ hl: "en" }'],
] as const) {
  test(`YouTube's player on a site, ${name}`, async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 660, height: 380 })
    await page.route('https://a-site.example/**', (route) => route.fulfill({ contentType: 'text/html', body: host(id, vars) }))
    await page.goto('https://a-site.example/')
    await page.waitForFunction(() => (window as unknown as { said: unknown[] }).said.length > 0, undefined, { timeout: 60_000 }).catch(() => {})
    await page.waitForTimeout(5_000)
    const said = () => page.evaluate(() => JSON.stringify((window as unknown as { said: unknown[] }).said))
    const frame = page.frames().find((one) => one.url().includes('/embed/'))
    console.log('SAID site', name, 'before', await said(), JSON.stringify(await frame?.evaluate(looksOf, LOOKS)))
    console.log('SAID words', name, 'before', JSON.stringify(await frame?.evaluate(() => document.body.innerText.slice(0, 400))))
    await page.screenshot({ path: `look/yt-site-${name}-before.png` })
    await page.mouse.click(320, 180)
    await page.waitForTimeout(6_000)
    console.log('SAID site', name, 'after', await said())
    console.log('SAID words', name, 'after', JSON.stringify(await frame?.evaluate(() => document.body.innerText.slice(0, 400))))
    await page.screenshot({ path: `look/yt-site-${name}-after.png` })
  })
}
