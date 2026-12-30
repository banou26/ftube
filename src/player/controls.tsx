import type { ComponentChildren } from 'preact'
import type shaka from 'shaka-player/dist/shaka-player.dash-es2021'

import { css } from '@emotion/react'
import { Captions, CaptionsOff, Check, ChevronDown, ChevronLeft, ChevronRight, Headphones, Languages, LayoutPanelTop, Maximize, Minimize, Moon, Pause, PictureInPicture, PictureInPicture2, Play, Plus, Radio, Repeat, RotateCcw, RotateCw, Settings, SkipBack, SkipForward, SlidersHorizontal, X } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'

import type { AudioTrack, CaptionPick, CaptionTrack, Storyboard, TranslationLanguage } from '../frame/protocol'
import type { LiveActivityBroadcastState } from '../social/live-activity'
import type { CaptionOption } from './caption-style'
import type { PlayerChapter } from './chapters'
import type { ClipRange } from './clips'
import type { PlayerBarControlId, PlayerBarSide, PlayerSettingsMenuItemId } from './control-layout'
import type { PlayerProfileDraft } from './control-profiles'
import type { HeatMarker } from './heatmap'
import type { MenuPageId } from './menu-layout'
import type { QualityOption } from './quality'
import type { RepeatState } from './repeat'
import type { SleepTimer } from './sleep-timer'
import type { SkipSegment } from './sponsorblock'
import type { TheaterMode } from './theater'
import type { PlayerState } from './use-player-state'

import { formatClockSeconds } from '../downloads/trim'
import { CaptionLanguages, captionMenu, type TranslationPanel, translationTitle } from './caption-languages'
import { captionControlCopy, captionLabel } from '../frame/captions'
import { bestStoryboard, storyboardFrame } from '../frame/storyboard'

import { lazyRoute } from '../components/lazy-route'
import { CONTROL_ICONS, MENU_ICONS, MENU_LABELS, QUALITY_ICONS } from '../components/player-control-icons'
import { useBackCloses } from '../components/ui/back-closes'
import { LateDialog } from '../components/ui/late-dialog'
import { MenuItem, Popup, useDismiss } from '../components/ui/popup'
import { DEFAULT_SETTINGS, getSettings, updateSettings, useSettings } from '../settings'
import { liveActivityBroadcastLabel } from '../social/live-activity'
import { getEffectivePlaybackRate, updateTabPlayback } from './tab-playback'
import { CAPTION_FONT_STACKS, CAPTION_OPTIONS } from './caption-style'
import { barFill, barOffset, barParts, barWidth, chapterIndexAt, timeAtOffset } from './chapters'
import { clampClipRange, clipRailSpan, formatClipTime } from './clips'
import { isBarControlVisible, PLAYER_BAR_CONTROL_META } from './control-layout'
import { switchPlayerProfile } from './control-profiles'
import { buildHeatmapGeometry, HEATMAP_VIEWBOX_HEIGHT, HEATMAP_VIEWBOX_WIDTH } from './heatmap'
import { buildFilmstripWindow, FILMSTRIP_PULL_DOWN_PX, FILMSTRIP_PULL_UP_PX, FILMSTRIP_TILE_HEIGHT, filmstripTimeDelta } from './filmstrip'
import { frameGenSupported } from './frame-gen'
import { getFullscreenElement, isPlayerFullscreen, subscribeFullscreen, togglePlayerFullscreen } from './fullscreen'
import { isMenuPageId, menuPages, menuParent, playerMenuLayout, visiblePlayerMenu } from './menu-layout'
import { MOBILE_SETTINGS_MAX_WIDTH, shouldUseMobileSettingsSheet } from './mobile-settings-sheet'
import { isPipSupported, isVideoInPip, subscribeVideoPip, toggleVideoPip } from './pip'
import { useFrame } from './player-frame'
import { qualityBadgeLabel, resolveQualityBadgeHeight, resolveQualityDisplay, formatQualityLabel } from './quality'
import { MAX_RATE, rateDetail, toRate } from './rates'
import { nextRepeatOnPrimaryClick, parseRepeatStartInput, repeatButtonTitle, repeatStateForStart, repeatSummaryLabel } from './repeat'
import { clampToWindow, clockLength, liveBarClock, liveBarState } from './seek-window'
import { SeekKnob } from './seek-knob'
import { layoutSeekPreview } from './seek-preview'
import { setSleepTimer, SLEEP_MINUTES, sleepDetail, sleepDuration } from './sleep-timer'
import { SpeedPicker } from './speed-picker'
import { SEGMENT_CATEGORIES, segmentColor } from './segment-options'
import { isTouchPointer, shouldIgnoreHoverPointer } from './surface-interaction'
import { VolumeControl } from './volume-control'
import { WatchOnFTube } from './watch-on-ftube'

// Keep the editor off the normal playback path.
const LayoutEditor = lazyRoute(() => import('../components/player-layout-editor').then(module => ({ default: module.PlayerLayoutEditor })))

// A picker can be reached from a menu page or from its own bar button.
// Keep that origin through nested pages such as Subtitles > Options.
const BAR_PANELS = {
  speed: 'speed', quality: 'quality', audioTrack: 'audio', audioChannel: 'audio-channel',
  sleepTimer: 'sleep', subtitles: 'captions', profile: 'profile',
} as const
type BarPicker = keyof typeof BAR_PANELS
type Panel = typeof BAR_PANELS[BarPicker] | 'root' | MenuPageId | TranslationPanel | 'caption-options' | CaptionOption | 'repeat'
type SettingsPopup = { panel: Panel, from?: BarPicker }

const MENU_ROWS = '.sheet-back, .panel-back, [role^="menuitem"]:not(:disabled)'
const MENU_ENTRIES: Partial<Record<string, PlayerSettingsMenuItemId | 'profile'>> = {
  profile: 'profile', audio: 'audioTrack', 'audio-channel': 'audioChannel',
  repeat: 'repeat', sleep: 'sleepTimer', captions: 'subtitles', quality: 'quality', speed: 'playbackSpeed',
}

const moveMenuFocus = (event: KeyboardEvent, selector: string) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const items = [...(event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(selector)]
  if (!items.length) return
  event.preventDefault()
  const index = items.indexOf(event.target as HTMLElement)
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
      : event.key === 'ArrowDown' ? (index + 1) % items.length
        : index <= 0 ? items.length - 1 : index - 1
  items[next]?.focus()
}

const profileName = css`
  display: inline-block;
  max-width: min(18rem, 40vw);
  overflow: hidden;
  vertical-align: bottom;
  white-space: nowrap;
  text-overflow: ellipsis;
`

const DEFAULT_REPEAT_OFF: RepeatState = { mode: 'off' }
const SOUND_ONLY = { selected: undefined, detail: 'Sound only', activeLabel: undefined }
const KEPT = { selected: undefined, detail: 'Kept in FTube', activeLabel: undefined }

const repeatPanelCss = css`
  .repeat-form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 0.4rem;
    padding: 0.9rem 1.2rem 0.6rem;
    border-top: 1px solid var(--border-subtle);
  }

  .repeat-label {
    font-size: 1.2rem;
    font-weight: 500;
    color: var(--text-secondary);
  }

  .repeat-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }

  .repeat-input {
    flex: 1;
    min-width: 0;
    height: 3.4rem;
    padding: 0 1rem;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 0.8rem;
    background: rgba(0, 0, 0, 0.35);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.3rem;
    font-variant-numeric: tabular-nums;
  }

  .repeat-input:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.72);
    outline-offset: 1px;
  }

  .repeat-submit {
    flex: none;
    height: 3.4rem;
    padding: 0 1.2rem;
    border: none;
    border-radius: 0.8rem;
    background: rgba(255, 255, 255, 0.92);
    color: #0f0f0f;
    font-family: inherit;
    font-size: 1.25rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .repeat-submit:hover {
    background: #ffffff;
  }

  .repeat-submit:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.72);
    outline-offset: 2px;
  }

  .repeat-error {
    margin: 0;
    font-size: 1.15rem;
    line-height: 1.35;
    color: #ff8a80;
  }

  @media (pointer: coarse) {
    .repeat-input,
    .repeat-submit {
      height: 4.4rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .repeat-submit {
      transition: none;
    }
  }
`

const EMPTY_HEATMAP: readonly HeatMarker[] = []

const compactButtons = css`
  .right .control {
    width: 3.6rem;
  }

  .bar .control.repeat-customize {
    width: 1.8rem;
    min-width: 1.8rem;
  }

  .repeat-chip {
    display: none;
  }

  .bar .control.repeat-toggle.has-chip {
    width: 3.6rem;
    padding: 0;
  }
`

const tightBar = css`
  .bar:not(.extended):has(.bar-quality) .right .control:not(.repeat-customize, .embed-brand) {
    width: 3.2rem;
  }

  .bar:not(.extended):has(.bar-quality) .time {
    padding-inline: 0.6rem;
    font-size: 1.2rem;
  }
`

/* youtube.com's 2025 bar, measured headless at 1280 and 1920 (the sizes do not scale with the player):
   40 px tall groups on a 30% black wash, 12 px from the sides and 8 px from the bottom, no gradient behind them, and the
   4 px rail resting 1 px above the 56 px row of groups */
