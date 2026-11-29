import type { TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type { Settings, ThemePreference } from '../settings'
import type { SeekHandle, SeekIconCategory, SeekIconName } from '../theme/seek-handle'

import { css } from '@emotion/react'
import { Bell, Check, ChevronDown, Home, Play, Search } from 'lucide-react'
import { useEffect, useRef, useState } from 'preact/hooks'

import { SeekKnob } from '../player/seek-knob'
import { resetCustomAppearance } from '../settings'
import { APP_ICONS, buildAppIconDataUri } from '../theme/app-icon'
import { normalizeHexColor, THEME_PRESETS } from '../theme/palette'
import { filterSeekIcons, SEEK_ICON_CATEGORIES, SEEK_ICONS } from '../theme/seek-handle'
import { SEEK_ICON_COMPONENTS } from '../theme/seek-icons'
import { showUndoableToast } from '../undo'
import { BrandMark } from './brand-mark'
import { EmojiPickerPanel } from './emoji-picker'
import { DEFAULT_EMOJI_PICKER_SETTINGS } from './emoji-picker-settings'

const THEMES: { value: ThemePreference, label: string }[] = [
  { value: 'device', label: 'Device theme' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
]

const style = css`
  container-type: inline-size;
  padding-top: 1.6rem;

  .appearance-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.2rem;
    align-items: start;
  }

  .appearance-preview {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .appearance-controls {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  @container (min-width: 640px) {
    .appearance-layout {
      grid-template-columns: minmax(0, 1.12fr) minmax(26rem, 0.95fr);
      gap: 2.6rem;
    }

    .appearance-controls {
      grid-column: 1;
      grid-row: 1;
    }

    .appearance-preview {
      grid-column: 2;
      grid-row: 1;
      position: sticky;
      top: calc(var(--header-height, 5.6rem) + 2rem);
    }
  }

  .preview-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
  }

  .preview-title,
  .section-heading {
    margin: 0;
    font-size: 1.55rem;
    font-weight: 600;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .preview-meta {
    font-size: 1.25rem;
    color: var(--text-secondary);
  }

  .preview-window {
    display: flex;
    flex-direction: column;
    gap: 1.1rem;
    padding: 1.2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
  }

  .preview-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-width: 0;
  }

  .preview-brand {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 1.35rem;
    font-weight: 700;
    letter-spacing: -0.02em;
    color: var(--text-primary);
    flex: none;
  }

  .preview-brand-mark {
    display: block;
    flex-shrink: 0;
  }

  .preview-search {
    flex: 1 1 auto;
    min-width: 0;
    height: 2.8rem;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0 1rem;
    border: 1px solid var(--accent-focus);
    border-radius: 999px;
    background: var(--bg-input);
    color: var(--text-placeholder);
    font-size: 1.2rem;
  }

  .preview-bell {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2.6rem;
    height: 2.6rem;
    flex: none;
    color: var(--text-primary);
  }

  .preview-badge {
    position: absolute;
    top: 0;
    right: -0.2rem;
    min-width: 1.4rem;
    height: 1.4rem;
    padding: 0 0.3rem;
    border-radius: 0.7rem;
    background: var(--brand-red);
    color: var(--brand-mark-ink, #ffffff);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.4rem;
    text-align: center;
  }

  .preview-surface-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
  }

  .preview-nav-active {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.45rem 0.9rem;
    border-radius: 0.6rem;
    background: var(--bg-selected);
    color: var(--text-primary);
    font-size: 1.25rem;
    font-weight: 500;
  }

  .preview-nav-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.45rem 0.9rem;
    border-radius: 0.6rem;
    background: var(--bg-chip);
    color: var(--text-secondary);
    font-size: 1.25rem;
  }

  .preview-player {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 1rem 1.2rem;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    border: 1px solid var(--border-subtle);
  }

  .preview-frame {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 7.4rem;
    border-radius: 0.6rem;
    background: radial-gradient(ellipse at 42% 24%, color-mix(in srgb, var(--accent) 26%, #242424), #141414 76%);
    color: #ffffff;
  }

  .preview-play-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.4rem;
    height: 2.6rem;
    border-radius: 0.7rem;
    background: rgba(0, 0, 0, 0.58);
  }

  .preview-player-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    font-size: 1.2rem;
  }

  .preview-player-title {
    color: var(--text-primary);
    font-weight: 500;
  }

  .preview-timestamp {
    color: var(--accent);
    font-family: var(--font-mono);
    font-size: 1.15rem;
    font-weight: 500;
  }

  .preview-scrubber {
    position: relative;
    height: 1.6rem;
    display: flex;
    align-items: center;
  }

  .preview-track {
    position: relative;
    width: 100%;
    height: 0.4rem;
    background: color-mix(in srgb, var(--text-primary) 18%, transparent);
    border-radius: 999px;
  }

  .preview-played {
    position: absolute;
    inset: 0 auto 0 0;
    width: 45%;
    background: var(--brand-red);
    border-radius: 999px;
  }

  .preview-track .knob {
    position: absolute;
    top: 50%;
    left: 45%;
    transform: translate(-50%, -50%);
  }

  .preview-accent-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.7rem 0.9rem;
  }

  .preview-cta {
    display: inline-flex;
    align-items: center;
    padding: 0.35rem 0.85rem;
    border-radius: 999px;
    background: var(--accent-tint);
    color: var(--accent);
    font-size: 1.2rem;
    font-weight: 500;
  }

  .preview-link {
    color: var(--accent);
    font-size: 1.25rem;
    font-weight: 500;
  }

  .preview-check-item {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.25rem;
    color: var(--text-primary);
  }

  .preview-check {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 0.35rem;
    background: var(--accent);
    color: var(--text-inverse);
    flex-shrink: 0;
  }

  .preview-installed {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding-top: 0.9rem;
    border-top: 1px solid var(--border-subtle);
  }

  .preview-app-icon {
    display: block;
    width: 3.2rem;
    height: 3.2rem;
    object-fit: contain;
    flex: none;
  }

  .preview-installed-meta {
    display: flex;
    flex-direction: column;
    min-width: 0;
    font-size: 1.25rem;
    color: var(--text-primary);
  }

  .preview-installed-meta small {
    color: var(--text-secondary);
    font-size: 1.2rem;
  }

  .theme-section {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    margin-bottom: 1.8rem;
  }

  .field-group {
    border: 0;
    padding: 0;
    margin: 0;
    min-inline-size: 0;
  }

  .field-legend,
  .custom-label {
    display: block;
    margin: 0 0 0.7rem;
    padding: 0;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .custom-label.selected {
    color: var(--text-primary);
  }

  .mode-group {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }

  .mode-btn,
  .palette-btn {
    min-height: 3.6rem;
    padding: 0.5rem 1.1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, border-color 0.15s ease;
  }

  .mode-btn:hover,
  .palette-btn:hover {
    background: var(--bg-chip);
  }

  .mode-btn.active,
  .palette-btn.active {
    border-color: var(--text-primary);
    box-shadow: inset 0 0 0 1px var(--text-primary);
    background: var(--bg-chip);
    font-weight: 600;
  }

  .mode-btn:focus-visible,
  .palette-btn:focus-visible,
  .secondary-setting > summary:focus-visible,
  .color-picker:focus-visible,
  .text-input:focus-visible,
  .app-icon-tile:focus-visible,
  .handle-tile:focus-visible,
  .reset-appearance:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .palette-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.7rem;
  }

  @container (max-width: 360px) {
    .palette-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .palette-btn {
    width: 100%;
    min-width: 0;
    display: inline-flex;
    align-items: center;
    justify-content: flex-start;
    gap: 0.75rem;
    padding: 0.5rem 0.9rem;
    font-size: 1.3rem;
  }

  .palette-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .swatch {
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    border: 1px solid var(--border-subtle);
    flex: none;
  }

  .custom-color-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.6rem 1.2rem;
  }

  .custom-color-row .custom-label {
    margin: 0;
  }

  .color-fields {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
  }

  .color-picker {
    width: 3.8rem;
    height: 3.6rem;
    padding: 0.25rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.7rem;
    background: var(--bg-input);
    cursor: pointer;
  }

  .text-input {
    height: 3.6rem;
    padding: 0 0.9rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.7rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
  }

  .hex-input {
    width: 10rem;
    font-family: var(--font-mono);
  }

  .hex-input[aria-invalid='true'] {
    border-color: var(--danger);
  }

  .error-text {
    margin: 0.5rem 0 0;
    font-size: 1.25rem;
    color: var(--danger);
  }

  .secondary-setting {
    border-top: 1px solid var(--border-subtle);
  }

  .secondary-setting:last-of-type {
    border-bottom: 1px solid var(--border-subtle);
  }

  .secondary-setting > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 4.8rem;
    padding: 0.6rem 0;
    font-size: 1.4rem;
    font-weight: 600;
    color: var(--text-primary);
    list-style: none;
    cursor: pointer;
  }

  .secondary-setting > summary::-webkit-details-marker {
    display: none;
  }

  .summary-end {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    min-width: 0;
    margin-left: auto;
  }

  .summary-app-icon {
    display: block;
    width: 1.8rem;
    height: 1.8rem;
    object-fit: contain;
    flex: none;
  }

  .setting-value {
    color: var(--text-secondary);
    font-size: 1.3rem;
    font-weight: 400;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .disclosure-chevron {
    flex: none;
    color: var(--text-secondary);
    transition: transform 0.15s ease;
  }

  .secondary-setting[open] > summary .disclosure-chevron {
    transform: rotate(180deg);
  }

  .disclosure-body {
    padding: 0.2rem 0 1.6rem;
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .search-input {
    width: 100%;
    max-width: 28rem;
    min-width: 0;
  }

  .filter-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
  }

  .handle-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(4rem, 1fr));
    gap: 0.6rem;
    max-height: 22rem;
    overflow-y: auto;
    padding: 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
  }

  .handle-tile {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.8rem;
    border: 1px solid transparent;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 2rem;
    cursor: pointer;
  }

  .handle-tile:hover {
    background: var(--bg-chip);
  }

  .handle-tile.active {
    background: var(--bg-chip);
    border-color: var(--accent);
    color: var(--accent);
  }

  .icon-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 11.5rem), 1fr));
    gap: 0.7rem;
  }

  .app-icon-tile {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    min-height: 4rem;
    padding: 0.7rem 1rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .app-icon-tile:hover {
    background: var(--bg-chip);
  }

  .app-icon-tile.active {
    border-color: var(--text-primary);
    box-shadow: inset 0 0 0 1px var(--text-primary);
    background: var(--bg-chip);
    font-weight: 600;
  }

  .app-icon-tile img {
    width: 2.2rem;
    height: 2.2rem;
    object-fit: contain;
    flex: none;
  }

  .icon-support {
    margin: 0;
    font-size: 1.25rem;
    color: var(--text-secondary);
  }

  .actions-row {
    padding-top: 1.2rem;
  }

  .reset-appearance {
    min-height: 3.8rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    cursor: pointer;
  }

  .reset-appearance:hover {
    color: var(--text-primary);
    text-decoration: underline;
  }

  @media (pointer: coarse) {
    .mode-btn,
    .palette-btn,
    .app-icon-tile,
    .reset-appearance {
      min-height: 4.4rem;
    }

    .color-picker,
    .text-input {
      height: 4.4rem;
      font-size: 1.6rem;
    }

    .color-picker {
      width: 4.4rem;
    }
  }
`

type HandleTab = 'default' | 'emoji' | 'icon'

type Props = {
  settings: Settings
  onUpdate: (patch: Partial<Settings>) => void
}

const formatDisplayHex = (color: string | undefined) => (color ?? '#ff0033').toUpperCase()

const isHexEditableDraft = (value: string) => /^#?[0-9a-f]{0,6}$/i.test(value.trim())

/** Settings panel tab for theme mode, palette swatches, custom accent color, seek handle, and app icon. */
export const CustomAppearance = ({ settings, onUpdate }: Props) => {
  const [hexDraft, setHexDraft] = useState(() => formatDisplayHex(settings.customThemeColor))
  const [invalidHex, setInvalidHex] = useState(false)
  const hexDirtyRef = useRef(false)
  const [handleTab, setHandleTab] = useState<HandleTab>(settings.seekHandle.kind)
  const [iconCategory, setIconCategory] = useState<SeekIconCategory | 'All'>('All')
  const [iconQuery, setIconQuery] = useState('')
  const [deviceLight, setDeviceLight] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)').matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const query = window.matchMedia('(prefers-color-scheme: light)')
    const sync = () => setDeviceLight(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    setHexDraft(formatDisplayHex(settings.customThemeColor))
    setInvalidHex(false)
    hexDirtyRef.current = false
  }, [settings.customThemeColor])

  useEffect(() => {
    if (settings.seekHandle.kind === 'emoji' || settings.seekHandle.kind === 'icon') {
      setHandleTab(settings.seekHandle.kind)
    } else {
      setHandleTab('default')
    }
  }, [settings.seekHandle])

  useEffect(() => {
    if (window.location.hash !== '#custom-appearance') return
    document.getElementById('custom-appearance')?.scrollIntoView({ behavior: 'auto', block: 'start' })
  }, [])

  const activeColor = settings.customThemeColor
  const colorPickerValue = activeColor ?? '#ff0033'
  const resolvedMode = settings.theme === 'device' ? (deviceLight ? 'light' : 'dark') : settings.theme
  const activeModeLabel = THEMES.find(mode => mode.value === settings.theme)?.label ?? 'Device theme'
  const activePreset = THEME_PRESETS.find(preset => preset.color === activeColor)
  const isCustomColor = Boolean(activeColor && !activePreset)
  const paletteLabel = activePreset ? activePreset.name : activeColor ? `Custom (${activeColor.toUpperCase()})` : 'Default'

  const seekHandle = settings.seekHandle
  const seekIconLabel = seekHandle.kind === 'icon'
    ? (SEEK_ICONS.find(entry => entry.name === seekHandle.value)?.label ?? seekHandle.value)
    : undefined
  const handleSummary = seekHandle.kind === 'default'
    ? 'Default'
    : seekHandle.kind === 'emoji'
      ? `Emoji (${seekHandle.value})`
      : `Icon (${seekIconLabel})`

  const activeAppIcon = APP_ICONS.find(option => option.id === settings.appIcon) ?? APP_ICONS[0]!
  const appIconUri = buildAppIconDataUri(settings.appIcon, activeColor, resolvedMode)
  const visibleIcons = filterSeekIcons(iconQuery, iconCategory === 'All' ? undefined : iconCategory)

  const applyColorChoice = (color: string | undefined) => {
    hexDirtyRef.current = false
    setInvalidHex(false)
    setHexDraft(formatDisplayHex(color))
    onUpdate({ customThemeColor: color })
  }

  const handleHexTyping = (raw: string) => {
    hexDirtyRef.current = true
    setHexDraft(raw)
    const trimmed = raw.trim()
    if (!trimmed) {
      setInvalidHex(false)
      return
    }
    const bare = trimmed.replace(/^#/, '')
    if (/^[0-9a-f]{6}$/i.test(bare)) {
      const normalized = normalizeHexColor(`#${bare}`)
      if (normalized) {
        hexDirtyRef.current = false
        setInvalidHex(false)
        if (normalized !== activeColor) onUpdate({ customThemeColor: normalized })
        return
      }
    }
    setInvalidHex(!isHexEditableDraft(trimmed))
  }

  const commitHex = (rawOverride?: string) => {
    const trimmed = (rawOverride ?? hexDraft).trim()
    if (!trimmed) {
      applyColorChoice(undefined)
      return
    }
    if (!activeColor && !hexDirtyRef.current) {
      setInvalidHex(false)
      return
    }
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
    const normalized = normalizeHexColor(withHash)
    if (!normalized) {
      setInvalidHex(true)
      return
    }
    hexDirtyRef.current = false
    setInvalidHex(false)
    setHexDraft(normalized.toUpperCase())
    if (normalized !== activeColor) onUpdate({ customThemeColor: normalized })
  }

  const onHexKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitHex(event.currentTarget.value)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      hexDirtyRef.current = false
      setHexDraft(formatDisplayHex(activeColor))
      setInvalidHex(false)
    }
  }

  const pickHandle = (seekHandle: SeekHandle) => {
    onUpdate({ seekHandle })
  }

  const handleReset = () => {
    const previous = {
      customThemeColor: settings.customThemeColor,
      seekHandle: settings.seekHandle,
      appIcon: settings.appIcon,
      appIconChosen: settings.appIconChosen,
    }
    resetCustomAppearance()
    hexDirtyRef.current = false
    setHexDraft(formatDisplayHex(undefined))
    setInvalidHex(false)
    setHandleTab('default')
    setIconQuery('')
    showUndoableToast('Custom appearance reset to default', {
      label: 'Reset custom appearance',
      undo: () => {
        onUpdate(previous)
      },
    })
  }

  return (
    <section id='custom-appearance' css={style} aria-label='Appearance'>
      <div className='appearance-layout'>
        <aside className='appearance-preview' aria-labelledby='appearance-preview-heading'>
          <div className='preview-head'>
            <h2 id='appearance-preview-heading' className='preview-title'>Live preview</h2>
            <span className='preview-meta'>{paletteLabel} ({resolvedMode})</span>
          </div>

          <div className='preview-window' aria-hidden='true'>
            <div className='preview-top'>
              <div className='preview-brand'>
                <BrandMark className='preview-brand-mark' width={24} height={17} />
                <span>FTube</span>
              </div>
              <div className='preview-search'>
                <Search size={13} strokeWidth={2} aria-hidden='true' />
                <span>Search</span>
              </div>
              <span className='preview-bell'>
                <Bell size={15} strokeWidth={1.75} aria-hidden='true' />
                <span className='preview-badge'>3</span>
              </span>
            </div>

            <div className='preview-surface-row'>
              <div className='preview-nav-active'>
                <Home size={14} strokeWidth={2} aria-hidden='true' />
                <span>Home</span>
              </div>
              <div className='preview-nav-chip'>Subscriptions</div>
            </div>

            <div className='preview-player' aria-label='Seek bar preview'>
              <div className='preview-frame'>
                <span className='preview-play-pill'>
                  <Play size={14} fill='currentColor' aria-hidden='true' />
                </span>
              </div>
              <div className='preview-player-row'>
                <span className='preview-player-title'>Now playing</span>
                <span className='preview-timestamp'>02:14 / 08:30</span>
              </div>
              <div className='preview-scrubber'>
                <div className='preview-track'>
                  <div className='preview-played' />
                  <SeekKnob handle={settings.seekHandle} />
                </div>
              </div>
            </div>

            <div className='preview-accent-row'>
              <span className='preview-cta'>Chapter 2</span>
              <span className='preview-link'>Show more</span>
              <span className='preview-check-item'>
                <span className='preview-check'>
                  <Check size={12} strokeWidth={2.5} aria-hidden='true' />
                </span>
                <span>Autoplay</span>
              </span>
            </div>

            <div className='preview-installed'>
              <img
                className='preview-app-icon'
                data-preview-app-icon={settings.appIcon}
                src={appIconUri}
                alt=''
                aria-hidden='true'
              />
              <div className='preview-installed-meta'>
                <span>Installed app icon</span>
                <small data-preview-icon-label>{activeAppIcon.title}</small>
              </div>
            </div>
          </div>

          <p className='sr-only' role='status' aria-live='polite' data-preview-status>
            {`${activeModeLabel}, ${paletteLabel} palette, ${handleSummary} seek handle, ${activeAppIcon.title} app icon.`}
          </p>
        </aside>

        <div className='appearance-controls'>
          <section className='theme-section' aria-labelledby='appearance-theme-heading'>
            <h2 id='appearance-theme-heading' className='section-heading'>Theme</h2>

            <fieldset className='field-group' data-setting-target='theme-mode'>
              <legend className='field-legend'>Mode</legend>
              <div className='mode-group'>
                {THEMES.map((theme) => {
                  const active = settings.theme === theme.value
                  return (
                    <button
                      type='button'
                      key={theme.value}
                      className={active ? 'mode-btn active' : 'mode-btn'}
                      aria-pressed={active}
                      onClick={() => onUpdate({ theme: theme.value })}
                    >
                      {theme.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <fieldset className='field-group' data-setting-target='theme-palette'>
              <legend className='field-legend'>Palette</legend>
              <div className='palette-grid'>
                <button
                  type='button'
                  className={!activeColor ? 'palette-btn active' : 'palette-btn'}
                  aria-pressed={!activeColor}
                  onClick={() => applyColorChoice(undefined)}
                >
                  <span
                    className='swatch'
                    style={{ background: 'linear-gradient(115deg, #ff0033 50%, #2563eb 50%)' }}
                    aria-hidden='true'
                  />
                  <span className='palette-name'>Default</span>
                </button>
                {THEME_PRESETS.map((preset) => {
                  const active = activeColor === preset.color
                  return (
                    <button
                      type='button'
                      key={preset.id}
                      className={active ? 'palette-btn active' : 'palette-btn'}
                      aria-pressed={active}
                      onClick={() => applyColorChoice(preset.color)}
                    >
                      <span className='swatch' style={{ background: preset.color }} aria-hidden='true' />
                      <span className='palette-name'>{preset.name}</span>
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <div>
              <div className='custom-color-row'>
                <label
                  htmlFor='appearance-custom-hex'
                  className={isCustomColor ? 'custom-label selected' : 'custom-label'}
                  data-custom-label
                >
                  {isCustomColor ? 'Custom color (Selected)' : 'Custom color'}
                </label>
                <div className='color-fields'>
                  <input
                    type='color'
                    className='color-picker'
                    aria-label='Custom primary color picker'
                    value={colorPickerValue}
                    onInput={(event: TargetedEvent<HTMLInputElement>) => {
                      const normalized = normalizeHexColor(event.currentTarget.value)
                      if (normalized && normalized !== activeColor) applyColorChoice(normalized)
                    }}
                    onChange={(event: TargetedEvent<HTMLInputElement>) => {
                      const normalized = normalizeHexColor(event.currentTarget.value)
                      if (normalized && normalized !== activeColor) applyColorChoice(normalized)
                    }}
                  />
                  <input
                    id='appearance-custom-hex'
                    type='text'
                    className='text-input hex-input'
                    data-setting-target='custom-theme-color-hex'
                    aria-label='Custom primary color hex'
                    aria-invalid={invalidHex ? 'true' : undefined}
                    aria-describedby={invalidHex ? 'appearance-color-error' : undefined}
                    placeholder='#FF0033'
                    maxLength={7}
                    autocomplete='off'
                    spellcheck={false}
                    value={hexDraft}
                    onInput={(event: TargetedEvent<HTMLInputElement>) => handleHexTyping(event.currentTarget.value)}
                    onChange={(event: TargetedEvent<HTMLInputElement>) => commitHex(event.currentTarget.value)}
                    onKeyDown={onHexKeyDown}
                  />
                </div>
              </div>
              {invalidHex
                ? (
                  <p id='appearance-color-error' className='error-text' role='alert'>
                    Enter a valid hex color such as #2563EB.
                  </p>
                )
                : undefined}
            </div>
          </section>

          <details className='secondary-setting' data-setting-target='seek-bar-handle'>
            <summary>
              <span>Seek bar handle</span>
              <span className='summary-end'>
                <span className='setting-value' data-handle-summary>{handleSummary}</span>
                <ChevronDown size={16} strokeWidth={1.8} className='disclosure-chevron' aria-hidden='true' />
              </span>
            </summary>

            <div className='disclosure-body'>
              <div className='choices' role='tablist' aria-label='Seek bar handle type'>
                <button
                  type='button'
                  role='tab'
                  aria-selected={handleTab === 'default'}
                  className={handleTab === 'default' ? 'choice active' : 'choice'}
                  onClick={() => {
                    setHandleTab('default')
                    pickHandle({ kind: 'default' })
                  }}
                >
                  Default
                </button>
                <button
                  type='button'
                  role='tab'
                  aria-selected={handleTab === 'emoji'}
                  className={handleTab === 'emoji' ? 'choice active' : 'choice'}
                  onClick={() => setHandleTab('emoji')}
                >
                  Emoji
                </button>
                <button
                  type='button'
                  role='tab'
                  aria-selected={handleTab === 'icon'}
                  className={handleTab === 'icon' ? 'choice active' : 'choice'}
                  onClick={() => setHandleTab('icon')}
                >
                  Icon
                </button>
              </div>

              {handleTab === 'emoji'
                ? (
                  <div role='group' aria-label='Seek handle emojis'>
                    <EmojiPickerPanel
                      variant='inline'
                      fluidGrid
                      pickerSettings={DEFAULT_EMOJI_PICKER_SETTINGS}
                      selected={settings.seekHandle.kind === 'emoji' ? settings.seekHandle.value : undefined}
                      onPick={(emoji: string) => pickHandle({ kind: 'emoji', value: emoji })}
                    />
                  </div>
                )
                : undefined}

              {handleTab === 'icon'
                ? (
                  <div>
                    <div className='filter-row'>
                      <input
                        type='search'
                        className='text-input search-input'
                        aria-label='Search seek icons'
                        placeholder='Search icons...'
                        value={iconQuery}
                        onInput={(event: TargetedEvent<HTMLInputElement>) => setIconQuery(event.currentTarget.value)}
                      />
                    </div>
                    <div className='filter-row'>
                      <button
                        type='button'
                        className={iconCategory === 'All' ? 'choice active' : 'choice'}
                        aria-pressed={iconCategory === 'All'}
                        onClick={() => setIconCategory('All')}
                      >
                        All
                      </button>
                      {SEEK_ICON_CATEGORIES.map(category => (
                        <button
                          type='button'
                          key={category}
                          className={iconCategory === category ? 'choice active' : 'choice'}
                          aria-pressed={iconCategory === category}
                          onClick={() => setIconCategory(category)}
                        >
                          {category}
                        </button>
                      ))}
                    </div>
                    <div className='handle-grid' role='group' aria-label='Seek handle icons'>
                      {visibleIcons.map((entry) => {
                        const Icon = SEEK_ICON_COMPONENTS[entry.name as SeekIconName]
                        const active = settings.seekHandle.kind === 'icon' && settings.seekHandle.value === entry.name
                        return (
                          <button
                            type='button'
                            key={entry.name}
                            className={active ? 'handle-tile active' : 'handle-tile'}
                            aria-label={entry.label}
                            aria-pressed={active}
                            title={entry.label}
                            onClick={() => pickHandle({ kind: 'icon', value: entry.name })}
                          >
                            <Icon size={18} strokeWidth={2} aria-hidden />
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
                : undefined}
            </div>
          </details>

          <details className='secondary-setting' data-setting-target='web-app-icon'>
            <summary>
              <span>Web app icon</span>
              <span className='summary-end'>
                <img className='summary-app-icon' src={appIconUri} alt='' aria-hidden='true' />
                <span className='setting-value' data-icon-summary>{activeAppIcon.title}</span>
                <ChevronDown size={16} strokeWidth={1.8} className='disclosure-chevron' aria-hidden='true' />
              </span>
            </summary>

            <div className='disclosure-body'>
              <div className='icon-grid' role='group' aria-label='Web app icon variants'>
                {APP_ICONS.map((option) => {
                  const active = settings.appIcon === option.id
                  return (
                    <button
                      type='button'
                      key={option.id}
                      className={active ? 'app-icon-tile active' : 'app-icon-tile'}
                      aria-label={option.label}
                      aria-pressed={active}
                      onClick={() => onUpdate({ appIcon: option.id })}
                    >
                      <img src={buildAppIconDataUri(option.id, activeColor, resolvedMode)} alt='' aria-hidden='true' />
                      <span>{option.title}</span>
                    </button>
                  )
                })}
              </div>
              <p className='icon-support'>Applies when FTube is installed on a device that supports custom app icons.</p>
            </div>
          </details>

          <div className='actions-row'>
            <button
              type='button'
              className='reset-appearance'
              data-setting-target='reset-custom-appearance'
              onClick={handleReset}
            >
              Reset custom appearance
            </button>
          </div>
        </div>
      </div>
    </section>
  )
}