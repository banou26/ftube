import type { ComponentChildren, TargetedKeyboardEvent } from 'preact'
import type { HomePreferences } from '../feeds/home-tags'
import type { SleepTimer } from '../player/sleep-timer'
import type { QualityPreference, Settings } from '../settings'
import type { Access } from '../social'
import type { SettingsSearchItem } from './settings-search'
import type { CustomizationTabId, SettingsSectionId } from './settings-sections'

import { css } from '@emotion/react'
import { ChevronDown, List, Search, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { Link, useLocation, useSearch } from 'wouter'

import { useDocumentTitle } from '../app'
import { AmbientPreview } from '../components/ambient-preview'
import { PAGE_BACKDROP_CHROME_BG } from '../components/page-backdrop'
import { CustomAppearance } from '../components/custom-appearance'
import { EmojiPickerCustomization } from '../components/emoji-picker-customization'
import { PlayerCustomization } from '../components/player-customization'
import { SegmentSettings } from '../components/segment-settings'
import { YouTubeAccountSettings } from '../components/youtube-account-settings'
import { clearDismissed, getDismissed, restoreDismissed, useDismissed } from '../components/dismissed-videos'
import { EXTENSION_URL, useExtensionExposed } from '../components/extension-notice'
import { ErrorBoundary } from '../components/ui/error-boundary'
import { showToast } from '../components/ui/toast'
import {
  resetFeedViewSettings,
  setFeedLayout,
  updateFeedHide,
  updateFeedViewSettings,
  useFeedViewSettings,
} from '../feeds/settings'
import { COMMON_CAPTION_LANGUAGES, normalizeLanguageCode } from '../frame/captions'
import { checkGroups, useGroupSyncStatus } from '../groups/sync-live'
import { formatCommentLanguageName, resolveCommentTargetLanguage } from '../comments/translate'
import { COMMENT_VIEWS, commentView } from '../comments/views'
import {
  AMBIENT_AREA_OPTIONS,
  AMBIENT_FILL_MODE_OPTIONS,
  AMBIENT_SPREAD_MAX,
  AMBIENT_SPREAD_MIN,
  AMBIENT_SPREAD_PRESETS,
} from '../player/ambient-options'
import { getSleepTimer, setSleepTimer, SLEEP_MINUTES, sleepDuration, subscribeSleepTimer } from '../player/sleep-timer'
import { SpeedPicker } from '../player/speed-picker'
import { DEARROW_URL } from '../player/dearrow'
import { SPONSORBLOCK_URL } from '../player/sponsorblock'
import Keycaps from '../navigation/keycaps'
import { GLOBAL_SHORTCUTS } from '../navigation/spatial'
import { getFullscreenElement } from '../player/fullscreen'
import { summarizeAddOns, summarizeCaptions, summarizePlaybackOptions, summarizePlaybackSpeed } from '../player/playback-preview'
import { MAX_RATE_OPTIONS } from '../player/rates'
import { ShortcutsDialog } from '../player/shortcuts'
import { THEATER_MODES } from '../player/theater'
import { atHandle, useSession } from '../session'
import { getSettings, subscribeSettings, updateSettings } from '../settings'
import { SOCIAL_SITE_URL } from '../social/live-activity'
import { loadedLiveActivitySocial, loadLiveActivitySocial, type LiveActivitySocial } from '../social/live-activity-bridge'
import { LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS, type LiveActivitySettings } from '../social/live-activity-settings'
import { showUndoableToast } from '../undo'
import { sectionIcons, SettingsShortcuts, SettingsTopics } from './settings-navigation'
import { searchSettings, settingsSearchHref } from './settings-search'
import { CUSTOMIZATION_TABS, readCustomizationTab, readSettingsSection, SETTINGS_SECTIONS, settingsTopics } from './settings-sections'

export { CUSTOMIZATION_TABS, readCustomizationTab, readSettingsSection, SETTINGS_SECTIONS }
export type { CustomizationTabId, SettingsSectionId }

const QUALITIES: { value: QualityPreference, label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 2160, label: '2160p' },
  { value: 1440, label: '1440p' },
  { value: 1080, label: '1080p' },
  { value: 720, label: '720p' },
  { value: 480, label: '480p' },
  { value: 360, label: '360p' },
  { value: 240, label: '240p' },
]

const SLEEP_CHOICES: { label: string, value: number | 'end' | undefined }[] = [
  { label: 'Off', value: undefined },
  ...SLEEP_MINUTES.map(minutes => ({ label: `${minutes} min`, value: minutes })),
  { label: 'End of video', value: 'end' },
]