const style = css`
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 2;
  padding: 0 1.2rem;
  color: #ffffff;
  opacity: 0;
  transition: opacity 0.2s ease;
  pointer-events: none;
  /* the seek bar glides from one timeupdate to the next, but not while nobody sees it: each step has the page drawn anew */
  --glide: 0s;

  &.visible,
  [data-player-root]:hover &[data-miniplayer='true'],
  [data-player-root]:hover &[data-pip-controls='true'],
  [data-player-root]:has(:focus-visible) &[data-miniplayer='true'],
  [data-player-root]:has(:focus-visible) &[data-pip-controls='true'] {
    opacity: 1;
    pointer-events: auto;
    --glide: 250ms;

    .bar > * {
      pointer-events: auto;
    }
  }

  &.filmstrip-active {
    padding-top: 2.8rem;
    background: linear-gradient(to top, rgba(0, 0, 0, 0.92) 0%, rgba(0, 0, 0, 0.72) 68%, rgba(0, 0, 0, 0) 100%);
  }

  .filmstrip-header {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    height: 3.6rem;
    margin-bottom: 0.6rem;
    pointer-events: none;
  }

  .filmstrip-time {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    max-width: min(36rem, calc(100% - 9.6rem));
    height: 2.8rem;
    padding: 0 1.2rem;
    border-radius: 1.4rem;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(20, 20, 20, 0.92);
    font-size: 1.4rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .filmstrip-chapter {
    overflow: hidden;
    color: rgba(255, 255, 255, 0.78);
    text-overflow: ellipsis;
  }

  .filmstrip-close {
    position: absolute;
    right: 0;
    top: 50%;
    transform: translateY(-50%);
    pointer-events: auto;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.55);
    color: #ffffff;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .filmstrip-close:hover,
  .filmstrip-close:focus-visible {
    background: rgba(255, 255, 255, 0.2);
  }

  .filmstrip-track {
    position: relative;
    height: 9.2rem;
    margin: 0 -1.2rem;
    padding: 0.7rem 0;
    overflow: hidden;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .filmstrip-track.dragging {
    cursor: grabbing;
  }

  .filmstrip-tile {
    position: absolute;
    top: 0.7rem;
    padding: 0;
    border: none;
    border-right: 1px solid rgba(255, 255, 255, 0.16);
    background-color: #111111;
    background-repeat: no-repeat;
    cursor: pointer;
  }

  .filmstrip-playhead {
    position: absolute;
    left: 50%;
    top: 0;
    bottom: 0;
    width: 2px;
    transform: translateX(-50%);
    background: #ffffff;
    box-shadow: 0 0 6px rgba(0, 0, 0, 0.85);
    pointer-events: none;
    z-index: 2;
  }

  .scrubber {
    position: relative;
    height: 1.6rem;
    display: flex;
    align-items: flex-end;
    padding-bottom: 0.1rem;
    cursor: pointer;
    touch-action: none;
  }

  .heatmap {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0.5rem;
    height: 4rem;
    pointer-events: none;
    user-select: none;
    overflow: visible;
    opacity: 0;
    visibility: hidden;
    transform: scaleY(0);
    transform-origin: bottom center;
    transition: opacity 0.16s ease, transform 0.16s ease, visibility 0s linear 0.16s;
  }

  .heatmap.visible {
    opacity: 1;
    visibility: visible;
    transform: scaleY(1);
    transition: opacity 0.16s ease, transform 0.16s ease, visibility 0s;
  }

  .heatmap svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .heatmap-area {
    fill: rgba(255, 255, 255, 0.36);
  }

  .heatmap-stroke {
    fill: none;
    stroke: rgba(255, 255, 255, 0.65);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }

  .rail {
    position: relative;
    width: 100%;
    height: 0.4rem;
  }

  /* youtube.com's chapters: square ends 4 px apart, 4 px tall, 6 px while the pointer is on the bar and 10 px for the
     chapter under it, growing about their middle */
  .part {
    position: absolute;
    top: 50%;
    height: 100%;
    overflow: hidden;
    background: rgba(40, 40, 40, 0.6);
    transform: translateY(-50%);
    transition: height 0.1s ease;
  }

  .scrubber:hover .part,
  .scrubber.scrubbing .part {
    height: 0.6rem;
  }

  .scrubber .part.hovered {
    height: 1rem;
  }

  .buffered,
  .played {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
  }

  .buffered {
    background: rgba(255, 255, 255, 0.4);
  }

  .played {
    background: var(--seek-color);
    transition: width var(--glide) linear;
  }

  .scrubber.scrubbing .played,
  .scrubber.live .played {
    transition: none;
  }

  .sponsor {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .clip-window {
    position: absolute;
    top: 50%;
    height: 100%;
    transform: translateY(-50%);
    background: rgba(255, 255, 255, 0.34);
    box-shadow: inset 2px 0 0 #ffffff, inset -2px 0 0 #ffffff;
    pointer-events: none;
    z-index: 1;
    transition: height 0.1s ease;
  }

  .scrubber:hover .clip-window,
  .scrubber.scrubbing .clip-window {
    height: 0.6rem;
  }

  .repeat-start-marker {
    position: absolute;
    top: 50%;
    width: 0.25rem;
    height: 0.9rem;
    transform: translate(-50%, -50%);
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
    pointer-events: none;
    z-index: 2;
    transition: height 0.1s ease;
  }

  .scrubber:hover .repeat-start-marker,
  .scrubber.scrubbing .repeat-start-marker {
    height: 1.1rem;
  }

  .knob {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
    pointer-events: none;
    transition: left var(--glide) linear, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  .scrubber:hover .knob,
  .scrubber.scrubbing .knob {
    transform: translate(-50%, -50%) scale(1.3);
  }

  .scrubber.scrubbing .knob,
  .scrubber.live .knob {
    transition: transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    .heatmap,
    .part,
    .played,
    .repeat-start-marker,
    .knob {
      transition: none;
    }
  }

  .preview {
    position: absolute;
    bottom: 100%;
    max-width: 100%;
    margin-bottom: 0.8rem;
    transform: translateX(-50%);
    pointer-events: none;
    text-align: center;
  }

  .scrubber.heatmap-visible .preview {
    margin-bottom: 4.8rem;
  }

  .preview-frame {
    box-sizing: content-box;
    margin: 0 auto;
    border: 2px solid #ffffff;
    border-radius: 0.4rem;
    background-color: #000;
    background-repeat: no-repeat;
  }

  .preview-time {
    display: inline-flex;
    gap: 0.8rem;
    max-width: min(30rem, 100%);
    margin-top: 0.4rem;
    padding: 0 0.8rem;
    border-radius: 1.2rem;
    background: rgba(0, 0, 0, 0.6);
    font-size: 1.3rem;
    line-height: 2.4rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .preview-chapter {
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
  }

  .preview-segment {
    min-width: 0;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bar {
    box-sizing: border-box;
    display: flex;
    align-items: center;
    height: 5.6rem;
    min-width: 0;
    margin: 0 -1.2rem;
    padding: 0 1.2rem;
    pointer-events: auto;
    user-select: none;
  }

  .bar > * {
    pointer-events: none;
  }

  /* the groups left of the spacer, which the player's frame can hold short of the middle */
  .left {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: 0.8rem;
    min-width: 0;
  }

  .spacer {
    flex: 1 1 0;
    min-width: 0;
  }

  .control {
    position: relative;
    flex: none;
    width: 4.8rem;
    height: 4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    border: none;
    border-radius: 2.8rem;
    background: transparent;
    color: #ffffff;
    cursor: pointer;
  }

  .control:focus-visible {
    outline: 2px solid var(--accent-focus, #3ea6ff);
    outline-offset: -2px;
  }

  .quality-badge {
    position: absolute;
    top: 0.35rem;
    right: 0.15rem;
    padding: 0.1rem 0.25rem;
    border-radius: 0.2rem;
    background: var(--brand);
    color: var(--action-ink);
    font-size: 0.85rem;
    font-weight: 700;
    line-height: 1.1;
    letter-spacing: -0.02em;
    white-space: nowrap;
    pointer-events: none;
  }

  .bar-quality:disabled {
    cursor: default;
    opacity: 0.55;
  }

  /* A user can move the shortcut away from the edge. Keep its menu inside the player. */
  .bar .menu-anchor[data-control-id='quality'],
  .bar > .right:has(.bar-quality) {
    position: static;
  }

  /* after .control, whose transparent background would otherwise win on a control that is its own group */
  .group {
    position: relative;
    flex: none;
    height: 4rem;
    border-radius: 2.8rem;
    background: rgba(0, 0, 0, 0.3);
  }

  /* the hover wash: a 32 px band inside the shared group, and the whole shape of a control that is its own group */
  .control::after,
  .volume::after,
  .chapter::after,
  .live-badge::after {
    content: '';
    position: absolute;
    inset: 0.4rem 0;
    border-radius: 4rem;
    background: rgba(255, 255, 255, 0.1);
    opacity: 0;
    transition: opacity 0.1s ease;
    pointer-events: none;
  }

  .control:hover::after,
  .volume:hover::after,
  .chapter:hover::after,
  .live-badge:enabled:hover::after {
    opacity: 1;
  }

  .play {
    width: 4rem;
    border-radius: 50%;
  }

  .play::after {
    inset: 0.4rem;
    border-radius: 50%;
  }

  .prev::after,
  .next::after,
  .left > .control.group:not(.play)::after,
  .left > .menu-anchor > .control.group::after {
    inset: 0;
    border-radius: inherit;
  }

  .volume::after {
    inset: 0.4rem;
    border-radius: inherit;
  }

  .volume {
    display: flex;
    align-items: center;
  }

  .volume .control {
    width: 4rem;
  }

  .volume .control::after {
    display: none;
  }

  .volume-slider {
    display: flex;
    align-items: center;
    width: 0;
    height: 4rem;
    overflow: hidden;
    opacity: 0;
    transition: width 0.2s cubic-bezier(0, 0, 0.2, 1), margin 0.2s cubic-bezier(0, 0, 0.2, 1), opacity 0.15s ease;
  }

  .volume:hover .volume-slider,
  .volume:focus-within .volume-slider {
    width: 5.2rem;
    margin-right: 1.6rem;
    opacity: 1;
  }

  /* the groups that give way, so a long chapter title and then an hour-long clock clip rather than pushing a button out of the player */
  .time,
  .live-badge,
  .chapter {
    flex: 0 1 auto;
    min-width: 0;
    overflow: hidden;
    padding: 0 1.6rem;
    font-size: 1.4rem;
    line-height: 4rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .time .current {
    font-weight: 500;
  }

  /* the title and youtube.com's 20 px chevron after it, which opens the chapter list, in at most a quarter of the
     player's width (measured 2026-11-10 at 704 to 1920 px, in full screen and on the watch page) */
  .chapter {
    flex-shrink: 100;
    display: flex;
    align-items: center;
    max-width: 25cqi;
    border: none;
    color: inherit;
    font: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .chapter::after,
  .live-badge::after {
    inset: 0;
    border-radius: inherit;
  }

  .chapter-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .chapter svg {
    flex: none;
  }

  /* youtube.com's Live, in 14 px regular: a red dot at the edge, and a grey one on a button back to it while behind
     (measured 2026-11-11) */
  .live-badge {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    border: none;
    color: inherit;
    font-family: inherit;
    cursor: pointer;
  }

  .live-badge:disabled {
    cursor: default;
  }

  .live-badge::before {
    content: '';
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: #757575;
  }

  .live-badge:disabled::before {
    background: rgba(225, 0, 45, 0.9);
  }

  .right {
    display: flex;
    flex: none;
    align-items: center;
    margin-left: 0.8rem;
    padding: 0 0.4rem;
  }

  .right > .group {
    background: transparent;
  }

  .live-activity-broadcasting {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 4rem;
    height: 4rem;
    color: #ffffff;
    cursor: default;
  }

  .live-activity-broadcasting:only-child {
    width: 3.2rem;
  }

  .embed-brand {
    width: auto;
    padding: 0 1.2rem;
    font-size: 1.3rem;
    font-weight: 700;
    letter-spacing: -0.01em;
    text-decoration: none;
    white-space: nowrap;
  }

  .menu-anchor {
    position: relative;
    display: flex;
    align-items: center;
    flex: none;
  }

  .autoplay-track {
    position: relative;
    width: 3rem;
    height: 1.8rem;
    border-radius: 0.9rem;
    background: rgba(255, 255, 255, 0.1);
    transition: background 0.15s ease;
  }

  .autoplay-knob {
    position: absolute;
    top: 0.2rem;
    left: 0.2rem;
    display: grid;
    place-items: center;
    width: 1.4rem;
    height: 1.4rem;
    border-radius: 50%;
    background: #ffffff;
    color: #000000;
    transition: transform 0.15s ease, background 0.15s ease;
  }

  .autoplay[aria-checked='true'] .autoplay-track {
    background: #ffffff;
  }

  .autoplay[aria-checked='true'] .autoplay-knob {
    background: #000000;
    color: #ffffff;
    transform: translateX(1.2rem);
  }

  /* youtube.com's menu, as wide as its longest row and at most 82% of the player's height less its 70 px of controls,
     and 413 px: 140, 239 and 350 px on 240, 360 and 495 px players (its player code, measured 2026-11-10) */
  .settings-menu {
    bottom: calc(100% + 0.8rem);
    top: auto;
    min-width: 26rem;
    width: max-content;
    max-width: calc(100cqi - 2.4rem);
    --menu-height: min(41.3rem, (var(--player-height, 100vh) - 7rem) * 0.82);
    max-height: var(--menu-height);
    border: 1px solid rgba(255, 255, 255, 0.1);
    --bg-menu: rgba(28, 28, 28, 0.92);
    --text-primary: #ffffff;
    --text-secondary: rgba(255, 255, 255, 0.72);
    --bg-hover: rgba(255, 255, 255, 0.1);
    --border-subtle: rgba(255, 255, 255, 0.12);
    background: var(--bg-menu);
    backdrop-filter: blur(12px);
    color: var(--text-primary);
  }

  &[data-miniplayer='true'] .settings-menu {
    min-width: min(26rem, calc(100vw - 3.2rem));
    max-width: min(32rem, calc(100vw - 3.2rem));
    max-height: min(32rem, 50vh);
  }

  .settings-menu.repeat-menu {
    min-width: 22rem;
  }

  &[data-miniplayer='true'] .settings-menu.repeat-menu {
    min-width: min(22rem, calc(100vw - 3.2rem));
  }

  &[data-pip-controls='true'] .settings-menu {
    min-width: min(26rem, calc(100cqi - 1.6rem));
    max-width: calc(100cqi - 1.6rem);
    max-height: min(41.3rem, (100vh - 7rem) * 0.82);
  }

  .settings-menu-header {
    padding: 0 0.8rem 0.4rem;
    margin-bottom: 0.3rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .layout-shortcut {
    display: flex;
    align-items: center;
    gap: 1rem;
    width: 100%;
    min-height: 3.6rem;
    padding: 0.6rem 0.8rem;
    border: 0;
    border-radius: 0.8rem;
    background: transparent;
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .layout-shortcut:hover, .layout-shortcut:focus-visible { background: var(--bg-hover); }
  .layout-shortcut:focus-visible { outline: 2px solid var(--accent-focus); }

  /* youtube.com's Playback speed panel, measured 2026-11-10: a 57 px header of a 48 px back button and the title in
     12 px medium over a rule, then the picker 24 px below it and 16 px from the other sides, 269 px wide in all with
     these four chips */
  .speed-menu {
    padding: 0;
  }

  .panel-header {
    display: flex;
    align-items: center;
    padding: 0.4rem 0;
    border-bottom: 1px solid var(--border-subtle);
    color: var(--text-primary);
    font-size: 1.2rem;
    font-weight: 500;
  }

  .panel-back {
    display: grid;
    place-items: center;
    width: 4.8rem;
    height: 4.8rem;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  .panel-back.full-row {
    display: flex;
    justify-content: flex-start;
    gap: 1.2rem;
    width: 100%;
    height: 4rem;
    padding-inline: 1.4rem;
    font-size: 1.4rem;
    font-weight: 500;
  }

  .panel-back:is(:hover, :focus-visible) {
    background: var(--bg-hover);
  }

  .speed-picker {
    padding: 2.4rem 1.6rem 1.6rem;
  }

  .repeat-anchor {
    gap: 0;
  }

  .left > .repeat-anchor.group {
    display: flex;
    align-items: center;
    padding: 0 0.2rem;
  }

  .repeat-toggle {
    position: relative;
    gap: 0.45rem;
  }

  .bar-switch[aria-pressed='true']::before,
  .repeat-toggle.active::before {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 0.55rem;
    width: 1.4rem;
    height: 0.2rem;
    transform: translateX(-50%);
    border-radius: 999px;
    background: #ffffff;
    pointer-events: none;
  }

  .bar .control.repeat-toggle.has-chip {
    width: auto;
    padding: 0 0.9rem;
  }

  .repeat-chip {
    font-size: 1.15rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1;
    white-space: nowrap;
  }

  .bar .control.repeat-customize {
    width: 2rem;
    min-width: 2rem;
    padding: 0;
    color: rgba(255, 255, 255, 0.78);
  }

  .bar .control.repeat-customize.open {
    color: #ffffff;
  }

  ${repeatPanelCss}

  /* below these player widths the clock would clip, so right controls compact first, then chapter,
     then the volume slider (FTube draws Next, Repeat, and PiP, which youtube.com's bar does not) */
  @container player (max-width: 820px) {
    ${compactButtons}
  }

  @container player (820px < width <= 1000px) {
    &:has([data-song-note]) { ${compactButtons} }
  }

  @container player (max-width: 760px) {
    .chapter { display: none; }
    .bar:has([data-song-note]) .volume-slider { display: none; }
  }

  @container player (max-width: 700px) {
    .volume-slider { display: none; }
    ${tightBar}
  }

  @container player (700px < width <= 860px) {
    &:has([data-song-note]) { ${tightBar} }
  }

  /* Compact phone bar with circular transport buttons. */
  @container player (max-width: 600px) {
    padding: 0 0.8rem;

    .heatmap {
      height: 3.2rem;
    }

    .scrubber.heatmap-visible .preview {
      margin-bottom: 4rem;
    }

    .filmstrip-track {
      margin: 0 -0.8rem;
    }

    .bar {
      height: 4.8rem;
      margin: 0 -0.8rem;
      padding: 0 0.8rem;
    }

    .group {
      height: 3.6rem;
      border-radius: 1.8rem;
    }

    .left {
      gap: 0.6rem;
    }

    .left > .volume {
      margin-left: 0;
    }

    .left > .group,
    .left > .menu-anchor,
    .right > .control,
    .right > .menu-anchor {
      flex: 0 1 auto;
      min-width: 0;
    }

    .play,
    .prev,
    .next,
    .volume,
    .volume .control,
    .left > .control.group,
    .left > .menu-anchor > .control.group {
      width: 3.6rem;
      height: 3.6rem;
      border-radius: 50%;
    }

    .right {
      margin-left: 0.6rem;
    }

    .live-activity-broadcasting {
      width: 3.2rem;
      height: 3.6rem;
    }

    .live-activity-broadcasting > svg {
      width: 1.6rem;
      height: 1.6rem;
    }

    .time,
    .live-badge,
    .chapter {
      flex: 0 1 auto;
      min-width: 0;
      overflow: hidden;
      height: 3.6rem;
      padding: 0 0.8rem;
      font-size: 1.2rem;
      line-height: 3.6rem;
      text-overflow: ellipsis;
    }

    .right {
      height: 3.6rem;
      padding: 0 0.2rem;
    }

    .right .control,
    .left > .repeat-anchor.group > .control {
      width: 3.2rem;
      height: 3.6rem;
    }

    .control > svg {
      width: 2rem;
      height: 2rem;
    }

    .quality-badge {
      top: 0.3rem;
      right: 0.05rem;
      padding: 0.05rem 0.18rem;
      font-size: 0.72rem;
    }

    .autoplay,
    .theater-toggle,
    .bar:not(.extended) .repeat-anchor[data-repeat-mode='off'],
    .bar:not(.extended) .repeat-customize,
    .repeat-chip {
      display: none;
    }

    .bar .control.repeat-toggle.has-chip {
      width: 3.2rem;
      padding: 0;
    }
  }

  /* allow crowded custom left/right phone bars to flex-shrink gracefully without clipping settings popups */
  @container player (max-width: 520px) {
    .left {
      gap: 0.25rem;
    }

    .right {
      flex: 0 1 auto;
      min-width: 0;
      margin-left: 0.25rem;
    }

    .bar:not(.extended):has([data-song-note]) .left {
      min-width: min-content;
    }

    .bar:not(.extended):has([data-song-note]) .right > .menu-anchor {
      min-width: 2.4rem;
    }

    .bar:not(.extended):has(.bar-quality) .right .control:not(.repeat-customize, .embed-brand) {
      width: 2.8rem;
      flex-basis: 2.8rem;
    }

    .play,
    .prev,
    .next,
    .volume,
    .volume .control,
    .left > .control.group,
    .left > .menu-anchor > .control.group {
      flex: 0 1 3.2rem;
      width: 3.2rem;
      min-width: 2.6rem;
      height: 3.6rem;
    }

    .right .control,
    .left > .repeat-anchor.group > .control {
      flex: 0 1 3rem;
      width: 3rem;
      min-width: 2.4rem;
      height: 3.6rem;
    }

    .bar .control.repeat-toggle.has-chip {
      flex: 0 1 3rem;
      width: 3rem;
      min-width: 2.4rem;
      padding: 0;
    }

    .time,
    .live-badge {
      padding: 0 0.6rem;
      font-size: 1.15rem;
    }
  }

  /* The full set of desktop controls returns above 600px. Stack the clocks while space is tight. */
  @container player (max-width: 520px) or (600px < width <= 680px) {
    .bar:not(.extended):has(.bar-quality, [data-song-note]) .time {
      display: grid;
      flex: none;
      place-content: center;
      text-align: center;
      line-height: 1.3rem;
      font-size: 1.1rem;
      padding-inline: 0.4rem;
    }

    .bar:not(.extended):has(.bar-quality, [data-song-note]) .time .separator {
      display: none;
    }
  }

  @container player (min-width: 360px) and (max-width: 520px) {
    .bar:not(.extended):has(.bar-quality) .left :is(.play, .prev, .next, .volume, .volume .control) {
      flex: none;
      width: 3.6rem;
    }
  }

  /* below 400 px, tighten icon glyphs; below 375 px, hide PiP */
  @container player (max-width: 400px) {
    .control > svg {
      width: 1.8rem;
      height: 1.8rem;
    }
  }

  @container player (max-width: 374px) {
    &:not([data-miniplayer='true']):not([data-pip-controls='true']) .bar:not(.extended) .pip {
      display: none;
    }
  }

  @container player (max-width: 389px) {
    .bar:not(.extended):has([data-song-note]) {
      padding-inline: 0.4rem;
      .left { gap: 0; }
    }
  }

  @container player (max-width: 359px) {
    .bar:not(.extended):has([data-song-note]) .left :is(.play, .prev, .next, .volume, .volume .control) {
      flex-basis: 2.6rem;
      width: 2.6rem;
    }
  }

  .bar.extended {
    position: relative;
    height: auto;
    min-height: 5.6rem;
    padding-block: 0.6rem;
    flex-wrap: wrap;
    row-gap: 0.4rem;
  }

  .bar.extended > :is(.left, .center, .right) {
    position: static;
    max-width: 100%;
    height: auto;
    flex-wrap: wrap;
    row-gap: 0.4rem;
  }

  .bar.extended > .right {
    margin-left: auto;
    justify-self: end;
    justify-content: flex-end;
  }

  /* Equal outer tracks keep the middle on the video axis even with unequal groups. */
  .bar.extended:has(> .center) {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    column-gap: 0.6rem;
  }

  .bar.extended > .center {
    display: flex;
    align-items: center;
    justify-content: center;
    justify-self: center;
    min-width: 0;
    max-width: 45cqi;
    padding: 0 0.4rem;
  }

  .center > .group {
    background: transparent;
  }

  /* Anchor open menus to the bar so dragging a trigger into the middle cannot clip its panel. */
  .bar.extended .menu-anchor {
    position: static;
  }

  /* A narrow player on a wide page still has anchored menus. A wrapped bar
     can leave less than a menu's height between the rail and the top edge. */
  .bar.extended .settings-menu {
    bottom: min(100% + 0.8rem, var(--player-height, 100vh) - var(--menu-height) - 0.8rem);
  }

  .bar.extended .center .settings-menu {
    right: auto;
    left: 50%;
    transform: translateX(-50%);
  }

  .bar.extended .jump:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .bar-title {
    display: block;
    align-content: center;
    flex: 0 1 auto;
    min-width: 0;
    max-width: 22cqi;
    padding-inline: 1.2rem;
    font-size: 1.3rem;
    font-weight: 500;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .bar.extended > :is(.left, .right):has(> .bar-spacer) {
    flex-grow: 1;
    margin-left: 0;
    justify-self: stretch;
  }

  .bar.extended:has(.bar-spacer) > .spacer {
    display: none;
  }

  .bar-spacer {
    flex: 1 0 2.4rem;
    height: 1px;
  }

  .bar-divider {
    flex: none;
    width: 1px;
    height: 2rem;
    margin-inline: 0.4rem;
    background: rgba(255, 255, 255, 0.45);
  }

  @container player (max-width: 820px) {
    .bar.extended .control:not(.repeat-customize, .embed-brand) {
      width: 3.6rem;
    }

    .bar.extended .live-activity-broadcasting {
      width: 3.6rem;
    }

    .bar.extended > .left {
      column-gap: 0.25rem;
    }
  }

  @container player (max-width: 700px) {
    .bar.extended:has(> .center) {
      grid-template-columns: repeat(2, minmax(0, auto));
    }

    .bar.extended > .center {
      grid-column: 1 / -1;
      grid-row: 1;
      max-width: 100%;
    }

    .bar.extended .control:not(.repeat-customize, .embed-brand) {
      flex-basis: auto;
      width: 3.1rem;
    }

    .bar.extended .live-activity-broadcasting {
      width: 3.1rem;
    }

    .bar.extended .jump > svg {
      width: 2.3rem;
      height: 2.3rem;
    }

    .bar-spacer {
      flex-basis: 1rem;
    }
  }

  @container player (max-width: 360px) {
    /* Four rows plus the 16px seek target must fit a 320 x 180 player. */
    .bar.extended { padding-block: 0.4rem; }
    .bar.extended, .bar.extended > :is(.left, .center, .right) { row-gap: 0.2rem; }
    .bar.extended :is(.control, .live-activity-broadcasting, .left > .group, .center > .group, .right > .group) { height: 3.2rem; }
    .bar.extended :is(.time, .live-badge, .chapter) { line-height: 3.2rem; }
  }

  &[data-miniplayer='true'] .control.group.prev,
  &[data-miniplayer='true'] .control.group.next,
  &[data-pip-controls='true'] .control.group.prev,
  &[data-pip-controls='true'] .control.group.next {
    flex: none;
    width: 4rem;
    min-width: 4rem;
    height: 4rem;
    border-radius: 50%;
    background: transparent;
  }

  &[data-miniplayer='true'] .control.group.prev svg,
  &[data-miniplayer='true'] .control.group.next svg,
  &[data-pip-controls='true'] .control.group.prev svg,
  &[data-pip-controls='true'] .control.group.next svg {
    filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.85));
  }

  &[data-miniplayer='true'] .control.group.prev::after,
  &[data-miniplayer='true'] .control.group.next::after,
  &[data-pip-controls='true'] .control.group.prev::after,
  &[data-pip-controls='true'] .control.group.next::after {
    background: rgba(255, 255, 255, 0.16);
  }
`

