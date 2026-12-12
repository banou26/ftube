/** Primary canonical FTube web origin advertised in manifests, docs, and embed defaults. */
export const FTUBE_PRIMARY_ORIGIN = 'https://ftube.fkn.app'

/** Origin used for external share links and preserved as a first-class live web origin. */
export const FTUBE_SHARE_ORIGIN = 'https://youtube.fkn.app'

/** First-party public web origins serving the FTube app. */
export const FTUBE_ORIGINS = [FTUBE_PRIMARY_ORIGIN, FTUBE_SHARE_ORIGIN] as const

/** Hostnames accepted as first-party FTube origins across middleware and metadata helpers. */
export const FTUBE_HOSTNAMES = new Set(['ftube.fkn.app', 'youtube.fkn.app'])

/** Returns true when `hostname` identifies one of FTube's public `*.fkn.app` origins. */
export const isFtubeHostname = (hostname: string): boolean =>
  FTUBE_HOSTNAMES.has(hostname.trim().toLowerCase())

/** Returns true when `hostname` is an ephemeral FKN package sandbox host (`*.sdbx.app` or `*.sdbx.localhost`). */
export const isSandboxHostname = (hostname: string): boolean => {
  const host = hostname.trim().toLowerCase()
  return host === 'sdbx.app' || host.endsWith('.sdbx.app') || host.endsWith('.sdbx.localhost')
}
