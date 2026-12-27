import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.mock('@emotion/react', () => ({ css: () => '' }))
vi.mock('@emotion/react/jsx-runtime', () => ({ jsx: () => 'list', jsxs: () => 'list' }))
vi.mock('@emotion/react/jsx-dev-runtime', () => ({ jsxDEV: () => 'list' }))
vi.mock('preact/compat', () => ({ createPortal: (children: unknown, target: unknown) => ({ children, target }) }))
vi.mock('preact/hooks', () => ({
  useEffect: () => {},
  useLayoutEffect: (effect: () => void) => effect(),
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
}))

const state = vi.hoisted(() => ({
  fullscreen: null as object | null,
  inDocumentPip: false,
  hostDocument: undefined as unknown,
  styleSyncs: 0,
}))

vi.mock('../../../src/player/fullscreen', () => ({
  getFullscreenElement: () => state.fullscreen,
  subscribeFullscreen: () => () => {},
}))
vi.mock('../../../src/player/session', () => ({
  usePlayerSession: () => ({ inDocumentPip: state.inDocumentPip }),
  playerHost: () => ({ ownerDocument: state.hostDocument }),
  syncDocumentPipStyles: () => {
    state.styleSyncs += 1
  },
}))

const { dismissToast, showToast, Toasts } = await import('../../../src/components/ui/toast')

const fakeDocument = (focused: boolean, hidden = false) => ({ body: { name: 'body' }, hidden, hasFocus: () => focused })

describe('where the toasts are drawn', () => {
  const page = fakeDocument(false)
  let id = 0

  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('document', page)
    state.fullscreen = null
    state.inDocumentPip = false
    state.hostDocument = page
    state.styleSyncs = 0
    id = showToast('Link copied to clipboard')
  })

  afterEach(() => {
    dismissToast(id)
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('on the page while the player is in it', () => {
    expect(Toasts()).toBe('list')
    expect(state.styleSyncs).toBe(0)
  })

  it('in the Document PiP window while that window has the focus, and on the page once it has lost it', () => {
    const pip = fakeDocument(true)
    state.inDocumentPip = true
    state.hostDocument = pip
    expect(Toasts()).toEqual({ children: 'list', target: pip.body })
    state.hostDocument = fakeDocument(false)
    expect(Toasts()).toBe('list')
  })

  // Mutation: look at the focus alone, and a notice goes unseen while the window plays beside another tab or app
  it('in the Document PiP window while the page is hidden, whatever has the focus', () => {
    vi.stubGlobal('document', fakeDocument(false, true))
    const pip = fakeDocument(false)
    state.inDocumentPip = true
    state.hostDocument = pip
    expect(Toasts()).toEqual({ children: 'list', target: pip.body })
  })

  it('brings the page\'s styles into the Document PiP window as it draws there, and only there', () => {
    state.inDocumentPip = true
    state.hostDocument = fakeDocument(true)
    Toasts()
    expect(state.styleSyncs).toBe(1)
    state.hostDocument = fakeDocument(false)
    Toasts()
    expect(state.styleSyncs).toBe(1)
  })

  it('on the full screen element even with a Document PiP window focused', () => {
    state.fullscreen = { name: 'fullscreen' }
    state.inDocumentPip = true
    state.hostDocument = fakeDocument(true)
    expect(Toasts()).toEqual({ children: 'list', target: state.fullscreen })
    expect(state.styleSyncs).toBe(0)
  })
})