const mobileSheetOverlayStyle = css`
  .sheet-backdrop {
    position: fixed;
    inset: 0;
    z-index: var(--z-popup, 2200);
    background: rgba(0, 0, 0, 0.55);
    touch-action: none;
  }

  .sheet-panel {
    position: fixed;
    left: max(0.8rem, env(safe-area-inset-left));
    right: max(0.8rem, env(safe-area-inset-right));
    bottom: max(0.8rem, env(safe-area-inset-bottom));
    max-height: min(72dvh, calc(100dvh - var(--fkn-inset-top, 0px) - 2.4rem), 52rem);
    overflow-y: auto;
    overscroll-behavior: contain;
    z-index: calc(var(--z-popup, 2200) + 1);
    display: flex;
    flex-direction: column;
    padding: 0.6rem 0 1rem;
    border-radius: 1.6rem;
    border: 1px solid rgba(255, 255, 255, 0.1);
    --bg-menu: #212121;
    --bg-chip: #272727;
    --bg-chip-hover: #3f3f3f;
    --text-primary: #ffffff;
    --text-secondary: rgba(255, 255, 255, 0.72);
    --bg-hover: rgba(255, 255, 255, 0.1);
    --bg-hover-strong: rgba(255, 255, 255, 0.16);
    --border-subtle: rgba(255, 255, 255, 0.12);
    background: var(--bg-menu);
    color: var(--text-primary);
    color-scheme: dark;
    box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
  }

  .sheet-handle {
    flex: none;
    width: 3.6rem;
    height: 0.4rem;
    margin: 0.4rem auto 0.6rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
  }

  .sheet-header {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding: 0.4rem 1.2rem 0.8rem;
    border-bottom: 1px solid var(--border-subtle);
  }

  .sheet-back {
    display: grid;
    place-items: center;
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: var(--text-primary);
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .sheet-back:hover,
  .sheet-back:focus-visible {
    background: var(--bg-hover);
  }

  .sheet-title {
    flex: 1;
    min-width: 0;
    font-size: 1.5rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .layout-shortcut {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 4.4rem;
    padding-inline: 1rem;
    border: 0;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
  }

  .layout-shortcut:hover, .layout-shortcut:focus-visible { background: var(--bg-chip-hover); }
  .layout-shortcut:focus-visible { outline: 2px solid var(--accent-focus); }

  .sheet-panel [role^='menuitem'] {
    min-height: 4.8rem;
    padding: 0 1.6rem;
    font-size: 1.5rem;
  }

  .sheet-speed-picker {
    display: flex;
    justify-content: center;
    padding: 1.6rem;
  }

  ${repeatPanelCss}
`

type ControlsProps = {
  video: HTMLVideoElement
  player: shaka.Player | undefined
  state: PlayerState
  heights: number[]
  qualityOptions?: readonly QualityOption[]
  playingHdr?: boolean
  storyboards: Storyboard[]
  /** YouTube's own length of the video, where it said one. */
  lengthSeconds?: number
  quality: 'auto' | number
  onQuality: (value: 'auto' | number) => void
  soundOnly?: boolean
  onSoundOnly?: () => void
  /** A copy of the video on this device, and whether it is what plays. */
  kept?: { quality?: string, plays: boolean }
  onKept?: () => void
  audioTracks?: AudioTrack[]
  audioTrackId?: string
  onAudioTrack?: (trackId: string) => void
  audioLayouts?: readonly { channels: number, label: string }[]
  audioChannelCount?: number
  onAudioChannelCount?: (channels: number) => void
  hasDrc?: boolean
  stableVolume?: boolean
  onStableVolume?: (value: boolean) => void
  ambientMode?: boolean
  onAmbientMode?: () => void
  annotations?: boolean
  onAnnotations?: () => void
  timedComments?: boolean
  onTimedComments?: () => void
  captionTracks: CaptionTrack[]
  translationLanguages?: TranslationLanguage[]
  caption: CaptionPick | undefined
  onCaption: (choice: CaptionPick | undefined) => void
  onToggleCaption: () => void
  theater: TheaterMode
  onTheater: () => void
  onMiniplayer?: () => void
  onPrevious?: () => void
  onNext?: () => void
  autoplay?: boolean
  onAutoplay?: (value: boolean) => void
  visible: boolean
  isLive?: boolean
  chapters?: readonly PlayerChapter[]
  heatmap?: readonly HeatMarker[]
  onChapters?: () => void
  segments?: readonly SkipSegment[]
  /** Told whether a settings menu is open, which keeps the controls shown while the pointer is still. */
  onMenu?: (open: boolean) => void
  identifySong?: (side: PlayerBarSide) => ComponentChildren
  sleepTimer?: SleepTimer
  // counts the requests to open the Sleep timer panel, so each one opens it again
  sleepMenu?: number
  repeat?: RepeatState
  onRepeat?: (next: RepeatState) => void
  /** Closes an open Watch settings menu at the transition into the miniplayer dock. */
  docked?: boolean
  /** Renders standard-video controls inside the in-page Miniplayer (hides Theater/Full screen). */
  miniplayer?: boolean
  /** Renders standard-video controls inside a Document PiP window. */
  inDocumentPip?: boolean
  /** Enables Document PiP when clicking the PiP toggle instead of native video PiP. */
  canDocumentPip?: boolean
  onToggleDocumentPip?: () => void
  /** Hides or exposes fullscreen, PiP, and theater buttons (used by embed mode). */
  allowFullscreen?: boolean
  allowPip?: boolean
  allowTheater?: boolean
  /** Whether controls persist rate/volume/caption choices to FTube settings (`false` inside embeds). */
  persist?: boolean
  /** Optional external watch link shown in the embed control bar when branding is enabled. */
  watchHref?: string
  /** Active Clip playback range, restricting seek/scrub controls inside `[clip.start, clip.end]` and highlighting it on the rail. */
  clip?: ClipRange
  /** Notified when fine-scrubbing filmstrip opens or closes. */
  onFilmstripChange?: (open: boolean) => void
  /** Told of each press on the button before it plays or pauses. */
  onUserPress?: (plays: boolean) => void
  onWheelVolumeChange?: (next: { volume: number, muted: boolean }) => void
  onVolumeChange?: (next: { volume: number, muted: boolean }) => void
  onPlaybackRateChange?: (rate: number) => void
  /** Active Discord Rich Presence broadcast state for rendering the player indicator. */
  liveActivity?: LiveActivityBroadcastState
}

