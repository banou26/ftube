import type { TargetedEvent } from 'preact'
import type {
  OverlayDisplayTimeMode,
  OverlayEmojiAnimation,
  OverlayFontFamily,
  OverlayHorizontalAlign,
  OverlayTextAnimation,
  OverlayVerticalPosition,
  OverScreenSettings,
} from './over-screen-messages'

import { css } from '@emotion/react'
import { useLayoutEffect, useRef } from 'preact/hooks'

import {
  OVERLAY_DISPLAY_TIME_MODES,
  OVERLAY_EMOJI_ANIMATIONS,
  OVERLAY_FONT_FAMILIES,
  OVERLAY_FONT_STACKS,
  OVERLAY_HORIZONTAL_ALIGNS,
  OVERLAY_TEXT_ANIMATIONS,
  OVERLAY_TYPE_ANIMATION_FIELDS,
  OVERLAY_VERTICAL_POSITIONS,
} from './over-screen-messages'
import { PreviewSelect } from './preview-select'

const formatSlowMode = (ms: number): string => {
  if (ms <= 0) return 'No delay'
  const sec = Number((ms / 1_000).toFixed(2))
  return `${sec}s`
}

/** Shared styling for over-screen message customization rows and collapsible sections. */
export const overScreenFormStyles = css`
  .over-screen-enable {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    min-height: 4.2rem;
    font-size: 1.35rem;
    font-weight: 600;
    cursor: pointer;
  }

  .over-screen-section {
    border-top: 1px solid var(--border);
  }

  .over-screen-section > summary {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 4.2rem;
    list-style: none;
    cursor: pointer;
    font-size: 1.3rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .over-screen-section > summary::-webkit-details-marker {
    display: none;
  }

  .over-screen-section > summary::before {
    content: '';
    width: 0.65rem;
    height: 0.65rem;
    border-right: 1.5px solid currentColor;
    border-bottom: 1.5px solid currentColor;
    transform: rotate(-45deg);
    transition: transform 0.15s ease;
    flex: none;
  }

  .over-screen-section[open] > summary::before {
    transform: rotate(45deg);
  }

  .over-screen-section > summary small {
    margin-left: auto;
    color: var(--text-secondary);
    font-size: 1.1rem;
    font-weight: 400;
  }

  .over-screen-section-body {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0 0 1rem 1.4rem;
  }

  .over-screen-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.45rem 0.8rem;
    min-height: 3.8rem;
    font-size: 1.3rem;
  }

  .over-screen-check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 3.8rem;
    font-size: 1.3rem;
    cursor: pointer;
  }

  .over-screen-label {
    min-width: 0;
    flex: 1 1 12rem;
  }

  .over-screen-label b {
    font-weight: 500;
  }

  .over-screen-label small {
    display: block;
    margin-top: 0.15rem;
    color: var(--text-secondary);
    font-size: 1.15rem;
    line-height: 1.45;
    font-weight: 400;
  }

  .over-screen-nested {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin: 0.25rem 0 0.25rem 0.6rem;
    padding-left: 1rem;
    border-left: 1px solid var(--border);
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
    justify-content: flex-end;
    gap: 0.6rem;
    margin-left: auto;
    flex: none;
  }

  .over-screen-range input[type='range'] {
    width: 10rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .over-screen-range output {
    min-width: 5.2rem;
    text-align: right;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    font-size: 1.2rem;
  }

  .over-screen-enable input[type='checkbox'],
  .over-screen-check input[type='checkbox'] {
    flex: none;
    width: 1.6rem;
    height: 1.6rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .over-screen-word-limit {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    margin-left: auto;
    flex: none;
  }

  .over-screen-word-limit input[type='number'] {
    width: 7.4rem;
    min-height: 3.1rem;
    padding: 0.35rem 0.7rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.7rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .over-screen-word-limit input[type='number']::placeholder {
    color: var(--text-secondary);
    opacity: 0.85;
  }

  .over-screen-word-limit > span {
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .over-screen-pos-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 0.45rem;
    margin-left: auto;
  }

  .over-screen-seg {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
  }

  .over-screen-seg-btn {
    padding: 0.3rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: 1.4rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.15rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .over-screen-seg-btn:hover {
    background: var(--bg-chip-hover);
  }

  .over-screen-seg-btn.active {
    background: var(--accent-tint);
    border-color: var(--accent);
  }

  .over-screen-footer {
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    padding: 0.85rem 1.2rem;
    border-top: 1px solid var(--border);
    background: var(--bg-menu, var(--bg-subtle));
  }

  .over-screen-action {
    min-height: 3.3rem;
    padding: 0.45rem 1.2rem;
    border: 1px solid var(--border);
    border-radius: 1.7rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .over-screen-action:hover {
    background: var(--bg-chip-hover);
  }

  .over-screen-action.primary {
    background: var(--accent-tint);
    border-color: var(--accent);
    font-weight: 600;
  }

  .over-screen-action.primary[aria-pressed='true'] {
    background: var(--accent);
    border-color: var(--accent);
    color: #ffffff;
  }

  @media (max-width: 360px) {
    .over-screen-range input[type='range'] {
      width: 7.8rem;
    }

    .over-screen-range output {
      min-width: 4.5rem;
    }

    .over-screen-action {
      padding: 0.4rem 0.9rem;
      font-size: 1.2rem;
    }
  }

  @media (pointer: coarse) {
    .over-screen-section > summary,
    .over-screen-seg-btn,
    .over-screen-action {
      min-height: 4.4rem;
    }

    .over-screen-enable input[type='checkbox'],
    .over-screen-check input[type='checkbox'] {
      width: 2rem;
      height: 2rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .over-screen-section > summary::before,
    .over-screen-seg-btn,
    .over-screen-action {
      transition: none;
    }
  }
`

