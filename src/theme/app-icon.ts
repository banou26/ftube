import type { ThemeMode } from './palette'

import { BRAND_BLACK, BRAND_YELLOW, contrastRatio, generateThemePalette, normalizeHexColor } from './palette.ts'

export type AppIconId = 'default' | 'theme' | 'dark' | 'light'

export type AppIconOption = {
  id: AppIconId
  label: string
  title: string
}

export const APP_ICONS: readonly AppIconOption[] = [
  { id: 'default', label: 'Default icon', title: 'Default' },
  { id: 'theme', label: 'Theme icon', title: 'Theme' },
  { id: 'dark', label: 'Dark icon', title: 'Dark' },
  { id: 'light', label: 'Light icon', title: 'Light' },
]

const APP_ICON_IDS = new Set<string>(APP_ICONS.map(option => option.id))

export const isAppIconId = (value: unknown): value is AppIconId =>
  typeof value === 'string' && APP_ICON_IDS.has(value)

export const coerceAppIcon = (value: unknown): AppIconId =>
  isAppIconId(value) ? value : 'default'

export type AppIconColors = {
  tile: string
  sign: string
  edge?: string
}

/**
 * FTube's sign on its tile, in a square of 32: an F whose lower arm is a play sign. `full` fills the square, for a device
 * that cuts its own shape out of the icon, up to a circle.
 */
export const drawAppIcon = ({ tile, sign, edge }: AppIconColors, full = false) => {
  const letter = `
  <path d="M9.3 24.05V7.95h13.4" fill="none" stroke="${sign}" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round" />
  <path d="M13.5 13.55v7.8l7.2-3.9Z" fill="${sign}" stroke="${sign}" stroke-width="1.6" stroke-linejoin="round" />`
  return full
    ? `
  <rect width="32" height="32" fill="${tile}" />
  <g transform="translate(1.6 1.6) scale(.9)">${letter}
  </g>`
    : `
  <rect x="1" y="1" width="30" height="30" rx="8" fill="${tile}"${edge ? ` stroke="${edge}"` : ''} />${letter}`
}

/** The icon's colors on a page of that `mode`. The browser's tab counts as a light one. */
export const resolveAppIconColors = (id: AppIconId, themeColor?: string, mode: ThemeMode = 'light'): AppIconColors => {
  const color = normalizeHexColor(themeColor)
  if (id === 'dark') {
    const tile = '#141414'
    const sign = !color ? BRAND_YELLOW : contrastRatio(color, tile) >= 3 ? color : generateThemePalette(color, 'dark')['--theme-color']
    return { tile, sign, edge: 'rgba(255,255,255,0.16)' }
  }
  if (id === 'light') {
    const tile = '#f4f4f5'
    const sign = !color ? BRAND_BLACK : contrastRatio(color, tile) >= 3 ? color : generateThemePalette(color, 'light')['--accent']
    return { tile, sign, edge: 'rgba(0,0,0,0.14)' }
  }
  if (id === 'theme' && color) {
    const palette = generateThemePalette(color, mode)
    return { tile: palette['--action-fill'], sign: palette['--action-ink'] }
  }
  return mode === 'dark' ? { tile: BRAND_YELLOW, sign: BRAND_BLACK } : { tile: BRAND_BLACK, sign: BRAND_YELLOW }
}

export const buildAppIconSvg = (id: AppIconId, themeColor?: string, mode?: ThemeMode, full?: boolean): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${drawAppIcon(resolveAppIconColors(id, themeColor, mode), full)}
</svg>
`

export const buildAppIconDataUri = (id: AppIconId, themeColor?: string, mode?: ThemeMode, full?: boolean): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildAppIconSvg(id, themeColor, mode, full))}`

let activeManifestBlobUrl: string | undefined
let activeIconVersion = 0

const revokeManifestBlob = () => {
  if (!activeManifestBlobUrl || typeof URL.revokeObjectURL !== 'function') return
  URL.revokeObjectURL(activeManifestBlobUrl)
  activeManifestBlobUrl = undefined
}

const renderIconPng = (image: HTMLImageElement, size: number): string | undefined => {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.drawImage(image, 0, 0, size, size)
    return canvas.toDataURL('image/png')
  } catch {
    return undefined
  }
}

type ManifestIcon = {
  src: string
  sizes: string
  type: string
  purpose: string
}