export const PlayerControls = (
  {
    video, state, heights, qualityOptions, playingHdr, storyboards, lengthSeconds, quality, onQuality, soundOnly = false, onSoundOnly, kept, onKept, audioTracks = [], audioTrackId, onAudioTrack, hasDrc = false, stableVolume = false, onStableVolume,
    audioLayouts = [], audioChannelCount, onAudioChannelCount,
    ambientMode = true, onAmbientMode, annotations = false, onAnnotations, timedComments = false, onTimedComments,
    captionTracks, translationLanguages = [], caption, onCaption, onToggleCaption,
    theater, onTheater, onMiniplayer, onPrevious, onNext, autoplay, onAutoplay, visible, isLive = false, chapters = [], heatmap = EMPTY_HEATMAP, onChapters, segments = [], onMenu, identifySong,
    sleepTimer, sleepMenu = 0, repeat = DEFAULT_REPEAT_OFF, onRepeat, docked = false, miniplayer = false, inDocumentPip = false, canDocumentPip = false, onToggleDocumentPip,
    allowFullscreen = true, allowPip = true, allowTheater = true, persist = true, watchHref,
    clip, onFilmstripChange, onUserPress, onWheelVolumeChange, onVolumeChange, onPlaybackRateChange, liveActivity,
  }: ControlsProps,
) => {
  const videoTitle = useFrame()?.details.title
  const [scrubbing, setScrubbing] = useState(false)
  const [filmstrip, setFilmstrip] = useState(false)
  const [stripDragging, setStripDragging] = useState(false)
  const [preview, setPreview] = useState<number | undefined>(undefined)
  const [stripWidth, setStripWidth] = useState(800)
  const [hover, setHover] = useState<{ time: number, ratio: number } | undefined>(undefined)
  const [desktopHover, setDesktopHover] = useState(false)
  const [pip, setPip] = useState(false)
  const [pipSupported, setPipSupported] = useState(false)
  const [popup, setPopup] = useState<SettingsPopup>()
  const menu = popup?.panel
  const directControl = popup?.from
  const setMenu = useCallback((panel?: Panel) => {
    setPopup(current => panel === undefined ? undefined : { panel, from: current?.from })
  }, [])
  const [repeatMenuOpen, setRepeatMenuOpen] = useState(false)
  const [layoutEditor, setLayoutEditor] = useState<'edit' | 'new'>()
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const [repeatInput, setRepeatInput] = useState('0:00')
  const [repeatError, setRepeatError] = useState<string | undefined>(undefined)
  const settings = useSettings()
  const controlsRef = useRef<HTMLDivElement>(null)
  const scrubberRef = useRef<HTMLDivElement>(null)
  const railRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const [previewMetrics, setPreviewMetrics] = useState({ railWidth: 0, playerHeight: 0, previewWidth: 0 })
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const dragRef = useRef<{
    source: 'scrubber' | 'strip'
    startX: number
    startY: number
    anchorX: number
    anchorTime: number
    entered: boolean
    startedOpen: boolean
    moved: boolean
    tileTime?: number
  } | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuPanelRef = useRef<HTMLDivElement>(null)
  const sheetPanelRef = useRef<HTMLDivElement>(null)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const directAnchorRef = useRef<HTMLDivElement>(null)
  const directTriggerRef = useRef<HTMLButtonElement>(null)
  const repeatAnchorRef = useRef<HTMLDivElement>(null)
  const repeatPanelRef = useRef<HTMLDivElement>(null)
  const repeatSheetPanelRef = useRef<HTMLDivElement>(null)
  const repeatTriggerRef = useRef<HTMLButtonElement>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [viewportWidth, setViewportWidth] = useState(() => {
    const doc = video.ownerDocument
    return doc.defaultView?.innerWidth ?? doc.documentElement.clientWidth
  })
  const [playerWidth, setPlayerWidth] = useState<number | undefined>(undefined)

  useLayoutEffect(() => {
    const target = controlsRef.current
    if (!target) return
    const syncPlayerWidth = () => {
      const width = target.clientWidth
      if (width > 0) setPlayerWidth(width)
    }
    syncPlayerWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(syncPlayerWidth)
    observer.observe(target)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const doc = video.ownerDocument
    const win = doc.defaultView ?? window
    const sync = () => setViewportWidth(win.innerWidth || doc.documentElement.clientWidth)
    sync()
    const mql = typeof win.matchMedia === 'function'
      ? win.matchMedia(`(max-width: ${MOBILE_SETTINGS_MAX_WIDTH}px)`)
      : undefined
    win.addEventListener('resize', sync)
    mql?.addEventListener('change', sync)
    return () => {
      win.removeEventListener('resize', sync)
      mql?.removeEventListener('change', sync)
    }
  }, [video])

  const mobileSheet = shouldUseMobileSettingsSheet({ viewportWidth, inDocumentPip, miniplayer })
  const compactRepeatBar = (playerWidth !== undefined ? playerWidth <= 600 : viewportWidth <= 600) || mobileSheet
  const closeMenu = useCallback(() => setPopup(undefined), [])
  const closeRepeatMenu = useCallback(() => setRepeatMenuOpen(false), [])
  const menuOpen = menu !== undefined
  const directSpeed = directControl === 'speed'
  const directQuality = directControl === 'quality'
  const directMenu = directControl !== undefined
  const directRoot = directMenu && menu === BAR_PANELS[directControl]
  const activeMenuTrigger = directMenu ? directTriggerRef : menuTriggerRef
  const previousMenu = useRef<typeof menu>(undefined)
  const closeDirectMenu = () => {
    closeMenu()
    activeMenuTrigger.current?.focus({ preventScroll: true })
  }
  const finishSelection = directMenu ? closeDirectMenu : closeMenu
  useLayoutEffect(() => {
    if (!directMenu || directSpeed || mobileSheet) return
    const panel = directAnchorRef.current?.querySelector<HTMLElement>('.settings-menu')
    panel?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)')?.focus({ preventScroll: true })
  }, [menu, directControl, directMenu, directSpeed, mobileSheet])
  useLayoutEffect(() => {
    const previous = previousMenu.current
    previousMenu.current = menu
    if (!menu || directMenu) return
    const panel = mobileSheet ? sheetPanelRef.current : menuRef.current?.querySelector<HTMLElement>('.settings-menu')
    if (!panel) return
    panel.scrollTop = 0
    const entry = isMenuPageId(previous) ? previous : typeof previous === 'string' ? MENU_ENTRIES[previous] : undefined
    const returning = entry && panel.querySelector<HTMLElement>(`[data-menu-entry="${entry}"]`)?.closest('button')
    if (returning) returning.focus()
    else if (isMenuPageId(menu) || menu === 'audio' || menu === 'audio-channel'
      || (menu === 'root' && (previous || menuTriggerRef.current?.matches(':focus-visible')))) {
      const first = panel.querySelector<HTMLElement>(MENU_ROWS) ?? panel.querySelector<HTMLElement>('.layout-shortcut')
      first?.focus({ preventScroll: true })
    }
  }, [menu, mobileSheet, directMenu])
  useDismiss({
    open: menuOpen,
    onClose: closeMenu,
    rootRef: directMenu ? directAnchorRef : menuRef,
    panelRef: menuPanelRef,
    triggerRef: activeMenuTrigger,
    targetDocument: video.ownerDocument,
  })
  useDismiss({
    open: repeatMenuOpen,
    onClose: closeRepeatMenu,
    rootRef: repeatAnchorRef,
    panelRef: repeatPanelRef,
    triggerRef: repeatTriggerRef,
    targetDocument: video.ownerDocument,
  })
  useEffect(() => {
    onMenu?.(menuOpen || repeatMenuOpen || filmstrip || !!layoutEditor)
    return () => onMenu?.(false)
  }, [menuOpen, repeatMenuOpen, filmstrip, layoutEditor])

  useEffect(() => {
    if (!mobileSheet || !(menuOpen || repeatMenuOpen) || fullscreen) return
    const doc = video.ownerDocument
    const docEl = doc.documentElement
    const body = doc.body
    const previousDocOverflow = docEl.style.overflow
    const previousBodyOverflow = body?.style.overflow ?? ''
    docEl.style.overflow = 'hidden'
    if (body) body.style.overflow = 'hidden'
    return () => {
      docEl.style.overflow = previousDocOverflow
      if (body) body.style.overflow = previousBodyOverflow
    }
  }, [mobileSheet, menuOpen, repeatMenuOpen, fullscreen, video])

  useEffect(() => {
    if (!mobileSheet || !menuOpen) return
    const doc = video.ownerDocument
    const frame = requestAnimationFrame(() => {
      const sheetPanel = sheetPanelRef.current
      if (!sheetPanel || sheetPanel.contains(doc.activeElement)) return
      const firstFocusable = sheetPanel.querySelector<HTMLElement>(
        '.sheet-back, [role^="menuitem"], button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      ;(firstFocusable ?? sheetPanel).focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [mobileSheet, menuOpen, menu, video])

  useEffect(() => {
    if (!mobileSheet || !repeatMenuOpen) return
    const doc = video.ownerDocument
    const frame = requestAnimationFrame(() => {
      const sheetPanel = repeatSheetPanelRef.current
      if (!sheetPanel || sheetPanel.contains(doc.activeElement)) return
      const firstFocusable = sheetPanel.querySelector<HTMLElement>(
        '.sheet-back, [role^="menuitem"], button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      ;(firstFocusable ?? sheetPanel).focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [mobileSheet, repeatMenuOpen, video])

  const syncRepeatDraft = useCallback(() => {
    setRepeatError(undefined)
    if (repeat.mode === 'custom') {
      setRepeatInput(formatClipTime(repeat.startAt))
      return
    }
    const floored = Number.isFinite(state.currentTime) ? Math.floor(Math.max(0, state.currentTime)) : 0
    const validDuration = state.duration > 0 && Number.isFinite(state.duration)
    const canUseCurrent = floored > 0 && (!validDuration || floored < state.duration)
    setRepeatInput(canUseCurrent ? formatClipTime(floored) : '0:00')
  }, [repeat, state.currentTime, state.duration])

  const toggleRepeatMenu = () => {
    setMenu(undefined)
    if (repeatMenuOpen) {
      setRepeatMenuOpen(false)
      return
    }
    syncRepeatDraft()
    setRepeatMenuOpen(true)
  }

  useEffect(() => {
    if (!repeatMenuOpen) return
    if (isLive || !onRepeat || settings.playerBarLayout.hidden.includes('repeat')) setRepeatMenuOpen(false)
  }, [repeatMenuOpen, isLive, onRepeat, settings.playerBarLayout])

  useEffect(() => {
    onFilmstripChange?.(filmstrip)
    return () => onFilmstripChange?.(false)
  }, [filmstrip, onFilmstripChange])

  const cancelFilmstrip = useCallback(() => {
    dragRef.current = null
    setScrubbing(false)
    setStripDragging(false)
    setFilmstrip(false)
    setPreview(undefined)
  }, [])
  useBackCloses(filmstrip && !scrubbing, cancelFilmstrip)

  useEffect(() => {
    if (!visible && !scrubbing) {
      setDesktopHover(false)
      setHover(undefined)
    }
  }, [visible, scrubbing])

  const sleepMenuSeen = useRef(sleepMenu)
  useEffect(() => {
    if (sleepMenu === sleepMenuSeen.current) return
    sleepMenuSeen.current = sleepMenu
    if (getSettings().sleepTimerEnabled) setPopup({ panel: 'sleep' })
  }, [sleepMenu])

  useEffect(() => {
    if (!settings.sleepTimerEnabled && menu === 'sleep') setMenu(undefined)
  }, [settings.sleepTimerEnabled, menu])

  const wasDocked = useRef(docked)
  useLayoutEffect(() => {
    const enteredDock = docked && !wasDocked.current
    wasDocked.current = docked
    if (enteredDock) {
      setMenu(undefined)
      setRepeatMenuOpen(false)
      cancelFilmstrip()
    }
  }, [docked, cancelFilmstrip])

  useLayoutEffect(() => {
    const target = stripRef.current ?? controlsRef.current
    if (!target) return
    const syncWidth = () => {
      const width = stripRef.current?.clientWidth || controlsRef.current?.clientWidth
      if (width && width > 0) setStripWidth(width)
    }
    syncWidth()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(syncWidth)
    observer.observe(target)
    return () => observer.disconnect()
  }, [filmstrip])

  useEffect(() => {
    if (!filmstrip) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      cancelFilmstrip()
    }
    const hostWin = video.ownerDocument.defaultView ?? window
    hostWin.addEventListener('keydown', onKeyDown, true)
    return () => hostWin.removeEventListener('keydown', onKeyDown, true)
  }, [filmstrip, cancelFilmstrip, video])

  useEffect(() => {
    const onChange = () => setFullscreen(isPlayerFullscreen(video))
    onChange()
    return subscribeFullscreen(onChange, video)
  }, [video])

  useEffect(() => {
    const sync = () => {
      setPip(isVideoInPip(video))
      setPipSupported(isPipSupported(video))
    }
    sync()
    return subscribeVideoPip(video, sync)
  }, [video])

  // a live stream's bar is its DVR window, so its times are drawn from the window's start
  const live = isLive ? state.liveWindow : undefined
  const bar = liveBarState({
    isLive,
    liveWindow: live,
    currentTime: state.currentTime,
    duration: state.duration,
    buffered: state.buffered,
    preview,
  })
  const { base, duration, position, behind, pinnedFull } = bar
  const activeChapters = isLive ? [] : chapters
  const chapter = activeChapters[chapterIndexAt(activeChapters, position)]
  const parts = barParts(activeChapters, duration)
  const offset = (time: number) => barOffset(parts, duration, time)
  const hoverChapter = hover && !miniplayer ? activeChapters[chapterIndexAt(activeChapters, hover.time)] : undefined
  const hoverSegments = hover && !isLive
    ? [...new Set(segments.filter(part => part.start <= hover.time && hover.time < part.end)
      .map(part => SEGMENT_CATEGORIES[part.category ?? 'sponsor'].name))].join(', ')
    : ''
  const hoverPart = hover && parts.length > 1 ? parts.findLastIndex(part => part.start <= hover.time) : -1

  const timeAt = (clientX: number) => {
    const rail = railRef.current
    if (!rail || duration <= 0) return 0
    const boxes = [...rail.querySelectorAll('.part')].map(part => part.getBoundingClientRect())
    return timeAtOffset(parts, boxes, clientX)
  }

  const board = bestStoryboard(storyboards)
  const frame = board && hover ? storyboardFrame(board, hover.time) : undefined
  const filmstripAllowed = !isLive && board !== undefined && duration > 0
  const filmWindow = filmstrip && filmstripAllowed
    ? buildFilmstripWindow(board, duration, position, stripWidth, FILMSTRIP_TILE_HEIGHT)
    : undefined

  const effectiveClip = !isLive && clip && duration > 0 ? clampClipRange(clip, duration) : undefined
  const clipSpan = !isLive ? clipRailSpan(effectiveClip, { base, duration, end: base + duration }) : undefined
  const clampPlayTime = (time: number) => effectiveClip
    ? Math.max(effectiveClip.start, Math.min(effectiveClip.end, base + time)) - base
    : Math.max(0, Math.min(duration, time))

  const clearHoverState = () => {
    setDesktopHover(false)
    setHover(undefined)
  }

  const clearHoverUnlessPointerInside = (event: PointerEvent) => {
    if (isTouchPointer(event.pointerType)) {
      clearHoverState()
      return
    }
    const box = scrubberRef.current?.getBoundingClientRect()
    const inside = Boolean(
      box
      && event.clientX >= box.left
      && event.clientX <= box.right
      && event.clientY >= box.top
      && event.clientY <= box.bottom,
    )
    if (!inside) clearHoverState()
  }

  const onScrubberPointerEnter = (event: PointerEvent) => {
    if (!shouldIgnoreHoverPointer(event.pointerType)) setDesktopHover(true)
  }

  const onPointerDown = (event: PointerEvent) => {
    // a right-click opens the player menu rather than seeking
    if (duration <= 0 || event.button !== 0) return
    if (isTouchPointer(event.pointerType)) setDesktopHover(false)
    else setDesktopHover(true)
    const target = event.currentTarget as HTMLElement
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // Ignore synthetic or already-ended pointers that lack an active browser capture id.
    }
    const startPreview = filmstrip && preview !== undefined ? preview : clampPlayTime(timeAt(event.clientX))
    dragRef.current = {
      source: 'scrubber',
      startX: event.clientX,
      startY: event.clientY,
      anchorX: event.clientX,
      anchorTime: startPreview,
      entered: filmstrip,
      startedOpen: filmstrip,
      moved: false,
    }
    setScrubbing(true)
    setPreview(startPreview)
  }

  const onPointerMove = (event: PointerEvent) => {
    const isTouch = isTouchPointer(event.pointerType)
    if (!shouldIgnoreHoverPointer(event.pointerType)) setDesktopHover(true)
    const rail = railRef.current
    if (rail && duration > 0 && (!isTouch || scrubbing)) {
      const box = rail.getBoundingClientRect()
      setHover({
        time: timeAt(event.clientX),
        ratio: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      })
    }
    const drag = dragRef.current
    if (!scrubbing || !drag || drag.source !== 'scrubber') return

    if (filmstripAllowed && !drag.entered && drag.startY - event.clientY >= FILMSTRIP_PULL_UP_PX) {
      const anchorTime = preview ?? clampPlayTime(timeAt(event.clientX))
      drag.entered = true
      drag.anchorX = event.clientX
      drag.anchorTime = anchorTime
      drag.moved = false
      setFilmstrip(true)
      setPreview(anchorTime)
      return
    }

    if (drag.entered && filmstripAllowed) {
      if (!drag.startedOpen && event.clientY - drag.startY >= FILMSTRIP_PULL_DOWN_PX) {
        drag.entered = false
        setFilmstrip(false)
        setPreview(clampPlayTime(timeAt(event.clientX)))
        return
      }
      const deltaX = event.clientX - drag.anchorX
      if (Math.abs(deltaX) >= 4) drag.moved = true
      const activeWindow = buildFilmstripWindow(board, duration, drag.anchorTime, stripWidth, FILMSTRIP_TILE_HEIGHT)
      const nextTime = clampPlayTime(
        drag.anchorTime + filmstripTimeDelta(deltaX, activeWindow.tileWidth, activeWindow.secondsPerTile),
      )
      setPreview(nextTime)
      return
    }

    setPreview(clampPlayTime(timeAt(event.clientX)))
  }

  const onPointerUp = (event: PointerEvent) => {
    const drag = dragRef.current
    if (!scrubbing || !drag || drag.source !== 'scrubber') return
    dragRef.current = null
    const target = event.currentTarget as HTMLElement
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)

    if (drag.entered) {
      const closeBox = closeBtnRef.current?.getBoundingClientRect()
      const releasedOverClose = Boolean(
        closeBox
        && event.clientX >= closeBox.left
        && event.clientX <= closeBox.right
        && event.clientY >= closeBox.top
        && event.clientY <= closeBox.bottom,
      )
      if (releasedOverClose) {
        cancelFilmstrip()
        clearHoverUnlessPointerInside(event)
        return
      }
      const activeWindow = board
        ? buildFilmstripWindow(board, duration, drag.anchorTime, stripWidth, FILMSTRIP_TILE_HEIGHT)
        : undefined
      const finalTime = activeWindow
        ? clampPlayTime(drag.anchorTime + filmstripTimeDelta(event.clientX - drag.anchorX, activeWindow.tileWidth, activeWindow.secondsPerTile))
        : clampPlayTime(preview ?? timeAt(event.clientX))
      if (!drag.moved) {
        setScrubbing(false)
        setPreview(finalTime)
        setFilmstrip(true)
        clearHoverUnlessPointerInside(event)
        return
      }
      video.currentTime = base + finalTime
      cancelFilmstrip()
      clearHoverUnlessPointerInside(event)
      return
    }

    const targetTime = base + clampPlayTime(timeAt(event.clientX))
    video.currentTime = live ? clampToWindow(live, targetTime) : targetTime
    setScrubbing(false)
    setPreview(undefined)
    clearHoverUnlessPointerInside(event)
  }

  const onPointerCancel = (event: PointerEvent) => {
    const drag = dragRef.current
    const target = event.currentTarget as HTMLElement
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
    clearHoverState()
    if (!scrubbing && !drag) return
    cancelFilmstrip()
  }

  const onStripPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || !filmWindow) return
    const tileEl = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-tile-time]')
    const rawTileTime = tileEl?.dataset.tileTime
    const tileTime = rawTileTime !== undefined ? Number(rawTileTime) : undefined
    const target = event.currentTarget as HTMLElement
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      // Ignore synthetic or already-ended pointers that lack an active browser capture id.
    }
    dragRef.current = {
      source: 'strip',
      startX: event.clientX,
      startY: event.clientY,
      anchorX: event.clientX,
      anchorTime: position,
      entered: true,
      startedOpen: true,
      moved: false,
      tileTime: tileTime !== undefined && Number.isFinite(tileTime) ? tileTime : undefined,
    }
    setStripDragging(true)
    setPreview(position)
  }

  const onStripPointerMove = (event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.source !== 'strip' || !filmstripAllowed) return
    const deltaX = event.clientX - drag.anchorX
    if (Math.abs(deltaX) >= 4) drag.moved = true
    const activeWindow = buildFilmstripWindow(board, duration, drag.anchorTime, stripWidth, FILMSTRIP_TILE_HEIGHT)
    setPreview(clampPlayTime(drag.anchorTime + filmstripTimeDelta(-deltaX, activeWindow.tileWidth, activeWindow.secondsPerTile)))
  }

  const onStripPointerUp = (event: PointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.source !== 'strip') return
    dragRef.current = null
    const target = event.currentTarget as HTMLElement
    if (target.hasPointerCapture(event.pointerId)) target.releasePointerCapture(event.pointerId)
    setStripDragging(false)
    if (!drag.moved && drag.tileTime !== undefined) {
      video.currentTime = base + clampPlayTime(drag.tileTime)
      cancelFilmstrip()
      return
    }
    if (drag.moved && filmstripAllowed) {
      const deltaX = event.clientX - drag.anchorX
      const activeWindow = buildFilmstripWindow(board, duration, drag.anchorTime, stripWidth, FILMSTRIP_TILE_HEIGHT)
      const nextTime = clampPlayTime(
        drag.anchorTime + filmstripTimeDelta(-deltaX, activeWindow.tileWidth, activeWindow.secondsPerTile),
      )
      video.currentTime = base + nextTime
      cancelFilmstrip()
      return
    }
    setPreview(undefined)
  }

  /* Shaka holds the video at rate 0 while it buffers, when the speed chosen is the stored one. Read off the video rather
     than the state, which learns of a new speed only at the next frame or ratechange: saving the speed renders before
     that, and a render with the old speed puts it back in the slider for the next key press to step from. */
  const maxRate = persist ? settings.maxPlaybackRate : MAX_RATE
  const rawRate = persist ? (video.playbackRate || getEffectivePlaybackRate()) : (video.playbackRate || 1)
  const rate = persist ? toRate(rawRate, maxRate) : rawRate
  const onRate = (value: number) => {
    // A pointer activation can blur the picker without focusing the clicked
    // preset. Keep Escape anchored to the shortcut in that case.
    if (directSpeed && !mobileSheet && video.ownerDocument.activeElement === video.ownerDocument.body) {
      directTriggerRef.current?.focus({ preventScroll: true })
    }
    const nextRate = persist ? toRate(value, maxRate) : value
    video.playbackRate = nextRate
    if (persist) updateTabPlayback({ playbackRate: nextRate }, maxRate)
    else video.defaultPlaybackRate = nextRate
    onPlaybackRateChange?.(nextRate)
  }

  // as on youtube.com, the left arrow goes back to the settings rather than seeking, and the right one does nothing
  const onSpeedKey = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (directSpeed) {
      event.stopPropagation()
      return
    }
    event.preventDefault()
    if (event.key === 'ArrowLeft') leaveSection('playbackSpeed')
  }

  const onQualityKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      if (event.key === 'ArrowLeft') {
        if (directQuality) closeDirectMenu()
        else leaveSection('quality')
      }
      return
    }
    moveMenuFocus(event, '[role="menuitem"]')
  }

  const toggleFullscreen = () => {
    void togglePlayerFullscreen(video.closest('[data-player-root]') ?? null, video).catch(() => {})
  }

  const pipAvailable = allowPip && (canDocumentPip || (pipSupported && !soundOnly))
  const pipActive = canDocumentPip ? inDocumentPip : pip

  const togglePip = () => {
    if (canDocumentPip && onToggleDocumentPip) {
      onToggleDocumentPip()
      return
    }
    void toggleVideoPip(video)
  }

  const activeAudioTrack = audioTracks.find((track) => track.id === audioTrackId)
  const activeLayout = audioLayouts.find(layout => layout.channels === audioChannelCount)
  const hasAudioLayouts = Boolean(activeLayout && onAudioChannelCount && audioLayouts.some(layout => layout.channels !== audioChannelCount))
  const activeCaptionLabel = captionLabel(captionTracks, translationLanguages, caption)
  const playingHeight = state.videoHeight && state.videoHeight > 0 ? state.videoHeight : video.videoHeight
  const playingWidth = state.videoWidth && state.videoWidth > 0 ? state.videoWidth : video.videoWidth
  const optionByHeight = qualityOptions ? new Map(qualityOptions.map(option => [option.height, option])) : undefined
  // a video kept as its sound alone has no height, and its menu leads back to the picture
  const canPickQuality = heights.length > 0 || Boolean(kept)
  const playsKept = Boolean(kept?.plays) && !(soundOnly && kept?.quality)
  const resolvedQuality = playsKept ? KEPT : soundOnly ? SOUND_ONLY : resolveQualityDisplay({
    preference: quality,
    heights,
    playingHeight,
    playingWidth,
    qualityOptions,
    playingFps: state.videoFps,
    playingHdr,
  })
  const badgeHeight = resolveQualityBadgeHeight({ preference: quality, heights, playingHeight, playingWidth, qualityOptions })
  const qualityBadge = soundOnly ? undefined : qualityBadgeLabel(badgeHeight)
  const QualityIcon = QUALITY_ICONS[soundOnly ? 'sound' : qualityBadge ?? 'pending']
  const videoLeft = Math.max(0, state.duration - state.currentTime)
  // youtube.com names a point of a live bar by how far behind the edge it is
  const barClock = (time: number) => liveBarClock(time, duration, isLive, formatClockSeconds)

  // A choice returns to the gear if it was opened there.
  const pickSleep = (choice: number | 'end' | undefined) => {
    setSleepTimer(choice)
    if (directMenu) closeDirectMenu()
    else setMenu('root')
  }

  const barLayout = settings.playerBarLayout
  const showQualityButton = isBarControlVisible(barLayout, 'quality')
  const hiddenControls = new Set<PlayerBarControlId>(barLayout.hidden)
  const hiddenMenuItems = new Set<PlayerSettingsMenuItemId>(settings.playerMenuHidden)
  const songOnBar = !!identifySong && isBarControlVisible(barLayout, 'identifySong')
  const controlsWidth = playerWidth ?? viewportWidth
  const crowded = controlsWidth < 320 || (controlsWidth <= 700 && (liveActivity?.active || !!onPrevious))
  const movedRight = barLayout.right.some(id => !hiddenControls.has(id) && PLAYER_BAR_CONTROL_META[id].defaultSide === 'left')
  // The stock phone bar sends Repeat to the gear. A pinned row can wrap, and the gear may be gone.
  const extendedBar = hiddenControls.has('settings') || barLayout.center?.some(id => !hiddenControls.has(id))
    || (songOnBar && (barLayout.left.includes('identifySong') || movedRight || crowded))
    || [...barLayout.left, ...barLayout.right].some(id => id !== 'quality' && id !== 'identifySong' && PLAYER_BAR_CONTROL_META[id].optional && !hiddenControls.has(id))

  // Both surfaces read and change the same values. A missing action means the
  // current video or device cannot offer it, independent of layout preferences.
  const switches = {
    stableVolume: {
      selected: stableVolume,
      change: hasDrc && onStableVolume ? () => onStableVolume(!stableVolume) : undefined,
    },
    ambientMode: { selected: ambientMode, change: onAmbientMode },
    annotations: { selected: annotations, change: onAnnotations },
    timedComments: { selected: timedComments, change: !isLive ? onTimedComments : undefined },
    stickyOnScroll: {
      selected: settings.stickyOnScroll,
      change: persist && allowTheater && !docked && !miniplayer && !inDocumentPip
        ? () => updateSettings({ stickyOnScroll: !settings.stickyOnScroll }) : undefined,
    },
    frameGeneration: {
      selected: settings.frameGeneration,
      change: persist && frameGenSupported()
        ? () => updateSettings({ frameGeneration: !settings.frameGeneration }) : undefined,
    },
  }
  const isSwitch = (id: string): id is keyof typeof switches => Object.hasOwn(switches, id)
  const supported = (id: PlayerSettingsMenuItemId): boolean => {
    if (isSwitch(id)) return !!switches[id].change
    switch (id) {
      case 'pip':
        return pipAvailable
      case 'repeat':
        return Boolean(!isLive && onRepeat)
      case 'audioTrack':
        return Boolean(audioTracks.length > 1 && onAudioTrack)
      case 'audioChannel':
        return hasAudioLayouts
      case 'sleepTimer':
        return persist && settings.sleepTimerEnabled
      case 'subtitles':
      case 'playbackSpeed':
      case 'quality':
        return true
    }
  }

  const isMenuEntryVisible = (id: PlayerSettingsMenuItemId) =>
    supported(id) && (!hiddenMenuItems.has(id) || (id === 'repeat' && compactRepeatBar && !extendedBar && !hiddenControls.has('repeat')))

  const profiles = settings.playerProfiles
  const canEditLayout = persist && settings.showPlayerCustomizeShortcut
  const openEditor = (mode: 'edit' | 'new', trigger = activeMenuTrigger.current) => {
    editorTrigger.current = trigger
    setRepeatMenuOpen(false)
    setMenu(undefined)
    setLayoutEditor(mode)
  }
  const profile = persist && (profiles.items.length > 1 || isBarControlVisible(barLayout, 'profile'))
    ? profiles.items.find(item => item.id === profiles.activeId)
    : undefined
  const layout = playerMenuLayout(settings)
  const menuRows = visiblePlayerMenu(layout, isMenuEntryVisible)
  const activePage = isMenuPageId(menu) ? menuPages(menuRows).find(page => page.id === menu) : undefined
  const gearProfile = profile && profiles.items.length > 1
  const hasAnyRootMenuItem = canEditLayout || !!gearProfile || menuRows.length > 0
  const leaveSection = (id: PlayerSettingsMenuItemId) => {
    if (directMenu) closeDirectMenu()
    else setMenu(menuParent(menuRows, id))
  }
  const pageAbove = (panel?: Panel): Panel | undefined => {
    if (!panel || panel === 'root' || (directControl && panel === BAR_PANELS[directControl])) return
    if (typeof panel === 'object') return 'caption-options'
    if (panel === 'caption-options' || panel === 'caption-translate' || panel === 'caption-second') return 'captions'
    return menuParent(menuRows, MENU_ENTRIES[panel] as PlayerSettingsMenuItemId)
  }
  let pagesDeep = 0
  for (let page = pageAbove(menu); page; page = pageAbove(page)) pagesDeep++
  useBackCloses(pagesDeep, () => setMenu(pageAbove(menu)))
  const pickerAvailable = (id: BarPicker) => id === 'profile' ? !!profile
    : id === 'speed' || (id === 'subtitles' ? captionTracks.length > 0 : supported(id))

  useEffect(() => {
    if (!menu) return
    if (menu === 'quality' && !canPickQuality) {
      setMenu(undefined)
      return
    }
    if (directControl) {
      if (!isBarControlVisible(barLayout, directControl) || !pickerAvailable(directControl)) closeMenu()
      return
    }
    if (hiddenControls.has('settings') || !hasAnyRootMenuItem || (menu === 'profile' && !profile)) {
      setMenu(undefined)
      return
    }
    if (isMenuPageId(menu) && !activePage) setMenu('root')
    else if (menu === 'audio-channel' && !isMenuEntryVisible('audioChannel')) leaveSection('audioChannel')
    else if (menu === 'audio' && !isMenuEntryVisible('audioTrack')) setMenu(undefined)
    else if (menu === 'speed' && !isMenuEntryVisible('playbackSpeed')) setMenu(undefined)
    else if (menu === 'quality' && !isMenuEntryVisible('quality')) setMenu(undefined)
    else if (menu === 'sleep' && !isMenuEntryVisible('sleepTimer')) setMenu(undefined)
    else if (menu === 'repeat' && !isMenuEntryVisible('repeat')) setMenu(undefined)
    else if ((menu === 'captions' || menu === 'caption-translate' || menu === 'caption-second' || menu === 'caption-options' || typeof menu === 'object') && !isMenuEntryVisible('subtitles')) {
      setMenu(undefined)
    }
  }, [menu, directControl, captionTracks.length, isLive, profile, activePage?.id, hasAnyRootMenuItem, hasAudioLayouts, settings.playerBarLayout, settings.playerMenuHidden, hasDrc, onStableVolume, onAmbientMode, onAnnotations, onTimedComments, allowPip, pipSupported, audioTracks.length, canPickQuality, onAudioTrack, onRepeat, compactRepeatBar, persist, settings.sleepTimerEnabled])

  const renderMenuItem = (id: PlayerSettingsMenuItemId) => {
    if (isSwitch(id)) {
      const { selected, change } = switches[id]
      return (
        <MenuItem key={id} icon={MENU_ICONS[id]} role='menuitemcheckbox' selected={selected}
          detail={selected ? 'On' : 'Off'} toggle onSelect={change}>
          {MENU_LABELS[id]}
        </MenuItem>
      )
    }
    switch (id) {
      case 'pip':
        return (
          <MenuItem
            key={id}
            icon={PictureInPicture2}
            role='menuitemcheckbox'
            selected={pipActive}
            detail={pipActive ? 'On' : 'Off'}
            toggle
            onSelect={() => {
              togglePip()
              setMenu(undefined)
            }}
          >
            Picture in picture
          </MenuItem>
        )
      case 'repeat':
        return (
          <MenuItem
            key={id}
            icon={Repeat}
            detail={repeatSummaryLabel(repeat)}
            submenu
            onSelect={() => {
              syncRepeatDraft()
              setMenu('repeat')
            }}
          >
            <span data-menu-entry={id}>Repeat</span>
          </MenuItem>
        )
      case 'subtitles':
        return (
          <MenuItem
            key={id}
            icon={Captions}
            detail={activeCaptionLabel ?? 'Off'}
            disabled={captionTracks.length === 0}
            submenu
            onSelect={() => setMenu('captions')}
          >
            <span data-menu-entry={id}>Subtitles</span>
          </MenuItem>
        )
      case 'audioTrack':
        return (
          <MenuItem key={id} icon={Languages} detail={activeAudioTrack?.label} submenu onSelect={() => setMenu('audio')}>
            <span data-menu-entry={id}>Audio track</span>
          </MenuItem>
        )
      case 'audioChannel':
        return (
          <MenuItem key={id} icon={Headphones} detail={activeLayout?.label} submenu onSelect={() => setMenu('audio-channel')}>
            <span data-menu-entry={id}>Audio Channel</span>
          </MenuItem>
        )
      case 'sleepTimer':
        return (
          <MenuItem key={id} icon={Moon} detail={sleepDetail(sleepTimer, videoLeft)} submenu onSelect={() => setMenu('sleep')}>
            <span data-menu-entry={id}>Sleep timer</span>
          </MenuItem>
        )
      case 'playbackSpeed':
        return (
          <MenuItem key={id} icon={MENU_ICONS.playbackSpeed} detail={rateDetail(rate)} submenu onSelect={() => setMenu('speed')}>
            <span data-menu-entry={id}>Playback speed</span>
          </MenuItem>
        )
      case 'quality':
        return (
          <MenuItem
            key={id}
            icon={QualityIcon}
            detail={resolvedQuality.detail}
            disabled={!canPickQuality}
            submenu
            onSelect={() => setMenu('quality')}
          >
            <span data-menu-entry={id}>Quality</span>
          </MenuItem>
        )
    }
  }

  const renderRepeatPanelBody = (onDone: () => void) => {
    if (!onRepeat) return undefined
    const durationLimit = duration > 0 && Number.isFinite(duration) ? duration : undefined
    const flooredCurrent = Number.isFinite(state.currentTime) ? Math.floor(Math.max(0, state.currentTime)) : 0
    const currentState = repeatStateForStart(flooredCurrent, durationLimit)
    const isCurrentChecked = repeat.mode === currentState.mode
      && (repeat.mode !== 'custom' || (currentState.mode === 'custom' && Math.abs(repeat.startAt - currentState.startAt) < 1))
    const submitRepeatStart = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      const parsed = parseRepeatStartInput(repeatInput, durationLimit)
      if (!parsed.ok) {
        setRepeatError(parsed.error)
        return
      }
      setRepeatError(undefined)
      onRepeat(repeatStateForStart(parsed.seconds, durationLimit))
      onDone()
    }
    return (
      <>
        <MenuItem
          icon={repeat.mode === 'off' ? Check : undefined}
          onSelect={() => {
            setRepeatError(undefined)
            onRepeat({ mode: 'off' })
            onDone()
          }}
        >
          Off
        </MenuItem>
        <MenuItem
          icon={repeat.mode === 'simple' ? Check : undefined}
          detail='0:00'
          onSelect={() => {
            setRepeatError(undefined)
            onRepeat({ mode: 'simple' })
            onDone()
          }}
        >
          Repeat video
        </MenuItem>
        <MenuItem
          icon={isCurrentChecked ? Check : undefined}
          detail={formatClipTime(flooredCurrent)}
          onSelect={() => {
            setRepeatError(undefined)
            onRepeat(currentState)
            onDone()
          }}
        >
          Repeat from current
        </MenuItem>
        <form
          className='repeat-form'
          onSubmit={submitRepeatStart}
          onClick={(event: MouseEvent) => event.stopPropagation()}
        >
          <label className='repeat-label' htmlFor='player-repeat-start-input'>Start at</label>
          <div className='repeat-row'>
            <input
              id='player-repeat-start-input'
              type='text'
              className='repeat-input'
              placeholder='0:30'
              value={repeatInput}
              onInput={(event: Event) => {
                setRepeatInput((event.currentTarget as HTMLInputElement).value)
                if (repeatError) setRepeatError(undefined)
              }}
            />
            <button
              type='submit'
              className='repeat-submit'
              aria-label='Set custom repeat start'
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key === ' ') event.stopPropagation()
              }}
            >
              Set
            </button>
          </div>
          {repeatError
            ? (
              <p className='repeat-error' role='alert'>
                {repeatError}
              </p>
            )
            : undefined}
        </form>
      </>
    )
  }

  const describeSettingsPanel = (): {
    label: string
    onBack?: () => void
    desktopBackRow?: boolean
    extraClass?: string
    onKeyDown?: (event: KeyboardEvent) => void
    isSpeedPanel?: boolean
    body: ComponentChildren
  } | undefined => {
    if (menu === 'root') {
      return {
        label: 'Player settings',
        body: (
          <>
            {gearProfile && (
              <MenuItem icon={LayoutPanelTop} submenu onSelect={() => setMenu('profile')}>
                Profile <span data-menu-entry='profile' css={profileName} title={profile.name}>{profile.name}</span>
              </MenuItem>
            )}
            {menuRows.map(row => typeof row === 'string' ? renderMenuItem(row) : (
              <MenuItem key={row.id} icon={SlidersHorizontal} submenu onSelect={() => setMenu(row.id)}>
                <span data-menu-entry={row.id} css={profileName} title={row.name}>{row.name}</span>
              </MenuItem>
            ))}
          </>
        ),
      }
    }
    if (activePage) {
      return {
        label: activePage.name,
        onBack: () => setMenu('root'),
        body: activePage.items.map(renderMenuItem),
      }
    }
    if (menu === 'profile' && profile) {
      return {
        label: 'Player profile',
        onBack: directMenu ? closeDirectMenu : () => setMenu('root'),
        desktopBackRow: true,
        body: (
          <>
            {profiles.items.map(item => (
              <MenuItem
                key={item.id}
                icon={item.id === profile.id ? Check : undefined}
                role='menuitemcheckbox'
                selected={item.id === profile.id}
                onSelect={() => {
                  if (item.id !== profile.id) updateSettings(switchPlayerProfile(settings, item.id))
                  setMenu(undefined)
                  restoreControlFocus()
                }}
              >
                <span css={profileName} title={item.name}>{item.name}</span>
              </MenuItem>
            ))}
            {(canEditLayout || directControl === 'profile') && <MenuItem icon={Plus} onSelect={() => openEditor('new')}>New profile</MenuItem>}
          </>
        ),
      }
    }
    if (menu === 'audio-channel' && hasAudioLayouts && onAudioChannelCount) {
      return {
        label: 'Audio Channel',
        onBack: () => leaveSection('audioChannel'),
        body: audioLayouts.map(layout => (
          <MenuItem
            key={layout.channels}
            icon={layout.channels === audioChannelCount ? Check : undefined}
            onSelect={() => {
              onAudioChannelCount(layout.channels)
              closeMenu()
              restoreControlFocus()
            }}
          >
            {layout.label}
          </MenuItem>
        )),
      }
    }
    if (menu === 'audio' && audioTracks.length > 1 && onAudioTrack) {
      return {
        label: 'Audio track',
        onBack: () => leaveSection('audioTrack'),
        body: audioTracks.map(track => (
          <MenuItem
            key={track.id}
            icon={audioTrackId === track.id ? Check : undefined}
            detail={track.autoDubbed && !/auto/i.test(track.label) ? 'auto-dubbed' : undefined}
            onSelect={() => {
              onAudioTrack(track.id)
              setMenu(undefined)
              restoreControlFocus()
            }}
          >
            {track.label}
          </MenuItem>
        )),
      }
    }
    if (menu === 'speed') {
      return {
        label: 'Playback speed',
        onBack: () => leaveSection('playbackSpeed'),
        extraClass: 'speed-menu',
        onKeyDown: onSpeedKey,
        isSpeedPanel: true,
        body: <SpeedPicker rate={rate} maxRate={maxRate} onRate={onRate} />,
      }
    }
    const { track, pairs = [], canTranslate } = menu === 'captions' || menu === 'caption-second' || menu === 'caption-translate'
      ? captionMenu(captionTracks, translationLanguages, caption, persist ? settings.captionsLanguage : undefined, activeAudioTrack?.language)
      : {}
    if (menu === 'captions') {
      return {
        label: 'Subtitles',
        onBack: () => leaveSection('subtitles'),
        body: (
          <>
            <MenuItem
              icon={caption === undefined ? Check : undefined}
              onSelect={() => {
                onCaption(undefined)
                finishSelection()
              }}
            >
              Off
            </MenuItem>
            {pairs.length > 0 && (
              <MenuItem detail={caption ? undefined : track?.label} onSelect={() => setMenu('caption-second')}>Second language</MenuItem>
            )}
            {captionTracks.map(track => (
              <MenuItem
                key={track.id}
                icon={caption?.trackId === track.id && !caption.translateTo ? Check : undefined}
                detail={track.auto ? 'auto' : undefined}
                onSelect={() => {
                  onCaption({ trackId: track.id })
                  finishSelection()
                }}
              >
                {track.label}
              </MenuItem>
            ))}
            {canTranslate && <MenuItem onSelect={() => setMenu('caption-translate')}>Auto-translate</MenuItem>}
            {caption?.translateTo && activeCaptionLabel
              ? <MenuItem icon={Check} onSelect={finishSelection}>{activeCaptionLabel}</MenuItem>
              : undefined}
            {persist ? <MenuItem onSelect={() => setMenu('caption-options')}>Options</MenuItem> : undefined}
          </>
        ),
      }
    }
    if ((menu === 'caption-translate' || menu === 'caption-second') && track) {
      return {
        label: translationTitle(menu),
        onBack: () => setMenu('captions'),
        desktopBackRow: true,
        body: (
          <CaptionLanguages panel={menu} track={track} caption={caption} languages={menu === 'caption-second' ? pairs : translationLanguages}
            choose={(next?: CaptionPick) => { onCaption(next); finishSelection() }} />
        ),
      }
    }
    if (menu === 'quality') {
      const pickQuality = (choice: 'auto' | number | 'sound') => {
        if (choice === 'sound') onSoundOnly?.()
        else onQuality(choice)
        finishSelection()
      }
      return {
        label: 'Quality',
        onBack: () => leaveSection('quality'),
        onKeyDown: onQualityKey,
        body: (
          <>
            <MenuItem
              icon={resolvedQuality.selected === 'auto' ? Check : undefined}
              detail={resolvedQuality.activeLabel}
              disabled={kept?.plays && !navigator.onLine}
              onSelect={() => pickQuality('auto')}
            >
              Auto
            </MenuItem>
            {kept
              ? (
                <MenuItem
                  icon={playsKept ? Check : undefined}
                  detail={kept.quality ?? SOUND_ONLY.detail}
                  onSelect={() => {
                    onKept?.()
                    finishSelection()
                  }}
                >
                  {KEPT.detail}
                </MenuItem>
              )
              : undefined}
            {!kept?.plays && heights.map(height => (
              <MenuItem
                key={height}
                icon={resolvedQuality.selected === height ? Check : undefined}
                onSelect={() => pickQuality(height)}
              >
                {formatQualityLabel(height, optionByHeight?.get(height))}
              </MenuItem>
            ))}
            {onSoundOnly
              ? (
                <MenuItem icon={resolvedQuality === SOUND_ONLY ? Check : undefined} onSelect={() => pickQuality('sound')}>
                  {SOUND_ONLY.detail}
                </MenuItem>
              )
              : undefined}
          </>
        ),
      }
    }
    if (settings.sleepTimerEnabled && menu === 'sleep') {
      return {
        label: 'Sleep timer',
        onBack: () => leaveSection('sleepTimer'),
        body: (
          <>
            <MenuItem icon={sleepTimer === undefined ? Check : undefined} onSelect={() => pickSleep(undefined)}>
              Off
            </MenuItem>
            {SLEEP_MINUTES.map(minutes => (
              <MenuItem
                key={minutes}
                icon={typeof sleepTimer === 'object' && sleepTimer.minutes === minutes ? Check : undefined}
                onSelect={() => pickSleep(minutes)}
              >
                {`${minutes} minutes`}
              </MenuItem>
            ))}
            {!isLive && duration > 0
              ? (
                <MenuItem icon={sleepTimer === 'end' ? Check : undefined} detail={sleepDuration(videoLeft)} onSelect={() => pickSleep('end')}>
                  End of video
                </MenuItem>
              )
              : undefined}
          </>
        ),
      }
    }
    if (menu === 'repeat' && !isLive && onRepeat) {
      return {
        label: 'Repeat',
        onBack: () => leaveSection('repeat'),
        desktopBackRow: true,
        body: renderRepeatPanelBody(() => setMenu(undefined)),
      }
    }
    if (menu === 'caption-options') {
      return {
        label: 'Options',
        onBack: () => setMenu('captions'),
        desktopBackRow: true,
        body: (
          <>
            {CAPTION_OPTIONS.map(option => (
              <MenuItem
                key={option.key}
                detail={option.choices.find(choice => choice.value === settings[option.key])?.label}
                onSelect={() => setMenu(option)}
              >
                {option.label}
              </MenuItem>
            ))}
            <MenuItem onSelect={() => {
              if (!persist) return
              updateSettings({
                ...Object.fromEntries(CAPTION_OPTIONS.map(({ key }) => [key, DEFAULT_SETTINGS[key]])),
                captionPosition: undefined,
              })
            }}>
              Reset
            </MenuItem>
          </>
        ),
      }
    }
    if (typeof menu === 'object') {
      return {
        label: menu.label,
        onBack: () => setMenu('caption-options'),
        desktopBackRow: true,
        body: menu.choices.map(choice => (
          <MenuItem
            key={choice.value}
            icon={settings[menu.key] === choice.value ? Check : undefined}
            onSelect={() => {
              if (persist) updateSettings({ [menu.key]: choice.value })
            }}
          >
            {menu.key === 'captionFont'
              ? (
                <span
                  data-caption-font={String(choice.value)}
                  style={{
                    fontFamily: CAPTION_FONT_STACKS[String(choice.value)],
                    ...(choice.value === 'Small Capitals' ? { fontVariant: 'small-caps' } : {}),
                  }}
                >
                  {choice.label}
                </span>
              )
              : choice.label}
          </MenuItem>
        )),
      }
    }
    return undefined
  }

  const trapSheetTabKey = (event: KeyboardEvent, sheetPanel: HTMLDivElement | null, targetDoc: Document) => {
    if (event.key !== 'Tab' || !sheetPanel) return false
    const focusable = Array.from(sheetPanel.querySelectorAll<HTMLElement>(
      'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), [tabindex]:not([tabindex="-1"])',
    )).filter(el => el.offsetParent !== null)
    if (focusable.length === 0) {
      event.preventDefault()
      sheetPanel.focus()
      return true
    }
    const currentIndex = focusable.indexOf(targetDoc.activeElement as HTMLElement)
    const nextIndex = event.shiftKey
      ? (currentIndex <= 0 ? focusable.length - 1 : currentIndex - 1)
      : (currentIndex === -1 || currentIndex >= focusable.length - 1 ? 0 : currentIndex + 1)
    event.preventDefault()
    focusable[nextIndex]?.focus()
    return true
  }

  const renderRepeatPopup = (popupAlign: 'start' | 'end') => {
    if (!onRepeat || isLive) return undefined
    if (mobileSheet) {
      const targetDoc = video.ownerDocument
      const portalRoot = getFullscreenElement(targetDoc) ?? targetDoc.body
      if (!portalRoot) return undefined
      return createPortal(
        <div ref={repeatPanelRef} css={mobileSheetOverlayStyle}>
          <div
            className='sheet-backdrop'
            data-player-repeat-sheet-backdrop='true'
            onPointerDown={(event: PointerEvent) => event.stopPropagation()}
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              closeRepeatMenu()
            }}
          />
          <div
            ref={repeatSheetPanelRef}
            className='sheet-panel'
            role='dialog'
            aria-label='Repeat'
            data-player-repeat-sheet='true'
            tabIndex={-1}
            onKeyDown={(event: KeyboardEvent) => {
              trapSheetTabKey(event, repeatSheetPanelRef.current, targetDoc)
            }}
            onPointerDown={(event: PointerEvent) => event.stopPropagation()}
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <div className='sheet-handle' aria-hidden='true' />
            <div className='sheet-header'>
              <span className='sheet-title'>Repeat</span>
            </div>
            {renderRepeatPanelBody(closeRepeatMenu)}
          </div>
        </div>,
        portalRoot,
      )
    }
    return (
      <Popup label='Repeat' role='dialog' align={popupAlign} panelRef={repeatPanelRef} class='settings-menu repeat-menu'>
        {renderRepeatPanelBody(closeRepeatMenu)}
      </Popup>
    )
  }

  const renderSettingsPopup = (popupAlign: 'start' | 'end') => {
    const panel = describeSettingsPanel()
    if (!panel) return undefined
    const morePanel = !directMenu && (isMenuPageId(menu) || menu === 'audio' || menu === 'audio-channel')
    const backLabel = directRoot ? `Close ${panel.label.toLowerCase()}` : morePanel ? 'Back' : 'Back to previous menu'
    const BackIcon = directRoot ? X : ChevronLeft
    const onMenuKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.key === ' ' && target.closest('button')) event.stopPropagation()
      panel.onKeyDown?.(event)
      if (event.defaultPrevented || panel.isSpeedPanel || (menu !== 'root' && !morePanel && !directMenu)) return
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        if (event.key === 'ArrowLeft') panel.onBack?.()
        else if (target.querySelector('.menu-chevron')) target.click()
        return
      }
      moveMenuFocus(event, MENU_ROWS)
    }

    // The dialog mounts in the page, even when the controls are in the dock or a PiP window.
    const editLayout = menu === 'root' && canEditLayout
      ? (
        <button
          type='button'
          className='layout-shortcut'
          aria-haspopup='dialog'
          onClick={() => openEditor('edit')}
        >
          <LayoutPanelTop size={18} aria-hidden='true' />
          Edit player layout
        </button>
      )
      : undefined

    if (mobileSheet) {
      const targetDoc = video.ownerDocument
      const portalRoot = getFullscreenElement(targetDoc) ?? targetDoc.body
      if (!portalRoot) return undefined
      const onSheetKeyDown = (event: KeyboardEvent) => {
        if (trapSheetTabKey(event, sheetPanelRef.current, targetDoc)) return
        onMenuKey(event)
      }
      return createPortal(
        <div ref={menuPanelRef} css={mobileSheetOverlayStyle}>
          <div
            className='sheet-backdrop'
            data-player-settings-sheet-backdrop='true'
            onPointerDown={(event: PointerEvent) => event.stopPropagation()}
            onClick={(event: MouseEvent) => {
              event.stopPropagation()
              closeMenu()
            }}
          />
          <div
            ref={sheetPanelRef}
            className='sheet-panel'
            role={menu === 'repeat' ? 'dialog' : 'menu'}
            aria-label={panel.label}
            data-player-settings-sheet='true'
            tabIndex={-1}
            onKeyDown={onSheetKeyDown}
            onPointerDown={(event: PointerEvent) => event.stopPropagation()}
            onClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <div className='sheet-handle' aria-hidden='true' />
            {(panel.onBack || editLayout)
              ? (
                <div className='sheet-header'>
                  {panel.onBack
                    ? (
                      <button
                        type='button'
                        className='sheet-back'
                        aria-label={backLabel}
                        title={backLabel}
                        onClick={panel.onBack}
                      >
                        <BackIcon size={22} strokeWidth={2} />
                      </button>
                    )
                    : undefined}
                  <span className='sheet-title'>{panel.onBack ? panel.label : 'Settings'}</span>
                  {editLayout}
                </div>
              )
              : undefined}
            {panel.isSpeedPanel ? <div className='sheet-speed-picker'>{panel.body}</div> : panel.body}
          </div>
        </div>,
        portalRoot,
      )
    }

    if ((panel.isSpeedPanel || directMenu || morePanel) && panel.onBack) {
      return (
        <Popup label={panel.label} align={popupAlign} class={panel.isSpeedPanel ? 'settings-menu speed-menu' : 'settings-menu'} onKeyDown={onMenuKey}>
          <div className='panel-header'>
            <button type='button' className={morePanel ? 'panel-back full-row' : 'panel-back'} aria-label={backLabel} title={backLabel} onClick={panel.onBack}>
              <BackIcon size={24} strokeWidth={2} />
              {morePanel && (activePage && settings.playerMenuLayout ? <span css={profileName} title={activePage.name}>{activePage.name}</span> : 'Back')}
            </button>
            {!morePanel && <span role='heading' aria-level={2}>{panel.label}</span>}
          </div>
          {panel.isSpeedPanel ? <div className='speed-picker'>{panel.body}</div> : panel.body}
        </Popup>
      )
    }

    return (
      <Popup label={panel.label} role={menu === 'repeat' ? 'dialog' : 'menu'} align={popupAlign} class='settings-menu' onKeyDown={onMenuKey}>
        {editLayout && <div className='settings-menu-header'>{editLayout}</div>}
        {panel.desktopBackRow && panel.onBack
          ? <MenuItem icon={ChevronLeft} onSelect={panel.onBack}>{panel.label}</MenuItem>
          : undefined}
        {panel.body}
      </Popup>
    )
  }

  const renderBarControl = (id: PlayerBarControlId, side: PlayerBarSide): ComponentChildren => {
    if (hiddenControls.has(id)) return undefined
    const solo = side === 'left'
    const popupAlign = side === 'left' ? 'start' : 'end'

    if (isSwitch(id)) {
      const { selected, change } = switches[id]
      if (!change) return undefined
      const Icon = CONTROL_ICONS[id]
      const label = MENU_LABELS[id]
      return (
        <button key={id} type='button' data-control-id={id}
          className={solo ? 'control group bar-switch' : 'control bar-switch'}
          aria-label={label} aria-pressed={selected} title={`${label} · ${selected ? 'On' : 'Off'}`}
          onClick={change}>
          <Icon size={22} strokeWidth={2} aria-hidden='true' />
        </button>
      )
    }

    switch (id) {
      case 'editLayout': {
        if (!persist) return undefined
        const Icon = CONTROL_ICONS.editLayout
        return (
          <button key={id} type='button' className={solo ? 'control group' : 'control'} data-control-id={id}
            aria-label='Edit player layout' title='Edit player layout' aria-haspopup='dialog'
            onClick={(event: MouseEvent) => openEditor('edit', event.currentTarget as HTMLButtonElement)}>
            <Icon size={21} strokeWidth={2} aria-hidden='true' />
          </button>
        )
      }
      case 'back10':
      case 'forward10':
      case 'back15':
      case 'forward15': {
        const seconds = id.endsWith('10') ? 10 : 15
        const forward = id.startsWith('forward')
        const Icon = forward ? RotateCw : RotateCcw
        const { label } = PLAYER_BAR_CONTROL_META[id]
        return (
          <button
            key={id}
            type='button'
            className={solo ? 'control group jump' : 'control jump'}
            data-control-id={id}
            aria-label={label}
            title={label}
            disabled={duration <= 0}
            onClick={() => {
              video.currentTime = base + clampPlayTime(video.currentTime - base + (forward ? seconds : -seconds))
            }}
          >
            <Icon size={26} strokeWidth={1.65} aria-hidden='true'>
              <text x={12} y={15} textAnchor='middle' fontSize={8} fontWeight={700} fill='currentColor' stroke='none'>{seconds}</text>
            </Icon>
          </button>
        )
      }
      case 'audioTrack':
      case 'audioChannel':
      case 'sleepTimer':
      case 'subtitles':
      case 'profile':
      case 'quality':
      case 'speed': {
        if (!pickerAvailable(id)) return undefined
        const open = directControl === id
        const label = PLAYER_BAR_CONTROL_META[id].label
        const detail = id === 'quality' ? resolvedQuality.detail : id === 'speed' ? `${rate}x`
          : id === 'audioTrack' ? activeAudioTrack?.label : id === 'audioChannel' ? activeLayout?.label
          : id === 'sleepTimer' ? sleepDetail(sleepTimer, videoLeft) : id === 'profile' ? profile?.name
          : activeCaptionLabel ?? 'Off'
        const Icon = CONTROL_ICONS[id]
        const show = () => {
          setRepeatMenuOpen(false)
          setPopup({ panel: BAR_PANELS[id], from: id })
        }
        return (
          <div key={id} className='menu-anchor' data-control-id={id} ref={open ? directAnchorRef : undefined}>
            <button
              ref={open ? directTriggerRef : undefined}
              type='button'
              className={`control${solo ? ' group' : ''} bar-${id}`}
              aria-label={label}
              aria-description={detail}
              title={detail ? `${label} · ${detail}` : label}
              aria-haspopup='menu'
              aria-expanded={open}
              disabled={id === 'quality' && !canPickQuality}
              onKeyDown={(event: KeyboardEvent) => {
                if (event.key === ' ') event.stopPropagation()
                if (event.key === 'ArrowDown') {
                  event.preventDefault()
                  show()
                }
              }}
              onClick={open ? closeMenu : show}
            >
              {id === 'quality'
                ? <QualityIcon data-quality-badge={qualityBadge} />
                : <Icon size={22} strokeWidth={2} aria-hidden='true' />}
            </button>
            {open ? renderSettingsPopup(popupAlign) : undefined}
          </div>
        )
      }
      case 'spacer':
      case 'divider':
        return <span key={id} className={`bar-${id}`} data-control-id={id} aria-hidden='true' />
      case 'title':
        return videoTitle
          ? <span key={id} className='group bar-title' data-control-id={id} title={videoTitle}>{videoTitle}</span>
          : undefined
      case 'play':
        return (
          <button
            key={id}
            type='button'
            className='control group play'
            data-control-id={id}
            aria-label={state.ended ? 'Replay' : state.paused ? 'Play' : 'Pause'}
            title={state.ended ? 'Replay' : state.paused ? 'Play (k)' : 'Pause (k)'}
            onClick={() => {
              onUserPress?.(state.paused)
              if (state.paused) void video.play().catch(() => {})
              else video.pause()
            }}
          >
            {state.ended
              ? <RotateCcw size={22} strokeWidth={2} />
              : state.paused ? <Play size={22} fill='currentColor' strokeWidth={0} /> : <Pause size={22} fill='currentColor' strokeWidth={0} />}
          </button>
        )
      case 'next': {
        const showPrevious = Boolean(onPrevious)
        if (!showPrevious && !onNext) return undefined
        return (
          <>
            {showPrevious
              ? (
                <button key='previous' type='button' className='control group prev previous' data-control-id='previous' aria-label='Previous' title='Previous (Shift+P)' onClick={onPrevious}>
                  <SkipBack size={22} fill='currentColor' strokeWidth={2} />
                </button>
              )
              : undefined}
            {onNext
              ? (
                <button key={id} type='button' className='control group next' data-control-id={id} aria-label='Next' title='Next (Shift+N)' onClick={onNext}>
                  <SkipForward size={22} fill='currentColor' strokeWidth={2} />
                </button>
              )
              : undefined}
          </>
        )
      }
      case 'volume':
        return <VolumeControl key={id} video={video} state={state} variant='bar' controlId={id} persist={persist} onWheelVolumeChange={onWheelVolumeChange} onVolumeChange={onVolumeChange} />
      case 'time':
        /* a live presentation timeline is the stream's own clock: the position reads like 3348:05:43 and the duration is 0 */
        return isLive
          ? (
            <button
              key={id}
              type='button'
              className='group live-badge'
              data-control-id={id}
              disabled={!behind}
              aria-label={behind ? 'Skip ahead to live broadcast' : undefined}
              title={behind ? 'Skip ahead to live broadcast' : 'Live'}
              onClick={() => {
                if (!live) return
                video.currentTime = live.end
                if (video.paused) void video.play().catch(() => {})
              }}
            >
              Live
            </button>
          )
          : (
            <span key={id} className='group time' data-control-id={id} translate='no'>
              <span className='current'>{formatClockSeconds(position)}</span><span className='separator'> / </span>{formatClockSeconds(clockLength(duration, clip ? undefined : lengthSeconds))}
            </span>
          )
      case 'chapter':
        return chapter && !isLive
          ? (
            <button key={id} type='button' className='group chapter' data-control-id={id} aria-label={chapter.title} title={chapter.title} onClick={onChapters}>
              <span className='chapter-title'>{chapter.title}</span>
              <ChevronRight size={20} strokeWidth={2} />
            </button>
          )
          : undefined
      case 'autoplay':
        return onAutoplay && !isLive
          ? (
            <button
              key={id}
              type='button'
              className={solo ? 'control group autoplay' : 'control autoplay'}
              data-control-id={id}
              role='switch'
              aria-label='Autoplay'
              aria-checked={autoplay === true}
              title={autoplay ? 'Autoplay is on' : 'Autoplay is off'}
              onClick={() => onAutoplay(!autoplay)}
            >
              <span className='autoplay-track'>
                <span className='autoplay-knob'>
                  {autoplay ? <Play size={9} fill='currentColor' strokeWidth={0} /> : <Pause size={9} fill='currentColor' strokeWidth={0} />}
                </span>
              </span>
            </button>
          )
          : undefined
      case 'repeat': {
        if (isLive || !onRepeat) return undefined
        const action = settings.repeatBarAction
        const menuOnly = action === 'menu'
        const primaryTitle = repeatButtonTitle(repeat, action)
        const hasChip = repeat.mode === 'custom'
        const durationLimit = duration > 0 && Number.isFinite(duration) ? duration : undefined
        return (
          <div
            key={id}
            ref={repeatAnchorRef}
            className={solo ? 'menu-anchor repeat-anchor group' : 'menu-anchor repeat-anchor'}
            data-control-id={id}
            data-repeat-mode={repeat.mode}
          >
            <button
              ref={menuOnly ? repeatTriggerRef : undefined}
              type='button'
              className={[
                'control',
                'repeat-toggle',
                repeat.mode !== 'off' ? 'active' : undefined,
                hasChip ? 'has-chip' : undefined,
              ].filter(Boolean).join(' ')}
              aria-label={menuOnly ? 'Repeat options' : 'Repeat'}
              title={primaryTitle}
              aria-pressed={menuOnly ? undefined : repeat.mode !== 'off'}
              aria-haspopup={menuOnly ? 'dialog' : undefined}
              aria-expanded={menuOnly ? repeatMenuOpen : undefined}
              onClick={() => {
                if (menuOnly) {
                  toggleRepeatMenu()
                  return
                }
                const next = nextRepeatOnPrimaryClick(repeat, action, state.currentTime, durationLimit)
                if (next === 'open-menu') {
                  toggleRepeatMenu()
                  return
                }
                setRepeatMenuOpen(false)
                onRepeat(next)
              }}
            >
              <Repeat size={20} strokeWidth={1.9} />
              {hasChip
                ? <span className='repeat-chip' data-repeat-chip='true'>{formatClipTime(repeat.startAt)}</span>
                : undefined}
            </button>
            {!menuOnly
              ? (
                <button
                  ref={repeatTriggerRef}
                  type='button'
                  className={repeatMenuOpen ? 'control repeat-customize open' : 'control repeat-customize'}
                  data-repeat-customize='true'
                  aria-label='Repeat options'
                  title='Repeat options'
                  aria-haspopup='dialog'
                  aria-expanded={repeatMenuOpen}
                  onClick={toggleRepeatMenu}
                >
                  <ChevronDown size={14} strokeWidth={2.2} />
                </button>
              )
              : undefined}
            {repeatMenuOpen ? renderRepeatPopup(popupAlign) : undefined}
          </div>
        )
      }
      case 'identifySong':
        return identifySong?.(side)
      case 'captions': {
        if (captionTracks.length === 0) return undefined
        const copy = captionControlCopy(caption !== undefined)
        return (
          <button
            key={id}
            type='button'
            className={solo ? 'control group' : 'control'}
            data-control-id={id}
            aria-label={copy.label}
            title={copy.title}
            aria-keyshortcuts={copy.shortcut}
            aria-pressed={caption !== undefined}
            onClick={onToggleCaption}
          >
            {caption ? <Captions size={24} strokeWidth={1.8} /> : <CaptionsOff size={24} strokeWidth={1.8} />}
          </button>
        )
      }
      case 'settings':
        if (!hasAnyRootMenuItem) return undefined
        return (
          <div key={id} className='menu-anchor' data-control-id={id} ref={menuRef}>
            <button
              ref={menuTriggerRef}
              type='button'
              className={solo ? 'control group' : 'control'}
              aria-label='Settings'
              title='Settings'
              aria-haspopup='menu'
              aria-expanded={menuOpen && !directMenu}
              onClick={() => {
                setRepeatMenuOpen(false)
                setPopup(directMenu || !menuOpen ? { panel: 'root' } : undefined)
              }}
            >
              <Settings size={24} strokeWidth={1.8} />
              {!showQualityButton && qualityBadge
                ? <span className='quality-badge' data-quality-badge={qualityBadge} aria-hidden='true'>{qualityBadge}</span>
                : undefined}
            </button>
            {directMenu ? undefined : renderSettingsPopup(popupAlign)}
          </div>
        )
      case 'miniplayer':
        if (!onMiniplayer || !allowTheater || docked || miniplayer || inDocumentPip || fullscreen) return undefined
        return (
          <button
            key={id}
            type='button'
            className={solo ? 'control group' : 'control'}
            data-control-id={id}
            aria-label='Miniplayer'
            title='In-page miniplayer (i)'
            aria-keyshortcuts='i'
            onClick={onMiniplayer}
          >
            <PictureInPicture size={24} strokeWidth={1.8} />
          </button>
        )
      case 'pip':
        return pipAvailable
          ? (
            <button
              key={id}
              type='button'
              className={solo ? 'control group pip' : 'control pip'}
              data-control-id={id}
              aria-label={pipActive ? 'Exit picture in picture' : 'Picture in picture'}
              aria-pressed={pipActive}
              title={pipActive ? 'Exit browser picture in picture' : 'Browser picture in picture'}
              onClick={togglePip}
            >
              <PictureInPicture2 size={24} strokeWidth={1.8} />
            </button>
          )
          : undefined
      case 'theater':
        if (!allowTheater || miniplayer || inDocumentPip) return undefined
        return (
          <button
            key={id}
            type='button'
            className={solo ? 'control group theater-toggle' : 'control theater-toggle'}
            data-control-id={id}
            aria-label='Theater mode'
            aria-pressed={theater !== 'default'}
            data-theater-mode={theater}
            title={theater === 'default' ? 'Theater mode (t)' : theater === 'theater' ? 'Fullscreen theater (t)' : 'Default view (t)'}
            onClick={onTheater}
          >
            {/* Three silhouettes track Default -> YouTube theater -> Fullscreen theater */}
            <svg width='24' height='24' viewBox='0 0 24 24' aria-hidden='true' fill='none' stroke='currentColor' strokeWidth='1.8'>
              {theater === 'fullscreen'
                ? (
                  <>
                    <rect x='2' y='3' width='20' height='18' rx='1.5' />
                    <rect x='5' y='6' width='14' height='12' rx='1' fill='currentColor' fillOpacity='0.28' />
                  </>
                )
                : theater === 'theater'
                  ? (
                    <>
                      <rect x='2' y='5' width='20' height='14' rx='1.5' />
                      <rect x='6' y='8.5' width='12' height='7' rx='1' />
                    </>
                  )
                  : <rect x='2' y='6' width='20' height='12' rx='1.5' />}
            </svg>
          </button>
        )
      case 'fullscreen':
        if (!allowFullscreen || miniplayer || inDocumentPip) return undefined
        return (
          <button
            key={id}
            type='button'
            className={solo ? 'control group' : 'control'}
            data-control-id={id}
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            title={fullscreen ? 'Exit full screen (f)' : 'Full screen (f)'}
            onClick={toggleFullscreen}
          >
            {fullscreen ? <Minimize size={24} strokeWidth={1.8} /> : <Maximize size={24} strokeWidth={1.8} />}
          </button>
        )
    }
  }

  // Saving a profile can move or remove the original trigger. Wait for the new controls to mount.
  const restoreControlFocus = (trigger = activeMenuTrigger.current) => {
    requestAnimationFrame(() => {
      const target = trigger?.isConnected ? trigger : menuTriggerRef.current ?? video
      if (target.isConnected) target.focus({ preventScroll: true })
    })
  }

  const closeEditor = () => {
    setLayoutEditor(undefined)
    restoreControlFocus(editorTrigger.current)
    editorTrigger.current = null
  }

  const leftItems = barLayout.left.map(id => renderBarControl(id, 'left')).filter((node): node is ComponentChildren => node !== undefined)
  const centerItems = (barLayout.center ?? []).map(id => renderBarControl(id, 'center')).filter((node): node is ComponentChildren => node !== undefined)
  // Fullscreen toasts are mounted on the frame, alongside the player surface.
  // Both need the height of the seek rail and any wrapped control rows.
  useLayoutEffect(() => {
    const controls = controlsRef.current
    const root = controls?.closest<HTMLElement>('[data-player-root]')
    if (!extendedBar || filmstrip || !controls || !root) return
    const sync = () => root.style.setProperty('--player-controls-clearance', `${controls.offsetHeight + 8}px`)
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(controls)
    return () => {
      observer.disconnect()
      root.style.removeProperty('--player-controls-clearance')
    }
  }, [extendedBar, filmstrip])
  const rawRightItems = barLayout.right.map(id => renderBarControl(id, 'right')).filter((node): node is ComponentChildren => node !== undefined)
  const rightWithBrand = watchHref
    ? (() => {
        const brandLink = <WatchOnFTube key='embed-brand' href={watchHref} />
        const fsIdx = rawRightItems.findIndex(item => typeof item === 'object' && item !== null && 'key' in item && item.key === 'fullscreen')
        if (fsIdx >= 0) {
          return [...rawRightItems.slice(0, fsIdx), brandLink, ...rawRightItems.slice(fsIdx)]
        }
        return [...rawRightItems, brandLink]
      })()
    : rawRightItems
  const broadcastingIndicator = liveActivity?.active
    ? (
      <span
        key='live-activity-broadcasting'
        className='live-activity-broadcasting'
        role='status'
        data-live-activity-broadcasting='true'
        data-live-activity-party={liveActivity.watchTogether ? 'true' : 'false'}
        data-live-activity-paused={liveActivity.paused ? 'true' : 'false'}
        aria-label={liveActivityBroadcastLabel(liveActivity)}
        title={liveActivityBroadcastLabel(liveActivity)}
      >
        <Radio size={19} strokeWidth={2} aria-hidden='true' />
      </span>
    )
    : undefined
  const rightItems = broadcastingIndicator
    ? (() => {
        const firstControlIdx = rightWithBrand.findIndex(item => !(typeof item === 'object' && item !== null && 'key' in item && item.key === 'spacer'))
        if (firstControlIdx >= 0) {
          return [...rightWithBrand.slice(0, firstControlIdx), broadcastingIndicator, ...rightWithBrand.slice(firstControlIdx)]
        }
        return [...rightWithBrand, broadcastingIndicator]
      })()
    : rightWithBrand
  const heatmapGeometry = useMemo(
    () => (!docked && !inDocumentPip && !isLive && settings.showMostReplayed && duration > 0 ? buildHeatmapGeometry(heatmap, duration) : undefined),
    [docked, inDocumentPip, isLive, settings.showMostReplayed, duration, heatmap],
  )
  const showHeatmap = Boolean(heatmapGeometry && !filmstrip && (scrubbing || (visible && desktopHover)))

  const previewLayout = hover && !filmstrip
    ? layoutSeekPreview({
      ratio: hover.ratio,
      railWidth: previewMetrics.railWidth,
      playerHeight: previewMetrics.playerHeight,
      frame,
      board,
      heatmapVisible: showHeatmap,
      previewWidth: previewMetrics.previewWidth,
    })
    : undefined

  useLayoutEffect(() => {
    if (!hover || filmstrip) return
    const nextRail = railRef.current?.clientWidth ?? 0
    const nextPlayer = video.clientHeight || controlsRef.current?.parentElement?.clientHeight || 0
    const nextPreview = previewRef.current?.offsetWidth ?? 0
    setPreviewMetrics(current => (
      current.railWidth === nextRail && current.playerHeight === nextPlayer && current.previewWidth === nextPreview
        ? current
        : { railWidth: nextRail, playerHeight: nextPlayer, previewWidth: nextPreview }
    ))
  }, [hover, filmstrip, frame?.width, frame?.height, hoverChapter?.title, hoverSegments, showHeatmap, visible, video, previewLayout?.frameWidth, previewLayout?.frameHeight])

  return (
    <div
      ref={controlsRef}
      css={style}
      data-miniplayer={miniplayer ? 'true' : undefined}
      data-pip-controls={inDocumentPip ? 'true' : undefined}
      className={[visible || scrubbing || menuOpen || repeatMenuOpen || filmstrip ? 'visible' : '', filmstrip ? 'filmstrip-active' : ''].filter(Boolean).join(' ') || undefined}
      style={{
        '--player-height': `${video.clientHeight}px`,
      }}
    >
      {layoutEditor && (
        <LateDialog title='Customize player' onClose={closeEditor}>
          <LayoutEditor
            settings={settings}
            menuDetails={{
              quality: resolvedQuality.detail, playbackSpeed: rateDetail(rate), subtitles: activeCaptionLabel ?? 'Off',
              audioTrack: activeAudioTrack?.label, audioChannel: activeLayout?.label, repeat: repeatSummaryLabel(repeat),
              sleepTimer: sleepDetail(sleepTimer, videoLeft),
            }}
            newProfile={layoutEditor === 'new'}
            onClose={closeEditor}
            onSave={(draft: PlayerProfileDraft) => {
              updateSettings(draft)
              closeEditor()
            }}
          />
        </LateDialog>
      )}
      {filmstrip && filmWindow
        ? (
          <div className='filmstrip-header'>
            <div className='filmstrip-time'>
              <span>{barClock(position)}</span>
              {chapter ? <span className='filmstrip-chapter'>{chapter.title}</span> : undefined}
            </div>
            <button
              ref={closeBtnRef}
              type='button'
              className='filmstrip-close'
              aria-label='Close fine scrubbing'
              title='Close fine scrubbing'
              onClick={cancelFilmstrip}
            >
              <X size={20} strokeWidth={2} aria-hidden='true' />
            </button>
          </div>
        )
        : undefined}
      <div
        ref={scrubberRef}
        className={['scrubber', scrubbing ? 'scrubbing' : '', isLive ? 'live' : '', showHeatmap ? 'heatmap-visible' : ''].filter(Boolean).join(' ')}
        role='slider'
        aria-label='Seek'
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(position)}
        aria-valuetext={isLive && !behind && preview === undefined ? 'Live' : barClock(position)}
        tabIndex={0}
        onPointerEnter={onScrubberPointerEnter}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={clearHoverState}
      >
        {heatmapGeometry
          ? (
            <div
              className={showHeatmap ? 'heatmap visible' : 'heatmap'}
              data-most-replayed='true'
              data-heatmap-visible={showHeatmap ? 'true' : 'false'}
              aria-hidden='true'
            >
              <svg viewBox={`0 0 ${HEATMAP_VIEWBOX_WIDTH} ${HEATMAP_VIEWBOX_HEIGHT}`} preserveAspectRatio='none'>
                <path className='heatmap-area' d={heatmapGeometry.areaPath} />
                <path className='heatmap-stroke' d={heatmapGeometry.strokePath} />
              </svg>
            </div>
          )
          : undefined}
        <div className='rail' ref={railRef}>
          {parts.map((part, index) => (
            <div
              key={index}
              className={index === hoverPart ? 'part hovered' : 'part'}
              style={{ left: offset(part.start), width: barWidth(parts, duration, part) }}
            >
              <div className='buffered' style={{ width: pinnedFull ? '100%' : barFill(part, bar.buffered) }} />
              <div className='played' style={{ width: pinnedFull ? '100%' : barFill(part, position) }} />
            </div>
          ))}
          {!isLive && duration > 0
            ? segments.filter(part => part.start < duration).map((part, index) => (
              <div
                key={index}
                className='sponsor'
                data-segment-category={part.category ?? 'sponsor'}
                style={{
                  left: offset(part.start),
                  width: `calc(${offset(Math.min(part.end, duration))} - ${offset(part.start)})`,
                  backgroundColor: segmentColor(settings, part.category ?? 'sponsor'),
                }}
              />
            ))
            : undefined}
          {clipSpan && effectiveClip
            ? (
              <div
                className='clip-window'
                data-clip-window='true'
                aria-hidden='true'
                style={{ left: offset(effectiveClip.start), width: `calc(${offset(effectiveClip.end)} - ${offset(effectiveClip.start)})` }}
              />
            )
            : undefined}
          {!isLive && duration > 0 && settings.showRepeatStartMarker && repeat.mode === 'custom'
            ? (
              <div
                className='repeat-start-marker'
                data-repeat-start-marker='true'
                aria-hidden='true'
                style={{ left: offset(repeat.startAt) }}
              />
            )
            : undefined}
          <SeekKnob handle={settings.seekHandle} style={{ left: pinnedFull ? '100%' : offset(position) }} />
        </div>
        {hover && !filmstrip && previewLayout
          ? (
            <div
              ref={previewRef}
              className='preview'
              style={previewLayout.clampedLeft !== undefined
                ? { left: '0px', transform: `translateX(calc(${previewLayout.clampedLeft}px - 50%))` }
                : { left: `${hover.ratio * 100}%`, transform: undefined }}
            >
              {frame && previewLayout.frameWidth && previewLayout.frameHeight
                ? (
                  <div
                    className='preview-frame'
                    style={{
                      width: `${previewLayout.frameWidth}px`,
                      height: `${previewLayout.frameHeight}px`,
                      backgroundImage: `url("${frame.url}")`,
                      backgroundSize: previewLayout.sheetWidth ? `${previewLayout.sheetWidth}px auto` : undefined,
                      backgroundPosition: `-${previewLayout.bgX ?? frame.x}px -${previewLayout.bgY ?? frame.y}px`,
                    }}
                  />
                )
                : undefined}
              <div className='preview-time'>
                <span>{barClock(hover.time)}</span>
                {hoverSegments && <span className='preview-segment'>{hoverSegments}</span>}
                {hoverChapter ? <span className='preview-chapter'>{hoverChapter.title}</span> : undefined}
              </div>
            </div>
          )
          : undefined}
      </div>
      {filmstrip && filmWindow
        ? (
          <div
            ref={stripRef}
            className={stripDragging ? 'filmstrip-track dragging' : 'filmstrip-track'}
            data-filmstrip='true'
            role='region'
            aria-label='Fine scrubbing filmstrip'
            onPointerDown={onStripPointerDown}
            onPointerMove={onStripPointerMove}
            onPointerUp={onStripPointerUp}
            onPointerCancel={cancelFilmstrip}
          >
            {filmWindow.tiles.map(tile => (
              <button
                key={tile.index}
                type='button'
                className='filmstrip-tile'
                data-tile-time={String(tile.time)}
                aria-label={`Seek to ${barClock(tile.time)}`}
                title={`Seek to ${barClock(tile.time)}`}
                style={{
                  left: `${tile.leftPx}px`,
                  width: `${filmWindow.tileWidth}px`,
                  height: `${filmWindow.tileHeight}px`,
                  backgroundImage: `url("${tile.url}")`,
                  backgroundSize: `${filmWindow.sheetWidth}px auto`,
                  backgroundPosition: `-${tile.bgX}px -${tile.bgY}px`,
                }}
                onClick={(event: MouseEvent) => {
                  // Pointer clicks are handled in onStripPointerUp so strip drags stay reliable under setPointerCapture
                  if (event.detail !== 0) return
                  video.currentTime = base + clampPlayTime(tile.time)
                  cancelFilmstrip()
                }}
              />
            ))}
            <div className='filmstrip-playhead' aria-hidden='true' />
          </div>
        )
        : (
          <div
            className={extendedBar ? 'bar extended' : 'bar'}
            onClick={(event: MouseEvent) => event.stopPropagation()}
            onDblClick={(event: MouseEvent) => event.stopPropagation()}
          >
            <div className='left'>
              {leftItems}
            </div>
            {centerItems.length > 0 ? <div className='group center'>{centerItems}</div> : <span className='spacer' />}
            {rightItems.length > 0
              ? (
                <div className='group right'>
                  {rightItems}
                </div>
              )
              : undefined}
          </div>
        )}
    </div>
  )
}

export default PlayerControls

export { isSpaceTarget, isTypingTarget } from './surface-interaction'
