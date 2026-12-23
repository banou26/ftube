/// <reference types="vite/client" />
import { describe, expect, it } from 'vite-plus/test'

import pkg from '../../package.json'
import routes from '../../public/_routes.json'
// Imported via Vite ?raw rather than node:fs because vite-plugin-node-polyfills aliases node:fs in unit tests.
import fknJsonRaw from '../../public/.well-known/fkn.json?raw'

// FKN tenant frames (HOR-1183) parse /.well-known/fkn.json strictly: `{ v: 1, embed: ['*'] }` with no unknown keys.
describe('the FKN embed policy list', () => {
  it('publishes public/.well-known/fkn.json matching the strict schema', () => {
    expect(new TextEncoder().encode(fknJsonRaw).byteLength).toBeLessThanOrEqual(1024)
    const parsed = JSON.parse(fknJsonRaw) as Record<string, unknown>
    expect(Object.keys(parsed).sort()).toEqual(['embed', 'v'])
    expect(parsed).toStrictEqual({ v: 1, embed: ['*'] })
  })

  // Stub shows the package's player, and has a name of its own in each place it runs
  it('lets Stub alone show the package, and leaves /.well-known out of _routes.json', () => {
    expect(pkg.fkn.embed).toStrictEqual([
      'fkn:app:173elff365hgaijng4mufbd4zo6lypfskb3zdd5jkpgd4hj4ovjjq',
      'npm:@banou/stub',
      'https://anime.fkn.app',
      'https://movies.fkn.app',
      'https://series.fkn.app',
      'https://stub.fkn.app',
    ])
    expect(routes.include).not.toContain('/.well-known/fkn.json')
    expect(routes.include).not.toContain('/.well-known/*')
  })
})
