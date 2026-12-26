type DocumentPipApi = {
  requestWindow: (options?: { width?: number, height?: number }) => Promise<Window>
}

type WindowWithDocumentPip = Window & {
  documentPictureInPicture?: DocumentPipApi
  MutationObserver?: typeof MutationObserver
}

export type DocumentPipKind = 'short' | 'video'

export type DocumentPipHandle = {
  window: Window
  close: () => void
  syncStyles: () => void
  setKind: (kind: DocumentPipKind) => boolean
}

const DEFAULT_PIP_DIMENSIONS: Record<DocumentPipKind, { width: number, height: number }> = {
  short: { width: 320, height: 568 },
  video: { width: 560, height: 315 },
}

const BASE_CSS = `
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #000000;
}
.pip-stage {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: visible;
  background: #000000;
}
.pip-stage .player-host {
  width: 100%;
  height: 100%;
}
.pip-stage [data-player-root] {
  width: 100%;
  height: 100%;
  aspect-ratio: auto;
  border-radius: 0;
  overflow: visible;
}
`

const readStyleSheetText = (style: HTMLStyleElement): { text: string, ruleCount: number } => {
  try {
    const rules = style.sheet?.cssRules
    if (rules && rules.length > 0) {
      let text = ''
      for (let i = 0; i < rules.length; i += 1) {
        text += `${rules[i]!.cssText}\n`
      }
      return { text, ruleCount: rules.length }
    }
  } catch {
    // Cross-origin or detached stylesheets fall back to textContent below.
  }
  const text = style.textContent ?? ''
  return { text, ruleCount: -1 }
}

const syncRootAttributes = (sourceDoc: Document, pipDoc: Document) => {
  const srcRoot = sourceDoc.documentElement
  const dstRoot = pipDoc.documentElement
  if (srcRoot.dataset.theme !== undefined) dstRoot.dataset.theme = srcRoot.dataset.theme
  else delete dstRoot.dataset.theme
  dstRoot.className = srcRoot.className
  dstRoot.style.cssText = srcRoot.style.cssText
  // FKN's bar variables and Docked root margin do not apply inside the standalone PiP window.
  dstRoot.style.removeProperty('margin-top')
  dstRoot.style.removeProperty('--fkn-inset-top')
  dstRoot.style.removeProperty('--fkn-cover-height')
}

/** Reports whether the Document Picture-in-Picture API is available on `win`. */
export const isDocumentPipSupported = (
  win: Window | undefined = typeof window === 'undefined' ? undefined : window,
): boolean => Boolean(win && typeof (win as WindowWithDocumentPip).documentPictureInPicture?.requestWindow === 'function')

/**
 * Lets a player's video start, get its sound back and change its volume in the small window before anybody has pressed something
 * there. Chrome counts that window as a page of its own: it refuses the first with sound, and pauses the video at the other two
 * (measured 2026-12-26). The tab was pressed, so the video is back there for the moment of such a call.
 */
export const borrowPress = (video: HTMLVideoElement) => {
  if (!isDocumentPipSupported()) return
  const inTab = <Result>(act: () => Result) => {
    const { ownerDocument, parentNode, nextSibling } = video
    if (!parentNode || ownerDocument === document || ownerDocument.defaultView?.navigator.userActivation.hasBeenActive) return act()
    document.body.append(video)
    try {
      return act()
    } finally {
      parentNode.insertBefore(video, nextSibling)
    }
  }
  const { play, muted, volume } = Object.getOwnPropertyDescriptors(HTMLMediaElement.prototype)
  const setInTab = ({ get, set }: PropertyDescriptor) =>
    ({ configurable: true, get, set: (value: unknown) => inTab(() => set!.call(video, value)) })
  Object.defineProperties(video, {
    play: { configurable: true, writable: true, value: () => inTab(() => play.value!.call(video)) },
    muted: setInTab(muted),
    volume: setInTab(volume),
  })
}