const page = css`
  max-width: 118rem;
  margin: 0 auto;
  padding: 2.4rem 3.2rem 6.4rem;
  display: grid;
  grid-template-columns: 24.8rem minmax(0, 1fr);
  gap: 4.4rem;
  align-items: start;

  .sidebar {
    position: sticky;
    top: calc(var(--header-bottom) + 2rem);
    min-width: 0;
    max-height: calc(100dvh - var(--header-bottom) - 3.2rem);
    overflow-y: auto;
    scrollbar-width: thin;
    padding: 0.3rem;
  }

  .sidebar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 1.4rem;
  }

  .show-sections { display: none; }

  .sidebar-title {
    margin: 0;
    padding: 0;
    font-size: 2rem;
    font-weight: 700;
    line-height: 2.8rem;
    color: var(--text-primary);
  }

  .search-box {
    position: relative;
    margin: 0 0 1.4rem;
  }

  .search-icon {
    position: absolute;
    left: 1.1rem;
    top: 50%;
    transform: translateY(-50%);
    color: var(--text-secondary);
    pointer-events: none;
  }

  .search-input {
    box-sizing: border-box;
    width: 100%;
    height: 3.6rem;
    padding: 0 3.2rem 0 3.4rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
  }

  .search-input::-webkit-search-cancel-button {
    display: none;
  }

  .search-input:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .search-clear {
    position: absolute;
    right: 0.5rem;
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .search-clear:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .search-clear:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .side-nav {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .nav-item, .quick-access a {
    display: flex;
    gap: 1.1rem;
    align-items: center;
    width: 100%;
    padding: 1.1rem 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: transparent;
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.45rem;
    font-weight: 400;
    line-height: 2rem;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .nav-item svg, .quick-access svg { flex: none; color: var(--text-secondary); }
  .nav-item.active svg { color: var(--text-primary); }

  .quick-access {
    border-top: 1px solid var(--border-subtle);
    margin-top: 1.6rem;
    padding-top: 1.6rem;
  }

  .quick-access h2 {
    padding: 0 1.2rem;
    margin: 0 0 0.6rem;
    color: var(--text-secondary);
    font-size: 1.3rem;
    font-weight: 500;
  }

  .quick-access a { padding-block: 0.9rem; font-size: 1.35rem; }

  .nav-item:hover, .quick-access a:hover {
    background: var(--bg-hover);
  }

  .nav-item.active {
    background: var(--bg-chip);
    font-weight: 500;
  }

  .nav-item:focus-visible, .quick-access a:focus-visible, .show-sections:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .panel {
    min-width: 0;
    max-width: 88rem;
  }

  html[data-page-backdrop='true'] & .panel {
    padding: 1.8rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    background: ${PAGE_BACKDROP_CHROME_BG};
    backdrop-filter: blur(10px);
  }

  html[data-page-backdrop='true'] & .side-nav {
    padding: 0.8rem;
    border: 1px solid var(--border-subtle);
    border-radius: 1.2rem;
    background: ${PAGE_BACKDROP_CHROME_BG};
    backdrop-filter: blur(10px);
  }

  .panel-header {
    padding-bottom: 1.6rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .topic-picker { margin-top: 1.4rem; }
  .topic-select { display: none; }

  .topics {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.7rem;
  }

  .topics a {
    padding: 0.8rem 1.3rem;
    border-radius: 2rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    text-decoration: none;
    font-size: 1.35rem;
    line-height: 1.8rem;
    font-weight: 500;
  }

  .topics a:hover { background: var(--bg-chip-hover); }
  .topics a[aria-current] { background: var(--bg-inverse); color: var(--text-inverse); }
  .topics a:focus-visible, .topic-select select:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .panel[data-current-group='video'] .playback-preview-rail {
    grid-column: 1 / -1;
    position: static;
    max-width: 50rem;
  }

  .sub-tabs {
    display: flex;
    align-items: center;
    gap: 2.4rem;
    border-bottom: 1px solid var(--border-subtle);
    margin-bottom: 1.6rem;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .sub-tabs::-webkit-scrollbar {
    display: none;
  }

  .sub-tab {
    position: relative;
    display: inline-block;
    padding: 1.2rem 0.2rem;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-family: inherit;
    font-size: 1.45rem;
    font-weight: 500;
    white-space: nowrap;
    text-decoration: none;
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .sub-tab:hover {
    color: var(--text-primary);
  }

  .sub-tab.active {
    color: var(--text-primary);
  }

  .sub-tab.active::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 2px;
    border-radius: 1px;
    background: var(--text-primary);
  }

  .sub-tab:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .headline {
    margin: 0;
    font-size: 1.8rem;
    font-weight: 600;
    line-height: 2.4rem;
    color: var(--text-primary);
  }

  .panel-description {
    margin: 0.4rem 0 0;
    font-size: 1.4rem;
    font-weight: 400;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .headline:focus {
    outline: none;
  }

  .headline:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 4px;
    border-radius: 0.4rem;
  }

  .setting-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.8rem;
    align-items: start;
    padding: 1.8rem 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .setting-row > .group-label {
    font-size: 1.6rem;
    font-weight: 600;
    line-height: 2.2rem;
  }

  .setting-row.appearance-group {
    display: block;
    padding-top: 0;
    border-bottom: none;
  }

  .group-label {
    margin: 0;
    padding-top: 0.2rem;
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .group-controls {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.6rem;
    min-height: 3.8rem;
  }

  .row > div, .row > label { min-width: 0; }
  .row .row-label { overflow-wrap: anywhere; }
  .row .sub-note { max-width: 62ch; }
  .row .choices { flex: none; }

  .hidden-topics summary {
    font-size: 1.4rem;
    font-weight: 500;
    line-height: 2rem;
    padding: 0.9rem 0;
    cursor: pointer;
  }

  .hidden-topics .row { padding: 0.6rem 0 0.6rem 1.6rem; }
  .hidden-topics .sub-note { display: block; }

  .row.sub-row {
    padding-left: 1.8rem;
  }

  .row-label {
    min-width: 0;
    font-size: 1.4rem;
    line-height: 2rem;
    color: var(--text-primary);
  }

  .sub-note {
    margin: 0;
    font-size: 1.35rem;
    line-height: 2rem;
    color: var(--text-secondary);
  }

  .link {
    color: var(--accent);
    text-decoration: none;
  }

  .link:hover {
    text-decoration: underline;
  }

  .credit {
    margin-left: 0.4rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .choice,
  .action-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.8rem;
    height: 3.4rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .choice:hover,
  .action-pill:hover {
    background: var(--bg-chip-hover);
  }

  .choice.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .choice:disabled,
  .action-pill:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .choice:focus-visible,
  .action-pill:focus-visible,
  .toggle:focus-visible,
  .readonly-input:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  input.toggle[type='checkbox'] {
    appearance: none;
    flex: none;
    width: 3.8rem;
    height: 2.2rem;
    margin: 0;
    border: 1px solid var(--border-strong);
    border-radius: 2rem;
    background: var(--bg-chip-hover);
    color: var(--text-primary);
    cursor: pointer;
    display: grid;
    align-items: center;
    padding: 0 0.2rem;
  }

  input.toggle[type='checkbox']::before {
    content: '';
    border-radius: 50%;
    width: 1.6rem;
    height: 1.6rem;
    background: currentColor;
  }

  input.toggle[type='checkbox']:checked {
    background: var(--accent);
    border-color: transparent;
    color: var(--text-inverse);
  }

  input.toggle[type='checkbox']:checked::before { transform: translateX(1.6rem); }
  input.toggle[type='checkbox']:disabled { opacity: .45; cursor: default; }

  @media (prefers-reduced-motion: no-preference) {
    input.toggle[type='checkbox']::before { transition: transform 0.14s ease; }
  }

  @media (forced-colors: active) {
    input.toggle[type='checkbox'] { appearance: auto; }
    input.toggle[type='checkbox']::before { content: none; }
  }

  .copy-field {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
  }

  .readonly-input {
    flex: 1 1 20rem;
    min-width: 0;
    max-width: 34rem;
    height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border-subtle);
    border-radius: 0.8rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: var(--font-mono, inherit);
    font-size: 1.35rem;
  }

  .select,
  .lang-input {
    height: 3.4rem;
    padding: 0 1rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
    max-width: 100%;
  }

  .lang-input {
    width: 12rem;
  }

  .select:focus-visible,
  .lang-input:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .lang-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }

  .lang-chip {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3rem;
    padding: 0 0.8rem 0 1rem;
    border: none;
    border-radius: 999px;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.3rem;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .lang-chip:hover {
    background: var(--bg-chip-hover);
  }

  .inline-fields {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .row-stack-top {
    align-items: flex-start;
  }

  .skip-lang-controls {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 0.8rem;
  }

  .skip-lang-custom {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.8rem;
  }

  .spread-slider {
    width: min(16rem, 100%);
    accent-color: var(--accent);
    cursor: pointer;
  }

  .spread-value {
    min-width: 4.4rem;
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  .playback-page {
    display: flex;
    flex-direction: column;
    gap: 2rem;
    padding-top: 1.8rem;
    container-type: inline-size;
  }

  .playback-quick-bar {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.4rem;
    padding-bottom: 1.8rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .playback-quick-group {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }

  .playback-quick-group > legend.group-label {
    padding: 0;
  }

  .playback-workspace {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2rem;
    align-items: start;
  }

  .playback-controls-col {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .playback-preview-rail {
    min-width: 0;
    order: -1;
  }

  @container (min-width: 640px) {
    .playback-quick-bar {
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
      gap: 1.6rem 2.4rem;
    }

    .playback-workspace {
      grid-template-columns: minmax(0, 1.05fr) minmax(28rem, 0.95fr);
      gap: 2.2rem;
    }

    .playback-controls-col {
      grid-column: 1;
      grid-row: 1;
    }

    .playback-preview-rail {
      grid-column: 2;
      grid-row: 1;
      order: 0;
      position: sticky;
      top: calc(var(--header-bottom, 5.6rem) + 1.6rem);
      max-height: calc(100vh - var(--header-bottom, 5.6rem) - 2.4rem);
      overflow-y: auto;
    }
  }

  .playback-ambient-section {
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    padding-bottom: 2rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .playback-ambient-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    flex-wrap: wrap;
  }

  .ambient-switch {
    display: inline-flex;
    align-items: center;
    gap: 1rem;
    min-height: 3.4rem;
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--text-primary);
    cursor: pointer;
  }

  .ambient-switch-input {
    position: relative;
    appearance: none;
    flex: none;
    width: 4rem;
    height: 2.2rem;
    border-radius: 999px;
    background: var(--border-strong);
    transition: background 0.15s ease;
    cursor: pointer;
  }

  .ambient-switch-input::after {
    content: '';
    position: absolute;
    top: 0.3rem;
    left: 0.3rem;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    background: #ffffff;
    transition: transform 0.15s ease;
  }

  .ambient-switch-input:checked {
    background: var(--accent);
  }

  .ambient-switch-input:checked::after {
    transform: translateX(1.8rem);
  }

  .ambient-switch-input:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .ambient-options-fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1.4rem;
    transition: opacity 0.15s ease;
  }

  .ambient-options-fieldset:disabled {
    opacity: 0.52;
  }

  .ambient-field {
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    min-width: 0;
  }

  .ambient-field-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 1rem;
  }

  .playback-disclosure {
    border-bottom: 1px solid var(--border-subtle);
  }

  .playback-disclosure > summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    min-height: 4.8rem;
    padding: 0.8rem 0;
    list-style: none;
    font-size: 1.45rem;
    font-weight: 500;
    color: var(--text-primary);
    cursor: pointer;
  }

  .playback-disclosure > summary::-webkit-details-marker {
    display: none;
  }

  .playback-disclosure > summary:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
    border-radius: 0.4rem;
  }

  .playback-summary-end {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
    color: var(--text-secondary);
    font-size: 1.25rem;
    font-weight: 400;
    text-align: right;
  }

  .playback-summary-text {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 24rem;
  }

  .playback-disclosure-chevron {
    flex: none;
    transition: transform 0.15s ease;
  }

  .playback-disclosure[open] .playback-disclosure-chevron {
    transform: rotate(180deg);
  }

  .playback-disclosure-body {
    display: flex;
    flex-direction: column;
    gap: 1.2rem;
    padding: 0.4rem 0 2rem;
  }

  @media (pointer: coarse) {
    .choice,
    .action-pill,
    .ambient-switch,
    .playback-disclosure > summary {
      min-height: 4.4rem;
    }

    .select,
    .lang-input {
      height: 4.4rem;
      font-size: 1.6rem;
    }
  }

  .search-results {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .search-result-row {
    border-bottom: 1px solid var(--border-subtle);
  }

  .search-result-link {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 1.4rem 1rem;
    border-radius: 0.8rem;
    text-decoration: none;
    color: var(--text-primary);
    transition: background 0.15s ease;
  }

  .search-result-link:hover,
  .search-result-link.highlighted {
    background: var(--bg-hover);
  }

  .search-result-link:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: -2px;
  }

  .search-result-title {
    font-size: 1.45rem;
    font-weight: 500;
    line-height: 2rem;
  }

  .search-result-meta {
    font-size: 1.25rem;
    line-height: 1.8rem;
    color: var(--text-secondary);
  }

  .search-empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1.2rem;
    padding: 2.4rem 0;
  }

  .search-highlight {
    border-radius: 0.6rem;
    background: var(--accent-tint, rgba(62, 166, 255, 0.12));
    outline: 2px solid var(--accent-focus);
    outline-offset: 4px;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  @media (max-width: 1000px) {
    gap: 2.4rem;
    padding-inline: 1.8rem;
    grid-template-columns: 22rem minmax(0, 1fr);
  }

  @media (max-width: 860px) {
    grid-template-columns: minmax(0, 1fr);
    gap: 1.8rem;
    padding: 1.6rem 1.6rem calc(4.8rem + var(--phone-bar-height, 0px));

    .sidebar { position: static; max-height: none; padding: 0; overflow: visible; }
    .sidebar-head { margin-bottom: 1rem; }
    .search-box { margin-bottom: 0.8rem; }
    .search-input { font-size: 1.6rem; height: 4rem; }
    .show-sections {
      display: inline-flex;
      align-items: center;
      gap: 0.6rem;
      font: inherit;
      font-size: 1.3rem;
      padding: 0.8rem;
      color: var(--text-primary);
      cursor: pointer;
      border: none;
      border-radius: 0.8rem;
      background: none;
    }
    .show-sections[aria-expanded='true'] { background: var(--bg-chip); }
    .side-nav { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 0.4rem; }
    .nav-item { justify-content: center; padding: 0.9rem 0; min-height: 4.2rem; }
    .nav-item span, .quick-access { display: none; }
    .sidebar.expanded .side-nav { grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr)); }
    .sidebar.expanded .nav-item { padding-inline: 1rem; justify-content: start; }
    .sidebar.expanded .nav-item span { display: inline; }
    .sidebar.expanded .quick-access { display: block; }
    .sidebar.expanded .quick-access a { min-height: 4.2rem; }
    .panel-header { padding-bottom: 1.2rem; }
  }

  @media (max-width: 600px) {
    .panel[data-current-group] .playback-preview-rail { order: 1; }
    .topics { display: none; }
    .topic-picker { margin-block: 1rem 0; }
    .topic-select {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      font-size: 1.4rem;
      color: var(--text-secondary);
    }
    .topic-select select {
      color: var(--text-primary);
      background: var(--bg-input);
      padding: 0 0.8rem;
      border-radius: 0.8rem;
      border: 1px solid var(--border-strong);
      min-width: 0;
      height: 3.8rem;
      font: inherit;
      font-size: 1.6rem;
      max-width: 76%;
    }
    .row { gap: 1rem; }
    .row:has(.choice, .action-pill, select:not(.select-small)) { flex-wrap: wrap; }
    .row .choices { max-width: 100%; }
    .row .action-pill, .row .choice { height: auto; min-height: 3.4rem; padding-block: 0.7rem; }
  }

  @media (max-width: 720px) {
    .setting-row {
      grid-template-columns: minmax(0, 1fr);
      gap: 1rem;
      padding: 1.8rem 0;
    }

    .row.row-stack-top {
      flex-direction: column;
      align-items: stretch;
    }

    .skip-lang-controls,
    .skip-lang-custom {
      align-items: flex-start;
      justify-content: flex-start;
    }
  }
`

const sleepStatusLabel = (timer: SleepTimer | undefined): string => {
  if (!timer) return 'Timer off'
  if (timer === 'end') return 'Pauses at the end of the current video'
  return `Pauses in ${sleepDuration(Math.max(1, (timer.endsAt - Date.now()) / 1_000))}`
}

const isSleepChoiceActive = (
  current: SleepTimer | undefined,
  choice: number | 'end' | undefined,
): boolean => {
  if (choice === undefined) return current === undefined
  if (choice === 'end') return current === 'end'
  return typeof current === 'object' && current.minutes === choice
}

const CheckboxRow = (
  { label, checked, onChange, extra, targetId, className }: {
    label: string
    checked: boolean
    onChange: () => void
    extra?: ComponentChildren
    targetId?: string
    className?: string
  },
) => (
  <div className={className ? `row ${className}` : 'row'} data-setting-row={targetId}>
    <div className='row-label'>
      {label}
      {extra}
    </div>
    <input
      type='checkbox'
      className='toggle'
      data-setting-target={targetId}
      aria-label={label}
      checked={checked}
      onChange={onChange}
    />
  </div>
)

