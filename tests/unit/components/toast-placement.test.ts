import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

vi.mock('@emotion/react', () => ({ css: () => '' }))
vi.mock('@emotion/react/jsx-runtime', () => ({ jsx: () => 'list', jsxs: () => 'list' }))
vi.mock('@emotion/react/jsx-dev-runtime', () => ({ jsxDEV: () => 'list' }))
vi.mock('preact/compat', () => ({ createPortal: (children: unknown, target: unknown) => ({ children, target }) }))
vi.mock('preact/hooks', () => ({
  useEffect: () => {},
  useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
}))

const state = vi.hoisted(() => ({
  fullscreen: null as object | null,
}))

vi.mock('../../../src/player/fullscreen', () => ({
  getFullscreenElement: () => state.fullscreen,
  subscribeFullscreen: () => () => {},
}))

const { dismissToast, showToast, Toasts } = await import('../../../src/components/ui/toast')

describe('where the toasts are drawn', () => {
  let id = 0

  beforeEach(() => {
    vi.useFakeTimers()
    state.fullscreen = null
    id = showToast('Link copied to clipboard')
  })

  afterEach(() => {
    dismissToast(id)
    vi.useRealTimers()
  })

  it('on the page while not in fullscreen', () => {
    expect(Toasts()).toBe('list')
  })

  it('on the full screen element when fullscreen is active', () => {
    state.fullscreen = { name: 'fullscreen' }
    expect(Toasts()).toEqual({ children: 'list', target: state.fullscreen })
  })
})
