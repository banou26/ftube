import { createHash } from 'node:crypto'
import { posix } from 'node:path'

/** Minimal chunk shape read and updated when post-hash `generateBundle` hooks mutate chunk code. */
export type BundleChunk = {
  type: 'chunk'
  fileName: string
  code: string
  imports: string[]
  dynamicImports: string[]
  sourcemapFileName?: string | null
}

/** Minimal emitted asset shape (HTML, importmap.json, source maps) updated when chunks are re-hashed. */
export type BundleAsset = {
  type: 'asset'
  fileName: string
  source: string | Uint8Array
}

/** Union of bundle entries inspected by `rehashMutatedChunks`. */
export type BundleEntry = BundleChunk | BundleAsset

/** Mutable Rollup/Rolldown `generateBundle` output map keyed by bundle-relative fileName. */
export type MutableBundle = Record<string, BundleEntry>

const HASHED_FILE_RE = /^(.+-)([\w-]{8})(\.[^./]+)$/
const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi
const ATTR_TAG_RE = /<(?:script|link)\b[^>]*>/gi
const ATTR_URL_RE = /\b(src|href)=(["'])\/([^"']+)\2/g

const decoder = new TextDecoder()

const assetText = (source: string | Uint8Array): string => (
  typeof source === 'string' ? source : decoder.decode(source)
)

const sha256Short = (input: string): string => (
  createHash('sha256').update(input).digest('base64url').slice(0, 8)
)

const rewritePublicPath = (path: string, renames: ReadonlyMap<string, string>): string => {
  if (!path.startsWith('/')) return path
  const next = renames.get(path.slice(1))
  return next ? `/${next}` : path
}

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const mapKeysWithoutSlash = (bundle: MutableBundle): Set<string> => {
  const keys = new Set<string>()
  const importMapAsset = bundle['importmap.json']
  if (importMapAsset?.type !== 'asset') return keys
  try {
    const parsed = JSON.parse(assetText(importMapAsset.source)) as { imports?: unknown }
    if (parsed.imports && typeof parsed.imports === 'object') {
      for (const key of Object.keys(parsed.imports)) {
        if (key.startsWith('/')) keys.add(key.slice(1))
      }
    }
  } catch {
    // Ignore malformed importmap.json here; rewriteImportMapJson surfaces real errors if reached.
  }
  return keys
}

const pickUniqueHashName = (
  oldName: string,
  code: string,
  usedNames: Set<string>,
): string => {
  const match = HASHED_FILE_RE.exec(oldName)
  if (!match) {
    throw new Error(`rehashMutatedChunks: mutated chunk "${oldName}" does not carry an 8-char hash`)
  }
  const prefix = match[1]!
  const ext = match[3]!
  for (let attempt = 0; ; attempt++) {
    const digest = sha256Short(attempt === 0 ? code : `${code}\0${attempt}`)
    const candidate = `${prefix}${digest}${ext}`
    // Reject keeping oldName so a post-hash rewrite can never collide with an earlier immutable CDN object.
    if (candidate !== oldName && !usedNames.has(candidate)) {
      usedNames.add(candidate)
      return candidate
    }
  }
}

/**
 * Rewrites ONLY the target values inside an import map JSON string after chunks were renamed (`oldName -> newName`),
 * preserving every import specifier key so existing static/dynamic imports keep resolving cleanly. If a renamed
 * chunk had no mapping pointing to its old name, an entry `'/' + oldName: '/' + newName` is added.
 */
export const rewriteImportMapJson = (
  rawJson: string,
  renames: ReadonlyMap<string, string>,
): string => {
  if (renames.size === 0) return rawJson
  const parsed = JSON.parse(rawJson) as { imports?: Record<string, string>, [key: string]: unknown }
  const imports = parsed.imports
  if (!imports || typeof imports !== 'object') return rawJson

  const covered = new Set<string>()
  for (const [specifier, target] of Object.entries(imports)) {
    if (typeof target !== 'string') continue
    const relTarget = target.startsWith('/') ? target.slice(1) : target
    const next = renames.get(relTarget)
    if (next) {
      imports[specifier] = target.startsWith('/') ? `/${next}` : next
      covered.add(relTarget)
    }
  }

  for (const [oldName, newName] of renames) {
    if (!covered.has(oldName)) {
      imports[`/${oldName}`] = `/${newName}`
    }
  }
  return JSON.stringify(parsed)
}

const rewriteHtmlAsset = (html: string, renames: ReadonlyMap<string, string>): string => {
  let next = html.replace(SCRIPT_TAG_RE, (full, attrs: string, body: string) => {
    if (/(?:^|\s)type\s*=\s*(?:"importmap"|'importmap'|importmap(?=\s|$))/i.test(attrs)) {
      return `<script${attrs}>${rewriteImportMapJson(body, renames)}</script>`
    }
    if (/(?:^|\s)id\s*=\s*(?:"lazy-code"|'lazy-code'|lazy-code(?=\s|$))/i.test(attrs)) {
      const list = JSON.parse(body) as unknown
      if (Array.isArray(list)) {
        const updated = list.map(item => (typeof item === 'string' ? rewritePublicPath(item, renames) : item))
        return `<script${attrs}>${JSON.stringify(updated)}</script>`
      }
    }
    if (/(?:^|\s)id\s*=\s*(?:"route-preload"|'route-preload'|route-preload(?=\s|$))/i.test(attrs)) {
      const mapping = JSON.parse(body) as unknown
      if (mapping && typeof mapping === 'object' && !Array.isArray(mapping)) {
        const updated: Record<string, unknown> = {}
        for (const [route, value] of Object.entries(mapping as Record<string, unknown>)) {
          updated[route] = Array.isArray(value)
            ? value.map(item => (typeof item === 'string' ? rewritePublicPath(item, renames) : item))
            : value
        }
        return `<script${attrs}>${JSON.stringify(updated)}</script>`
      }
    }
    return full
  })

  next = next.replace(ATTR_TAG_RE, tag => (
    tag.replace(ATTR_URL_RE, (full, attr: string, quote: string, path: string) => {
      const updated = renames.get(path)
      return updated ? `${attr}=${quote}/${updated}${quote}` : full
    })
  ))
  return next
}

/**
 * Computes fresh SHA-256 filenames for any chunk whose `code` changed after Rolldown hashed filenames (when
 * `generateBundle` preload or CSS rewrites mutate a chunk without rehashing it under immutable caching). Updates
 * `fileName` in place (Rolldown treats `delete bundle[k]` + `bundle[newKey]` as deletion/ignored assignment), plus
 * source maps, `chunk.imports` / `chunk.dynamicImports`, `importmap.json`, and HTML assets.
 */
export const rehashMutatedChunks = (
  bundle: MutableBundle,
  preChunkCode: ReadonlyMap<string, string>,
): Map<string, string> => {
  const renames = new Map<string, string>()
  if (preChunkCode.size === 0) return renames

  const chunksByOldName = new Map<string, BundleChunk>()
  const mutated: string[] = []
  for (const entry of Object.values(bundle)) {
    if (entry.type !== 'chunk') continue
    chunksByOldName.set(entry.fileName, entry)
    const before = preChunkCode.get(entry.fileName)
    if (before !== undefined && entry.code !== before) {
      mutated.push(entry.fileName)
    }
  }
  if (mutated.length === 0) return renames
  mutated.sort()

  const usedNames = new Set<string>([
    ...Object.values(bundle).map(entry => entry.fileName),
    ...mapKeysWithoutSlash(bundle),
  ])

  for (const oldName of mutated) {
    const chunk = chunksByOldName.get(oldName)
    if (!chunk) continue
    const newName = pickUniqueHashName(oldName, chunk.code, usedNames)
    renames.set(oldName, newName)
  }

  for (const [oldName, newName] of renames) {
    const chunk = chunksByOldName.get(oldName)
    if (!chunk) continue
    chunk.fileName = newName

    const oldMapName = chunk.sourcemapFileName ?? (`${oldName}.map` in bundle ? `${oldName}.map` : undefined)
    if (oldMapName) {
      const mapEntry = Object.values(bundle).find(entry => entry.type === 'asset' && entry.fileName === oldMapName)
      const newMapName = `${newName}.map`
      chunk.sourcemapFileName = newMapName
      if (mapEntry?.type === 'asset') {
        mapEntry.fileName = newMapName
      }
      const oldMapBase = posix.basename(oldMapName)
      const newMapBase = posix.basename(newMapName)
      chunk.code = chunk.code.replace(
        new RegExp(`(//#\\s*sourceMappingURL=)${escapeRegExp(oldMapBase)}\\s*$`),
        `$1${newMapBase}`,
      )
    }
  }

  for (const entry of Object.values(bundle)) {
    if (entry.type === 'chunk') {
      entry.imports = entry.imports.map(dep => renames.get(dep) ?? dep)
      entry.dynamicImports = entry.dynamicImports.map(dep => renames.get(dep) ?? dep)
    }
  }

  const importMapAsset = bundle['importmap.json']
  if (importMapAsset?.type === 'asset') {
    importMapAsset.source = rewriteImportMapJson(assetText(importMapAsset.source), renames)
  }

  for (const entry of Object.values(bundle)) {
    if (entry.type === 'asset' && entry.fileName.endsWith('.html')) {
      entry.source = rewriteHtmlAsset(assetText(entry.source), renames)
    }
  }

  return renames
}
