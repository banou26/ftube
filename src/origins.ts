/** FTube's address. */
export const FTUBE_ORIGIN = 'https://ftube.fkn.app'

// the second is the address FTube had beside it until December 2026, which older links name
const FTUBE_HOSTNAMES = ['ftube.fkn.app', 'youtube.fkn.app']

/** Address bars can omit the scheme when showing a link. */
export const parseLink = (text: string): URL | undefined => {
  try {
    const url = new URL(text.trim().replace(/^(?!https?:\/\/)/i, 'https://'))
    return url.username || url.password ? undefined : url
  } catch {
    return undefined
  }
}

/** Whether a link to `hostname` is one to FTube. */
export const isFtubeHostname = (hostname: string): boolean =>
  FTUBE_HOSTNAMES.includes(hostname.trim().toLowerCase())

/** Returns true when `hostname` is an ephemeral FKN package sandbox host (`*.sdbx.app` or `*.sdbx.localhost`). */
export const isSandboxHostname = (hostname: string): boolean => {
  const host = hostname.trim().toLowerCase()
  return host === 'sdbx.app' || host.endsWith('.sdbx.app') || host.endsWith('.sdbx.localhost')
}

/** fkn.app's address for FTube's npm package: it runs the package in a sandbox origin no guest can open by itself. */
export const FTUBE_PACKAGE_APP = 'https://fkn.app/app/npm:@banou/ftube'

/**
 * Where a party link opens. Social presence works only in a room of the app's own scope, so a guest has to open FTube
 * where the host opened the room: its own origin, or inside fkn.app's sandbox the package's fkn.app address, which
 * deep links to the route and passes the fragment through.
 */
export const partyOrigin = (location: Pick<Location, 'origin' | 'hostname'>): string => {
  const host = location.hostname.trim().toLowerCase()
  return host === 'sdbx.app' || host.endsWith('.sdbx.app') ? FTUBE_PACKAGE_APP : location.origin
}

/** `partyOrigin` of this page for a link that goes through Social, which takes only https: any other page names the share site. */
export const partyShareOrigin = (): string => {
  if (typeof window === 'undefined') return FTUBE_ORIGIN
  const origin = partyOrigin(window.location)
  return origin.startsWith('https://') ? origin : FTUBE_ORIGIN
}
