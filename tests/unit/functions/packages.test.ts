import type { Packages } from '../../../functions/packages'

import { beforeAll, describe, expect, it } from 'vite-plus/test'

import { answerPackage } from '../../../functions/packages'

const SITE = 'https://ftube.fkn.app'
const INDEX = `${SITE}/.well-known/fkn-package.json`
const GITHUB = 'https://token.actions.githubusercontent.com'
const RELEASE_JOB = 'repo:banou26@5209149/ftube@1296923846:environment:release'

const name = (run: number, version = '0.0.88') => `ftube-${version}-site.${run}.zip`

/** A bucket that lists by name, as R2 does, and keeps a file it holds when told to. */
const bucket = (...names: string[]) => {
  const files = new Map(names.map(key => [key, `bytes of ${key}`]))
  const packages: Packages = {
    list: async () => ({ objects: [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, text]) => ({ key, size: text.length })) }),
    get: async (key) => {
      const text = files.get(key)
      return text === undefined ? null : { body: new Response(text).body!, size: text.length }
    },
    put: async (key, value, { onlyIf }) => {
      if (onlyIf.etagDoesNotMatch === '*' && files.has(key)) return null
      files.set(key, await new Response(value).text())
      return { key }
    },
    delete: async (keys) => { for (const key of keys) files.delete(key) },
  }
  return { files, packages }
}

const base64url = (bytes: ArrayBuffer | string) =>
  btoa(String.fromCharCode(...typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes)))
    .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

const newKeys = () => crypto.subtle.generateKey(
  { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
)

describe('the signed package on the site', () => {
  let github: CryptoKeyPair
  let stranger: CryptoKeyPair
  beforeAll(async () => { [github, stranger] = await Promise.all([newKeys(), newKeys()]) })

  const jwks = async () => Response.json({ keys: [{ ...await crypto.subtle.exportKey('jwk', github.publicKey), kid: 'now' }] })

  const upload = async (packages: Packages, file: string, claims: object = {}, signer = github) => {
    const head = base64url(JSON.stringify({ alg: 'RS256', kid: 'now' }))
    const body = base64url(JSON.stringify({ iss: GITHUB, aud: SITE, sub: RELEASE_JOB, exp: Date.now() / 1000 + 300, ...claims }))
    const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer.privateKey, new TextEncoder().encode(`${head}.${body}`))
    const request = new Request(`${SITE}/packages/${file}`, {
      method: 'PUT', body: 'new bytes', headers: { authorization: `Bearer ${head}.${body}.${base64url(signature)}` },
    })
    return (await answerPackage(request, packages, jwks))!.status
  }

  it('lists every version, the newest by its numbers as the latest, for FKN to read from its own origin', async () => {
    const { packages } = bucket(name(9), name(10), name(3, '0.0.100'), name(12, '0.0.99'))
    const answer = (await answerPackage(new Request(INDEX), packages))!
    expect(answer.headers.get('access-control-allow-origin')).toBe('*')
    expect(answer.headers.get('cache-control')).toBe('no-cache')
    const { v, default: slot, packages: { ftube } } = await answer.json()
    expect({ v, slot, latest: ftube.latest }).toEqual({ v: 1, slot: 'ftube', latest: '0.0.100-site.3' })
    expect(Object.keys(ftube.versions)).toEqual(['0.0.100-site.3', '0.0.99-site.12', '0.0.88-site.10', '0.0.88-site.9'])
    expect(ftube.versions['0.0.88-site.9']).toEqual({ url: `/packages/${name(9)}`, size: `bytes of ${name(9)}`.length })
  })

  it('serves an archive for good, at the size the list names', async () => {
    const { packages } = bucket(name(9))
    const answer = (await answerPackage(new Request(`${SITE}/packages/${name(9)}`), packages))!
    expect(answer.headers.get('cache-control')).toBe('public, max-age=31536000, immutable')
    expect(answer.headers.get('etag')).toMatch(/^"ftube-.+\.zip"$/)
    expect(answer.headers.get('content-length')).toBe(String(`bytes of ${name(9)}`.length))
    expect(await answer.text()).toBe(`bytes of ${name(9)}`)
  })

  it('answers 404, never the app, without a package, and leaves every other address alone', async () => {
    const { packages } = bucket()
    for (const url of [INDEX, `${SITE}/packages/${name(1)}`, `${SITE}/packages/other.zip`]) {
      expect((await answerPackage(new Request(url), packages))!.status).toBe(404)
      expect((await answerPackage(new Request(url)))!.status).toBe(404)
    }
    expect(await answerPackage(new Request(`${SITE}/watch?v=dQw4w9WgXcQ`), packages)).toBeUndefined()
  })

  it('takes a version from the release job once', async () => {
    const { files, packages } = bucket(name(1))
    expect(await upload(packages, name(2))).toBe(201)
    expect(files.get(name(2))).toBe('new bytes')
    expect(await upload(packages, name(1))).toBe(409)
    expect(files.get(name(1))).toBe(`bytes of ${name(1)}`)
    expect(await upload(packages, 'other.zip')).toBe(404)
  })

  it('takes nothing from anybody else', async () => {
    const { files, packages } = bucket()
    for (const claims of [
      { iss: 'https://example.com' },
      { aud: 'https://example.com' },
      { sub: 'repo:banou26@5209149/ftube@1296923846:ref:refs/heads/try' },
      { exp: Date.now() / 1000 - 1 },
    ]) expect(await upload(packages, name(2), claims)).toBe(401)
    expect(await upload(packages, name(2), {}, stranger)).toBe(401)
    const bare = new Request(`${SITE}/packages/${name(2)}`, { method: 'PUT', body: 'new bytes' })
    expect((await answerPackage(bare, packages, jwks))!.status).toBe(401)
    expect(files.size).toBe(0)
  })

  it('keeps the newest 30', async () => {
    const { files, packages } = bucket(...Array.from({ length: 31 }, (_, index) => name(index + 1)))
    expect(await upload(packages, name(32))).toBe(201)
    expect(files.size).toBe(30)
    expect(files.has(name(2))).toBe(false)
    expect(files.has(name(3))).toBe(true)
  })
})
