import { describe, expect, it, vi } from 'vite-plus/test'

import { isDocumentPipSupported, openDocumentPipWindow } from '../../../src/player/document-pip'

type MockStyle = {
  cssText: string
  removeProperty: (name: string) => string
}

type MockEl = {
  tagName: string
  rel?: string
  href?: string
  media?: string
  className: string
  textContent: string
  dataset: Record<string, string>
  style: MockStyle
  children: MockEl[]
  sheet?: { cssRules: { cssText: string }[] }
  getAttribute: (name: string) => string | null
  append: (...nodes: MockEl[]) => void
}

const createMockStyle = (): MockStyle => ({
  cssText: '',
  removeProperty (name: string) {
    const target = name.trim().toLowerCase()
    let removed = ''
    const kept: string[] = []
    for (const part of this.cssText.split(';')) {
      const trimmed = part.trim()
      if (!trimmed) continue
      const colon = trimmed.indexOf(':')
      if (colon === -1) {
        kept.push(trimmed)
        continue
      }
      const prop = trimmed.slice(0, colon).trim().toLowerCase()
      if (prop === target) {
        removed = trimmed.slice(colon + 1).trim()
      } else {
        kept.push(trimmed)
      }
    }
    this.cssText = kept.length > 0 ? `${kept.join('; ')};` : ''
    return removed
  },
})

const createMockElement = (tag: string): MockEl => {
  const el: MockEl = {
    tagName: tag.toUpperCase(),
    className: '',
    textContent: '',
    dataset: {},
    style: createMockStyle(),
    children: [],
    getAttribute (name: string) {
      return name === 'href' ? (this.href ?? null) : null
    },
    append (...nodes: MockEl[]) {
      this.children.push(...nodes)
    },
  }
  return el
}

const createMockDocument = () => ({
  title: '',
  documentElement: createMockElement('html'),
  head: createMockElement('head'),
  body: createMockElement('body'),
  createElement: createMockElement,
})

const createMockWindow = (doc: ReturnType<typeof createMockDocument>) => {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  let closed = false
  let nextTimer = 1
  const clearedIntervals: number[] = []
  const resizeCalls: [number, number][] = []
  let throwOnResize = false
  const win = {
    document: doc,
    get closed () {
      return closed
    },
    setInterval: () => nextTimer++,
    clearInterval: (id: number) => clearedIntervals.push(id),
    resizeTo (width: number, height: number) {
      resizeCalls.push([width, height])
      if (throwOnResize) throw new Error('resize unsupported')
    },
    setThrowOnResize (value: boolean) {
      throwOnResize = value
    },
    resizeCalls,
    addEventListener (type: string, listener: (event: unknown) => void) {
      let set = listeners.get(type)
      if (!set) {
        set = new Set()
        listeners.set(type, set)
      }
      set.add(listener)
    },
    removeEventListener (type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener)
    },
    dispatch (type: string, event: Record<string, unknown> = {}) {
      for (const listener of Array.from(listeners.get(type) ?? [])) listener({ type, ...event })
    },
    close () {
      if (closed) return
      closed = true
      this.dispatch('pagehide')
    },
    listenerCount: (type: string) => listeners.get(type)?.size ?? 0,
    clearedIntervals,
  }
  return win
}