const SettingsSyncRow = () => {
  const { settingsState, lib } = useGroupSyncStatus()
  const action = settingsState === 'signed-out' ? 'Sign in to FKN' : settingsState === 'locked' ? 'Unlock' : 'Sync now'
  const sync = async () => {
    if (!lib) return
    if (settingsState === 'signed-out' && !await lib.account.login()) return
    if (settingsState === 'locked' && !await lib.fs.unlock()) return
    await checkGroups()
  }
  return (
    <div className='setting-row' data-settings-topic='sync' data-setting-target='settings-sync' tabIndex={-1}>
      <h3 className='group-label'>Settings sync</h3>
      <div className='group-controls'>
        <div className='row'>
          <div className='row-label' role='status'>
            {settingsState === 'synced' ? 'Synced with FKN'
              : settingsState === 'signed-out' ? 'Sign in to sync settings across devices.'
              : settingsState === 'locked' ? 'Unlock FKN storage to sync settings.'
              : settingsState === 'error' ? 'Could not sync settings. Your changes are saved locally.'
              : settingsState === 'unavailable' ? 'Settings sync is unavailable.'
              : 'Checking FKN…'}
          </div>
          {lib && settingsState && (
            <button type='button' className='choice' onClick={() => void sync().catch(() => showToast('Could not sync settings. Try again.'))}>
              {action}
            </button>
          )}
        </div>
        <p className='sub-note'>FKN encrypts your FTube settings. Uploaded background images stay on this device.</p>
      </div>
    </div>
  )
}

/** A declined interest and an excluded keyword have different effects on ordinary Home cards. */
const HiddenTopics = ({ home }: { home: HomePreferences }) => {
  const heading = useRef<HTMLElement>(null)
  const keywords = home.excluded.filter(tag => tag.kind === 'keyword')
  const count = keywords.length + home.hiddenTopics.length
  if (!count) return null
  const restore = (next: HomePreferences) => {
    // Restoring removes the focused button and, on the last item, the entire disclosure.
    const target = count > 1 ? heading.current : document.querySelector<HTMLElement>('[data-setting-target="home-topics"]')
    target?.focus({ preventScroll: true })
    updateFeedViewSettings({ home: next })
  }
  return (
    <details className='hidden-topics'>
      <summary ref={heading}>Hidden topics ({count})</summary>
      {keywords.map(tag => (
        <div className='row' key={`excluded:${tag.value}`}>
          <div className='row-label'>{tag.value} <span className='sub-note'>Excluded on Home</span></div>
          <button type='button' className='choice' aria-label={`Restore ${tag.value} on Home`}
            onClick={() => restore({ ...home, excluded: home.excluded.filter(item => item !== tag) })}>
            Restore
          </button>
        </div>
      ))}
      {home.hiddenTopics.map(label => (
        <div className='row' key={`suggestion:${label}`}>
          <div className='row-label'>{label} <span className='sub-note'>Dismissed suggestion</span></div>
          <button type='button' className='choice' aria-label={`Restore ${label} suggestion`}
            onClick={() => restore({ ...home, hiddenTopics: home.hiddenTopics.filter(item => item !== label) })}>
            Restore
          </button>
        </div>
      ))}
    </details>
  )
}

const RecommendationsResetRow = (
  { dismissedCount }: { dismissedCount: number },
) => (
  <div className='row' data-setting-row='reset-hidden-recommendations' tabIndex={-1}>
    <div className='row-label'>Hidden videos and channels ({dismissedCount})</div>
    <button
      type='button'
      className='choice'
      data-setting-target='reset-hidden-recommendations'
      disabled={dismissedCount === 0}
      onClick={() => {
        const snapshot = getDismissed()
        clearDismissed()
        showUndoableToast('Hidden recommendations reset', {
          label: 'Reset hidden recommendations',
          undo: () => restoreDismissed(snapshot),
          undoneMessage: 'Hidden recommendations restored',
        })
      }}
    >
      Reset hidden recommendations
    </button>
  </div>
)

const LIVE_ACTIVITY_STATUS_COPY = {
  checking: 'Checking Social...',
  allowed: 'Connected through Social.',
  asked: 'Approve FTube in Social.',
  off: 'Not approved in Social.',
  setup: 'Set up Social first.',
  locked: 'Unlock Social to share.',
  'signed-out': 'Sign in to FKN to share.',
  unavailable: 'Social unavailable.',
} as const

type LiveActivityStatusKey = keyof typeof LIVE_ACTIVITY_STATUS_COPY

const liveActivityStatusOf = (access: Access | undefined): LiveActivityStatusKey => {
  if (!access) return 'checking'
  if (!access.ready) return access.reason
  if (access.activity) return 'allowed'
  return access.asked.includes('activity') ? 'asked' : 'off'
}

const UNAVAILABLE: Access = { ready: false, reason: 'unavailable' }

/**
 * `@banou/social`, loaded with the broker frame as the page opens, and Social's access as it answers now and after
 * each change. Social's popup opens only from a call made inside the click, before any await, which a lazy import in
 * the click would come after.
 */
const useLiveActivitySocial = () => {
  const [social, setSocial] = useState<LiveActivitySocial | undefined>(loadedLiveActivitySocial)
  const [access, setAccess] = useState<Access>()
  useEffect(() => {
    let live = true
    void loadLiveActivitySocial().then((loaded) => {
      if (live) setSocial(loaded)
    }, () => {
      if (live) setAccess(UNAVAILABLE)
    })
    return () => {
      live = false
    }
  }, [])
  useEffect(() => social?.onAccess(setAccess), [social])
  return { social, access, setAccess }
}

