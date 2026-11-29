import type { TargetedEvent } from 'preact'
import type {
  OverlayEmojiAnimation,
  OverlayFontFamily,
  OverlayTextAnimation,
  OverScreenSettings,
} from './over-screen-messages'

import { css } from '@emotion/react'

import {
  OVERLAY_EMOJI_ANIMATIONS,
  OVERLAY_FONT_FAMILIES,
  OVERLAY_FONT_STACKS,
  OVERLAY_TEXT_ANIMATIONS,
  OVERLAY_TYPE_ANIMATION_FIELDS,
} from './over-screen-messages'
import { PreviewSelect } from './preview-select'

/** Shared styling for over-screen message customization rows used in Live Chat and Watch Together. */
export const overScreenFormStyles = css`
  .over-screen-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem 0.8rem;
    font-size: 1.3rem;
  }

  .over-screen-subrow {
    padding-left: 1.2rem;
    color: var(--text-secondary);
  }

  .over-screen-control {
    margin-left: auto;
  }

  .over-screen-row input[type='range'] {
    font: inherit;
    font-size: 1.25rem;
  }

  .over-screen-range {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    margin-left: auto;
  }

  .over-screen-range input[type='range'] {
    width: 10.5rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .over-screen-range span {
    min-width: 4.2rem;
    text-align: right;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .over-screen-check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    font-size: 1.3rem;
    cursor: pointer;
  }

  .over-screen-check input {
    flex: none;
    width: 1.6rem;
    height: 1.6rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .over-screen-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--border);
  }

  .over-screen-action {
    height: 3.2rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
  }

  .over-screen-action:hover {
    background: var(--bg-chip-hover);
  }

  .over-screen-action.primary {
    background: var(--accent-tint);
    border-color: var(--accent);
  }
`

