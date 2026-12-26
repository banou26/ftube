import type { EmojiPickerSettings } from './emoji-picker-settings'
import type { PreferenceProps } from './settings-fields'

import { css } from '@emotion/react'
import { useState } from 'preact/hooks'

import { resetEmojiPickerCustomization } from '../settings'
import { showUndoableToast } from '../undo'
import { EmojiPickerPanel } from './emoji-picker'
import { EMOJI_CATEGORIES, EMOJI_PICKER_COLUMNS, EMOJI_PICKER_HEIGHTS, EMOJI_PICKER_SIZES, SKIN_TONES } from './emoji-picker-settings'
import { CheckboxRow, Disclosure, SelectRow, SettingsGroup } from './settings-fields'

const style = css`
  display: grid;
  gap: 2.4rem;
  grid-template-columns: minmax(0, 1fr);
  align-items: start;
  .picker-controls, .preview-box { min-width: 0; }
  .preview-box { width: min(100%, 34rem); justify-self: center; }
  .preview-bar { display: flex; align-items: center; gap: 1rem; min-height: 4.2rem; font-size: 1.4rem; }
  .preview-value { overflow-wrap: anywhere; flex: 1; }
  .tones { display: flex; align-items: center; gap: 0.3rem; }
  .tone {
    display: grid;
    place-items: center;
    width: 3rem;
    height: 3rem;
    border-radius: 50%;
    background: none;
    border: 2px solid transparent;
    cursor: pointer;
    padding: 0;
  }
  .tone:hover { background: var(--bg-hover); }
  .tone[aria-pressed=true] { border-color: var(--text-primary); }
  .swatch { display: block; width: 2rem; height: 2rem; border-radius: 50%; }
  .tones-row { flex-wrap: wrap; }
  @container settings (min-width: 70rem) {
    grid-template-columns: minmax(0, 1fr) minmax(28rem, 0.9fr);
    gap: 3.6rem;
  }
`

const toggles = [
  ['showSearch', 'Show search bar', 'emoji-show-search'],
  ['showSkinTone', 'Show skin tone selector', 'emoji-show-skin-tone'],
  ['showCategories', 'Show category bar', 'emoji-show-categories'],
  ['showSectionHeaders', 'Show section headings', 'emoji-show-section-headers'],
  ['closeOnPick', 'Close after picking an emoji', 'emoji-close-on-pick'],
] as const

/** Keep the real picker next to its compact layout controls and limit reset to that picker. */
export const EmojiPickerCustomization = ({ settings, onUpdate }: PreferenceProps) => {
  const picker = settings.emojiPicker
  const [sample, setSample] = useState('')
  const update = (patch: Partial<EmojiPickerSettings>) => onUpdate({ emojiPicker: { ...picker, ...patch } })
  const reset = () => {
    resetEmojiPickerCustomization()
    showUndoableToast('Emoji picker reset', {
      label: 'Reset emoji picker settings', undo: () => { onUpdate({ emojiPicker: picker }) },
    })
  }
  return (
    <SettingsGroup title='Emoji picker' action={
      <button type='button' className='text-action' data-setting-target='reset-emoji-picker'
        aria-label='Reset emoji picker settings' onClick={reset}>Reset emoji picker</button>
    }>
      <div css={style} role='region' aria-label='Emoji picker customization'>
        <div className='picker-controls'>
          <div className='row tones-row'>
            <span className='row-label'>Default skin tone</span>
            <div className='tones' role='group' aria-label='Default skin tone' data-setting-target='emoji-skin-tone'>
              {SKIN_TONES.map(tone => (
                <button type='button' className='tone' key={tone.label} aria-label={tone.label} title={tone.label}
                  aria-pressed={picker.defaultSkinTone === tone.modifier} onClick={() => update({ defaultSkinTone: tone.modifier })}>
                  <span className='swatch' style={{ backgroundColor: tone.color }} />
                </button>
              ))}
            </div>
          </div>
          <SelectRow id='emoji-default-category' label='Default category' value={picker.defaultCategory}
            options={EMOJI_CATEGORIES.map(value => ({ value, label: value }))} onChange={(defaultCategory: EmojiPickerSettings['defaultCategory']) => update({ defaultCategory })} />
          <SelectRow id='emoji-size' label='Emoji size' value={picker.emojiSize}
            options={EMOJI_PICKER_SIZES} onChange={(emojiSize: EmojiPickerSettings['emojiSize']) => update({ emojiSize })} />
          <SelectRow id='emoji-columns' label='Emojis per row' value={picker.columns}
            options={EMOJI_PICKER_COLUMNS.map(value => ({ value, label: String(value) }))} onChange={(columns: EmojiPickerSettings['columns']) => update({ columns })} />
          <SelectRow id='emoji-height' label='Picker height' value={picker.pickerHeight}
            options={EMOJI_PICKER_HEIGHTS} onChange={(pickerHeight: EmojiPickerSettings['pickerHeight']) => update({ pickerHeight })} />
          <Disclosure title='Picker controls' id='emoji-controls'>
            {toggles.map(([key, label, targetId]) => (
              <CheckboxRow key={key} label={label} targetId={targetId} checked={picker[key]}
                onChange={() => update({ [key]: !picker[key] })} />
            ))}
          </Disclosure>
        </div>
        <div className='preview-box' aria-label='Emoji picker preview'>
          <EmojiPickerPanel variant='inline' includeYoutubeEmojis pickerSettings={picker}
            onPick={(emoji: string) => setSample(current => current + emoji)} />
          {sample && (
            <div className='preview-bar'>
              <span className='preview-value' data-preview-picked='true'>{sample}</span>
              <button type='button' className='text-action' onClick={() => setSample('')}>Clear</button>
            </div>
          )}
        </div>
      </div>
    </SettingsGroup>
  )
}