/**
 * Opens a Document Picture-in-Picture window, mirrors the page's active styles (including
 * CSSOM-inserted rules), moves `host` into it without remounting the player, and invokes `onClose`
 * when the PiP window closes.
 */
export const openDocumentPipWindow = async ({
  host,
  kind = 'video',
  width,
  height,
  title = kind === 'short' ? 'FTube Shorts' : 'FTube',
  onClose,
  onKeyDown,
  sourceWindow = window,
}: {
  host: HTMLElement
  kind?: DocumentPipKind
  width?: number
  height?: number
  title?: string
  onClose: () => void
  onKeyDown?: (event: KeyboardEvent) => void
  sourceWindow?: Window
}): Promise<DocumentPipHandle | undefined> => {
  const api = (sourceWindow as WindowWithDocumentPip).documentPictureInPicture
  if (!api || typeof api.requestWindow !== 'function') return undefined

  const initialSize = DEFAULT_PIP_DIMENSIONS[kind]
  const pipWin = await api.requestWindow({
    width: width ?? initialSize.width,
    height: height ?? initialSize.height,
  })
  const sourceDoc = sourceWindow.document
  const pipDoc = pipWin.document
  pipDoc.title = title

  const baseStyle = pipDoc.createElement('style')
  baseStyle.dataset.ftubePipBase = 'true'
  baseStyle.textContent = BASE_CSS
  pipDoc.head.append(baseStyle)

  const linkMirrors = new WeakMap<HTMLLinkElement, HTMLLinkElement>()
  const styleMirrors = new WeakMap<HTMLStyleElement, { mirror: HTMLStyleElement, ruleCount: number, text: string }>()

  const syncStyles = () => {
    syncRootAttributes(sourceDoc, pipDoc)

    for (const node of sourceDoc.head.children) {
      if (node.tagName === 'LINK') {
        const link = node as HTMLLinkElement
        if (link.rel !== 'stylesheet') continue
        const href = link.href || link.getAttribute('href') || ''
        let mirror = linkMirrors.get(link)
        if (!mirror) {
          mirror = pipDoc.createElement('link')
          mirror.rel = 'stylesheet'
          if (link.media) mirror.media = link.media
          if (href) mirror.href = href
          pipDoc.head.append(mirror)
          linkMirrors.set(link, mirror)
        } else if (href && mirror.getAttribute('href') !== href) {
          mirror.href = href
        }
      } else if (node.tagName === 'STYLE') {
        const style = node as HTMLStyleElement
        const existing = styleMirrors.get(style)
        if (existing && existing.ruleCount > 0) {
          try {
            if (style.sheet?.cssRules?.length === existing.ruleCount) continue
          } catch {
            // Ignore cross-origin sheets.
          }
        }
        const snapshot = readStyleSheetText(style)
        if (!existing) {
          const mirror = pipDoc.createElement('style')
          if (style.dataset.emotion) mirror.dataset.emotion = style.dataset.emotion
          mirror.textContent = snapshot.text
          pipDoc.head.append(mirror)
          styleMirrors.set(style, { mirror, ruleCount: snapshot.ruleCount, text: snapshot.text })
        } else if (existing.ruleCount !== snapshot.ruleCount || existing.text !== snapshot.text) {
          existing.mirror.textContent = snapshot.text
          existing.ruleCount = snapshot.ruleCount
          existing.text = snapshot.text
        }
      }
    }
  }

  syncStyles()

  const stage = pipDoc.createElement('div')
  stage.className = 'pip-stage'
  stage.dataset.pipKind = kind
  pipDoc.body.append(stage)
  stage.append(host)

  let pendingSync = false
  const scheduleSync = () => {
    if (closed || pendingSync) return
    pendingSync = true
    queueMicrotask(() => {
      pendingSync = false
      if (!closed) syncStyles()
    })
  }

  let closed = false
  let headObserver: MutationObserver | undefined
  let rootObserver: MutationObserver | undefined
  let stageObserver: MutationObserver | undefined

  const Observer = (sourceWindow as WindowWithDocumentPip).MutationObserver
  if (typeof Observer === 'function') {
    const nextHeadObserver = new Observer(scheduleSync)
    nextHeadObserver.observe(sourceDoc.head, { childList: true, subtree: true, characterData: true })
    headObserver = nextHeadObserver

    const nextRootObserver = new Observer(() => {
      if (!closed) syncRootAttributes(sourceDoc, pipDoc)
    })
    nextRootObserver.observe(sourceDoc.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'class', 'style'],
    })
    rootObserver = nextRootObserver

    const nextStageObserver = new Observer(scheduleSync)
    nextStageObserver.observe(stage, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'data-pip-kind'],
    })
    stageObserver = nextStageObserver
  }

  let pendingResize: { width: number, height: number } | undefined
  let resizingProgrammatically = false
  let resizeRetryListenersBound = false

  const clearPendingResize = () => {
    pendingResize = undefined
    if (!resizeRetryListenersBound) return
    resizeRetryListenersBound = false
    pipWin.removeEventListener('pointerdown', retryPendingResize)
    pipWin.removeEventListener('keydown', retryPendingResize)
    pipWin.removeEventListener('resize', onPipWindowResize)
  }

  const attemptResize = (nextWidth: number, nextHeight: number): boolean => {
    if (typeof pipWin.resizeTo !== 'function') return false
    resizingProgrammatically = true
    try {
      pipWin.resizeTo(nextWidth, nextHeight)
      clearPendingResize()
      return true
    } catch {
      // Browsers may reject programmatic Document PiP resizes outside a user gesture.
      return false
    } finally {
      resizingProgrammatically = false
    }
  }

  function retryPendingResize () {
    if (closed || !pendingResize) {
      clearPendingResize()
      return
    }
    const target = pendingResize
    // Try once on user activation and clear either way so manual window sizing is respected afterward.
    attemptResize(target.width, target.height)
    clearPendingResize()
  }

  function onPipWindowResize () {
    if (!resizingProgrammatically) clearPendingResize()
  }

  const setKind = (nextKind: DocumentPipKind): boolean => {
    if (closed) return false
    stage.dataset.pipKind = nextKind
    syncStyles()
    const nextSize = DEFAULT_PIP_DIMENSIONS[nextKind]
    if (attemptResize(nextSize.width, nextSize.height)) return true
    if (typeof pipWin.resizeTo !== 'function') return false
    pendingResize = nextSize
    if (!resizeRetryListenersBound) {
      resizeRetryListenersBound = true
      pipWin.addEventListener('pointerdown', retryPendingResize)
      pipWin.addEventListener('keydown', retryPendingResize)
      pipWin.addEventListener('resize', onPipWindowResize)
    }
    return false
  }

  // Production Emotion inserts rules via CSSStyleSheet.insertRule without mutating DOM nodes.
  const rulePoll = sourceWindow.setInterval(() => {
    if (!closed) syncStyles()
  }, 250)

  const handleKeyDown = (event: KeyboardEvent) => {
    onKeyDown?.(event)
  }
  if (onKeyDown) pipWin.addEventListener('keydown', handleKeyDown)

  const cleanup = () => {
    if (closed) return
    closed = true
    clearPendingResize()
    headObserver?.disconnect()
    rootObserver?.disconnect()
    stageObserver?.disconnect()
    sourceWindow.clearInterval(rulePoll)
    pipWin.removeEventListener('pagehide', onPipPageHide)
    sourceWindow.removeEventListener('pagehide', close)
    if (onKeyDown) pipWin.removeEventListener('keydown', handleKeyDown)
    onClose()
  }

  const onPipPageHide = () => cleanup()
  const close = () => {
    cleanup()
    try {
      if (!pipWin.closed) pipWin.close()
    } catch {
      // Ignore windows already torn down by the host browser.
    }
  }

  pipWin.addEventListener('pagehide', onPipPageHide)
  sourceWindow.addEventListener('pagehide', close)

  return { window: pipWin, close, syncStyles, setKind }
}
