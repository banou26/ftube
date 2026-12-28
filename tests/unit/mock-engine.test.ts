import { expect, it } from 'vite-plus/test'

import { BUILT_ENGINE_PATH, wrapStartLocalEngineSource } from '../browser/mock-engine'

it('wraps only the built engine, even when another chunk starts with local-', () => {
  expect('/assets/local--abc_123.js').toMatch(BUILT_ENGINE_PATH)
  expect('/assets/local-network-DJDmcAt5.js').not.toMatch(BUILT_ENGINE_PATH)
  expect(() => wrapStartLocalEngineSource('export {}')).toThrow('could not locate startLocalEngine')
})

it.each(['t', '$t', '_t', 'a$b', '$'])('wraps the complete engine export %s without changing neighboring exports', async name => {
  const source = `
    const window = { __ytTestEngineHooks: [{ call: async ({ next }) => 'wrapped ' + await next() }] }
    const left = 1, right = 2
    const ${name} = async () => ({ api: { session: async () => 'ok' }, signedIn: false })
    export { left as a, ${name} as startLocalEngine, right as b }
  `
  const wrapped = wrapStartLocalEngineSource(source)
  const url = `data:text/javascript,${encodeURIComponent(wrapped)}`
  const mod = await import(/* @vite-ignore */ url)
  expect([mod.a, mod.b]).toEqual([1, 2])
  const handle = await mod.startLocalEngine({})
  expect(handle.signedIn).toBe(false)
  expect(await handle.api.session()).toBe('wrapped ok')
})