const MAX_WORDS_MAX = 200

/** Shared customization controls for Live Chat and Watch Together over-screen messages. */
export const OverScreenSettingsForm = ({
  settings,
  onUpdate,
  onReset,
  previewActive = false,
  onTogglePreview,
  showFooter = true,
  showLiveChatFilters = true,
  resetLabel = 'Reset to defaults',
  previewLabel = 'Preview messages',
  stopPreviewLabel = 'Stop preview',
}: {
  settings: OverScreenSettings
  onUpdate: (patch: Partial<OverScreenSettings>) => void
  onReset?: () => void
  previewActive?: boolean
  onTogglePreview?: () => void
  showFooter?: boolean
  showLiveChatFilters?: boolean
  resetLabel?: string
  previewLabel?: string
  stopPreviewLabel?: string
}) => {
  const maxWordsInputRef = useRef<HTMLInputElement>(null)

  useLayoutEffect(() => {
    const input = maxWordsInputRef.current
    if (!input) return
    const formatted = settings.maxWords === null ? '' : String(settings.maxWords)
    if (document.activeElement !== input && input.value !== formatted) {
      input.value = formatted
    }
  }, [settings.maxWords])

  const commitMaxWords = (raw: string, normalize = false) => {
    const input = maxWordsInputRef.current
    const trimmed = raw.trim()
    if (!trimmed) {
      if (normalize && input) input.value = ''
      if (settings.maxWords !== null) onUpdate({ maxWords: null })
      return
    }
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 1) {
      if (normalize && input) {
        input.value = settings.maxWords === null ? '' : String(settings.maxWords)
      }
      return
    }
    const bounded = Math.min(MAX_WORDS_MAX, Math.max(1, Math.round(parsed)))
    if (normalize && input) input.value = String(bounded)
    onUpdate({ maxWords: bounded })
  }

  return (
    <>
      <label className='over-screen-enable'>
        <span>Enable over-screen messages</span>
        <input
          type='checkbox'
          aria-label='Enable over-screen messages'
          checked={settings.enabled}
          onChange={(event: TargetedEvent<HTMLInputElement>) =>
            onUpdate({ enabled: event.currentTarget.checked })}
        />
      </label>

      <details className='over-screen-section' open>
        <summary>
          <span>Which messages appear</span>
        </summary>
        <div className='over-screen-section-body'>
          <label className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Minimum time between messages</b>
              <small>Spaces messages across the screen</small>
            </span>
            <span className='over-screen-range'>
              <input
                type='range'
                aria-label='Minimum time between messages'
                min={0}
                max={5000}
                step={250}
                value={settings.slowModeMs}
                onInput={(event: TargetedEvent<HTMLInputElement>) =>
                  onUpdate({ slowModeMs: Number(event.currentTarget.value) })}
              />
              <output>{formatSlowMode(settings.slowModeMs)}</output>
            </span>
          </label>
          {showLiveChatFilters
            ? (
              <>
                <label className='over-screen-check'>
                  <span className='over-screen-label'>
                    <b>Hide messages mentioning other viewers</b>
                    <small>Still shows messages mentioning the broadcaster</small>
                  </span>
                  <input
                    type='checkbox'
                    aria-label='Hide messages mentioning other viewers'
                    checked={settings.hideViewerMentions}
                    onChange={(event: TargetedEvent<HTMLInputElement>) =>
                      onUpdate({ hideViewerMentions: event.currentTarget.checked })}
                  />
                </label>
                <label className='over-screen-check'>
                  <span className='over-screen-label'>
                    <b>Hide bot command replies</b>
                    <small>Hides automated replies to chat commands</small>
                  </span>
                  <input
                    type='checkbox'
                    aria-label='Hide bot command replies'
                    checked={settings.hideBotReplies}
                    onChange={(event: TargetedEvent<HTMLInputElement>) =>
                      onUpdate({ hideBotReplies: event.currentTarget.checked })}
                  />
                </label>
              </>
            )
            : undefined}
          <label className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Hide messages longer than</b>
            </span>
            <span className='over-screen-word-limit'>
              <input
                ref={maxWordsInputRef}
                type='number'
                aria-label='Hide messages longer than'
                min={1}
                max={MAX_WORDS_MAX}
                step={1}
                inputMode='numeric'
                placeholder='No limit'
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  if (event.currentTarget.validity.badInput) return
                  commitMaxWords(event.currentTarget.value, false)
                }}
                onKeyDown={(event: TargetedEvent<HTMLInputElement, KeyboardEvent>) => {
                  if (event.key === 'Enter') {
                    commitMaxWords(event.currentTarget.value, true)
                  }
                }}
                onBlur={(event: TargetedEvent<HTMLInputElement>) =>
                  commitMaxWords(event.currentTarget.value, true)}
              />
              <span>words</span>
            </span>
          </label>
        </div>
      </details>

      <details className='over-screen-section' open>
        <summary>
          <span>Appearance</span>
        </summary>
        <div className='over-screen-section-body'>
          <div className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Font</b>
            </span>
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
            <span className='over-screen-label'>
              <b>Font size</b>
            </span>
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
              <output>{`${settings.fontSizePx} px`}</output>
            </span>
          </label>
          <label className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Opacity</b>
            </span>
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
              <output>{`${Math.round(settings.opacity * 100)}%`}</output>
            </span>
          </label>
          <label className='over-screen-check'>
            <span className='over-screen-label'>
              <b>Show avatars</b>
            </span>
            <input
              type='checkbox'
              aria-label='Show avatars'
              checked={settings.showAvatar}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ showAvatar: event.currentTarget.checked })}
            />
          </label>
          <label className='over-screen-check'>
            <span className='over-screen-label'>
              <b>Show usernames</b>
            </span>
            <input
              type='checkbox'
              aria-label='Show usernames'
              checked={settings.showAuthor}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ showAuthor: event.currentTarget.checked })}
            />
          </label>
        </div>
      </details>

      <details className='over-screen-section' open>
        <summary>
          <span>Animation</span>
        </summary>
        <div className='over-screen-section-body'>
          <div className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Message display time</b>
              <small>Automatic gives longer messages more reading time</small>
            </span>
            <div className='over-screen-seg over-screen-control' role='group' aria-label='Message display time'>
              {OVERLAY_DISPLAY_TIME_MODES.map((option) => (
                <button
                  key={option.value}
                  type='button'
                  className={settings.displayTimeMode === option.value ? 'over-screen-seg-btn active' : 'over-screen-seg-btn'}
                  aria-pressed={settings.displayTimeMode === option.value}
                  onClick={() => onUpdate({ displayTimeMode: option.value as OverlayDisplayTimeMode })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {settings.displayTimeMode === 'manual'
            ? (
              <div className='over-screen-nested'>
                <label className='over-screen-row'>
                  <span className='over-screen-label'>
                    <b>Display duration</b>
                  </span>
                  <span className='over-screen-range'>
                    <input
                      type='range'
                      aria-label='Display duration'
                      min={2}
                      max={15}
                      step={1}
                      value={settings.displayTimeSec}
                      onInput={(event: TargetedEvent<HTMLInputElement>) =>
                        onUpdate({ displayTimeSec: Number(event.currentTarget.value) })}
                    />
                    <output>{`${settings.displayTimeSec}s`}</output>
                  </span>
                </label>
              </div>
            )
            : undefined}
          <div className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Text animation</b>
            </span>
            <PreviewSelect
              className='over-screen-control'
              ariaLabel='Text animation'
              value={settings.textAnimation}
              options={OVERLAY_TEXT_ANIMATIONS.map((option) => ({
                ...option,
                previewAnimation: option.value === 'none' ? undefined : option.value,
              }))}
              onChange={(textAnimation: OverlayTextAnimation) => onUpdate({ textAnimation })}
            />
          </div>
          <div className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Emoji-only animation</b>
            </span>
            <PreviewSelect
              className='over-screen-control'
              ariaLabel='Emoji-only animation'
              value={settings.emojiAnimation}
              options={OVERLAY_EMOJI_ANIMATIONS.map((option) => ({
                ...option,
                previewAnimation: option.value === 'none' ? undefined : option.value,
              }))}
              onChange={(emojiAnimation: OverlayEmojiAnimation) => onUpdate({ emojiAnimation })}
            />
          </div>
          <label className='over-screen-check'>
            <span className='over-screen-label'>
              <b>Style by message type</b>
              <small>Separate color and animation for ALL CAPS, questions, and exclamations</small>
            </span>
            <input
              type='checkbox'
              aria-label='Style by message type'
              checked={settings.styleByType}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ styleByType: event.currentTarget.checked })}
            />
          </label>
          {settings.styleByType
            ? (
              <div className='over-screen-nested'>
                {OVERLAY_TYPE_ANIMATION_FIELDS.map(({ key, label }) => (
                  <div key={key} className='over-screen-row'>
                    <span className='over-screen-label'>
                      <b>{label}</b>
                    </span>
                    <PreviewSelect
                      className='over-screen-control'
                      ariaLabel={label}
                      value={settings[key]}
                      options={OVERLAY_TEXT_ANIMATIONS.map((option) => ({
                        ...option,
                        previewAnimation: option.value === 'none' ? undefined : option.value,
                      }))}
                      onChange={(value: OverlayTextAnimation) => onUpdate({ [key]: value })}
                    />
                  </div>
                ))}
              </div>
            )
            : undefined}
          <label className='over-screen-check'>
            <span className='over-screen-label'>
              <b>Enlarge emoji-only messages</b>
            </span>
            <input
              type='checkbox'
              aria-label='Enlarge emoji-only messages'
              checked={settings.emojiOnlyEnlarged}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ emojiOnlyEnlarged: event.currentTarget.checked })}
            />
          </label>
        </div>
      </details>

      <details className='over-screen-section' open>
        <summary>
          <span>On-screen layout</span>
        </summary>
        <div className='over-screen-section-body'>
          <div className='over-screen-row'>
            <span className='over-screen-label'>
              <b>Message position</b>
            </span>
            <div className='over-screen-pos-controls'>
              <div className='over-screen-seg' role='group' aria-label='Vertical position'>
                {OVERLAY_VERTICAL_POSITIONS.map((option) => (
                  <button
                    key={option.value}
                    type='button'
                    className={settings.verticalPosition === option.value ? 'over-screen-seg-btn active' : 'over-screen-seg-btn'}
                    aria-pressed={settings.verticalPosition === option.value}
                    onClick={() => onUpdate({ verticalPosition: option.value as OverlayVerticalPosition })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <div className='over-screen-seg' role='group' aria-label='Horizontal alignment'>
                {OVERLAY_HORIZONTAL_ALIGNS.map((option) => (
                  <button
                    key={option.value}
                    type='button'
                    className={settings.horizontalAlign === option.value ? 'over-screen-seg-btn active' : 'over-screen-seg-btn'}
                    aria-pressed={settings.horizontalAlign === option.value}
                    onClick={() => onUpdate({ horizontalAlign: option.value as OverlayHorizontalAlign })}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <label className='over-screen-check'>
            <span className='over-screen-label'>
              <b>Keep clear of subtitles</b>
              <small>Reserves lower subtitle area for bottom placement</small>
            </span>
            <input
              type='checkbox'
              aria-label='Keep clear of subtitles'
              checked={settings.keepClearOfSubtitles}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ keepClearOfSubtitles: event.currentTarget.checked })}
            />
          </label>
        </div>
      </details>

      {showFooter
        ? (
          <div className='over-screen-footer'>
            <button type='button' className='over-screen-action' onClick={onReset}>
              {resetLabel}
            </button>
            <button
              type='button'
              className='over-screen-action primary'
              aria-pressed={previewActive}
              onClick={onTogglePreview}
            >
              {previewActive ? stopPreviewLabel : previewLabel}
            </button>
          </div>
        )
        : undefined}
    </>
  )
}
