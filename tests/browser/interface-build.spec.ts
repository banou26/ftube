import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from './test'

// A hidden Settings button alone still left the experiment in the offline cache and in the signed app.
test('the package host is included only in opt-in builds, and the test guest stays private', () => {
  for (const output of ['build', 'dist']) {
    const scripts = readdirSync(output, { recursive: true, encoding: 'utf8' })
      .filter(path => path.endsWith('.js'))
      .map(path => readFileSync(join(output, path), 'utf8'))
    const includes = (marker: string) => scripts.some(script => script.includes(marker))
    expect(includes('ftube-embed@1'), output).toBe(true)
    for (const marker of ['ftube-ui-fixture', 'A walk in the woods', 'Expected an FTube interface mount']) {
      expect(includes(marker), output + ' ' + marker).toBe(false)
    }
    for (const marker of ['ftube-ui@1', 'Allow for this video', 'Preview interface', 'Allow public browsing?', 'explore.v1',
      'Add pages to browser history', 'ftubeInterfacePage', 'Open this link?', 'Read my Home recommendations', 'home.v1',
      'See and change speed, captions and quality for this video']) {
      expect(includes(marker), output + ' ' + marker).toBe(process.env.VITE_FTUBE_UI === '1')
    }
  }
})
