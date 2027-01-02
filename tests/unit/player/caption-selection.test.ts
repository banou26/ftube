import type { CaptionPick } from '../../../src/frame/captions'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { createCaptionSelection } from '../../../src/player/caption-selection'
import { showToast } from '../../../src/components/ui/toast'
import { updateSettings } from '../../../src/settings'

vi.mock('../../../src/components/ui/toast', () => ({ showToast: vi.fn() }))
vi.mock('../../../src/settings', () => ({
  getSettings: () => ({ captionsLanguage: 'en', captionsSecondLanguage: 'fr' }),
  updateSettings: vi.fn(),
}))

const english = { trackId: 'original' }
const both = { ...english, translateTo: 'fr', withOriginal: true }
const player = () => ({
  captionTracks: [{ id: english.trackId, languageCode: 'en', label: 'English', auto: false, translatable: true }],
  translationLanguages: [{ languageCode: 'fr', label: 'French' }],
  selectCaption: vi.fn(async (_id?: string, _language?: string, _both?: boolean) => {}),
})

describe('selecting subtitles in Watch and Shorts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('navigator', { language: 'en' })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('does not save a pending pair until it is shown, and returning to one line clears the second choice', async () => {
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    const source = player()
    captions.start(source, english)
    captions.choose(both)
    expect(render).toHaveBeenLastCalledWith(english)
    expect(updateSettings).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(render).toHaveBeenLastCalledWith(both)
    expect(updateSettings).toHaveBeenLastCalledWith({ captionsEnabled: true, captionsLanguage: 'en', captionsSecondLanguage: 'fr' })
    captions.choose({ ...english, translateTo: 'fr' })
    await Promise.resolve()
    expect(updateSettings).toHaveBeenLastCalledWith({ captionsEnabled: true, captionsLanguage: 'fr', captionsSecondLanguage: undefined })
  })

  it('falls back to the original when opening a saved pair fails and leaves the saved languages alone', async () => {
    const source = player()
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    source.selectCaption.mockRejectedValueOnce(new Error('Unavailable'))
    captions.start(source, both)
    await Promise.resolve()
    expect(render).toHaveBeenLastCalledWith(english)
    expect(source.selectCaption).toHaveBeenLastCalledWith('original', undefined, undefined)
    expect(updateSettings).not.toHaveBeenCalled()
    expect(showToast).not.toHaveBeenCalled()
  })

  it('keeps the pair for the next CC press when restoring it only loaded the source', async () => {
    const source = player()
    const captions = createCaptionSelection(vi.fn())
    source.selectCaption.mockRejectedValueOnce(new Error('Unavailable'))
    captions.start(source, both)
    await Promise.resolve()
    captions.toggle()
    captions.toggle()
    expect(source.selectCaption).toHaveBeenLastCalledWith('original', 'fr', true)
  })

  it('can turn CC off while the saved second language is loading', async () => {
    const source = player()
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    captions.start(source, undefined)
    captions.toggle()
    captions.toggle()
    await Promise.resolve()
    expect(source.selectCaption).toHaveBeenLastCalledWith(undefined, undefined, undefined)
    expect(render).toHaveBeenLastCalledWith(undefined)
    expect(updateSettings).toHaveBeenLastCalledWith({ captionsEnabled: false })
  })

  it.each(['stay', 'off', 'swipe'])('tries a delayed second line once, only for a current pick (%s)', async action => {
    vi.useFakeTimers()
    try {
      const source = player()
      const render = vi.fn()
      const captions = createCaptionSelection(render)
      captions.start(source, english)
      source.selectCaption.mockRejectedValueOnce(Object.assign(new Error('Busy'), { retryAfterMs: 40_000 }))
      captions.choose(both)
      await vi.advanceTimersByTimeAsync(39_999)
      expect(render).toHaveBeenLastCalledWith(english)
      expect(updateSettings).not.toHaveBeenCalled()
      expect(source.selectCaption).toHaveBeenCalledTimes(2)
      if (action === 'off') captions.toggle()
      if (action === 'swipe') captions.clear()
      await vi.advanceTimersByTimeAsync(1)
      expect(render).toHaveBeenLastCalledWith(action === 'stay' ? both : undefined)
      expect(source.selectCaption.mock.calls.filter(([, language]) => language === 'fr')).toHaveLength(action === 'stay' ? 2 : 1)
      if (action === 'stay') expect(updateSettings).toHaveBeenLastCalledWith({ captionsEnabled: true, captionsLanguage: 'en', captionsSecondLanguage: 'fr' })
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  for (const action of ['off', 'swipe']) {
    it(`ignores a late translation after ${action}`, async () => {
      const pending = Promise.withResolvers<void>()
      const source = player()
      const render = vi.fn()
      const captions = createCaptionSelection(render)
      captions.start(source, english)
      source.selectCaption.mockReturnValueOnce(pending.promise)
      captions.choose(both)
      if (action === 'off') captions.choose(undefined)
      else captions.clear()
      pending.resolve()
      await pending.promise
      expect(render).toHaveBeenLastCalledWith(undefined)
      expect(vi.mocked(updateSettings).mock.calls).toEqual(action === 'off' ? [[{ captionsEnabled: false }]] : [])
    })
  }

  it('does not read the second language or store a change in an isolated embed', async () => {
    const source = player()
    const render = vi.fn<(next?: CaptionPick) => void>()
    const captions = createCaptionSelection(render)
    captions.start(source, undefined, true)
    captions.toggle()
    expect(render).toHaveBeenLastCalledWith(english)
    captions.choose(both)
    await Promise.resolve()
    expect(render).toHaveBeenLastCalledWith(both)
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('accepts only source tracks on this video and leaves saved preferences to the built-in controls', () => {
    const source = player()
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    expect(captions.chooseForVideo('original')).toBe(false)
    captions.start(source, both)
    expect(captions.chooseForVideo('fr')).toBe(false)
    expect(captions.state.manualOverride).toBe(false)
    expect(render).toHaveBeenLastCalledWith(both)
    expect(source.selectCaption).toHaveBeenCalledOnce()

    expect(captions.chooseForVideo('original')).toBe(true)
    expect(source.selectCaption).toHaveBeenLastCalledWith('original', undefined, undefined)
    expect(render).toHaveBeenLastCalledWith(english)
    expect(captions.state.manualOverride).toBe(true)
    expect(captions.chooseForVideo()).toBe(true)
    expect(source.selectCaption).toHaveBeenLastCalledWith(undefined, undefined, undefined)
    expect(captions.state).toMatchObject({ hasCaption: false, manualOverride: true })
    expect(updateSettings).not.toHaveBeenCalled()

    captions.toggle()
    expect(render).toHaveBeenLastCalledWith(english)
    expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ captionsEnabled: true })
    captions.clear()
    expect(captions.chooseForVideo()).toBe(false)
    expect(captions.state.manualOverride).toBe(false)
  })

  it('discards a late menu translation when this video switches to its source track', async () => {
    const pending = Promise.withResolvers<void>()
    const source = player()
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    captions.start(source, undefined)
    source.selectCaption.mockReturnValueOnce(pending.promise)
    captions.choose(both)
    expect(captions.chooseForVideo('original')).toBe(true)
    pending.resolve()
    await pending.promise
    expect(render).toHaveBeenLastCalledWith(english)
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('hides the previous track if a video-only choice fails to load', async () => {
    const source = player()
    const render = vi.fn()
    const captions = createCaptionSelection(render)
    captions.start(source, both)
    source.selectCaption.mockRejectedValueOnce(new Error('Unavailable'))
    expect(captions.chooseForVideo('original')).toBe(true)
    await Promise.resolve()
    expect(source.selectCaption).toHaveBeenLastCalledWith(undefined, undefined, undefined)
    expect(render).toHaveBeenLastCalledWith(undefined)
    expect(captions.state).toMatchObject({ hasCaption: false, manualOverride: true })
    expect(updateSettings).not.toHaveBeenCalled()
  })
})
