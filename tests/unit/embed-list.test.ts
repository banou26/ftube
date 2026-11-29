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

  it('declares embed: ["*"] in the package manifest and leaves /.well-known out of _routes.json', () => {
    expect((pkg.fkn as Record<string, unknown>).embed).toStrictEqual(['*'])
    expect(routes.include).not.toContain('/.well-known/fkn.json')
    expect(routes.include).not.toContain('/.well-known/*')
  })
})