const updateManifestLink = (manifestLink: HTMLLinkElement | null, bgColor: string, icons: ManifestIcon[]) => {
  if (!manifestLink || typeof Blob !== 'function' || typeof URL.createObjectURL !== 'function') return
  const origin = typeof location === 'object' && location.origin && location.origin !== 'null'
    ? location.origin
    : ''
  const base = origin ? `${origin}/` : '/'
  const manifest = {
    name: 'FTube',
    short_name: 'FTube',
    description: 'Fast, private YouTube client running in your browser over FKN.',
    id: base,
    start_url: base,
    scope: base,
    display: 'standalone',
    share_target: {
      action: `${base}share`, method: 'GET', enctype: 'application/x-www-form-urlencoded', params: { text: 'text', url: 'url' },
    },
    background_color: bgColor,
    theme_color: bgColor,
    icons,
  }
  const blob = new Blob([JSON.stringify(manifest)], { type: 'application/manifest+json' })
  const nextUrl = URL.createObjectURL(blob)
  revokeManifestBlob()
  activeManifestBlobUrl = nextUrl
  manifestLink.href = nextUrl
}

const replaceHeadLink = (selector: string, attrs: Record<string, string>) => {
  if (typeof document === 'undefined' || !document.head) return
  for (const node of document.querySelectorAll(selector)) node.remove()
  const link = document.createElement('link')
  for (const [key, value] of Object.entries(attrs)) link.setAttribute(key, value)
  document.head.append(link)
}

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const image = new Image()
  image.onload = () => resolve(image)
  image.onerror = reject
  image.src = src
})

export const applyAppIcon = (
  iconId: AppIconId,
  customThemeColor: string | undefined,
  mode: ThemeMode,
) => {
  if (typeof document === 'undefined') return
  const rootStyle = document.documentElement.style
  const { tile, sign, edge } = resolveAppIconColors(iconId, customThemeColor, mode)
  rootStyle.setProperty('--app-icon-fill', tile)
  rootStyle.setProperty('--app-icon-ink', sign)
  rootStyle.setProperty('--app-icon-stroke', edge ?? 'none')

  const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')
  const version = ++activeIconVersion

  if (iconId === 'default') {
    replaceHeadLink('link[rel="icon"][type="image/svg+xml"]', { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' })
    replaceHeadLink('link[rel="icon"]:not([type="image/svg+xml"])', { rel: 'icon', sizes: 'any', href: '/favicon.ico' })
    replaceHeadLink('link[rel="apple-touch-icon"]', { rel: 'apple-touch-icon', href: '/icons/apple-touch-icon.png' })
    revokeManifestBlob()
    if (manifestLink) manifestLink.href = '/app.webmanifest'
    return
  }

  const normalizedCustom = normalizeHexColor(customThemeColor)
  const palette = normalizedCustom ? generateThemePalette(normalizedCustom, mode) : undefined
  const dataUri = buildAppIconDataUri(iconId, normalizedCustom, mode)
  const bgColor = palette?.['--bg-base'] ?? (mode === 'light' ? '#f9f9f9' : '#0f0f0f')
  const svgIcon: ManifestIcon = { src: dataUri, sizes: 'any', type: 'image/svg+xml', purpose: 'any' }

  replaceHeadLink('link[rel="icon"][type="image/svg+xml"]', { rel: 'icon', type: 'image/svg+xml', href: dataUri })
  replaceHeadLink('link[rel="icon"]:not([type="image/svg+xml"])', { rel: 'icon', sizes: 'any', href: dataUri })
  updateManifestLink(manifestLink, bgColor, [svgIcon])

  if (typeof Image !== 'function') return
  void Promise.all([dataUri, buildAppIconDataUri(iconId, normalizedCustom, mode, true)].map(loadImage)).then(([image, full]) => {
    if (version !== activeIconVersion || !image || !full) return
    const png32 = renderIconPng(image, 32)
    if (png32) {
      replaceHeadLink('link[rel="icon"]:not([type="image/svg+xml"])', { rel: 'icon', sizes: '32x32', type: 'image/png', href: png32 })
    }
    const applePng = renderIconPng(full, 180)
    if (applePng) replaceHeadLink('link[rel="apple-touch-icon"]', { rel: 'apple-touch-icon', href: applePng })
    const icons = ([[image, 192, 'any'], [image, 512, 'any'], [full, 512, 'maskable']] as const).flatMap(([from, size, purpose]) => {
      const src = renderIconPng(from, size)
      return src ? [{ src, sizes: `${size}x${size}`, type: 'image/png', purpose }] : []
    })
    updateManifestLink(manifestLink, bgColor, [...icons, svgIcon])
  }).catch(() => {})
}
