/**
 * FTube's signed package on its own site, where FKN finds a version ahead of the next one on npm and reads only the
 * files it needs (https://docs.fkn.dev/publishing/signing/#serve-packages-from-your-own-site).
 *
 * The release job (.github/workflows/publish-site.yml) puts each version here with a PUT. It proves itself with the
 * token GitHub signs for a run, so there is no key to keep.
 */

import type { FetchLike } from './_middleware'

/** As much of an R2 bucket's binding as this uses. */
export type Packages = {
  list: () => Promise<{ objects: { key: string, size: number }[] }>
  get: (key: string) => Promise<{ body: ReadableStream, size: number } | null>
  put: (key: string, value: ReadableStream | null, options: { onlyIf: { etagDoesNotMatch: string } }) => Promise<unknown>
  delete: (keys: string[]) => Promise<void>
}

const INDEX = '/.well-known/fkn-package.json'
const ARCHIVE = /^\/packages\/(ftube-\d+\.\d+\.\d+-site\.\d+\.zip)$/

/** How many versions stay, for people who pinned one. */
const KEPT = 30

const GITHUB = 'https://token.actions.githubusercontent.com'
/** banou26/ftube by its numbers, in its `release` environment, which only `main` can use. */
const RELEASE_JOB = 'repo:banou26@5209149/ftube@1296923846:environment:release'

const bytesOf = (base64url: string) =>
  Uint8Array.from(atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0))

const jsonOf = (base64url: string) => JSON.parse(new TextDecoder().decode(bytesOf(base64url)))

/** Whether `request` carries a token GitHub signed for the release job, for this site, that has not run out. */
const fromReleaseJob = async (request: Request, fetchImpl: FetchLike): Promise<boolean> => {
  try {
    const [head, claims, signature] = request.headers.get('authorization')!.slice('Bearer '.length).split('.')
    const { kid } = jsonOf(head!)
    const { keys } = await (await fetchImpl(`${GITHUB}/.well-known/jwks`)).json() as { keys: (JsonWebKey & { kid: string })[] }
    const key = await crypto.subtle.importKey(
      'jwk', keys.find(jwk => jwk.kid === kid)!, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
    )
    const signed = new TextEncoder().encode(`${head}.${claims}`)
    if (!await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytesOf(signature!), signed)) return false
    const { iss, aud, sub, exp } = jsonOf(claims!)
    return iss === GITHUB && aud === new URL(request.url).origin && sub === RELEASE_JOB && exp * 1000 > Date.now()
  } catch {
    return false
  }
}

const newestFirst = async (packages: Packages) =>
  (await packages.list()).objects.sort((a, b) => b.key.localeCompare(a.key, 'en', { numeric: true }))

const answer = (status: number, body: BodyInit | null = null, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'access-control-allow-origin': '*', 'cache-control': 'no-store', ...headers } })

/** Answers the addresses of the package, and undefined for every other. `packages` is unbound on a preview of the site. */
export const answerPackage = async (
  request: Request, packages?: Packages, fetchImpl: FetchLike = fetch,
): Promise<Response | undefined> => {
  const { pathname } = new URL(request.url)
  if (pathname !== INDEX && !pathname.startsWith('/packages/')) return undefined
  const file = ARCHIVE.exec(pathname)?.[1]
  if (!packages || (pathname !== INDEX && !file)) return answer(404)

  if (file && request.method === 'PUT') {
    if (!await fromReleaseJob(request, fetchImpl)) return answer(401)
    // a version never changes once it is out
    if (!await packages.put(file, request.body, { onlyIf: { etagDoesNotMatch: '*' } })) return answer(409)
    const old = (await newestFirst(packages)).slice(KEPT)
    if (old.length > 0) await packages.delete(old.map(({ key }) => key))
    return answer(201)
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') return answer(405)

  if (file) {
    const archive = await packages.get(file)
    return archive
      ? answer(200, archive.body, {
          'content-type': 'application/zip',
          'content-length': String(archive.size),
          'cache-control': 'public, max-age=31536000, immutable',
          // a browser keeps a part of a file only with one
          etag: `"${file}"`,
        })
      : answer(404)
  }

  const versions = (await newestFirst(packages)).map(({ key, size }) =>
    [key.slice('ftube-'.length, -'.zip'.length), { url: `/packages/${key}`, size }] as const)
  if (!versions[0]) return answer(404)
  return answer(200, JSON.stringify({
    v: 1,
    default: 'ftube',
    packages: { ftube: { latest: versions[0][0], versions: Object.fromEntries(versions) } },
  }), { 'content-type': 'application/json', 'cache-control': 'no-cache' })
}
