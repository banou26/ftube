import { hideFknNotice, plainTest as test } from './test'

const base = process.env.LIVE!.replace(/\/$/, '')

for (const [name, width, height, scheme] of [['wide', 1440, 900, 'dark'], ['phone', 390, 844, 'light']] as const) {
  for (const id of ['PhI1EBqEcmc', 'YF0lpFHGO-M']) {
    test(`mini ${name} ${id}`, async ({ page }) => {
      test.setTimeout(120_000)
      await hideFknNotice(page)
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ colorScheme: scheme })
      await page.goto(`${base}/watch?v=${id}`)
      await page.locator('[data-player-root] [data-refusal]').waitFor({ timeout: 60_000 })
      await page.locator('header a[href="/"]').first().click()
      await page.waitForTimeout(6_000)
      const box = await page.evaluate(() => {
        const say = (selector: string) => { const node = document.querySelector(selector); if (!node) return; const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(',') }
        return { player: say('[data-player-root]'), refusal: say('[data-refusal]'), slate: say('.refusal-slate'), words: document.querySelector<HTMLElement>('[data-refusal]')?.innerText }
      })
      console.log('MORE', name, id, JSON.stringify(box))
      await page.screenshot({ path: `look/mini-${name}-${id}.png` })
    })
  }
}

test('embeds in a phone\'s page', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 390, height: 1500 })
  const ids = ['PhI1EBqEcmc', 'YF0lpFHGO-M', 'aaaaaaaaaaa', 'CNbsMah32Ss', 'HtVdAasjOgU', 'dQw4w9WgXcQ']
  await page.route('https://a-site.example/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:8px">${ids.map(id => `<iframe style="border:0;display:block;margin-bottom:8px;width:100%;height:210px" src="${base}/embed/${id}" allow="autoplay"></iframe>`).join('')}` }))
  await page.goto('https://a-site.example/')
  await page.waitForTimeout(20_000)
  await page.screenshot({ path: 'look/embeds-phone.png' })
  await page.setViewportSize({ width: 216, height: 900 })
  await page.waitForTimeout(1_500)
  await page.screenshot({ path: 'look/embeds-narrow.png' })
})
