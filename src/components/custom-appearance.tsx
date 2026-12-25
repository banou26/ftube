import type { TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type { Settings, ThemePreference } from '../settings'
import type { PageBackgroundKind, PageBackgroundSettings } from '../theme/background'
import type { SeekHandle, SeekIconCategory, SeekIconName } from '../theme/seek-handle'

import {
  AMBIENT_OPACITY,
  AMBIENT_SAMPLE_HEIGHT,
  AMBIENT_SAMPLE_WIDTH,
  computeAverageFrameColor,
  downsampleForGlow,
  drawAmbientFrame,
} from '@banou/media-player/ambient'
import { css } from '@emotion/react'
import { Check, ChevronDown, Play, Upload } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import { Bell, Home, Like, More, Search } from './symbols'
import { useReducedMotion } from '../player/ambient-glow'
import { AMBIENT_AREA_OPTIONS, computeAmbientGlowVars, formatAmbientFilter } from '../player/ambient-options'
import { SeekKnob } from '../player/seek-knob'
import { getSettings, resetCustomAppearance, resetPageBackground } from '../settings'
import { APP_ICONS, buildAppIconDataUri } from '../theme/app-icon'
import {
  DEFAULT_BACKGROUND_DIMMER,
  DEFAULT_GRADIENT_ANGLE,
  DEFAULT_GRADIENT_FROM,
  DEFAULT_GRADIENT_TO,
  DEFAULT_IMAGE_POS_X,
  DEFAULT_IMAGE_POS_Y,
  DEFAULT_SOLID_COLOR,
  GRADIENT_ANGLE_PRESETS,
  isPageBackgroundActive,
  resolveWatchBackdropLayers,
  summarizePageBackground,
} from '../theme/background'
import { restoreBackgroundImageBlob, saveBackgroundImage, useBackgroundImage } from '../theme/background-storage'
import { BRAND_BLACK, BRAND_YELLOW, isHexEditableDraft, normalizeHexColor, THEME_PRESETS } from '../theme/palette'
import { filterSeekIcons, SEEK_ICON_CATEGORIES, SEEK_ICONS } from '../theme/seek-handle'
import { SEEK_ICON_COMPONENTS } from '../theme/seek-icons'
import { showUndoableToast } from '../undo'
import { BrandMark } from './brand-mark'
import { EmojiPickerPanel } from './emoji-picker'
import { DEFAULT_EMOJI_PICKER_SETTINGS } from './emoji-picker-settings'
import { PAGE_BACKDROP_CARD_BG, PAGE_BACKDROP_CHROME_BG, PAGE_BACKDROP_GUIDE_BG, PageBackdrop } from './page-backdrop'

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
      top: calc(var(--header-bottom, 5.6rem) + 2rem);
      max-height: calc(100vh - var(--header-bottom, 5.6rem) - 2.4rem);
      overflow-y: auto;
      scrollbar-gutter: stable;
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

  .preview-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
  }

  .preview-view-tabs {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.3rem;
    border: 1px solid var(--border-subtle);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
  }

  .preview-view-tab {
    min-height: 2.8rem;
    padding: 0.3rem 0.9rem;
    border: 0;
    border-radius: 0.55rem;
    background: transparent;
    color: var(--text-secondary);
    font-family: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .preview-view-tab[aria-selected='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .preview-view-tab:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .preview-scope-pill {
    font-size: 1.15rem;
    color: var(--text-secondary);
  }

  .preview-watch-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
    font-size: 1.2rem;
    color: var(--text-secondary);
  }

  .preview-ambient-switch {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 2.8rem;
    padding: 0.25rem 0.85rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.2rem;
    font-weight: 500;
    cursor: pointer;
  }

  .preview-ambient-switch[aria-checked='true'] {
    border-color: var(--text-primary);
    background: var(--bg-chip);
  }

  .preview-ambient-switch:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .preview-window {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.1rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1rem;
    background: var(--bg-base);
    color: var(--text-primary);
  }

  .preview-top {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    min-width: 0;
    padding: 0.45rem 0.6rem;
    border-radius: 0.7rem;
    background: var(--bg-base);
    transition: background 0.15s ease;
  }

  .preview-window[data-page-backdrop='true'] .preview-top {
    background: ${PAGE_BACKDROP_CHROME_BG};
    backdrop-filter: blur(12px);
    border: 1px solid var(--border-subtle);
  }

  .preview-window[data-ambient-full-page='true'] .preview-top {
    background: transparent;
    border-color: transparent;
    backdrop-filter: none;
    text-shadow: var(--ambient-glass-text-shadow);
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
    background: var(--brand);
    color: var(--action-ink);
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.4rem;
    text-align: center;
  }

  .preview-surface-row {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
    padding: 0.45rem 0.6rem;
    border-radius: 0.7rem;
    background: var(--bg-base);
  }

  .preview-window[data-page-backdrop='true'] .preview-surface-row {
    background: ${PAGE_BACKDROP_GUIDE_BG};
    backdrop-filter: blur(10px);
  }

  .preview-home-chips {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
    padding: 0.45rem 0.6rem;
    border-radius: 0.7rem;
    background: var(--bg-base);
  }

  .preview-window[data-page-backdrop='true'] .preview-home-chips {
    background: ${PAGE_BACKDROP_GUIDE_BG};
    backdrop-filter: blur(10px);
  }

  .preview-home-chip {
    height: 2.4rem;
    padding: 0 0.85rem;
    border: 0;
    border-radius: 0.6rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.15rem;
    font-weight: 500;
    cursor: pointer;
  }

  .preview-home-chip.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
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
    position: relative;
    z-index: 2;
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
    padding: 1rem 1.2rem;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    border: 1px solid var(--border-subtle);
  }

  .watch-preview-main {
    position: relative;
    z-index: 1;
    display: flex;
    flex-direction: column;
    gap: 0.85rem;
  }

  .watch-preview-grid {
    position: relative;
    z-index: 2;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
  }

  .watch-preview-stage {
    position: relative;
    z-index: 1;
  }

  .watch-preview-player-box {
    position: relative;
    aspect-ratio: 16 / 9;
    border-radius: 0.7rem;
  }

  .watch-preview-glow {
    pointer-events: none;
    position: absolute;
    z-index: -1;
    overflow: hidden;
    border-radius: 0.7rem;
    transition: opacity 0.2s ease;
    mask-composite: intersect;
    -webkit-mask-composite: source-in;
  }

  .watch-preview-glow canvas {
    position: absolute;
    inset: -1.4rem;
    width: calc(100% + 2.8rem);
    height: calc(100% + 2.8rem);
    display: block;
    filter: var(--watch-preview-glow-filter);
    transform: translateZ(0);
  }

  .watch-preview-player {
    position: relative;
    z-index: 1;
    width: 100%;
    height: 100%;
    border-radius: 0.7rem;
    border: 1px solid var(--border-subtle);
    background: #000000;
    color-scheme: dark;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    padding: 0.65rem 0.8rem;
  }

  .watch-preview-player[data-ambient-seamless='true'] {
    background: transparent;
    border-color: color-mix(in srgb, var(--text-primary) 18%, transparent);
  }

  .watch-preview-bars {
    position: absolute;
    inset: 0;
    z-index: 0;
    opacity: 0.88;
    background: linear-gradient(90deg, #0f766e 0%, #3b2466 50%, #9d174d 100%);
    filter: blur(12px) saturate(1.4);
  }

  .watch-preview-video-box {
    position: relative;
    z-index: 1;
    margin: auto;
    width: 78%;
    height: 62%;
    border-radius: 0.4rem;
    background: radial-gradient(circle at 25% 40%, #2dd4bf, transparent 60%), radial-gradient(circle at 80% 30%, #fb923c, transparent 58%), #1e1b4b;
  }

  .watch-preview-title {
    margin: 0;
    font-size: 1.3rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .preview-window[data-page-backdrop='true'] .watch-preview-title,
  .preview-window[data-page-backdrop='true'] .watch-preview-channel {
    text-shadow: var(--ambient-glass-text-shadow);
  }

  .watch-preview-owner {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    flex-wrap: wrap;
  }

  .watch-preview-channel {
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .watch-preview-actions {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }

  .watch-preview-sub,
  .watch-preview-action {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: 2.6rem;
    padding: 0 0.8rem;
    border: 1px solid transparent;
    border-radius: 999px;
    font-family: inherit;
    font-size: 1.15rem;
    font-weight: 500;
    cursor: pointer;
  }

  .watch-preview-sub {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .watch-preview-sub[aria-pressed='true'] {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .watch-preview-action {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .preview-window[data-ambient-full-page='true'] .watch-preview-sub {
    background: transparent;
    color: var(--text-primary);
    border: 2px solid var(--text-primary);
    text-shadow: var(--ambient-glass-text-shadow);
  }

  .preview-window[data-ambient-full-page='true'] .watch-preview-sub[aria-pressed='true'],
  .preview-window[data-ambient-full-page='true'] .watch-preview-action {
    background: transparent;
    color: var(--text-primary);
    border: 1px solid var(--ambient-glass-border);
    text-shadow: var(--ambient-glass-text-shadow);
  }

  .watch-preview-menu {
    position: absolute;
    top: calc(100% + 0.4rem);
    right: 0;
    z-index: 10;
    min-width: 11rem;
    padding: 0.4rem;
    border-radius: 0.8rem;
    background: var(--bg-menu);
    border: 1px solid var(--border);
    box-shadow: var(--shadow-menu);
    color: var(--text-primary);
    font-size: 1.15rem;
  }

  .watch-preview-menu-item {
    display: block;
    width: 100%;
    padding: 0.45rem 0.65rem;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.15rem;
    text-align: left;
    cursor: pointer;
  }

  .watch-preview-menu-item:hover {
    background: var(--bg-hover);
  }

  .watch-preview-description {
    padding: 0.7rem 0.85rem;
    border-radius: 0.7rem;
    background: var(--bg-hover);
    color: var(--text-primary);
    font-size: 1.15rem;
    line-height: 1.5;
  }

  .preview-window[data-page-backdrop='true'] .watch-preview-description {
    background: ${PAGE_BACKDROP_CARD_BG};
    border: 1px solid var(--border-subtle);
    backdrop-filter: blur(8px);
  }

  .watch-preview-chat {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.7rem 0.85rem;
    border: 1px solid var(--border);
    border-radius: 0.7rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-size: 1.15rem;
  }

  .watch-preview-chat-head {
    font-weight: 600;
    border-bottom: 1px solid var(--border);
    padding-bottom: 0.35rem;
  }

  .watch-preview-chat-row {
    color: var(--text-primary);
  }

  .watch-preview-chat-author {
    color: var(--text-secondary);
    font-weight: 600;
    margin-right: 0.4rem;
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
    background: var(--brand);
    border-radius: 999px;
  }

  .preview-track .knob {
    position: absolute;
    top: 50%;
    left: 45%;
    transform: translate(-50%, -50%);
  }

  .preview-accent-row {
    position: relative;
    z-index: 2;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.7rem 0.9rem;
  }

  .preview-installed {
    position: relative;
    z-index: 2;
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

  .theme-section,
  .background-section {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    margin-bottom: 1.8rem;
  }

  .background-section {
    padding-top: 1.6rem;
    border-top: 1px solid var(--border-subtle);
  }

  .bg-section-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.8rem;
    flex-wrap: wrap;
  }

  .bg-section-summary {
    font-size: 1.25rem;
    color: var(--text-secondary);
  }

  .bg-type-group {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 0.6rem;
  }

  @container (max-width: 400px) {
    .bg-type-group {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .bg-type-btn {
    min-height: 3.6rem;
    padding: 0.5rem 0.8rem;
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

  .bg-type-btn:hover {
    background: var(--bg-chip);
  }

  .bg-type-btn.active {
    border-color: var(--text-primary);
    box-shadow: inset 0 0 0 1px var(--text-primary);
    background: var(--bg-chip);
    font-weight: 600;
  }

  .bg-type-btn:focus-visible,
  .bg-range:focus-visible,
  .bg-scope-check:focus-visible,
  .bg-upload-btn:focus-visible,
  .bg-preset-btn:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .bg-slider-row {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .bg-slider-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.8rem;
  }

  .bg-slider-value {
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
  }

  .bg-range {
    width: 100%;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .bg-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .bg-preset-btn {
    min-height: 3rem;
    padding: 0.35rem 0.8rem;
    border: 1px solid var(--border);
    border-radius: 0.65rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.25rem;
    font-weight: 500;
    cursor: pointer;
  }

  .bg-preset-btn.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
    border-color: transparent;
  }

  .bg-upload-row {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    flex-wrap: wrap;
  }

  .bg-file-input {
    position: absolute;
    width: 1px;
    height: 1px;
    opacity: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .bg-upload-btn {
    display: inline-flex;
    align-items: center;
    gap: 0.65rem;
    min-height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    cursor: pointer;
  }

  .bg-upload-btn:hover {
    background: var(--bg-chip);
  }

  .bg-file-name {
    font-size: 1.25rem;
    color: var(--text-secondary);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .bg-note {
    margin: 0;
    font-size: 1.25rem;
    color: var(--text-secondary);
  }

  .bg-scope-list {
    display: flex;
    flex-wrap: wrap;
    gap: 1.2rem 2rem;
  }

  .bg-scope-option {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 3.2rem;
    font-size: 1.35rem;
    color: var(--text-primary);
    cursor: pointer;
  }

  .bg-scope-check {
    width: 1.7rem;
    height: 1.7rem;
    accent-color: var(--accent);
    cursor: pointer;
  }

  .bg-actions-row {
    display: flex;
    align-items: center;
    justify-content: flex-start;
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
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 12rem), 1fr));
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
    min-width: 0;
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
    .reset-appearance,
    .bg-type-btn,
    .bg-upload-btn,
    .bg-preset-btn,
    .bg-scope-option,
    .preview-view-tab,
    .preview-ambient-switch,
    .watch-preview-sub,
    .watch-preview-action,
    .preview-home-chip {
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

type PreviewPageTab = 'home' | 'watch'

const BACKGROUND_KINDS: readonly { value: PageBackgroundKind, label: string }[] = [
  { value: 'default', label: 'Default' },
  { value: 'solid', label: 'Solid' },
  { value: 'gradient', label: 'Gradient' },
  { value: 'image', label: 'Image' },
]

const HOME_PREVIEW_CHIPS = ['All', 'Music', 'Live'] as const

type Props = {
  settings: Settings
  onUpdate: (patch: Partial<Settings>) => void
}

const formatDisplayHex = (color: string | undefined) => (color ?? BRAND_YELLOW).toUpperCase()

const ColorHexRow = ({
  id,
  label,
  pickerLabel,
  hexLabel,
  targetId,
  value,
  errorId,
  onChange,
}: {
  id: string
  label: string
  pickerLabel: string
  hexLabel: string
  targetId?: string
  value: string
  errorId: string
  onChange: (nextHex: string) => void
}) => {
  const [draft, setDraft] = useState(() => value.toUpperCase())
  const [invalid, setInvalid] = useState(false)

  useLayoutEffect(() => {
    setDraft(value.toUpperCase())
    setInvalid(false)
  }, [value])

  const commit = (raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) {
      setDraft(value.toUpperCase())
      setInvalid(false)
      return
    }
    const normalized = normalizeHexColor(trimmed.startsWith('#') ? trimmed : `#${trimmed}`)
    if (!normalized) {
      setInvalid(true)
      return
    }
    setInvalid(false)
    setDraft(normalized.toUpperCase())
    if (normalized !== value) onChange(normalized)
  }

  return (
    <div>
      <div className='custom-color-row'>
        <label htmlFor={id} className='custom-label'>{label}</label>
        <div className='color-fields'>
          <input
            type='color'
            className='color-picker'
            aria-label={pickerLabel}
            value={value}
            onInput={(event: TargetedEvent<HTMLInputElement>) => {
              const normalized = normalizeHexColor(event.currentTarget.value)
              if (normalized && normalized !== value) onChange(normalized)
            }}
          />
          <input
            id={id}
            type='text'
            className='text-input hex-input'
            data-setting-target={targetId}
            aria-label={hexLabel}
            aria-invalid={invalid ? 'true' : undefined}
            aria-describedby={invalid ? errorId : undefined}
            placeholder={value.toUpperCase()}
            maxLength={7}
            autocomplete='off'
            spellcheck={false}
            value={draft}
            onInput={(event: TargetedEvent<HTMLInputElement>) => {
              const raw = event.currentTarget.value
              setDraft(raw)
              const bare = raw.trim().replace(/^#/, '')
              if (/^[0-9a-f]{6}$/i.test(bare)) {
                const normalized = normalizeHexColor(`#${bare}`)
                if (normalized) {
                  setInvalid(false)
                  setDraft(normalized.toUpperCase())
                  if (normalized !== value) onChange(normalized)
                  return
                }
              }
              setInvalid(!isHexEditableDraft(raw.trim()))
            }}
            onBlur={(event: TargetedEvent<HTMLInputElement>) => commit(event.currentTarget.value)}
            onKeyDown={(event: TargetedKeyboardEvent<HTMLInputElement>) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                commit(event.currentTarget.value)
              } else if (event.key === 'Escape') {
                event.preventDefault()
                setDraft(value.toUpperCase())
                setInvalid(false)
              }
            }}
          />
        </div>
      </div>
      {invalid
        ? (
          <p id={errorId} className='error-text' role='alert'>
            Enter a valid hex color such as #2563EB.
          </p>
        )
        : undefined}
    </div>
  )
}

const paintWatchPreviewGlow = (canvas: HTMLCanvasElement, fillMode: Settings['ambientFillMode']) => {
  const source = document.createElement('canvas')
  source.width = AMBIENT_SAMPLE_WIDTH
  source.height = AMBIENT_SAMPLE_HEIGHT
  const sCtx = source.getContext('2d', { willReadFrequently: true })
  const glowCtx = canvas.getContext('2d')
  if (!sCtx || !glowCtx) return

  const grad = sCtx.createLinearGradient(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)
  grad.addColorStop(0, '#0f766e')
  grad.addColorStop(0.5, '#3b2466')
  grad.addColorStop(1, '#9d174d')
  sCtx.fillStyle = grad
  sCtx.fillRect(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT)

  const pixels = sCtx.getImageData(0, 0, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT).data
  const crop = { x: 0, y: 0, w: AMBIENT_SAMPLE_WIDTH, h: AMBIENT_SAMPLE_HEIGHT }
  const averageColor = computeAverageFrameColor(pixels, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)

  const gridCanvas = document.createElement('canvas')
  gridCanvas.width = 8
  gridCanvas.height = 5
  const gCtx = gridCanvas.getContext('2d')
  if (!gCtx) return
  const gridPixels = downsampleForGlow(pixels, AMBIENT_SAMPLE_WIDTH, AMBIENT_SAMPLE_HEIGHT, crop)
  gCtx.putImageData(new ImageData(new Uint8ClampedArray(gridPixels), 8, 5), 0, 0)
  drawAmbientFrame(
    glowCtx,
    gridCanvas,
    8,
    5,
    AMBIENT_SAMPLE_WIDTH,
    AMBIENT_SAMPLE_HEIGHT,
    { x: 0, y: 0, width: AMBIENT_SAMPLE_WIDTH, height: AMBIENT_SAMPLE_HEIGHT },
    undefined,
    fillMode,
    averageColor,
    true,
  )
}

/** Settings panel tab for theme mode, palette, custom page background, seek handle, and app icon. */
export const CustomAppearance = ({ settings, onUpdate }: Props) => {
  const [hexDraft, setHexDraft] = useState(() => formatDisplayHex(settings.customThemeColor))
  const [invalidHex, setInvalidHex] = useState(false)
  const hexDirtyRef = useRef(false)
  const [handleTab, setHandleTab] = useState<HandleTab>(settings.seekHandle.kind)
  const [iconCategory, setIconCategory] = useState<SeekIconCategory | 'All'>('All')
  const [iconQuery, setIconQuery] = useState('')
  const [previewPage, setPreviewPage] = useState<PreviewPageTab>('home')
  const [activeHomeChip, setActiveHomeChip] = useState<string>('All')
  const [watchAmbientOverride, setWatchAmbientOverride] = useState<boolean | undefined>(undefined)
  const [watchSubscribed, setWatchSubscribed] = useState(false)
  const [watchLiked, setWatchLiked] = useState(false)
  const [watchMenuOpen, setWatchMenuOpen] = useState(false)
  const [bgKindTab, setBgKindTab] = useState<PageBackgroundKind>(settings.pageBackground.kind)
  const [uploadError, setUploadError] = useState<string | undefined>(undefined)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previewTabRefs = useRef<Partial<Record<PreviewPageTab, HTMLButtonElement | null>>>({})
  const bgKindRefs = useRef<Partial<Record<PageBackgroundKind, HTMLButtonElement | null>>>({})
  const watchMenuWrapRef = useRef<HTMLDivElement>(null)
  const watchMenuBtnRef = useRef<HTMLButtonElement>(null)
  const watchGlowCanvasRef = useRef<HTMLCanvasElement>(null)
  const reducedMotion = useReducedMotion()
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

  useLayoutEffect(() => {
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
    setBgKindTab(settings.pageBackground.kind)
  }, [settings.pageBackground.kind])

  useEffect(() => {
    setWatchAmbientOverride(undefined)
  }, [settings.ambientMode])

  useLayoutEffect(() => {
    if (!watchMenuOpen) return
    const doc = watchMenuWrapRef.current?.ownerDocument ?? document
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setWatchMenuOpen(false)
      watchMenuBtnRef.current?.focus()
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && watchMenuWrapRef.current?.contains(target)) return
      setWatchMenuOpen(false)
    }
    doc.addEventListener('keydown', onKeyDown)
    doc.addEventListener('pointerdown', onPointerDown)
    return () => {
      doc.removeEventListener('keydown', onKeyDown)
      doc.removeEventListener('pointerdown', onPointerDown)
    }
  }, [watchMenuOpen])

  useEffect(() => {
    if (window.location.hash !== '#custom-appearance') return
    document.getElementById('custom-appearance')?.scrollIntoView({ behavior: 'auto', block: 'start' })
  }, [])

  const bg = settings.pageBackground
  const bgImage = useBackgroundImage(bg.imageId)
  const updateBg = (patch: Partial<PageBackgroundSettings>) =>
    onUpdate({ pageBackground: { ...bg, ...patch } })

  const activeColor = settings.customThemeColor
  const colorPickerValue = activeColor ?? BRAND_YELLOW
  const resolvedMode = settings.theme === 'device' ? (deviceLight ? 'light' : 'dark') : settings.theme
  const activeModeLabel = THEMES.find(mode => mode.value === settings.theme)?.label ?? 'Device theme'
  const activePreset = THEME_PRESETS.find(preset => preset.color === activeColor)
  const isCustomColor = Boolean(activeColor && !activePreset)
  const paletteLabel = activePreset ? activePreset.name : activeColor ? `Custom (${activeColor.toUpperCase()})` : 'Default'
  const bgSummary = summarizePageBackground(bg, bgImage.status)

  const homeBackdropActive = isPageBackgroundActive(bg, 'browsing', bgImage.status)
  const watchAmbientEnabled = watchAmbientOverride ?? settings.ambientMode
  const watchLayers = resolveWatchBackdropLayers({
    background: bg,
    imageStatus: bgImage.status,
    ambientMode: watchAmbientEnabled,
    ambientArea: settings.ambientArea,
    reducedMotion,
    fullscreen: false,
    docked: false,
    inDocumentPip: false,
    hasFrame: true,
    blocked: false,
    scrollSuppressed: false,
  })
  const watchAmbientVars = computeAmbientGlowVars(
    settings.ambientArea,
    settings.ambientSpread,
    settings.ambientFillMode,
    'watch',
  )
  const watchGlowOpacity = watchLayers.ambientGlowActive
    ? Math.min(0.95, AMBIENT_OPACITY * watchAmbientVars.opacityScale)
    : 0

  useLayoutEffect(() => {
    if (previewPage !== 'watch') return
    const canvas = watchGlowCanvasRef.current
    if (!canvas) return
    paintWatchPreviewGlow(canvas, settings.ambientFillMode)
  }, [previewPage, settings.ambientFillMode, settings.ambientArea, settings.ambientSpread, watchAmbientEnabled])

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
        setHexDraft(normalized.toUpperCase())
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

  const selectBgKind = (nextKind: PageBackgroundKind) => {
    setUploadError(undefined)
    setBgKindTab(nextKind)
    if (nextKind === 'image' && !bg.imageId) {
      // Keep the last valid background active until an uploaded image decodes cleanly.
      return
    }
    updateBg({ kind: nextKind })
  }

  const onBgKindKeyDown = (index: number, event: TargetedKeyboardEvent<HTMLButtonElement>) => {
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % BACKGROUND_KINDS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + BACKGROUND_KINDS.length) % BACKGROUND_KINDS.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = BACKGROUND_KINDS.length - 1
    }
    if (nextIndex === undefined) return
    event.preventDefault()
    const target = BACKGROUND_KINDS[nextIndex]!
    selectBgKind(target.value)
    bgKindRefs.current[target.value]?.focus()
  }

  const onPreviewTabKeyDown = (event: TargetedKeyboardEvent<HTMLButtonElement>) => {
    let next: PreviewPageTab | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      next = previewPage === 'home' ? 'watch' : 'home'
    } else if (event.key === 'Home') {
      next = 'home'
    } else if (event.key === 'End') {
      next = 'watch'
    }
    if (!next) return
    event.preventDefault()
    setPreviewPage(next)
    previewTabRefs.current[next]?.focus()
  }

  const handleImageFileChange = async (event: TargetedEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    const saved = await saveBackgroundImage(file)
    if (!saved.ok) {
      setUploadError(saved.error)
      return
    }
    setUploadError(undefined)
    setBgKindTab('image')
    // the background as it is now: it may have been changed while the picture was being saved
    onUpdate({ pageBackground: { ...getSettings().pageBackground, kind: 'image', imageId: saved.id, imageName: saved.name } })
  }

  const handleResetBackground = () => {
    const previous = { ...bg }
    const cachedBlob = bgImage.blob
    const cachedName = bgImage.name ?? previous.imageName ?? 'Background image'
    setUploadError(undefined)
    setBgKindTab('default')
    resetPageBackground()
    showUndoableToast('Background reset to default', {
      label: 'Reset background',
      undo: async () => {
        if (previous.imageId && cachedBlob) {
          await restoreBackgroundImageBlob(previous.imageId, cachedBlob, cachedName)
        }
        onUpdate({ pageBackground: previous })
      },
    })
  }

  const watchGlowScaledVars = {
    top: watchLayers.fullPageAmbient ? '0px' : `${Number.parseFloat(watchAmbientVars.top) * 0.25}rem`,
    right: watchLayers.fullPageAmbient ? '0px' : `${Number.parseFloat(watchAmbientVars.right) * 0.25}rem`,
    bottom: watchLayers.fullPageAmbient ? '0px' : `${Number.parseFloat(watchAmbientVars.bottom) * 0.25}rem`,
    left: watchLayers.fullPageAmbient ? '0px' : `${Number.parseFloat(watchAmbientVars.left) * 0.25}rem`,
    filter: formatAmbientFilter({
      ...watchAmbientVars.filterSpec,
      blurUnits: Math.max(0.75, watchAmbientVars.filterSpec.blurUnits * 0.25),
    }),
  }

  const watchGlowNode = (
    <div
      className='watch-preview-glow'
      data-watch-preview-ambient-glow={watchLayers.fullPageAmbient ? 'full-page' : 'stage'}
      data-active={watchLayers.ambientGlowActive ? 'true' : 'false'}
      style={{
        top: watchGlowScaledVars.top,
        right: watchGlowScaledVars.right,
        bottom: watchGlowScaledVars.bottom,
        left: watchGlowScaledVars.left,
        opacity: watchGlowOpacity * (resolvedMode === 'light' ? 0.35 : 1),
        maskImage: watchAmbientVars.mask === 'none' ? undefined : watchAmbientVars.mask,
        WebkitMaskImage: watchAmbientVars.mask === 'none' ? undefined : watchAmbientVars.mask,
        '--watch-preview-glow-filter': watchGlowScaledVars.filter,
      }}
      aria-hidden='true'
    >
      <canvas ref={watchGlowCanvasRef} width={AMBIENT_SAMPLE_WIDTH} height={AMBIENT_SAMPLE_HEIGHT} />
    </div>
  )

  return (
    <section id='custom-appearance' css={style} aria-label='Appearance'>
      <div className='appearance-layout'>
        <aside className='appearance-preview' aria-labelledby='appearance-preview-heading'>
          <div className='preview-head'>
            <h2 id='appearance-preview-heading' className='preview-title'>Live preview</h2>
            <span className='preview-meta'>{paletteLabel} ({resolvedMode})</span>
          </div>

          <div className='preview-toolbar'>
            <div className='preview-view-tabs' role='tablist' aria-label='Appearance preview page'>
              <button
                ref={(el: HTMLButtonElement | null) => { previewTabRefs.current.home = el }}
                type='button'
                role='tab'
                className='preview-view-tab'
                aria-selected={previewPage === 'home'}
                tabIndex={previewPage === 'home' ? 0 : -1}
                onClick={() => setPreviewPage('home')}
                onKeyDown={onPreviewTabKeyDown}
              >
                Home
              </button>
              <button
                ref={(el: HTMLButtonElement | null) => { previewTabRefs.current.watch = el }}
                type='button'
                role='tab'
                className='preview-view-tab'
                aria-selected={previewPage === 'watch'}
                tabIndex={previewPage === 'watch' ? 0 : -1}
                onClick={() => setPreviewPage('watch')}
                onKeyDown={onPreviewTabKeyDown}
              >
                Watch
              </button>
            </div>
            <span className='preview-scope-pill' data-preview-scope-status='true'>
              {previewPage === 'home'
                ? (bg.applyToBrowsing ? 'Applied on browsing pages' : 'Off on browsing pages')
                : (bg.applyToWatch ? 'Applied on Watch' : 'Off on Watch')}
            </span>
          </div>

          {previewPage === 'home'
            ? (
              <div
                className='preview-window'
                data-appearance-preview-page='home'
                data-page-backdrop={homeBackdropActive ? 'true' : undefined}
                data-backdrop-active={homeBackdropActive ? 'true' : 'false'}
              >
                <PageBackdrop
                  contained
                  background={bg}
                  scope='browsing'
                  imageUrl={bgImage.url}
                  imageStatus={bgImage.status}
                />

                <div className='preview-top'>
                  <div className='preview-brand'>
                    <BrandMark className='preview-brand-mark' size={22} />
                    <span>FTube</span>
                  </div>
                  <div className='preview-search'>
                    <Search size={13} aria-hidden='true' />
                    <span>Search</span>
                  </div>
                  <span className='preview-bell'>
                    <Bell size={15} aria-hidden='true' />
                    <span className='preview-badge'>3</span>
                  </span>
                </div>

                <div className='preview-surface-row'>
                  <div className='preview-nav-active'>
                    <Home size={14} aria-hidden='true' />
                    <span>Home</span>
                  </div>
                  <div className='preview-nav-chip'>Subscriptions</div>
                </div>

                <div className='preview-home-chips' data-preview-home-chips='true' role='group' aria-label='Preview feed filters'>
                  {HOME_PREVIEW_CHIPS.map(chip => (
                    <button
                      key={chip}
                      type='button'
                      className={activeHomeChip === chip ? 'preview-home-chip active' : 'preview-home-chip'}
                      aria-pressed={activeHomeChip === chip}
                      onClick={() => setActiveHomeChip(chip)}
                    >
                      {chip}
                    </button>
                  ))}
                </div>

                <div className='preview-player' aria-label='Seek bar preview'>
                  <div className='preview-frame'>
                    <span className='preview-play-pill'>
                      <Play size={14} fill='currentColor' aria-hidden='true' />
                    </span>
                  </div>
                  <div className='preview-player-row'>
                    <span className='preview-player-title'>{activeHomeChip === 'All' ? 'Now playing' : `${activeHomeChip} mix`}</span>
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
                    src={settings.appIcon === 'default' ? buildAppIconDataUri('default') : appIconUri}
                    alt=''
                    aria-hidden='true'
                  />
                  <div className='preview-installed-meta'>
                    <span>Installed app icon</span>
                    <small data-preview-icon-label>{activeAppIcon.title}</small>
                  </div>
                </div>
              </div>
            )
            : (
              <>
                <div className='preview-watch-toolbar' data-watch-preview-toolbar='true'>
                  <button
                    type='button'
                    role='switch'
                    className='preview-ambient-switch'
                    aria-checked={watchAmbientEnabled}
                    onClick={() => setWatchAmbientOverride(!watchAmbientEnabled)}
                  >
                    <span>Watch ambient mode</span>
                    <span>{watchAmbientEnabled ? 'On' : 'Off'}</span>
                  </button>
                  <span>{AMBIENT_AREA_OPTIONS.find(option => option.value === settings.ambientArea)?.label ?? 'Around player'}</span>
                </div>

                <div
                  className='preview-window watch-preview'
                  data-appearance-preview-page='watch'
                  data-page-backdrop={watchLayers.pageBackdropActive ? 'true' : undefined}
                  data-backdrop-active={watchLayers.pageBackdropActive ? 'true' : 'false'}
                  data-ambient-full-page={watchLayers.fullPageAmbient ? 'true' : undefined}
                  data-ambient-glow-active={watchLayers.ambientGlowActive ? 'true' : 'false'}
                  data-ambient-bars-active={watchLayers.ambientBarsActive ? 'true' : 'false'}
                  data-watch-layer-order={watchLayers.layerOrder.join(',')}
                >
                  <PageBackdrop
                    contained
                    background={bg}
                    scope='watch'
                    imageUrl={bgImage.url}
                    imageStatus={bgImage.status}
                  />
                  {watchLayers.fullPageAmbient ? watchGlowNode : undefined}

                  <div className='preview-top watch-preview-header'>
                    <div className='preview-brand'>
                      <BrandMark className='preview-brand-mark' size={22} />
                      <span>FTube</span>
                    </div>
                    <div className='preview-search'>
                      <Search size={13} aria-hidden='true' />
                      <span>Search</span>
                    </div>
                    <span className='preview-bell'>
                      <Bell size={15} aria-hidden='true' />
                      <span className='preview-badge'>3</span>
                    </span>
                  </div>

                  <main className='watch-preview-main'>
                    <div className='watch-preview-stage'>
                      <div className='watch-preview-player-box'>
                        {watchLayers.fullPageAmbient ? undefined : watchGlowNode}
                        <div
                          className='watch-preview-player'
                          data-ambient-seamless={watchLayers.seamlessStage ? 'true' : undefined}
                        >
                          {watchLayers.ambientBarsActive
                            ? <div className='watch-preview-bars' data-watch-preview-bars='true' aria-hidden='true' />
                            : undefined}
                          <div className='watch-preview-video-box' aria-hidden='true' />
                          <div className='preview-scrubber'>
                            <div className='preview-track'>
                              <div className='preview-played' />
                              <SeekKnob handle={settings.seekHandle} />
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className='watch-preview-grid'>
                      <h3 className='watch-preview-title'>Watch preview video</h3>
                      <div className='watch-preview-owner'>
                        <span className='watch-preview-channel'>Studio channel</span>
                        <div className='watch-preview-actions' ref={watchMenuWrapRef}>
                          <button
                            type='button'
                            className='watch-preview-sub'
                            aria-pressed={watchSubscribed}
                            onClick={() => setWatchSubscribed(value => !value)}
                          >
                            {watchSubscribed ? 'Subscribed' : 'Subscribe'}
                          </button>
                          <button
                            type='button'
                            className='watch-preview-action'
                            aria-pressed={watchLiked}
                            onClick={() => setWatchLiked(value => !value)}
                          >
                            <Like size={12} aria-hidden='true' />
                            <span>{watchLiked ? '4.3K' : '4.2K'}</span>
                          </button>
                          <button
                            ref={watchMenuBtnRef}
                            type='button'
                            className='watch-preview-action'
                            aria-label='Watch preview more actions'
                            aria-haspopup='menu'
                            aria-expanded={watchMenuOpen}
                            onClick={() => setWatchMenuOpen(open => !open)}
                          >
                            <More size={13} aria-hidden='true' />
                          </button>
                          {watchMenuOpen
                            ? (
                              <div className='watch-preview-menu' role='menu' data-watch-preview-menu='true'>
                                <button
                                  type='button'
                                  role='menuitem'
                                  className='watch-preview-menu-item'
                                  onClick={() => setWatchMenuOpen(false)}
                                >
                                  Save to playlist
                                </button>
                                <button
                                  type='button'
                                  role='menuitem'
                                  className='watch-preview-menu-item'
                                  onClick={() => setWatchMenuOpen(false)}
                                >
                                  Share video
                                </button>
                              </div>
                            )
                            : undefined}
                        </div>
                      </div>

                      <div className='watch-preview-description' data-watch-preview-description='true'>
                        240K views · Video description stays readable over custom backdrops.
                      </div>

                      <div className='watch-preview-chat' data-watch-preview-chat='true'>
                        <div className='watch-preview-chat-head'>Live chat</div>
                        <div className='watch-preview-chat-row'>
                          <span className='watch-preview-chat-author'>@viewer</span>
                          <span>Backdrop contrast holds clearly here.</span>
                        </div>
                      </div>
                    </div>
                  </main>
                </div>
              </>
            )}

          <p className='sr-only' role='status' aria-live='polite' data-preview-status>
            {`${activeModeLabel}, ${paletteLabel} palette, ${bgSummary} background, ${handleSummary} seek handle, ${activeAppIcon.title} app icon.`}
          </p>
        </aside>

        <div className='appearance-controls'>
          <section className='theme-section' data-settings-topic='theme' aria-labelledby='appearance-theme-heading'>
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
                    style={{ background: `linear-gradient(115deg, ${BRAND_BLACK} 50%, ${BRAND_YELLOW} 50%)` }}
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
                  />
                  <input
                    id='appearance-custom-hex'
                    type='text'
                    className='text-input hex-input'
                    data-setting-target='custom-theme-color-hex'
                    aria-label='Custom primary color hex'
                    aria-invalid={invalidHex ? 'true' : undefined}
                    aria-describedby={invalidHex ? 'appearance-color-error' : undefined}
                    placeholder={formatDisplayHex(undefined)}
                    maxLength={7}
                    autocomplete='off'
                    spellcheck={false}
                    value={hexDraft}
                    onInput={(event: TargetedEvent<HTMLInputElement>) => handleHexTyping(event.currentTarget.value)}
                    onBlur={(event: TargetedEvent<HTMLInputElement>) => commitHex(event.currentTarget.value)}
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

          <section className='background-section' data-settings-topic='background' aria-labelledby='appearance-background-heading' data-setting-target='page-background'>
            <div className='bg-section-head'>
              <h2 id='appearance-background-heading' className='section-heading'>Background</h2>
              <span className='bg-section-summary' data-background-summary='true'>{bgSummary}</span>
            </div>

            <fieldset className='field-group'>
              <legend className='field-legend'>Style</legend>
              <div
                className='bg-type-group'
                role='radiogroup'
                aria-label='Background type'
                data-setting-target='page-background-kind'
              >
                {BACKGROUND_KINDS.map((option, index) => {
                  const selected = bgKindTab === option.value
                  return (
                    <button
                      ref={(el: HTMLButtonElement | null) => { bgKindRefs.current[option.value] = el }}
                      key={option.value}
                      type='button'
                      role='radio'
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      className={selected ? 'bg-type-btn active' : 'bg-type-btn'}
                      onClick={() => selectBgKind(option.value)}
                      onKeyDown={(event: TargetedKeyboardEvent<HTMLButtonElement>) => onBgKindKeyDown(index, event)}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>

            {bgKindTab === 'solid'
              ? (
                <ColorHexRow
                  id='appearance-bg-solid-hex'
                  label='Background color'
                  pickerLabel='Background solid color picker'
                  hexLabel='Background solid color hex'
                  targetId='page-background-solid-hex'
                  value={bg.solidColor ?? DEFAULT_SOLID_COLOR}
                  errorId='appearance-bg-solid-error'
                  onChange={(solidColor: string) => updateBg({ kind: 'solid', solidColor })}
                />
              )
              : undefined}

            {bgKindTab === 'gradient'
              ? (
                <>
                  <ColorHexRow
                    id='appearance-bg-grad-from'
                    label='Start color'
                    pickerLabel='Gradient start color picker'
                    hexLabel='Gradient start color hex'
                    value={bg.gradientFrom ?? DEFAULT_GRADIENT_FROM}
                    errorId='appearance-bg-grad-from-error'
                    onChange={(gradientFrom: string) => updateBg({ kind: 'gradient', gradientFrom })}
                  />
                  <ColorHexRow
                    id='appearance-bg-grad-to'
                    label='End color'
                    pickerLabel='Gradient end color picker'
                    hexLabel='Gradient end color hex'
                    value={bg.gradientTo ?? DEFAULT_GRADIENT_TO}
                    errorId='appearance-bg-grad-to-error'
                    onChange={(gradientTo: string) => updateBg({ kind: 'gradient', gradientTo })}
                  />
                  <div className='bg-slider-row'>
                    <div className='bg-slider-head'>
                      <label htmlFor='appearance-bg-angle' className='custom-label'>Direction</label>
                      <output className='bg-slider-value' data-gradient-angle-value='true'>
                        {`${bg.gradientAngle ?? DEFAULT_GRADIENT_ANGLE} deg`}
                      </output>
                    </div>
                    <input
                      id='appearance-bg-angle'
                      type='range'
                      className='bg-range'
                      aria-label='Gradient direction'
                      min={0}
                      max={360}
                      step={1}
                      value={bg.gradientAngle ?? DEFAULT_GRADIENT_ANGLE}
                      onInput={(event: TargetedEvent<HTMLInputElement>) =>
                        updateBg({ kind: 'gradient', gradientAngle: Number(event.currentTarget.value) })}
                    />
                    <div className='bg-presets' role='group' aria-label='Gradient direction presets'>
                      {GRADIENT_ANGLE_PRESETS.map(angle => (
                        <button
                          key={angle}
                          type='button'
                          className={bg.gradientAngle === angle ? 'bg-preset-btn active' : 'bg-preset-btn'}
                          aria-pressed={bg.gradientAngle === angle}
                          onClick={() => updateBg({ kind: 'gradient', gradientAngle: angle })}
                        >
                          {`${angle} deg`}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )
              : undefined}

            {bgKindTab === 'image'
              ? (
                <>
                  <div className='bg-upload-row'>
                    <input
                      ref={fileInputRef}
                      type='file'
                      className='bg-file-input'
                      tabIndex={-1}
                      aria-hidden='true'
                      accept='image/png,image/jpeg,image/webp'
                      data-setting-target='page-background-image-input'
                      onChange={(event: TargetedEvent<HTMLInputElement>) => void handleImageFileChange(event)}
                    />
                    <button
                      type='button'
                      className='bg-upload-btn'
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={16} strokeWidth={1.8} aria-hidden='true' />
                      <span>{bg.imageId ? 'Replace image' : 'Choose image'}</span>
                    </button>
                    <span className='bg-file-name' data-background-image-name='true'>
                      {bg.imageName ?? 'PNG, JPEG, or WebP'}
                    </span>
                  </div>

                  {uploadError
                    ? (
                      <p className='error-text' role='alert' data-background-image-error='true'>
                        {uploadError}
                      </p>
                    )
                    : undefined}

                  {bg.kind === 'image' && bgImage.status === 'missing'
                    ? (
                      <p className='bg-note' role='status' data-background-missing-notice='true'>
                        Saved image is unavailable on this device. Showing the theme background.
                      </p>
                    )
                    : undefined}

                  <div className='bg-slider-row'>
                    <div className='bg-slider-head'>
                      <label htmlFor='appearance-bg-pos-x' className='custom-label'>Horizontal crop</label>
                      <output className='bg-slider-value' data-image-pos-x-value='true'>
                        {`${bg.imagePosX ?? DEFAULT_IMAGE_POS_X}%`}
                      </output>
                    </div>
                    <input
                      id='appearance-bg-pos-x'
                      type='range'
                      className='bg-range'
                      aria-label='Image horizontal position'
                      min={0}
                      max={100}
                      step={1}
                      value={bg.imagePosX ?? DEFAULT_IMAGE_POS_X}
                      onInput={(event: TargetedEvent<HTMLInputElement>) =>
                        updateBg({ imagePosX: Number(event.currentTarget.value) })}
                    />
                  </div>

                  <div className='bg-slider-row'>
                    <div className='bg-slider-head'>
                      <label htmlFor='appearance-bg-pos-y' className='custom-label'>Vertical crop</label>
                      <output className='bg-slider-value' data-image-pos-y-value='true'>
                        {`${bg.imagePosY ?? DEFAULT_IMAGE_POS_Y}%`}
                      </output>
                    </div>
                    <input
                      id='appearance-bg-pos-y'
                      type='range'
                      className='bg-range'
                      aria-label='Image vertical position'
                      min={0}
                      max={100}
                      step={1}
                      value={bg.imagePosY ?? DEFAULT_IMAGE_POS_Y}
                      onInput={(event: TargetedEvent<HTMLInputElement>) =>
                        updateBg({ imagePosY: Number(event.currentTarget.value) })}
                    />
                    <div className='bg-actions-row'>
                      <button
                        type='button'
                        className='bg-preset-btn'
                        onClick={() => updateBg({ imagePosX: DEFAULT_IMAGE_POS_X, imagePosY: DEFAULT_IMAGE_POS_Y })}
                      >
                        Center crop
                      </button>
                    </div>
                  </div>
                </>
              )
              : undefined}

            {bgKindTab !== 'default' || bg.kind !== 'default'
              ? (
                <>
                  <div className='bg-slider-row'>
                    <div className='bg-slider-head'>
                      <label htmlFor='appearance-bg-dimmer' className='custom-label'>Dimmer</label>
                      <output className='bg-slider-value' data-background-dimmer-value='true'>
                        {`${bg.dimmer ?? DEFAULT_BACKGROUND_DIMMER}%`}
                      </output>
                    </div>
                    <input
                      id='appearance-bg-dimmer'
                      type='range'
                      className='bg-range'
                      data-setting-target='page-background-dimmer'
                      aria-label='Background dimmer'
                      min={0}
                      max={100}
                      step={1}
                      value={bg.dimmer ?? DEFAULT_BACKGROUND_DIMMER}
                      onInput={(event: TargetedEvent<HTMLInputElement>) =>
                        updateBg({ dimmer: Number(event.currentTarget.value) })}
                    />
                  </div>

                  <fieldset className='field-group' data-setting-target='page-background-scopes'>
                    <legend className='field-legend'>Show background on</legend>
                    <div className='bg-scope-list'>
                      <label className='bg-scope-option'>
                        <input
                          type='checkbox'
                          className='bg-scope-check'
                          data-setting-target='page-background-browsing'
                          checked={bg.applyToBrowsing}
                          onChange={(event: TargetedEvent<HTMLInputElement>) =>
                            updateBg({ applyToBrowsing: event.currentTarget.checked })}
                        />
                        <span>Browsing pages</span>
                      </label>
                      <label className='bg-scope-option'>
                        <input
                          type='checkbox'
                          className='bg-scope-check'
                          data-setting-target='page-background-watch'
                          checked={bg.applyToWatch}
                          onChange={(event: TargetedEvent<HTMLInputElement>) =>
                            updateBg({ applyToWatch: event.currentTarget.checked })}
                        />
                        <span>Watch</span>
                      </label>
                    </div>
                  </fieldset>
                </>
              )
              : undefined}

            <div className='bg-actions-row'>
              <button
                type='button'
                className='reset-appearance'
                data-setting-target='reset-page-background'
                onClick={handleResetBackground}
              >
                Reset background
              </button>
            </div>
          </section>

          <details className='secondary-setting' data-settings-topic='handle' data-setting-target='seek-bar-handle'>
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

          <details className='secondary-setting' data-settings-topic='icon' data-setting-target='web-app-icon'>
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