describe('document picture-in-picture helpers', () => {
  it('detects documentPictureInPicture support only when requestWindow is available', () => {
    expect(isDocumentPipSupported({} as Window)).toBe(false)
    expect(isDocumentPipSupported({ documentPictureInPicture: {} } as unknown as Window)).toBe(false)
    expect(isDocumentPipSupported({
      documentPictureInPicture: { requestWindow: async () => ({} as Window) },
    } as unknown as Window)).toBe(true)
  })

  it('mirrors links and CSSOM style rules, mounts host, forwards keydown, and cleans up once', async () => {
    const srcDoc = createMockDocument()
    srcDoc.documentElement.dataset.theme = 'dark'
    srcDoc.documentElement.className = 'custom-root'
    srcDoc.documentElement.style.cssText = '--accent: #fff;'

    const link = createMockElement('link')
    link.rel = 'stylesheet'
    link.href = 'https://youtube.fkn.app/assets/index.css'
    const speedyStyle = createMockElement('style')
    speedyStyle.dataset.emotion = 'css'
    speedyStyle.textContent = ''
    speedyStyle.sheet = { cssRules: [{ cssText: '.css-abc { color: red; }' }] }
    srcDoc.head.append(link, speedyStyle)

    const pipDoc = createMockDocument()
    const pipWin = createMockWindow(pipDoc)
    const srcWin = createMockWindow(srcDoc) as ReturnType<typeof createMockWindow> & {
      documentPictureInPicture?: { requestWindow: (opts?: { width?: number, height?: number }) => Promise<unknown> }
    }
    const requestWindow = vi.fn().mockResolvedValue(pipWin)
    srcWin.documentPictureInPicture = { requestWindow }

    const host = createMockElement('div') as unknown as HTMLElement
    const onClose = vi.fn()
    const onKeyDown = vi.fn()

    const handle = await openDocumentPipWindow({
      host,
      width: 320,
      height: 568,
      title: 'Vertical Short One',
      onClose,
      onKeyDown,
      sourceWindow: srcWin as unknown as Window,
    })

    expect(requestWindow).toHaveBeenCalledWith({ width: 320, height: 568 })
    expect(handle).toBeDefined()
    expect(pipDoc.title).toBe('Vertical Short One')
    expect(pipDoc.documentElement.dataset.theme).toBe('dark')
    expect(pipDoc.documentElement.className).toBe('custom-root')
    expect(pipDoc.head.children.some(el => el.tagName === 'LINK' && el.href === 'https://youtube.fkn.app/assets/index.css')).toBe(true)
    expect(pipDoc.head.children.some(el => el.tagName === 'STYLE' && el.textContent.includes('.css-abc { color: red; }'))).toBe(true)

    const stage = pipDoc.body.children[0]
    expect(stage?.className).toBe('pip-stage')
    expect(stage?.children[0]).toBe(host)

    // Newly inserted Emotion CSSOM rules propagate on syncStyles().
    speedyStyle.sheet.cssRules.push({ cssText: '.css-def { opacity: 1; }' })
    handle!.syncStyles()
    expect(pipDoc.head.children.some(el => el.tagName === 'STYLE' && el.textContent.includes('.css-def { opacity: 1; }'))).toBe(true)

    pipWin.dispatch('keydown', { key: 'ArrowDown' })
    expect(onKeyDown).toHaveBeenCalledWith(expect.objectContaining({ key: 'ArrowDown' }))

    handle!.close()
    handle!.close()
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(pipWin.closed).toBe(true)
    expect(pipWin.listenerCount('keydown')).toBe(0)
    expect(srcWin.clearedIntervals.length).toBe(1)
  })

  it('defaults PiP size by kind, sets data-pip-kind, leaves progress controls unhidden, and resizes on setKind', async () => {
    const srcDoc = createMockDocument()
    const pipDoc = createMockDocument()
    const pipWin = createMockWindow(pipDoc)
    const srcWin = createMockWindow(srcDoc) as ReturnType<typeof createMockWindow> & {
      documentPictureInPicture?: { requestWindow: (opts?: { width?: number, height?: number }) => Promise<unknown> }
    }
    const requestWindow = vi.fn().mockResolvedValue(pipWin)
    srcWin.documentPictureInPicture = { requestWindow }

    const host = createMockElement('div') as unknown as HTMLElement
    const handle = await openDocumentPipWindow({
      host,
      kind: 'video',
      title: 'Standard Video',
      onClose: () => {},
      sourceWindow: srcWin as unknown as Window,
    })

    expect(requestWindow).toHaveBeenCalledWith({ width: 560, height: 315 })
    const stage = pipDoc.body.children[0]
    expect(stage?.dataset.pipKind).toBe('video')

    const baseStyle = pipDoc.head.children.find(el => el.tagName === 'STYLE' && el.dataset.ftubePipBase === 'true')
    expect(baseStyle?.textContent).toContain('.pip-stage [data-player-root]')
    expect(baseStyle?.textContent).not.toContain(".pip-stage[data-pip-kind='short']")
    expect(baseStyle?.textContent).not.toMatch(/\.pip-stage\s*\.bar\s*\{\s*display:\s*none/)

    handle!.setKind('short')
    expect(stage?.dataset.pipKind).toBe('short')
    expect(pipWin.resizeCalls).toContainEqual([320, 568])

    pipWin.setThrowOnResize(true)
    expect(handle!.setKind('video')).toBe(false)
    expect(stage?.dataset.pipKind).toBe('video')
    expect(pipWin.resizeCalls).toContainEqual([560, 315])
    expect(pipWin.listenerCount('pointerdown')).toBe(1)

    // Once user activation permits resizing again, the next pointerdown retries the pending size and cleans up listeners.
    pipWin.setThrowOnResize(false)
    pipWin.dispatch('pointerdown')
    expect(pipWin.resizeCalls.filter(([w, h]) => w === 560 && h === 315).length).toBe(2)
    expect(pipWin.listenerCount('pointerdown')).toBe(0)

    // Closing cleans up armed resize retry listeners even when no gesture fired yet.
    pipWin.setThrowOnResize(true)
    expect(handle!.setKind('short')).toBe(false)
    expect(pipWin.listenerCount('pointerdown')).toBe(1)
    handle!.close()
    expect(pipWin.listenerCount('pointerdown')).toBe(0)
    expect(pipWin.listenerCount('keydown')).toBe(0)
    expect(pipWin.listenerCount('resize')).toBe(0)

    const shortPipDoc = createMockDocument()
    const shortPipWin = createMockWindow(shortPipDoc)
    requestWindow.mockResolvedValueOnce(shortPipWin)
    const shortHandle = await openDocumentPipWindow({
      host,
      kind: 'short',
      title: 'Vertical Short',
      onClose: () => {},
      sourceWindow: srcWin as unknown as Window,
    })
    expect(requestWindow).toHaveBeenLastCalledWith({ width: 320, height: 568 })
    expect(shortPipDoc.body.children[0]?.dataset.pipKind).toBe('short')
    shortHandle!.close()
  })

  it('strips FKN top bar styles from the PiP root on open, syncStyles, and root style mutations', async () => {
    const srcDoc = createMockDocument()
    srcDoc.documentElement.dataset.theme = 'dark'
    srcDoc.documentElement.style.cssText = '--accent: #fff; margin-top: 40px !important; --fkn-inset-top: 40px; --fkn-cover-height: 16px;'

    const observerCallbacks: (() => void)[] = []
    class MockMutationObserver {
      constructor (callback: () => void) {
        observerCallbacks.push(callback)
      }
      observe () {}
      disconnect () {}
    }

    const pipDoc = createMockDocument()
    const pipWin = createMockWindow(pipDoc)
    const srcWin = createMockWindow(srcDoc) as ReturnType<typeof createMockWindow> & {
      documentPictureInPicture?: { requestWindow: (opts?: { width?: number, height?: number }) => Promise<unknown> }
      MutationObserver?: typeof MockMutationObserver
    }
    srcWin.MutationObserver = MockMutationObserver
    srcWin.documentPictureInPicture = { requestWindow: vi.fn().mockResolvedValue(pipWin) }

    const host = createMockElement('div') as unknown as HTMLElement
    const handle = await openDocumentPipWindow({
      host,
      kind: 'video',
      title: 'Docked Inset Strip Test',
      onClose: () => {},
      sourceWindow: srcWin as unknown as Window,
    })

    expect(pipDoc.documentElement.style.cssText).toContain('--accent: #fff')
    expect(pipDoc.documentElement.style.cssText).not.toContain('margin-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-inset-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-cover-height')

    srcDoc.documentElement.style.cssText = '--accent: #0f0; margin-top: 48px !important; --fkn-inset-top: 48px; --fkn-cover-height: 24px;'
    handle!.syncStyles()
    expect(pipDoc.documentElement.style.cssText).toContain('--accent: #0f0')
    expect(pipDoc.documentElement.style.cssText).not.toContain('margin-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-inset-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-cover-height')

    // Trigger root observer callback (second registered observer in openDocumentPipWindow).
    srcDoc.documentElement.style.cssText = '--accent: #00f; margin-top: 40px !important; --fkn-inset-top: 40px; --fkn-cover-height: 16px;'
    observerCallbacks[1]?.()
    expect(pipDoc.documentElement.style.cssText).toContain('--accent: #00f')
    expect(pipDoc.documentElement.style.cssText).not.toContain('margin-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-inset-top')
    expect(pipDoc.documentElement.style.cssText).not.toContain('--fkn-cover-height')

    handle!.close()
  })
})
