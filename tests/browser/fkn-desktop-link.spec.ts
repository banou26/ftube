import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, pauseFknNoticeDismissal, test } from './test'

// Use the installed library in FTube. Only the other side of its iframe is a fixture.
const bar = `<!doctype html>
  <button>Open in FKN Desktop</button><output></output>
  <script type="module">
    import { context, expose } from '/osra.js'
    for (const key of ['fkn-api', 'fkn-api-window']) {
      expose(context(() => ({
        overlay: {
          setHost: async (show, options, question, pressed, address) => {
            // The worker takes the shared channel during startup. Wait for the page's own callbacks.
            if (key !== 'fkn-api-window') return
            const output = document.querySelector('output')
            output.textContent = address ? await address() ?? 'no address' : 'unsupported'
            console.info('FTube address checked')
            document.querySelector('button').onclick = async () => { output.textContent = await address() }
            await show({ modal: false, rects: [{ x: 0, y: 0, width: 220, height: 40 }], hidden: [] })
          },
        },
      })), { key, transport: { receive: window, emit: parent } }).catch(() => {})
    }
  </script>`

test('FKN Desktop gets the current FTube route only on a press, including after navigation', async ({ page }) => {
  const osra = readFileSync(resolve(import.meta.dirname, '../../node_modules/osra/build/index.js'))
  await pauseFknNoticeDismissal(page)
  await page.route('https://fkn.app/**', route => route.abort())
  await page.route('https://fkn.app/osra.js', route => route.fulfill({ contentType: 'text/javascript', body: osra }))
  await page.route('https://fkn.app/api', route => route.fulfill({ contentType: 'text/html', body: bar }))
  const settings = '/settings?section=player&setting=seek-bar-color#player'
  // Even a locator assertion can give the page transient user activation in Chromium.
  await Promise.all([
    page.waitForEvent('console', message => message.text() === 'FTube address checked'),
    page.goto(settings),
  ])
  const broker = page.frameLocator('iframe[src="https://fkn.app/api"]')
  const output = broker.locator('output')
  const open = broker.getByRole('button', { name: 'Open in FKN Desktop' })
  await expect(output).toHaveText('no address')
  await open.click()
  await expect(output).toHaveText(settings)

  const watch = '/watch?v=dockvid0001&t=3&t=12#comments'
  await page.evaluate(path => history.replaceState(history.state, '', path), watch)
  await expect(output).toHaveText(settings)
  await open.click()
  await expect(output).toHaveText(watch)
})
