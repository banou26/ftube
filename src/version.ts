const COMMIT_HASH_RE = /^[0-9a-f]{7,40}$/i

/** Normalizes a full or short git commit SHA to a 7-character lowercase hex hash. */
export const normalizeCommitHash = (raw?: string | null): string | undefined => {
  const trimmed = raw?.trim()
  if (!trimmed || !COMMIT_HASH_RE.test(trimmed)) return undefined
  return trimmed.slice(0, 7).toLowerCase()
}

/** Short git commit hash injected at build time, falling back to `dev` outside git/CI. */
export const APP_COMMIT_HASH: string =
  normalizeCommitHash(typeof import.meta.env !== 'undefined' ? import.meta.env.VITE_APP_COMMIT_HASH : undefined) ?? 'dev'