const LiveActivitySettingRow = (
  { enabled, options, onToggle, onChangeOptions }: {
    enabled: boolean
    options: LiveActivitySettings
    onToggle: (next: boolean) => void
    onChangeOptions: (patch: Partial<LiveActivitySettings>) => void
  },
) => {
  const { social, access, setAccess } = useLiveActivitySocial()
  const [busy, setBusy] = useState(false)

  const stateKey = liveActivityStatusOf(access)
  const statusCopy = LIVE_ACTIVITY_STATUS_COPY[stateKey]

  // each caller makes its call to Social first thing in the click, so a popup it opens is not blocked
  const settle = (answer: Promise<Access>, then?: (next: Access) => void) => {
    setBusy(true)
    void answer.then((next) => {
      setAccess(next)
      setBusy(false)
      then?.(next)
    })
  }

  const ask = () => {
    if (social) settle(social.ask({ activity: true }))
  }

  const check = () => {
    if (social) settle(social.access())
  }

  const handleDisconnect = () => {
    if (!social) return
    settle(social.stop('activity'), (next) => {
      if (next.ready && !next.activity) {
        onToggle(false)
        showToast('Disconnected from Social live activity')
      }
    })
  }

  const actionButton = (label: string, onClick: () => void) => (
    <button type='button' className='choice' disabled={busy || !social} onClick={onClick}>
      {label}
    </button>
  )

  return (
    <div className='setting-row' data-settings-topic='activity'>
      <h3 className='group-label'>Live activity</h3>
      <div className='group-controls'>
        <CheckboxRow
          label="Share what I'm watching (Discord Rich Presence)"
          targetId='share-live-activity'
          checked={enabled}
          onChange={() => {
            if (enabled) {
              onToggle(false)
              return
            }
            if (stateKey !== 'allowed') ask()
            onToggle(true)
          }}
        />
        {enabled
          ? (
            <>
              <p className='sub-note' data-live-activity-status={stateKey}>{statusCopy}</p>
              <div className='inline-fields'>
                {stateKey === 'asked'
                  ? (
                    <>
                      <button
                        type='button'
                        className='action-pill'
                        disabled={busy || !social}
                        onClick={() => social && settle(social.setup('apps'))}
                      >
                        Approve in Social
                      </button>
                      {actionButton('Disconnect', handleDisconnect)}
                    </>
                  )
                  : stateKey === 'allowed'
                    ? (
                      <>
                        <button
                          type='button'
                          className='action-pill'
                          disabled={busy || !social}
                          onClick={() => social && settle(social.setup('integrations'))}
                        >
                          Discord settings
                        </button>
                        {actionButton('Disconnect', handleDisconnect)}
                      </>
                    )
                    : stateKey === 'off'
                      ? actionButton('Request access', ask)
                      : stateKey === 'setup'
                        ? (
                          <button
                            type='button'
                            className='action-pill'
                            disabled={busy || !social}
                            onClick={() => social && settle(social.setup())}
                          >
                            Set up Social
                          </button>
                        )
                        : stateKey === 'locked'
                          ? (
                            <>
                              <a className='action-pill' href={SOCIAL_SITE_URL} target='_blank' rel='noreferrer'>
                                Open Social
                              </a>
                              {actionButton('Check status', check)}
                            </>
                          )
                          : stateKey === 'checking'
                            ? undefined
                            : actionButton(stateKey === 'signed-out' ? 'Check status' : 'Try again', check)}
              </div>
              <CheckboxRow
                label='Share videos'
                targetId='live-activity-videos'
                className='sub-row'
                checked={options.videos}
                onChange={() => onChangeOptions({ videos: !options.videos })}
              />
              <CheckboxRow
                label='Share Shorts'
                targetId='live-activity-shorts'
                className='sub-row'
                checked={options.shorts}
                onChange={() => onChangeOptions({ shorts: !options.shorts })}
              />
              <CheckboxRow
                label='Share livestreams'
                targetId='live-activity-livestreams'
                className='sub-row'
                checked={options.livestreams}
                onChange={() => onChangeOptions({ livestreams: !options.livestreams })}
              />
              <CheckboxRow
                label='Show channel name and avatar'
                targetId='live-activity-channel'
                className='sub-row'
                checked={options.showChannel}
                onChange={() => onChangeOptions({ showChannel: !options.showChannel })}
              />
              <CheckboxRow
                label='Show video thumbnail'
                targetId='live-activity-thumbnail'
                className='sub-row'
                checked={options.showThumbnail}
                onChange={() => onChangeOptions({ showThumbnail: !options.showThumbnail })}
              />
              <CheckboxRow
                label='Show playback progress'
                targetId='live-activity-timestamps'
                className='sub-row'
                checked={options.showTimestamps}
                onChange={() => onChangeOptions({ showTimestamps: !options.showTimestamps })}
              />
              <CheckboxRow
                label='Show Watch on FTube button and links'
                targetId='live-activity-buttons'
                className='sub-row'
                checked={options.showButtons}
                onChange={() => onChangeOptions({ showButtons: !options.showButtons })}
              />
              <CheckboxRow
                label='Keep showing while paused'
                targetId='live-activity-paused'
                className='sub-row'
                checked={options.showWhilePaused}
                onChange={() => onChangeOptions({ showWhilePaused: !options.showWhilePaused })}
              />
              <div className='row sub-row' data-setting-row='live-activity-status-display'>
                <div className='row-label'>Status text</div>
                <div
                  className='choices'
                  role='group'
                  aria-label='Status text'
                  data-setting-target='live-activity-status-display'
                >
                  {LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS.map(option => (
                    <button
                      type='button'
                      key={option.value}
                      className={options.statusDisplay === option.value ? 'choice active' : 'choice'}
                      aria-pressed={options.statusDisplay === option.value}
                      onClick={() => onChangeOptions({ statusDisplay: option.value })}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )
          : undefined}
      </div>
    </div>
  )
}

export const SettingsPage = () => {
  useDocumentTitle('Settings')
  const search = useSearch()
  const [, navigate] = useLocation()
  const [activeSection, setActiveSection] = useState<SettingsSectionId>(() =>
    readSettingsSection(search, typeof window !== 'undefined' ? window.location.hash : ''),
  )
  const [customizationTab, setCustomizationTab] = useState<CustomizationTabId>(() =>
    readCustomizationTab(search, typeof window !== 'undefined' ? window.location.hash : ''),
  )
  const [showNames, setShowNames] = useState(false)
  const { topics, active: topic } = settingsTopics(search, activeSection, customizationTab)
  const topicPicker = <SettingsTopics section={activeSection} tab={customizationTab} topics={topics} active={topic} />
  const navRefs = useRef<Partial<Record<SettingsSectionId, HTMLAnchorElement | null>>>({})
  const tabRefs = useRef<Partial<Record<CustomizationTabId, HTMLAnchorElement | null>>>({})
  const panelRef = useRef<HTMLElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const resultRefs = useRef<(HTMLAnchorElement | null)[]>([])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const highlightCleanupRef = useRef<(() => void) | undefined>(undefined)
  const [historyFocusTick, setHistoryFocusTick] = useState(0)
  const [asyncFocusTick, setAsyncFocusTick] = useState(0)
  const [searchQuery, setSearchQuery] = useState('')
  const [highlightedIndex, setHighlightedIndex] = useState(0)
  const [pendingFocus, setPendingFocus] = useState<{ item: SettingsSearchItem } | undefined>(undefined)
  const [settings, setSettings] = useState<Settings>(getSettings)
  const [sleepTimer, setSleepTimerState] = useState<SleepTimer | undefined>(getSleepTimer)
  const [, setClockTick] = useState(0)
  const [copiedHandle, setCopiedHandle] = useState(false)
  const [customLangOpen, setCustomLangOpen] = useState(false)
  const [customLangDraft, setCustomLangDraft] = useState('')
  const [skipLangDraft, setSkipLangDraft] = useState('')
  const extension = useExtensionExposed()
  const dismissed = useDismissed()
  const feedSettings = useFeedViewSettings()
  const session = useSession()
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const dismissedCount = dismissed.videos.size + dismissed.channels.size

  useEffect(() => subscribeSettings(setSettings), [])

  // ready before any press on Live activity, whose presses open Social's popup
  useEffect(() => {
    void loadLiveActivitySocial().catch(() => {})
  }, [])

  useEffect(() => subscribeSleepTimer(() => setSleepTimerState(getSleepTimer())), [])

  useEffect(() => {
    if (!sleepTimer || sleepTimer === 'end') return
    const interval = window.setInterval(() => setClockTick(tick => tick + 1), 30_000)
    return () => window.clearInterval(interval)
  }, [sleepTimer])

  useEffect(() => {
    const hash = window.location.hash
    setActiveSection(readSettingsSection(window.location.search, hash))
    setCustomizationTab(readCustomizationTab(window.location.search, hash))
  }, [search])

  useEffect(() => {
    const syncFromLocation = () => {
      const hash = window.location.hash
      setActiveSection(readSettingsSection(window.location.search, hash))
      setCustomizationTab(readCustomizationTab(window.location.search, hash))
    }
    const onPopState = () => {
      if (window.location.pathname !== '/settings') return
      setSearchQuery('')
      setHighlightedIndex(0)
      setPendingFocus(undefined)
      syncFromLocation()
      setHistoryFocusTick(tick => tick + 1)
    }
    window.addEventListener('hashchange', syncFromLocation)
    window.addEventListener('popstate', onPopState)
    return () => {
      highlightCleanupRef.current?.()
      window.removeEventListener('hashchange', syncFromLocation)
      window.removeEventListener('popstate', onPopState)
    }
  }, [])

  useEffect(() => {
    if (historyFocusTick === 0) return
    headingRef.current?.focus()
  }, [historyFocusTick])

  useEffect(() => {
    if (activeSection !== 'customization' || customizationTab !== 'appearance') return
    if (typeof window === 'undefined' || window.location.hash !== '#custom-appearance') return
    document.getElementById('custom-appearance')?.scrollIntoView({ block: 'start' })
  }, [activeSection, customizationTab])

  const isModifiedClick = (event: MouseEvent) =>
    event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0

  const isSameSectionTarget = (next: SettingsSectionId) =>
    !topic && next === activeSection && (next !== 'customization' || customizationTab === 'appearance')

  const applySection = (next: SettingsSectionId) => {
    setShowNames(false)
    setSearchQuery('')
    setHighlightedIndex(0)
    setPendingFocus(undefined)
    if ((next !== activeSection || topic) && typeof window !== 'undefined') window.scrollTo(0, 0)
    setActiveSection(next)
    if (next === 'customization') setCustomizationTab('appearance')
  }

  const selectSection = (next: SettingsSectionId) => {
    const replace = isSameSectionTarget(next)
    applySection(next)
    navigate(next === 'general' ? '/settings' : `/settings?section=${next}`, { replace })
  }

  const applyCustomizationTab = (next: CustomizationTabId) => {
    if (next !== customizationTab && typeof window !== 'undefined') window.scrollTo(0, 0)
    setActiveSection('customization')
    setCustomizationTab(next)
  }

  const selectCustomizationTab = (next: CustomizationTabId) => {
    const replace = !topic && activeSection === 'customization' && next === customizationTab
    applyCustomizationTab(next)
    navigate(
      next === 'appearance' ? '/settings?section=customization' : `/settings?section=customization&tab=${next}`,
      { replace },
    )
  }

  const onCustomizationTabKeyDown = (index: number, event: TargetedKeyboardEvent<HTMLAnchorElement>) => {
    if (event.key === ' ') {
      event.preventDefault()
      const current = CUSTOMIZATION_TABS[index]
      if (current) selectCustomizationTab(current.id)
      return
    }
    let targetIndex: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      targetIndex = (index + 1) % CUSTOMIZATION_TABS.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      targetIndex = (index - 1 + CUSTOMIZATION_TABS.length) % CUSTOMIZATION_TABS.length
    } else if (event.key === 'Home') {
      targetIndex = 0
    } else if (event.key === 'End') {
      targetIndex = CUSTOMIZATION_TABS.length - 1
    }
    if (targetIndex === undefined) return
    event.preventDefault()
    const next = CUSTOMIZATION_TABS[targetIndex]
    if (!next) return
    selectCustomizationTab(next.id)
    tabRefs.current[next.id]?.focus()
  }

  const onNavKeyDown = (index: number, event: TargetedKeyboardEvent<HTMLAnchorElement>) => {
    let targetIndex: number | undefined
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      targetIndex = (index + 1) % SETTINGS_SECTIONS.length
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      targetIndex = (index - 1 + SETTINGS_SECTIONS.length) % SETTINGS_SECTIONS.length
    } else if (event.key === 'Home') {
      targetIndex = 0
    } else if (event.key === 'End') {
      targetIndex = SETTINGS_SECTIONS.length - 1
    }
    if (targetIndex === undefined) return
    event.preventDefault()
    const next = SETTINGS_SECTIONS[targetIndex]
    if (!next) return
    selectSection(next.id)
    navRefs.current[next.id]?.focus()
  }

  const set = (patch: Partial<Settings>) => setSettings(updateSettings(patch))
  const currentMeta = SETTINGS_SECTIONS.find(section => section.id === activeSection) ?? SETTINGS_SECTIONS[0]!
  const trimmedQuery = searchQuery.trim()
  const isSearching = trimmedQuery.length > 0
  const searchResults = isSearching
    ? searchSettings(searchQuery, {
        extensionExposed: extension !== false,
        hasChannelHandle: Boolean(session.signedIn && session.handle),
      })
    : []
  useEffect(() => {
    if (!topic || isSearching) return
    // A link to a collapsed disclosure should expose the controls immediately.
    panelRef.current?.querySelectorAll<HTMLDetailsElement>(`details[data-settings-topic~="${topic}"]`).forEach(details => {
      details.open = true
    })
  }, [activeSection, customizationTab, topic, isSearching])

  const hasSearchResults = isSearching && searchResults.length > 0
  const activeIndex = hasSearchResults ? Math.min(highlightedIndex, searchResults.length - 1) : -1
  const activeOptionId = activeIndex >= 0
    ? `settings-search-option-${searchResults[activeIndex]!.id}`
    : undefined

  useEffect(() => {
    if (activeIndex < 0) return
    resultRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex])

  const clearSearch = () => {
    setSearchQuery('')
    setHighlightedIndex(0)
  }

  const selectSearchResult = (item: SettingsSearchItem) => {
    clearSearch()
    const targetHref = settingsSearchHref(item)
    const targetTab = item.section === 'customization' ? (item.tab ?? 'appearance') : undefined
    const sameUrl = !topic && item.section === activeSection && (item.section !== 'customization' || targetTab === customizationTab)
    if (!sameUrl && typeof window !== 'undefined') window.scrollTo(0, 0)
    setActiveSection(item.section)
    if (targetTab) setCustomizationTab(targetTab)
    navigate(targetHref, { replace: sameUrl })
    setPendingFocus({ item })
  }

  const onSearchKeyDown = (event: TargetedKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && searchQuery) {
      event.preventDefault()
      clearSearch()
      return
    }
    if (!hasSearchResults) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setHighlightedIndex((activeIndex + 1) % searchResults.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      setHighlightedIndex((activeIndex - 1 + searchResults.length) % searchResults.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const chosen = searchResults[activeIndex]
      if (chosen) selectSearchResult(chosen)
    }
  }

  useEffect(() => {
    if (!pendingFocus || isSearching || topic) return
    const { item } = pendingFocus
    if (activeSection !== item.section) return
    if (item.section === 'customization' && (item.tab ?? 'appearance') !== customizationTab) return
    let cancelled = false
    const frame = requestAnimationFrame(() => {
      if (cancelled) return
      const panel = panelRef.current
      if (!panel) return
      const isFocusable = (node: Element | null): node is HTMLElement => {
        if (!(node instanceof HTMLElement)) return false
        if ('disabled' in node && (node as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled) return false
        return true
      }
      const primary = panel.querySelector(item.targetSelector)
      const fallback = item.fallbackSelector ? panel.querySelector(item.fallbackSelector) : null
      if (!primary && fallback?.hasAttribute('data-setting-loading')) return
      for (let node: HTMLElement | null = (primary ?? fallback) as HTMLElement | null; node; node = node.parentElement) {
        if (node instanceof HTMLDetailsElement && !node.open) node.open = true
      }
      const target = isFocusable(primary) ? primary : isFocusable(fallback) ? fallback : headingRef.current
      if (!target) return
      target.scrollIntoView({ block: 'center', behavior: 'auto' })
      target.focus({ preventScroll: true })
      const highlightTarget = target.closest('.row, .menu-row') ?? target
      highlightCleanupRef.current?.()
      if (highlightTarget instanceof HTMLElement) {
        highlightTarget.classList.add('search-highlight')
        const timer = window.setTimeout(() => {
          highlightTarget.classList.remove('search-highlight')
        }, 1_800)
        highlightCleanupRef.current = () => {
          window.clearTimeout(timer)
          highlightTarget.classList.remove('search-highlight')
        }
      }
      setPendingFocus(undefined)
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [pendingFocus, isSearching, activeSection, customizationTab, asyncFocusTick, topic])

  const copyHandle = async (handle: string) => {
    const formatted = atHandle(handle)
    try {
      await navigator.clipboard?.writeText(formatted)
      setCopiedHandle(true)
      showToast('Channel handle copied')
      window.setTimeout(() => setCopiedHandle(false), 2_000)
    } catch {
      showToast('Copy failed')
    }
  }

  return (
    <main css={page}>
      <aside className={showNames ? 'sidebar expanded' : 'sidebar'}>
        <div className='sidebar-head'>
          <h1 className='sidebar-title'>Settings</h1>
          <button type='button' className='show-sections' aria-expanded={showNames} aria-controls='settings-sections quick-settings'
            onClick={() => setShowNames(value => !value)}>
            <List size={17} aria-hidden='true' /> {showNames ? 'Hide section names' : 'Show section names'}
          </button>
        </div>
        <div className='search-box'>
          <Search size={16} strokeWidth={1.75} className='search-icon' aria-hidden='true' />
          <input
            ref={searchInputRef}
            type='search'
            role='combobox'
            aria-autocomplete='list'
            aria-expanded={hasSearchResults}
            aria-controls={hasSearchResults ? 'settings-search-results' : undefined}
            aria-activedescendant={activeOptionId}
            className='search-input'
            aria-label='Search settings'
            placeholder='Search settings'
            value={searchQuery}
            onInput={(event: { currentTarget: HTMLInputElement }) => {
              setSearchQuery(event.currentTarget.value)
              setShowNames(false)
              setHighlightedIndex(0)
            }}
            onKeyDown={onSearchKeyDown}
          />
          {searchQuery
            ? (
              <button
                type='button'
                className='search-clear'
                aria-label='Clear settings search'
                onClick={() => {
                  clearSearch()
                  searchInputRef.current?.focus()
                }}
              >
                <X size={15} strokeWidth={1.8} aria-hidden='true' />
              </button>
            )
            : undefined}
          <p className='sr-only' role='status' aria-live='polite'>
            {isSearching
              ? searchResults.length === 0
                ? 'No matching settings'
                : `${searchResults.length} matching ${searchResults.length === 1 ? 'setting' : 'settings'}`
              : ''}
          </p>
        </div>
        <nav className='side-nav' id='settings-sections' aria-label='Settings'>
          {SETTINGS_SECTIONS.map((section, index) => {
            const active = activeSection === section.id
            const Icon = sectionIcons[section.id]
            return (
              <Link
                key={section.id}
                title={section.label}
                aria-label={section.label}
                href={section.id === 'general' ? '/settings' : `/settings?section=${section.id}`}
                replace={isSameSectionTarget(section.id)}
                ref={(el: HTMLAnchorElement | null) => { navRefs.current[section.id] = el }}
                id={`settings-nav-${section.id}`}
                aria-current={active && !isSearching ? 'page' : undefined}
                className={active && !isSearching ? 'nav-item active' : 'nav-item'}
                onClick={(event: MouseEvent) => {
                  if (!isModifiedClick(event)) applySection(section.id)
                }}
                onKeyDown={(event: TargetedKeyboardEvent<HTMLAnchorElement>) => onNavKeyDown(index, event)}
              >
                <Icon size={19} strokeWidth={1.7} aria-hidden='true' />
                <span>{section.label}</span>
              </Link>
            )
          })}
        </nav>
        <SettingsShortcuts onChoose={(section: SettingsSectionId, tab?: CustomizationTabId) => {
          applySection(section)
          if (tab) applyCustomizationTab(tab)
          window.scrollTo(0, 0)
        }} />
      </aside>

      <section className='panel' ref={panelRef} aria-labelledby='settings-section-heading' data-current-group={topic}
        css={topic ? css`
          & [data-settings-topic]:not([data-settings-topic~="${topic}"]) { display: none !important; }
        ` : undefined}>
        <header className='panel-header'>
          <h2 id='settings-section-heading' className='headline' tabIndex={-1} ref={headingRef}>
            {isSearching ? `Matches for "${trimmedQuery}"` : currentMeta.label}
          </h2>
          <p className='panel-description'>
            {isSearching ? 'Select a matching setting below.' : currentMeta.title}
          </p>
          {!isSearching && activeSection !== 'customization' && topicPicker}
        </header>

        {isSearching
          ? (
            searchResults.length > 0
              ? (
                <ul id='settings-search-results' role='listbox' className='search-results' aria-label='Matching settings'>
                  {searchResults.map((item, index) => (
                    <li key={item.id} role='none' className='search-result-row'>
                      <Link
                        id={`settings-search-option-${item.id}`}
                        ref={(el: HTMLAnchorElement | null) => { resultRefs.current[index] = el }}
                        role='option'
                        aria-selected={index === activeIndex}
                        href={settingsSearchHref(item)}
                        className={index === activeIndex ? 'search-result-link highlighted' : 'search-result-link'}
                        onClick={(event: MouseEvent) => {
                          if (!isModifiedClick(event)) {
                            event.preventDefault()
                            selectSearchResult(item)
                          }
                        }}
                      >
                        <span className='search-result-title'>{item.label}</span>
                        <span className='search-result-meta'>{item.breadcrumb}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )
              : (
                <div className='search-empty'>
                  <p className='sub-note'>No matching settings for "{trimmedQuery}".</p>
                  <button
                    type='button'
                    className='choice'
                    onClick={() => {
                      clearSearch()
                      searchInputRef.current?.focus()
                    }}
                  >
                    Clear search
                  </button>
                </div>
              )
          )
          : (
        <ErrorBoundary key={activeSection}>
        {activeSection === 'general'
          ? (
            <>
              <div className='setting-row' data-settings-topic='feeds'>
                <h3 className='group-label'>Feeds</h3>
                <div className='group-controls'>
                  <div className='row'>
                    <div className='row-label'>Subscriptions layout</div>
                    <div className='choices' role='group' aria-label='Subscriptions layout' data-setting-target='subscriptions-layout'>
                      {(['grid', 'list'] as const).map(mode => (
                        <button
                          type='button'
                          key={mode}
                          className={feedSettings.layouts.subscriptions === mode ? 'choice active' : 'choice'}
                          aria-pressed={feedSettings.layouts.subscriptions === mode}
                          onClick={() => setFeedLayout('subscriptions', mode)}
                        >
                          {mode === 'grid' ? 'Grid' : 'List'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className='row'>
                    <div className='row-label'>Channel Videos layout</div>
                    <div className='choices' role='group' aria-label='Channel Videos layout' data-setting-target='channel-videos-layout'>
                      {(['grid', 'list'] as const).map(mode => (
                        <button
                          type='button'
                          key={mode}
                          className={feedSettings.layouts.channel === mode ? 'choice active' : 'choice'}
                          aria-pressed={feedSettings.layouts.channel === mode}
                          onClick={() => setFeedLayout('channel', mode)}
                        >
                          {mode === 'grid' ? 'Grid' : 'List'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <CheckboxRow
                    label='Show video durations'
                    targetId='feed-show-duration'
                    checked={feedSettings.showDuration}
                    onChange={() => updateFeedViewSettings({ showDuration: !feedSettings.showDuration })}
                  />
                  <CheckboxRow
                    label='Use DeArrow'
                    targetId='feed-dearrow'
                    checked={settings.deArrow}
                    onChange={() => set({ deArrow: !settings.deArrow })}
                  />
                  <CheckboxRow
                    label='Show descriptions on channel Videos'
                    targetId='feed-show-channel-descriptions'
                    checked={feedSettings.showChannelDescriptions}
                    onChange={() => updateFeedViewSettings({ showChannelDescriptions: !feedSettings.showChannelDescriptions })}
                  />
                </div>
              </div>

              <div className='setting-row' data-settings-topic='recommendations'>
                <h3 className='group-label'>Recommendations</h3>
                <div className='group-controls'>
                  <CheckboxRow
                    label='In case you missed it on Home'
                    targetId='home-missed'
                    checked={!feedSettings.hide.homeMissed}
                    onChange={() => updateFeedHide({ homeMissed: !feedSettings.hide.homeMissed })}
                  />
                  <CheckboxRow
                    label='In case you missed it on channel pages'
                    targetId='channel-missed'
                    checked={!feedSettings.hide.channelMissed}
                    onChange={() => updateFeedHide({ channelMissed: !feedSettings.hide.channelMissed })}
                  />
                  <CheckboxRow
                    label='Group videos by topic on Home'
                    targetId='home-topics'
                    checked={!feedSettings.hide.homeTopics}
                    onChange={() => updateFeedHide({ homeTopics: !feedSettings.hide.homeTopics })}
                  />
                  <HiddenTopics home={feedSettings.home} />
                  <RecommendationsResetRow dismissedCount={dismissedCount} />
                </div>
              </div>

              <div className='setting-row' data-settings-topic='shorts'>
                <h3 className='group-label'>Shorts</h3>
                <div className='group-controls'>
                  <CheckboxRow
                    label='Hide Shorts'
                    targetId='hide-shorts'
                    checked={settings.hideShorts}
                    onChange={() => set({ hideShorts: !settings.hideShorts })}
                  />
                  <p className='sub-note'>
                    Applies to Home, Subscriptions, Search results and filters, channel pages, Watch Up Next, and History. Direct Shorts links still open.
                  </p>
                  <CheckboxRow
                    label='Auto-advance Shorts'
                    targetId='shorts-auto-advance'
                    checked={settings.shortsAutoAdvance}
                    onChange={() => set({ shortsAutoAdvance: !settings.shortsAutoAdvance })}
                  />
                </div>
              </div>

              <div className='setting-row' data-settings-topic='comments'>
                <h3 className='group-label'>Comments</h3>
                <div className='group-controls'>
                  <div className='row'>
                    <label className='row-label' htmlFor='default-comment-view'>Default comment tab</label>
                    <select
                      id='default-comment-view'
                      className='select'
                      data-setting-target='default-comment-view'
                      value={settings.defaultCommentView}
                      onChange={(event: { currentTarget: HTMLSelectElement }) => set({ defaultCommentView: commentView(event.currentTarget.value) })}
                    >
                      {COMMENT_VIEWS.map(view => <option key={view.id} value={view.id}>{view.label}</option>)}
                    </select>
                  </div>
                  <div className='row'>
                    <div>
                      <div className='row-label'>Auto-translate comments</div>
                      <p className='sub-note' id='auto-translate-comments-note'>
                        Automatically translate comments written in other languages as they scroll into view.
                      </p>
                    </div>
                    <input
                      type='checkbox'
                      className='toggle'
                      data-setting-target='auto-translate-comments'
                      aria-label='Auto-translate comments'
                      aria-describedby='auto-translate-comments-note'
                      checked={settings.autoTranslateComments}
                      onChange={() => set({ autoTranslateComments: !settings.autoTranslateComments })}
                    />
                  </div>
                  <div className='row'>
                    <div>
                      <div className='row-label'>Comment translation language</div>
                      <p className='sub-note' id='comment-translate-language-note'>
                        Target language for manual Translate buttons and auto-translated comments.
                      </p>
                    </div>
                    <select
                      className='select'
                      data-setting-target='comment-translate-language'
                      aria-label='Comment translation language'
                      aria-describedby='comment-translate-language-note'
                      value={settings.commentTranslateLanguage ?? ''}
                      onChange={(event: { currentTarget: HTMLSelectElement }) => {
                        const nextValue = event.currentTarget.value
                        set({ commentTranslateLanguage: nextValue || undefined })
                      }}
                    >
                      <option value=''>
                        {`Browser default (${formatCommentLanguageName(resolveCommentTargetLanguage(undefined))})`}
                      </option>
                      {COMMON_CAPTION_LANGUAGES.map(lang => (
                        <option key={lang.code} value={lang.code}>
                          {`${lang.label} (${lang.code})`}
                        </option>
                      ))}
                      {settings.commentTranslateLanguage
                        && !COMMON_CAPTION_LANGUAGES.some(lang => lang.code === settings.commentTranslateLanguage)
                        ? <option value={settings.commentTranslateLanguage}>{settings.commentTranslateLanguage}</option>
                        : undefined}
                    </select>
                  </div>
                </div>
              </div>

              <div className='setting-row' data-settings-topic='navigation'>
                <h3 className='group-label'>Navigation</h3>
                <div className='group-controls'>
                  <div className='row'>
                    <div>
                      <div className='row-label'>Full keyboard navigation</div>
                      <p className='sub-note'>Navigate cards and controls with arrow keys or h/j/k/l, and jump between sections with g chords.</p>
                    </div>
                    <input
                      type='checkbox'
                      className='toggle'
                      data-setting-target='keyboard-navigation'
                      aria-label='Full keyboard navigation'
                      checked={settings.keyboardNavigation}
                      onChange={() => set({ keyboardNavigation: !settings.keyboardNavigation })}
                    />
                  </div>
                  <div className='row'>
                    <div className='row-label'>View all navigation and player shortcuts</div>
                    <button
                      type='button'
                      className='action-pill'
                      data-setting-target='keyboard-shortcuts'
                      aria-keyshortcuts={GLOBAL_SHORTCUTS.shortcutsDialog.ariaKeyShortcuts}
                      onClick={() => setShortcutsOpen(true)}
                    >
                      Keyboard shortcuts
                      {settings.keyboardNavigation
                        ? <Keycaps keys={GLOBAL_SHORTCUTS.shortcutsDialog.keys} dataHint='shortcuts' />
                        : undefined}
                    </button>
                  </div>
                </div>
              </div>

              <div className='setting-row' data-settings-topic='sharing'>
                <h3 className='group-label'>Sharing</h3>
                <div className='group-controls'>
                  <div className='row'>
                    <div>
                      <div className='row-label'>Quick share button</div>
                      <p className='sub-note' id='quick-share-button-note'>
                        Copy the link directly when clicking Share. Hold Shift while clicking Share to toggle between copying and opening the Share dialog.
                      </p>
                    </div>
                    <input
                      type='checkbox'
                      className='toggle'
                      data-setting-target='quick-share-button'
                      aria-label='Quick share button'
                      aria-describedby='quick-share-button-note'
                      checked={settings.quickShareButton}
                      onChange={() => set({ quickShareButton: !settings.quickShareButton })}
                    />
                  </div>
                </div>
              </div>
            </>
          )
          : activeSection === 'notifications'
            ? (
              <>
                <div className='setting-row'>
                  <h3 className='group-label'>Channel notifications</h3>
                  <div className='group-controls'>
                    <div className='row'>
                      <div className='row-label'>Per-channel notification levels</div>
                      <Link className='action-pill' data-setting-target='channel-notifications' href='/feed/channels'>Manage channel notifications</Link>
                    </div>
                  </div>
                </div>

                <div className='setting-row'>
                  <h3 className='group-label'>Account</h3>
                  <div className='group-controls'>
                    <div className='row'>
                      <div className='row-label'>
                        {session.signedIn
                          ? `Signed in as ${session.handle ? atHandle(session.handle) : session.name ?? 'YouTube account'}`
                          : 'Sign in to sync subscriptions'}
                      </div>
                      <Link className='action-pill' data-setting-target='notifications-account' href={session.signedIn ? '/account' : '/signin'}>
                        {session.signedIn ? 'Manage account' : 'Sign in'}
                      </Link>
                    </div>
                  </div>
                </div>

                <YouTubeAccountSettings
                  page='NOTIFICATIONS'
                  signedIn={session.signedIn}
                  onSettingsReady={() => setAsyncFocusTick((tick) => tick + 1)}
                />
              </>
            )
            : activeSection === 'customization'
              ? (
                <>
                  <div className='sub-tabs' role='tablist' aria-label='Customization sections'>
                    {CUSTOMIZATION_TABS.map((tab, index) => {
                      const active = customizationTab === tab.id
                      return (
                        <Link
                          key={tab.id}
                          href={tab.id === 'appearance' ? '/settings?section=customization' : `/settings?section=customization&tab=${tab.id}`}
                          replace={!topic && activeSection === 'customization' && active}
                          ref={(el: HTMLAnchorElement | null) => { tabRefs.current[tab.id] = el }}
                          id={`customization-tab-${tab.id}`}
                          role='tab'
                          aria-selected={active}
                          aria-controls={`customization-panel-${tab.id}`}
                          tabIndex={active ? 0 : -1}
                          className={active ? 'sub-tab active' : 'sub-tab'}
                          onClick={(event: MouseEvent) => {
                            if (!isModifiedClick(event)) applyCustomizationTab(tab.id)
                          }}
                          onKeyDown={(event: TargetedKeyboardEvent<HTMLAnchorElement>) => onCustomizationTabKeyDown(index, event)}
                        >
                          {tab.label}
                        </Link>
                      )
                    })}
                  </div>

                  {topicPicker}
                  <ErrorBoundary key={customizationTab}>
                  {customizationTab === 'appearance'
                    ? (
                      <div
                        id='customization-panel-appearance'
                        role='tabpanel'
                        aria-labelledby='customization-tab-appearance'
                      >
                        <div className='setting-row appearance-group'>
                          <CustomAppearance settings={settings} onUpdate={set} />
                        </div>
                      </div>
                    )
                    : customizationTab === 'player'
                      ? (
                        <div
                          id='customization-panel-player'
                          role='tabpanel'
                          aria-labelledby='customization-tab-player'
                        >
                          <div className='setting-row appearance-group'>
                            <PlayerCustomization settings={settings} onUpdate={set} focusMenu={topic === 'menu'} />
                          </div>
                        </div>
                      )
                      : (
                        <div
                          id='customization-panel-emoji-picker'
                          role='tabpanel'
                          aria-labelledby='customization-tab-emoji-picker'
                        >
                          <div className='setting-row appearance-group'>
                            <EmojiPickerCustomization settings={settings} onUpdate={set} />
                          </div>
                        </div>
                      )}
                  </ErrorBoundary>
                </>
              )
              : activeSection === 'time-management'
                ? (
                  <div className='setting-row'>
                    <h3 className='group-label'>Sleep timer</h3>
                    <div className='group-controls'>
                      <CheckboxRow
                        label='Enable sleep timer'
                        targetId='sleep-timer-enabled'
                        checked={settings.sleepTimerEnabled}
                        onChange={() => set({ sleepTimerEnabled: !settings.sleepTimerEnabled })}
                      />
                      {settings.sleepTimerEnabled
                        ? (
                          <div className='choices' role='group' aria-label='Sleep timer' data-setting-target='sleep-timer-presets'>
                            {SLEEP_CHOICES.map(choice => {
                              const active = isSleepChoiceActive(sleepTimer, choice.value)
                              return (
                                <button
                                  type='button'
                                  key={choice.label}
                                  className={active ? 'choice active' : 'choice'}
                                  aria-pressed={active}
                                  onClick={() => setSleepTimer(choice.value)}
                                >
                                  {choice.label}
                                </button>
                              )
                            })}
                          </div>
                        )
                        : undefined}
                      <p className='sub-note' data-sleep-status='true'>
                        {settings.sleepTimerEnabled
                          ? sleepStatusLabel(sleepTimer)
                          : 'Sleep timer is disabled and hidden from the player.'}
                      </p>
                    </div>
                  </div>
                )
                  : activeSection === 'playback'
                    ? (
                      <div className='playback-page'>
                        <div className='playback-quick-bar' data-settings-topic='video'>
                          <div className='playback-quick-group'>
                            <h3 className='group-label'>Default quality</h3>
                            <div className='choices' role='group' aria-label='Default quality' data-setting-target='quality-choices'>
                              {QUALITIES.map(quality => (
                                <button
                                  type='button'
                                  key={String(quality.value)}
                                  className={settings.quality === quality.value ? 'choice active' : 'choice'}
                                  aria-pressed={settings.quality === quality.value}
                                  onClick={() => set({ quality: quality.value })}
                                >
                                  {quality.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className='playback-quick-group'>
                            <h3 className='group-label'>Theater mode</h3>
                            <div className='choices' role='group' aria-label='Theater mode' data-setting-target='theater-choices'>
                              {THEATER_MODES.map(mode => {
                                const active = settings.theater === mode.value
                                return (
                                  <button
                                    type='button'
                                    key={mode.value}
                                    className={active ? 'choice active' : 'choice'}
                                    aria-pressed={active}
                                    onClick={() => set({ theater: mode.value })}
                                  >
                                    {mode.label}
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        </div>

                        <div className='playback-workspace'>
                          <div className='playback-controls-col'>
                            <section className='playback-ambient-section' data-settings-topic='ambient' aria-labelledby='playback-ambient-heading'>
                              <div className='playback-ambient-head'>
                                <h3 id='playback-ambient-heading' className='group-label'>Ambient mode</h3>
                                <label className='ambient-switch'>
                                  <input
                                    type='checkbox'
                                    className='ambient-switch-input'
                                    data-setting-target='ambient-mode'
                                    checked={settings.ambientMode}
                                    onChange={() => set({ ambientMode: !settings.ambientMode })}
                                  />
                                  <span>Enable ambient glow</span>
                                </label>
                              </div>

                              <fieldset className='ambient-options-fieldset' disabled={!settings.ambientMode}>
                                {!settings.ambientMode
                                  ? (
                                    <p className='sub-note'>
                                      Turn on Enable ambient glow to adjust area, spread, and filling mode.
                                    </p>
                                  )
                                  : undefined}

                                <div className='ambient-field'>
                                  <div className='row-label'>Ambient area</div>
                                  <div className='choices' role='group' aria-label='Ambient area' data-setting-target='ambient-area'>
                                    {AMBIENT_AREA_OPTIONS.map(option => (
                                      <button
                                        type='button'
                                        key={option.value}
                                        className={settings.ambientArea === option.value ? 'choice active' : 'choice'}
                                        aria-pressed={settings.ambientArea === option.value}
                                        title={option.description}
                                        onClick={() => set({ ambientArea: option.value })}
                                      >
                                        {option.label}
                                      </button>
                                    ))}
                                  </div>
                                  <p className='sub-note'>
                                    {AMBIENT_AREA_OPTIONS.find(option => option.value === settings.ambientArea)?.description}
                                  </p>
                                </div>

                                <div className='ambient-field'>
                                  <div className='ambient-field-head'>
                                    <span className='row-label'>Ambient spread</span>
                                    <output className='spread-value' data-ambient-spread-value='true'>
                                      {`${settings.ambientSpread}%`}
                                    </output>
                                  </div>
                                  <p className='sub-note'>Controls how far ambient colors bleed around the player.</p>
                                  <div className='inline-fields'>
                                    <input
                                      type='range'
                                      className='spread-slider'
                                      data-setting-target='ambient-spread'
                                      min={AMBIENT_SPREAD_MIN}
                                      max={AMBIENT_SPREAD_MAX}
                                      step={5}
                                      aria-label='Ambient spread'
                                      value={settings.ambientSpread}
                                      onInput={(event: { currentTarget: HTMLInputElement }) => set({
                                        ambientSpread: Number(event.currentTarget.value),
                                      })}
                                    />
                                    <div className='choices' role='group' aria-label='Ambient spread presets'>
                                      {AMBIENT_SPREAD_PRESETS.map(preset => (
                                        <button
                                          type='button'
                                          key={preset}
                                          className={settings.ambientSpread === preset ? 'choice active' : 'choice'}
                                          aria-pressed={settings.ambientSpread === preset}
                                          onClick={() => set({ ambientSpread: preset })}
                                        >
                                          {`${preset}%`}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                </div>

                                <div className='ambient-field'>
                                  <div className='row-label'>Filling mode</div>
                                  <div className='choices' role='group' aria-label='Filling mode' data-setting-target='ambient-fill-mode'>
                                    {AMBIENT_FILL_MODE_OPTIONS.map(option => (
                                      <button
                                        type='button'
                                        key={option.value}
                                        className={settings.ambientFillMode === option.value ? 'choice active' : 'choice'}
                                        aria-pressed={settings.ambientFillMode === option.value}
                                        title={option.description}
                                        onClick={() => set({ ambientFillMode: option.value })}
                                      >
                                        {option.label}
                                      </button>
                                    ))}
                                  </div>
                                  <p className='sub-note'>
                                    {AMBIENT_FILL_MODE_OPTIONS.find(option => option.value === settings.ambientFillMode)?.description}
                                  </p>
                                </div>
                              </fieldset>
                            </section>

                            <details className='playback-disclosure' data-playback-section='options' data-settings-topic='options' open>
                              <summary>
                                <span>Playback options</span>
                                <span className='playback-summary-end'>
                                  <span className='playback-summary-text' data-playback-summary='options'>
                                    {summarizePlaybackOptions(settings)}
                                  </span>
                                  <ChevronDown size={16} strokeWidth={1.8} className='playback-disclosure-chevron' aria-hidden='true' />
                                </span>
                              </summary>
                              <div className='playback-disclosure-body'>
                                <CheckboxRow
                                  label='Stable Volume'
                                  targetId='stable-volume'
                                  checked={settings.stableVolume}
                                  onChange={() => set({ stableVolume: !settings.stableVolume })}
                                />
                                <CheckboxRow
                                  label='Autoplay'
                                  targetId='autoplay'
                                  checked={settings.autoplay}
                                  onChange={() => set({ autoplay: !settings.autoplay })}
                                />
                                <CheckboxRow
                                  label='Remove fully watched videos from Watch later'
                                  targetId='remove-watched-later'
                                  checked={settings.removeWatchedLater}
                                  onChange={() => set({ removeWatchedLater: !settings.removeWatchedLater })}
                                />
                                <CheckboxRow
                                  label='Video preview on hover'
                                  targetId='hover-preview'
                                  checked={settings.hoverPreview}
                                  onChange={() => set({ hoverPreview: !settings.hoverPreview })}
                                />
                                <CheckboxRow
                                  label='Close the miniplayer when navigating'
                                  targetId='logo-closes-miniplayer'
                                  checked={settings.logoClosesMiniplayer}
                                  onChange={() => set({ logoClosesMiniplayer: !settings.logoClosesMiniplayer })}
                                />
                                <CheckboxRow
                                  label='Annotations'
                                  targetId='annotations'
                                  checked={settings.annotations}
                                  onChange={() => set({ annotations: !settings.annotations })}
                                />
                                <CheckboxRow
                                  label='Automatic chapters'
                                  targetId='auto-chapters'
                                  checked={settings.autoChapters}
                                  onChange={() => set({ autoChapters: !settings.autoChapters })}
                                />
                              </div>
                            </details>

                            <details className='playback-disclosure' data-playback-section='speed' data-settings-topic='speed' open>
                              <summary>
                                <span>Playback speed</span>
                                <span className='playback-summary-end'>
                                  <span className='playback-summary-text' data-playback-summary='speed'>
                                    {summarizePlaybackSpeed(settings.playbackRate, settings.maxPlaybackRate)}
                                  </span>
                                  <ChevronDown size={16} strokeWidth={1.8} className='playback-disclosure-chevron' aria-hidden='true' />
                                </span>
                              </summary>
                              <div className='playback-disclosure-body'>
                                <div className='row row-stack-top'>
                                  <div>
                                    <div className='row-label'>Maximum playback speed</div>
                                    <p className='sub-note'>Caps the playback speed slider, presets, and keyboard shortcuts.</p>
                                  </div>
                                  <div className='choices' role='group' aria-label='Maximum playback speed' data-setting-target='max-playback-speed'>
                                    {MAX_RATE_OPTIONS.map(limit => {
                                      const active = settings.maxPlaybackRate === limit
                                      return (
                                        <button
                                          key={limit}
                                          type='button'
                                          className={active ? 'choice active' : 'choice'}
                                          aria-pressed={active}
                                          onClick={() => set({ maxPlaybackRate: limit })}
                                        >
                                          {`${limit}x`}
                                        </button>
                                      )
                                    })}
                                  </div>
                                </div>
                                <SpeedPicker
                                  rate={settings.playbackRate}
                                  maxRate={settings.maxPlaybackRate}
                                  onRate={(playbackRate: number) => set({ playbackRate })}
                                />
                              </div>
                            </details>

                            <details className='playback-disclosure' data-playback-section='captions' data-settings-topic='captions' open>
                              <summary>
                                <span>Subtitles and closed captions</span>
                                <span className='playback-summary-end'>
                                  <span className='playback-summary-text' data-playback-summary='captions'>
                                    {summarizeCaptions(settings)}
                                  </span>
                                  <ChevronDown size={16} strokeWidth={1.8} className='playback-disclosure-chevron' aria-hidden='true' />
                                </span>
                              </summary>
                              <div className='playback-disclosure-body'>
                                <CheckboxRow
                                  label='Always show captions'
                                  targetId='captions-enabled'
                                  checked={settings.captionsEnabled}
                                  onChange={() => set({ captionsEnabled: !settings.captionsEnabled })}
                                />
                                <div className='row'>
                                  <div>
                                    <div className='row-label'>Preferred subtitle language</div>
                                    {!settings.captionsEnabled
                                      ? <p className='sub-note'>Applies once captions are turned on.</p>
                                      : undefined}
                                  </div>
                                  <div className='inline-fields'>
                                    <select
                                      className='select'
                                      data-setting-target='captions-language'
                                      aria-label='Preferred subtitle language'
                                      value={customLangOpen ? '__custom__' : (settings.captionsLanguage ?? '')}
                                      onChange={(event: { currentTarget: HTMLSelectElement }) => {
                                        const nextValue = event.currentTarget.value
                                        if (nextValue === '__custom__') {
                                          setCustomLangDraft(settings.captionsLanguage ?? '')
                                          setCustomLangOpen(true)
                                          return
                                        }
                                        setCustomLangOpen(false)
                                        set({ captionsLanguage: nextValue || undefined })
                                      }}
                                    >
                                      <option value=''>Auto (browser language)</option>
                                      {COMMON_CAPTION_LANGUAGES.map(lang => (
                                        <option key={lang.code} value={lang.code}>
                                          {`${lang.label} (${lang.code})`}
                                        </option>
                                      ))}
                                      {settings.captionsLanguage
                                        && !COMMON_CAPTION_LANGUAGES.some(lang => lang.code === settings.captionsLanguage)
                                        ? <option value={settings.captionsLanguage}>{settings.captionsLanguage}</option>
                                        : undefined}
                                      <option value='__custom__'>Custom code…</option>
                                    </select>
                                    {customLangOpen
                                      ? (
                                        <>
                                          <input
                                            type='text'
                                            className='lang-input'
                                            aria-label='Custom preferred subtitle language code'
                                            placeholder='e.g. pt-BR'
                                            value={customLangDraft}
                                            onInput={(event: { currentTarget: HTMLInputElement }) => setCustomLangDraft(event.currentTarget.value)}
                                          />
                                          <button
                                            type='button'
                                            className='choice'
                                            onClick={() => {
                                              const normalized = normalizeLanguageCode(customLangDraft)
                                              if (!normalized) {
                                                showToast('Enter a valid language code (for example en or pt-BR)')
                                                return
                                              }
                                              set({ captionsLanguage: normalized })
                                              setCustomLangOpen(false)
                                            }}
                                          >
                                            Apply
                                          </button>
                                          <button
                                            type='button'
                                            className='choice'
                                            onClick={() => setCustomLangOpen(false)}
                                          >
                                            Cancel
                                          </button>
                                        </>
                                      )
                                      : undefined}
                                  </div>
                                </div>
                                <div className='row row-stack-top'>
                                  <div>
                                    <div className='row-label' id='captions-skip-languages-label'>Skip automatic captions for these languages</div>
                                    <p className='sub-note' id='captions-skip-languages-note'>
                                      Skip automatic captions when the video speaks one of these languages. You can still turn captions on manually.
                                    </p>
                                  </div>
                                  <div className='skip-lang-controls'>
                                    <select
                                      className='select'
                                      data-setting-target='captions-skip-languages'
                                      aria-label='Add skipped video language'
                                      aria-describedby='captions-skip-languages-note'
                                      value=''
                                      onChange={(event: { currentTarget: HTMLSelectElement }) => {
                                        const nextCode = event.currentTarget.value
                                        if (!nextCode) return
                                        set({ captionsSkipLanguages: [...settings.captionsSkipLanguages, nextCode] })
                                      }}
                                    >
                                      <option value=''>Add language…</option>
                                      {COMMON_CAPTION_LANGUAGES
                                        .filter(lang => !settings.captionsSkipLanguages.some(entry => entry.toLowerCase() === lang.code.toLowerCase()))
                                        .map(lang => (
                                          <option key={lang.code} value={lang.code}>
                                            {`${lang.label} (${lang.code})`}
                                          </option>
                                        ))}
                                    </select>
                                    <div className='skip-lang-custom'>
                                      <input
                                        type='text'
                                        className='lang-input'
                                        aria-label='Custom skipped video language code'
                                        aria-describedby='captions-skip-languages-note'
                                        placeholder='e.g. pt-BR'
                                        value={skipLangDraft}
                                        onInput={(event: { currentTarget: HTMLInputElement }) => setSkipLangDraft(event.currentTarget.value)}
                                      />
                                      <button
                                        type='button'
                                        className='choice'
                                        onClick={() => {
                                          const normalized = normalizeLanguageCode(skipLangDraft)
                                          if (!normalized) {
                                            showToast('Enter a valid language code (for example en or pt-BR)')
                                            return
                                          }
                                          set({ captionsSkipLanguages: [...settings.captionsSkipLanguages, normalized] })
                                          setSkipLangDraft('')
                                        }}
                                      >
                                        Add
                                      </button>
                                    </div>
                                  </div>
                                </div>
                                {settings.captionsSkipLanguages.length > 0
                                  ? (
                                    <div className='lang-chips' role='list' aria-label='Skipped video languages'>
                                      {settings.captionsSkipLanguages.map(code => {
                                        const known = COMMON_CAPTION_LANGUAGES.find(lang => lang.code.toLowerCase() === code.toLowerCase())
                                        const display = known ? `${known.label} (${code})` : code
                                        return (
                                          <button
                                            key={code}
                                            type='button'
                                            className='lang-chip'
                                            aria-label={`Remove ${display} from skipped subtitle languages`}
                                            onClick={() => set({
                                              captionsSkipLanguages: settings.captionsSkipLanguages.filter(entry => entry !== code),
                                            })}
                                          >
                                            <span>{display}</span>
                                            <span aria-hidden='true'>×</span>
                                          </button>
                                        )
                                      })}
                                    </div>
                                  )
                                  : undefined}
                              </div>
                            </details>

                            <details className='playback-disclosure' data-playback-section='addons' data-settings-topic='addons' open>
                              <summary>
                                <span>Add-ons</span>
                                <span className='playback-summary-end'>
                                  <span className='playback-summary-text' data-playback-summary='addons'>{summarizeAddOns(settings)}</span>
                                  <ChevronDown size={16} strokeWidth={1.8} className='playback-disclosure-chevron' aria-hidden='true' />
                                </span>
                              </summary>
                              <div className='playback-disclosure-body'>
                                <CheckboxRow
                                  label='Show dislike counts'
                                  targetId='show-dislikes'
                                  checked={settings.showDislikes}
                                  onChange={() => set({ showDislikes: !settings.showDislikes })}
                                  extra={
                                    <>
                                      {' '}
                                      <span className='credit'>
                                        Using{' '}
                                        <a className='link' href='https://returnyoutubedislike.com' target='_blank' rel='noreferrer'>
                                          Return YouTube Dislike
                                        </a>
                                      </span>
                                    </>
                                  }
                                />
                                <CheckboxRow
                                  label='Skip sponsors'
                                  targetId='skip-sponsors'
                                  checked={settings.skipSponsors}
                                  onChange={() => set({ skipSponsors: !settings.skipSponsors })}
                                  extra={
                                    <>
                                      {' '}
                                      <span className='credit'>
                                        Using{' '}
                                        <a className='link' href={SPONSORBLOCK_URL} target='_blank' rel='noreferrer'>
                                          SponsorBlock
                                        </a>
                                      </span>
                                    </>
                                  }
                                />
                                <SegmentSettings settings={settings} onUpdate={set} />
                                <CheckboxRow
                                  label='Better titles and thumbnails'
                                  targetId='dearrow'
                                  checked={settings.deArrow}
                                  onChange={() => set({ deArrow: !settings.deArrow })}
                                  extra={
                                    <>
                                      {' '}
                                      <span className='credit'>
                                        Using{' '}
                                        <a className='link' href={DEARROW_URL} target='_blank' rel='noreferrer'>
                                          DeArrow
                                        </a>
                                      </span>
                                    </>
                                  }
                                />
                                {settings.deArrow
                                  ? (
                                    <>
                                      <CheckboxRow
                                        label='Replace titles'
                                        targetId='dearrow-titles'
                                        className='sub-row'
                                        checked={settings.deArrowTitles}
                                        onChange={() => set({ deArrowTitles: !settings.deArrowTitles })}
                                      />
                                      <CheckboxRow
                                        label='Replace thumbnails'
                                        targetId='dearrow-thumbnails'
                                        className='sub-row'
                                        checked={settings.deArrowThumbnails}
                                        onChange={() => set({ deArrowThumbnails: !settings.deArrowThumbnails })}
                                      />
                                    </>
                                  )
                                  : undefined}
                              </div>
                            </details>
                          </div>

                          <aside className='playback-preview-rail' aria-label='Playback live preview'>
                            <AmbientPreview
                              ambientMode={settings.ambientMode}
                              area={settings.ambientArea}
                              spread={settings.ambientSpread}
                              fillMode={settings.ambientFillMode}
                              theater={settings.theater}
                              quality={settings.quality}
                              autoplay={settings.autoplay}
                              stableVolume={settings.stableVolume}
                              annotations={settings.annotations}
                              showDislikes={settings.showDislikes}
                              skipSponsors={settings.skipSponsors}
                              sponsorColor={settings.sponsorColor}
                              logoClosesMiniplayer={settings.logoClosesMiniplayer}
                              playbackRate={settings.playbackRate}
                              maxPlaybackRate={settings.maxPlaybackRate}
                              captionsEnabled={settings.captionsEnabled}
                              captionsLanguage={settings.captionsLanguage}
                              captionsSkipLanguages={settings.captionsSkipLanguages}
                              captionLook={{
                                captionFont: settings.captionFont,
                                captionColor: settings.captionColor,
                                captionSize: settings.captionSize,
                                captionBackground: settings.captionBackground,
                                captionBackgroundOpacity: settings.captionBackgroundOpacity,
                                captionEdge: settings.captionEdge,
                                captionOpacity: settings.captionOpacity,
                              }}
                              seekHandle={settings.seekHandle}
                            />
                          </aside>
                        </div>
                      </div>
                    )
                    : activeSection === 'privacy'
                    ? (
                      <>
                        <div className='setting-row' data-settings-topic='youtube'>
                          <h3 className='group-label'>Privacy</h3>
                          <div className='group-controls'>
                            <p className='sub-note'>
                              <Link className='link' data-setting-target='privacy-policy' href='/privacy'>What FTube keeps and where requests go</Link>
                            </p>
                          </div>
                        </div>

                        <SettingsSyncRow />

                        <LiveActivitySettingRow
                          enabled={settings.shareLiveActivity}
                          options={settings.liveActivity}
                          onToggle={(next: boolean) => set({ shareLiveActivity: next })}
                          onChangeOptions={(patch: Partial<LiveActivitySettings>) =>
                            set({ liveActivity: { ...getSettings().liveActivity, ...patch } })}
                        />

                        <div className='setting-row' data-settings-topic='history'>
                          <h3 className='group-label'>Watch history</h3>
                          <div className='group-controls'>
                            <div className='row'>
                              <div className='row-label'>Recently watched videos</div>
                              <Link className='action-pill' data-setting-target='watch-history' href='/feed/history'>Watch history</Link>
                            </div>
                          </div>
                        </div>

                        <div className='setting-row' data-settings-topic='history'>
                          <h3 className='group-label'>Recommendations</h3>
                          <div className='group-controls'>
                            <RecommendationsResetRow dismissedCount={dismissedCount} />
                          </div>
                        </div>

                        <div data-settings-topic='youtube'>
                          <YouTubeAccountSettings
                            page='PRIVACY'
                            signedIn={session.signedIn}
                            onSettingsReady={() => setAsyncFocusTick((tick) => tick + 1)}
                          />
                        </div>
                      </>
                    )
                    : (
                      <>
                        {/* The one place the header offer can be brought back */}
                        <div className='setting-row'>
                          <h3 className='group-label'>Connection</h3>
                          <div className='group-controls'>
                            <p className='sub-note'>
                              {extension === true
                                ? 'Through the FKN extension'
                                : (
                                  <>
                                    Through the FKN relay.{' '}
                                    <a className='link' href={EXTENSION_URL} target='_blank' rel='noreferrer'>
                                      Get the extension
                                    </a>
                                  </>
                                )}
                            </p>
                            {extension === false
                              ? (
                                <CheckboxRow
                                  label='Offer the extension in the header'
                                  targetId='offer-extension'
                                  checked={settings.suggestExtension}
                                  onChange={() => set({ suggestExtension: !settings.suggestExtension })}
                                />
                              )
                              : undefined}
                          </div>
                        </div>

                        {session.signedIn && session.handle
                          ? (
                            <div className='setting-row'>
                              <h3 className='group-label'>Channel handle</h3>
                              <div className='group-controls'>
                                <div className='copy-field'>
                                  <input
                                    type='text'
                                    readOnly
                                    className='readonly-input'
                                    data-setting-target='channel-handle'
                                    aria-label='Channel handle'
                                    value={atHandle(session.handle)}
                                  />
                                  <button
                                    type='button'
                                    className='choice'
                                    onClick={() => void copyHandle(session.handle!)}
                                  >
                                    {copiedHandle ? 'Copied' : 'Copy'}
                                  </button>
                                  <Link className='action-pill' href='/account'>Manage account</Link>
                                </div>
                              </div>
                            </div>
                          )
                          : undefined}

                        <div className='setting-row'>
                          <h3 className='group-label'>Feed display</h3>
                          <div className='group-controls'>
                            <div className='row'>
                              <div className='row-label'>Restore default grid, list, and card style options</div>
                              <button
                                type='button'
                                className='choice'
                                data-setting-target='reset-feed-display'
                                onClick={() => {
                                  resetFeedViewSettings()
                                  showToast('Feed display settings reset')
                                }}
                              >
                                Reset feed display settings
                              </button>
                            </div>
                          </div>
                        </div>
                      </>
                    )}
        </ErrorBoundary>
          )}
      </section>
      {shortcutsOpen ? createPortal(<ShortcutsDialog onClose={() => setShortcutsOpen(false)} />, getFullscreenElement() ?? document.body) : undefined}
    </main>
  )
}

export default SettingsPage
