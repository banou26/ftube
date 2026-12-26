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
})