/** Shared customization controls for Live Chat and Watch Together over-screen messages. */
export const OverScreenSettingsForm = ({
  settings,
  onUpdate,
  onReset,
  onPreview,
  showFooter = true,
  resetLabel = 'Reset',
  previewLabel = 'Test preview',
}: {
  settings: OverScreenSettings
  onUpdate: (patch: Partial<OverScreenSettings>) => void
  onReset?: () => void
  onPreview?: () => void
  showFooter?: boolean
  resetLabel?: string
  previewLabel?: string
}) => (
  <>
    <label className='over-screen-check'>
      <span>Enable over-screen messages</span>
      <input
        type='checkbox'
        aria-label='Enable over-screen messages'
        checked={settings.enabled}
        onChange={(event: TargetedEvent<HTMLInputElement>) =>
          onUpdate({ enabled: event.currentTarget.checked })}
      />
    </label>
    <div className='over-screen-row'>
      <span>Text animation</span>
      <PreviewSelect
        className='over-screen-control'
        ariaLabel='Text animation'
        value={settings.textAnimation}
        options={OVERLAY_TEXT_ANIMATIONS.map((option) => ({
          ...option,
          previewAnimation: option.value,
        }))}
        onChange={(textAnimation: OverlayTextAnimation) => onUpdate({ textAnimation })}
      />
    </div>
    <div className='over-screen-row'>
      <span>Emoji-only animation</span>
      <PreviewSelect
        className='over-screen-control'
        ariaLabel='Emoji-only animation'
        value={settings.emojiAnimation}
        options={OVERLAY_EMOJI_ANIMATIONS.map((option) => ({
          ...option,
          previewAnimation: option.value,
        }))}
        onChange={(emojiAnimation: OverlayEmojiAnimation) => onUpdate({ emojiAnimation })}
      />
    </div>
    <div className='over-screen-row'>
      <span>Font style</span>
      <PreviewSelect
        className='over-screen-control'
        ariaLabel='Overlay font'
        value={settings.fontFamily}
        options={OVERLAY_FONT_FAMILIES.map((option) => ({
          ...option,
          fontFamily: OVERLAY_FONT_STACKS[option.value],
        }))}
        onChange={(fontFamily: OverlayFontFamily) => onUpdate({ fontFamily })}
      />
    </div>
    <label className='over-screen-row'>
      <span>Font size</span>
      <span className='over-screen-range'>
        <input
          type='range'
          aria-label='Font size'
          min={16}
          max={56}
          step={2}
          value={settings.fontSizePx}
          onInput={(event: TargetedEvent<HTMLInputElement>) =>
            onUpdate({ fontSizePx: Number(event.currentTarget.value) })}
        />
        <span>{`${settings.fontSizePx}px`}</span>
      </span>
    </label>
    <label className='over-screen-row'>
      <span>Speed</span>
      <span className='over-screen-range'>
        <input
          type='range'
          aria-label='Animation speed'
          min={0.5}
          max={2.5}
          step={0.1}
          value={settings.speed}
          onInput={(event: TargetedEvent<HTMLInputElement>) =>
            onUpdate({ speed: Number(event.currentTarget.value) })}
        />
        <span>{`${settings.speed.toFixed(1)}x`}</span>
      </span>
    </label>
    <label className='over-screen-row'>
      <span>Opacity</span>
      <span className='over-screen-range'>
        <input
          type='range'
          aria-label='Overlay opacity'
          min={0.2}
          max={1}
          step={0.05}
          value={settings.opacity}
          onInput={(event: TargetedEvent<HTMLInputElement>) =>
            onUpdate({ opacity: Number(event.currentTarget.value) })}
        />
        <span>{`${Math.round(settings.opacity * 100)}%`}</span>
      </span>
    </label>
    <label className='over-screen-row'>
      <span>Client slow mode</span>
      <span className='over-screen-range'>
        <input
          type='range'
          aria-label='Client slow mode'
          min={0}
          max={5000}
          step={250}
          value={settings.slowModeMs}
          onInput={(event: TargetedEvent<HTMLInputElement>) =>
            onUpdate({ slowModeMs: Number(event.currentTarget.value) })}
        />
        <span>{settings.slowModeMs === 0 ? 'Off' : `${(settings.slowModeMs / 1_000).toFixed(2)}s`}</span>
      </span>
    </label>
    <label className='over-screen-check'>
      <span>Show avatars</span>
      <input
        type='checkbox'
        aria-label='Show avatars'
        checked={settings.showAvatar}
        onChange={(event: TargetedEvent<HTMLInputElement>) =>
          onUpdate({ showAvatar: event.currentTarget.checked })}
      />
    </label>
    <label className='over-screen-check'>
      <span>Show usernames</span>
      <input
        type='checkbox'
        aria-label='Show usernames'
        checked={settings.showAuthor}
        onChange={(event: TargetedEvent<HTMLInputElement>) =>
          onUpdate({ showAuthor: event.currentTarget.checked })}
      />
    </label>
    <label className='over-screen-check'>
      <span>Style by message type</span>
      <input
        type='checkbox'
        aria-label='Style by message type'
        checked={settings.styleByType}
        onChange={(event: TargetedEvent<HTMLInputElement>) =>
          onUpdate({ styleByType: event.currentTarget.checked })}
      />
    </label>
    {settings.styleByType
      ? OVERLAY_TYPE_ANIMATION_FIELDS.map(({ key, label }) => (
        <div key={key} className='over-screen-row over-screen-subrow'>
          <span>{label}</span>
          <PreviewSelect
            className='over-screen-control'
            ariaLabel={label}
            value={settings[key]}
            options={OVERLAY_TEXT_ANIMATIONS.map((option) => ({
              ...option,
              previewAnimation: option.value,
            }))}
            onChange={(value: OverlayTextAnimation) => onUpdate({ [key]: value })}
          />
        </div>
      ))
      : undefined}
    <label className='over-screen-check'>
      <span>Enlarge emoji-only messages</span>
      <input
        type='checkbox'
        aria-label='Enlarge emoji-only messages'
        checked={settings.emojiOnlyEnlarged}
        onChange={(event: TargetedEvent<HTMLInputElement>) =>
          onUpdate({ emojiOnlyEnlarged: event.currentTarget.checked })}
      />
    </label>
    {showFooter
      ? (
        <div className='over-screen-footer'>
          <button type='button' className='over-screen-action' onClick={onReset}>
            {resetLabel}
          </button>
          <button type='button' className='over-screen-action primary' onClick={onPreview}>
            {previewLabel}
          </button>
        </div>
      )
      : undefined}
  </>
)
