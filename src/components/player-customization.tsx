import type { ComponentChildren, TargetedEvent, TargetedKeyboardEvent } from 'preact'
import type {
  PlayerBarControlId,
  PlayerBarSide,
  PlayerSettingsMenuItemId,
} from '../player/control-layout'
import type { PlayerProfileDraft } from '../player/control-profiles'
import type { Settings } from '../settings'

import { css } from '@emotion/react'
import {
  AlignCenter,
  ArrowDown,
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpToLine,
  ChevronDown,
  EyeOff,
  GripVertical,
  LayoutPanelTop,
  MoreVertical,
  Plus,
  SlidersHorizontal,
} from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'

import {
  isBarControlVisible,
  movePlayerMenuItem,
  moveVisibleBarControlByStep,
  moveVisibleBarControlToSide,
  PLAYER_BAR_CONTROL_META,
  PLAYER_SETTINGS_MENU_ITEMS,
  toggleBarControlVisibility,
  toggleSettingsMenuItem,
} from '../player/control-layout'
import { playerCustomization, playerProfileDraft, switchPlayerProfile } from '../player/control-profiles'
import { menuItemOrder, menuPages, moveMenuSettingByIndex, playerMenuLayout, visiblePlayerMenu, type MenuPageId } from '../player/menu-layout'
import { FRAME_GEN_TARGET_FPS, frameGenSupported } from '../player/frame-gen'
import { rateDetail } from '../player/rates'
import { REPEAT_BAR_ACTION_OPTIONS } from '../player/repeat'
import { CATEGORY_IDS, segmentAction, segmentColor } from '../player/segment-options'
import { DEFAULT_SPONSOR_COLOR, getSettings, resetPlayerCustomization } from '../settings'
import { isHexEditableDraft, normalizeHexColor } from '../theme/palette'
import { dismissUndoableToast, showUndoableToast } from '../undo'
import { CONTROL_ICONS, MENU_ICONS, MENU_LABELS } from './player-control-icons'
import { PlayerLayoutEditor } from './player-layout-editor'
import { SegmentSettings } from './segment-settings'
import { Menu, MenuItem, MenuSeparator } from './ui/menu'

const SIDE_LABELS = { left: 'Left side', center: 'Center', right: 'Right side' }
const SIDES: PlayerBarSide[] = ['left', 'center', 'right']
const SIDE_ICONS = { left: ArrowLeft, center: AlignCenter, right: ArrowRight }

const style = css`
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 2.2rem;
  padding-top: 1.6rem;

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .section-heading {
    margin: 0 0 0.8rem;
    font-size: 1.5rem;
    font-weight: 600;
    line-height: 2.2rem;
    color: var(--text-primary);
  }

  .section-hint {
    margin: -0.4rem 0 1.2rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .preview-section {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .preview-header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .preview-header h2 {
    margin: 0 auto 0 0;
  }

  .preview-header select, .edit-layout {
    min-height: 3.8rem;
    min-width: 0;
    padding: 0 1.4rem;
    border: 1px solid var(--border);
    border-radius: 2rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font: inherit;
    font-size: 1.4rem;
    font-weight: 500;
    cursor: pointer;
  }

  .preview-header select {
    max-width: min(24rem, 100%);
    text-overflow: ellipsis;
  }

  .edit-layout {
    display: inline-flex;
    align-items: center;
    gap: 0.8rem;
    border-color: transparent;
    background: var(--text-primary);
    color: var(--text-inverse);
  }

  .edit-layout:hover { opacity: 0.86; }
  .preview-header :focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .player-preview {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1.2rem;
    border-radius: 0.9rem;
    background: #141414;
    border: 1px solid var(--border);
    color: #ffffff;
  }

  .preview-rail-wrap {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding-top: 0.4rem;
  }

  .preview-heatmap {
    height: 2rem;
    width: 100%;
    overflow: hidden;
  }

  .preview-heatmap svg {
    display: block;
    width: 100%;
    height: 100%;
  }

  .preview-rail {
    position: relative;
    height: 0.4rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.26);
  }

  .preview-rail-fill {
    position: absolute;
    inset: 0 auto 0 0;
    width: 38%;
    border-radius: 999px;
    background: var(--brand-red);
  }

  .preview-rail-sponsor {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 34%;
    width: 14%;
  }

  .preview-rail-repeat {
    position: absolute;
    top: 50%;
    left: 22%;
    width: 0.25rem;
    height: 0.9rem;
    transform: translate(-50%, -50%);
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45);
    z-index: 2;
  }

  .preview-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem 1rem;
    min-height: 3.2rem;
    flex-wrap: wrap;
  }

  .preview-left,
  .preview-center,
  .preview-right {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    flex-wrap: wrap;
    min-width: 0;
  }

  .preview-bar.has-center {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto) minmax(0, 1fr);
  }

  .preview-center {
    justify-content: center;
    max-width: 22rem;
  }

  .preview-right { justify-content: flex-end; }

  .preview-pill[data-preview-control='divider'] {
    min-width: 1px;
    padding: 0;
    height: 1.8rem;
    background: rgba(255,255,255,0.4);
  }

  .preview-pill[data-preview-control='spacer'] {
    flex: 1 0 1.6rem;
    background: none;
  }

  .preview-spacer {
    flex: 1 1 auto;
  }

  .preview-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.4rem;
    min-width: 2.8rem;
    height: 2.8rem;
    padding: 0 0.7rem;
    border-radius: 0.6rem;
    background: rgba(255, 255, 255, 0.08);
    border: 0;
    color: #ffffff;
    font-family: inherit;
    font-size: 1.2rem;
    white-space: nowrap;
  }

  .preview-gear-btn {
    cursor: pointer;
  }

  .preview-gear-btn:hover,
  .preview-gear-btn[aria-expanded='true'] {
    background: rgba(255, 255, 255, 0.2);
  }

  .preview-gear-btn:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .preview-settings {
    position: relative;
    display: inline-flex;
  }

  .preview-gear-popover {
    position: absolute;
    top: calc(100% + 0.6rem);
    z-index: 6;
    min-width: 19rem;
    max-width: min(26rem, 78vw);
    max-height: min(38rem, 45dvh);
    overflow-y: auto;
    padding: 0.6rem;
    border-radius: 0.8rem;
    background: rgba(24, 24, 24, 0.96);
    border: 1px solid rgba(255, 255, 255, 0.14);
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
    color: #ffffff;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }

  .preview-gear-popover[data-align='right'] {
    right: 0;
  }

  .preview-gear-popover[data-align='center'] {
    left: 50%;
    transform: translateX(-50%);
  }

  .preview-profile {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .preview-gear-popover[data-align='left'] {
    left: 0;
  }

  .preview-gear-item,
  .preview-gear-empty {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    padding: 0.5rem 0.7rem;
    border-radius: 0.5rem;
    font-size: 1.25rem;
    line-height: 1.7rem;
  }

  .preview-gear-item svg {
    flex: none;
    color: rgba(255, 255, 255, 0.78);
  }

  button.preview-gear-item {
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  button.preview-gear-item:is(:hover, :focus-visible) {
    background: rgba(255, 255, 255, 0.12);
  }

  .preview-gear-empty {
    color: rgba(255, 255, 255, 0.68);
  }

  .preview-switch {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    width: 2.6rem;
    height: 1.4rem;
    padding: 0.2rem;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.28);
  }

  .preview-switch-dot {
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    background: #ffffff;
  }

  .seek-option {
    display: inline-flex;
    align-items: center;
    gap: 0.9rem;
    width: fit-content;
    min-height: 3.4rem;
    font-size: 1.35rem;
    color: var(--text-primary);
    cursor: pointer;
  }

  .seek-section {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .seek-color-row {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .seek-color-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 1rem 1.6rem;
  }

  .seek-color-info {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }

  .seek-color-label {
    font-size: 1.4rem;
    font-weight: 500;
    color: var(--text-primary);
  }

  .seek-color-controls {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .color-swatch {
    width: 2.8rem;
    height: 2.8rem;
    border-radius: 0.6rem;
    border: 1px solid var(--border-strong);
    flex: none;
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

  .hex-input {
    width: 11rem;
    max-width: 100%;
    height: 3.6rem;
    padding: 0 1rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-input);
    color: var(--text-primary);
    font-family: var(--font-mono, monospace);
    font-size: 1.35rem;
  }

  .hex-input[aria-invalid='true'] {
    border-color: var(--danger);
  }

  .color-picker:focus-visible,
  .hex-input:focus-visible,
  .reset-color-btn:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .reset-color-btn {
    height: 3.6rem;
    padding: 0 1.2rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .reset-color-btn:hover:not(:disabled) {
    background: var(--bg-chip-hover);
  }

  .reset-color-btn:disabled {
    cursor: default;
    opacity: 0.5;
  }

  .error-text {
    margin: 0;
    font-size: 1.25rem;
    color: var(--danger);
  }

  .repeat-section {
    display: flex;
    flex-direction: column;
    gap: 1rem;
  }

  .repeat-row {
    display: flex;
    flex-direction: column;
    gap: 0.8rem;
  }

  .repeat-choices {
    display: flex;
    flex-wrap: wrap;
    gap: 0.8rem;
  }

  .repeat-choice {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 3.4rem;
    padding: 0 1.4rem;
    border: none;
    border-radius: 0.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .repeat-choice:hover {
    background: var(--bg-chip-hover);
  }

  .repeat-choice.active {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .repeat-choice:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .checkbox {
    width: 1.6rem;
    height: 1.6rem;
    margin: 0;
    accent-color: var(--accent, var(--text-primary));
    flex: none;
    cursor: pointer;
  }

  .toolbar-columns {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2.2rem;
  }

  @container (min-width: 740px) {
    .toolbar-columns.has-center { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }

  .side-column {
    min-width: 0;
    border-radius: 0.8rem;
    transition: background-color 0.12s ease;
  }

  .side-column.drop-active,
  .gear-list.drop-active {
    background: color-mix(in srgb, var(--accent) 8%, transparent);
    outline: 1px dashed var(--accent);
    outline-offset: 0.3rem;
  }

  .side-title {
    margin: 0 0 0.6rem;
    font-size: 1.3rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .control-list {
    display: flex;
    flex-direction: column;
    border-bottom: 1px solid var(--border-subtle);
  }

  .empty-side {
    min-height: 4.2rem;
    display: flex;
    align-items: center;
    border-top: 1px solid var(--border-subtle);
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .control-row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 4.2rem;
    padding: 0.4rem 0;
    border-top: 1px solid var(--border-subtle);
    background: transparent;
  }

  .control-row[data-dragging='true'] {
    background: var(--bg-subtle);
  }

  .control-row[data-dragging='true'] .row-main,
  .control-row[data-dragging='true'] .gear-item {
    opacity: 0.6;
  }

  .control-row[data-drop-edge]::after {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    height: 2px;
    background: var(--accent);
    pointer-events: none;
    z-index: 2;
  }

  .control-row[data-drop-edge='before']::after {
    top: -1px;
  }

  .control-row[data-drop-edge='after']::after {
    bottom: -1px;
  }

  .drag-handle,
  .inline-move-btn,
  .action-trigger {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex: none;
    width: 3rem;
    height: 3.2rem;
    padding: 0;
    border: 0;
    border-radius: 0.6rem;
    background: transparent;
    color: var(--text-secondary);
    cursor: pointer;
  }

  .drag-handle {
    order: 0;
    cursor: grab;
    touch-action: none;
    user-select: none;
  }

  .control-row[data-dragging='true'] .drag-handle {
    cursor: grabbing;
  }

  .drag-handle:hover,
  .inline-move-btn:not(:disabled):hover,
  .action-trigger:hover,
  .row-menu-wrap[data-open='true'] .action-trigger {
    background: var(--bg-chip);
    color: var(--text-primary);
  }

  .drag-handle:focus-visible,
  .inline-move-btn:focus-visible,
  .action-trigger:focus-visible,
  .add-controls > summary:focus-visible,
  .restore-pill:focus-visible,
  .gear-section > summary:focus-visible,
  .reset-player:focus-visible {
    outline: 2px solid var(--accent-focus);
    outline-offset: 2px;
  }

  .inline-move-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .reorder-buttons {
    display: none;
    align-items: center;
    gap: 0.2rem;
    flex: none;
    order: 1;
  }

  &[data-keyboard-mode='true'] .control-row:focus-within .reorder-buttons,
  &[data-keyboard-mode='true'] .control-row[data-retain-focus='true'] .reorder-buttons {
    display: flex;
  }

  .row-main {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    flex: 1 1 auto;
    min-width: 0;
    order: 0;
    font-size: 1.4rem;
    color: var(--text-primary);
  }

  .row-icon {
    flex: none;
    color: var(--text-secondary);
  }

  .row-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .row-menu-wrap {
    flex: none;
    order: 2;
  }

  .add-controls {
    margin-top: 1.2rem;
  }

  .add-controls > summary {
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    min-height: 3.6rem;
    padding: 0 1.1rem;
    border: 1px solid var(--border-strong);
    border-radius: 0.8rem;
    font-size: 1.3rem;
    font-weight: 500;
    color: var(--text-primary);
    list-style: none;
    cursor: pointer;
  }

  .add-controls > summary::-webkit-details-marker {
    display: none;
  }

  .add-controls > summary:hover {
    background: var(--bg-chip);
  }

  .restore-list {
    display: flex;
    flex-wrap: wrap;
    gap: 0.7rem;
    padding-top: 1rem;
  }

  .restore-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    min-height: 3.4rem;
    padding: 0 1rem;
    border: 1px solid var(--border);
    border-radius: 0.7rem;
    background: var(--bg-subtle);
    color: var(--text-primary);
    font-family: inherit;
    font-size: 1.3rem;
    cursor: pointer;
  }

  .restore-pill:hover {
    background: var(--bg-chip);
  }

  .gear-section {
    border-top: 1px solid var(--border-subtle);
    border-bottom: 1px solid var(--border-subtle);
  }

  .gear-section > summary {
    display: flex;
    align-items: center;
    gap: 0.8rem;
    min-height: 4.8rem;
    padding: 0.4rem 0;
    font-size: 1.45rem;
    font-weight: 600;
    color: var(--text-primary);
    list-style: none;
    cursor: pointer;
  }

  .gear-section > summary::-webkit-details-marker {
    display: none;
  }

  .gear-count {
    margin-left: auto;
    font-size: 1.3rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  .disclosure-chevron {
    flex: none;
    color: var(--text-secondary);
    transition: transform 0.15s ease;
  }

  details[open] > summary .disclosure-chevron {
    transform: rotate(180deg);
  }

  .gear-list {
    padding-bottom: 0.8rem;
    border-bottom: 0;
  }

  .gear-item {
    display: flex;
    align-items: center;
    gap: 0.9rem;
    min-height: 4rem;
    min-width: 0;
    border-top: 1px solid var(--border-subtle);
    font-size: 1.35rem;
    color: var(--text-primary);
    cursor: pointer;
  }

  .gear-item small {
    margin-left: auto;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 38%;
  }

  .gear-item svg {
    flex: none;
    color: var(--text-secondary);
  }

  .control-row .gear-item {
    flex: 1 1 auto;
    order: 0;
    border-top: 0;
  }

  .gear-pinned {
    padding-left: 3.6rem;
  }

  .menu-list {
    display: flex;
    flex-direction: column;
  }

  .menu-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1.2rem;
    padding: 0.6rem 0;
    border-bottom: 1px solid var(--border-subtle);
  }

  .menu-row-main {
    display: flex;
    align-items: center;
    gap: 1rem;
    min-width: 0;
    font-size: 1.4rem;
    color: var(--text-primary);
  }

  .actions-row {
    display: flex;
    align-items: center;
    justify-content: flex-start;
  }

  .reset-player {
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

  .reset-player:hover {
    color: var(--text-primary);
    text-decoration: underline;
  }

  @container (max-width: 520px) {
    .preview-bar.has-center { display: flex; }
    .preview-center { flex-basis: 100%; max-width: none; }
    .preview-bar.has-center .preview-right { margin-left: auto; }
    .preview-header select { max-width: 100%; }
    .toolbar-columns {
      grid-template-columns: minmax(0, 1fr);
      gap: 1.6rem;
    }
  }

  @media (pointer: coarse) {
    .drag-handle,
    .inline-move-btn,
    .action-trigger {
      width: 4.4rem;
      height: 4.4rem;
    }

    .seek-option,
    .repeat-choice,
    .gear-item,
    .add-controls > summary,
    .restore-pill,
    .reset-player,
    .reset-color-btn,
    .preview-gear-btn {
      min-height: 4.4rem;
    }

    .color-picker,
    .hex-input {
      height: 4.4rem;
      font-size: 1.6rem;
    }

    .color-picker {
      width: 4.4rem;
    }

    .preview-gear-btn {
      min-width: 4.4rem;
    }

    .gear-pinned {
      padding-left: 5rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .repeat-choice {
      transition: none;
    }
  }
`

type DragList = 'bar' | 'menu'

const DRAG_ATTRS: Record<DragList, { group: string, row: string }> = {
  bar: { group: 'data-bar-side', row: 'data-bar-control-row' },
  menu: { group: 'data-menu-order', row: 'data-menu-item-row' },
}

type DropTarget = {
  list: DragList
  group: string
  index: number
  overId?: string
  edge?: 'before' | 'after'
}

type PendingFocus =
  | { kind: 'inline', row: string, dir: 'up' | 'down' }
  | { kind: 'trigger', row: string }
  | { kind: 'add-controls' }

const barRow = (id: PlayerBarControlId) => `[data-bar-control-row="${id}"]`
const menuRow = (id: PlayerSettingsMenuItemId) => `[data-menu-item-row="${id}"]`

type Props = {
  settings: Settings
  focusMenu?: boolean
  onUpdate: (patch: Partial<Settings>) => void
}

const resolveDropTarget = (
  container: HTMLElement,
  list: DragList,
  clientX: number,
  clientY: number,
): DropTarget | null => {
  const attrs = DRAG_ATTRS[list]
  const sides = [...container.querySelectorAll<HTMLElement>(`[${attrs.group}]`)]
  if (sides.length === 0) return null

  let chosenSideEl = sides.find((el) => {
    const r = el.getBoundingClientRect()
    return clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom
  })

  if (!chosenSideEl) {
    let bestDist = Infinity
    for (const el of sides) {
      const r = el.getBoundingClientRect()
      const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0
      const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0
      const dist = Math.hypot(dx, dy)
      if (dist < bestDist) {
        bestDist = dist
        chosenSideEl = el
      }
    }
  }

  if (!chosenSideEl) return null
  const group = chosenSideEl.getAttribute(attrs.group) ?? ''
  const rows = [...chosenSideEl.querySelectorAll<HTMLElement>(`[${attrs.row}]`)]
  if (rows.length === 0) {
    return { list, group, index: 0 }
  }

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!
    const r = row.getBoundingClientRect()
    const rowId = row.getAttribute(attrs.row) ?? ''
    const midpoint = r.top + r.height / 2
    if (clientY <= midpoint) {
      return { list, group, index: i, overId: rowId, edge: 'before' }
    }
    if (clientY <= r.bottom) {
      return { list, group, index: i + 1, overId: rowId, edge: 'after' }
    }
  }

  return { list, group, index: rows.length }
}

/**
 * Settings panel tab for previewing and arranging player bar controls, seek-bar markers,
 * fullscreen actions, and gear menu items.
 */
export const PlayerCustomization = ({ settings, onUpdate, focusMenu }: Props) => {
  const layout = settings.playerBarLayout
  const markers = settings.skipSponsors
    ? CATEGORY_IDS.filter(id => segmentAction(settings.sponsorRules, id) !== 'ignore')
    : []
  const menuOrder = settings.playerMenuOrder
  const hiddenMenu = new Set<PlayerSettingsMenuItemId>(settings.playerMenuHidden)

  const containerRef = useRef<HTMLElement>(null)
  const previewGearRef = useRef<HTMLDivElement>(null)
  const previewGearBtnRef = useRef<HTMLButtonElement>(null)
  const pendingFocusRef = useRef<PendingFocus | null>(null)
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const menuOrderRef = useRef(menuOrder)
  menuOrderRef.current = menuOrder
  const cleanupDragRef = useRef<(() => void) | null>(null)

  const [dragging, setDragging] = useState<{ list: DragList, id: string } | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const [previewGearOpen, setPreviewGearOpen] = useState(false)
  const [previewPage, setPreviewPage] = useState<MenuPageId>()
  const [editing, setEditing] = useState(false)
  const [announcement, setAnnouncement] = useState('')
  const [hexDraft, setHexDraft] = useState(() => settings.sponsorColor.toUpperCase())
  const [invalidHex, setInvalidHex] = useState(false)
  const hexDirtyRef = useRef(false)
  const lastUndo = useRef<{ id: number, expected: string } | undefined>(undefined)

  // Undo can replace a complete setup. Retire it as soon as a different
  // profile is active or a later edit has superseded the saved snapshot.
  const offerUndo = (message: string, label: string, previous: Partial<PlayerProfileDraft>) => {
    if (lastUndo.current) dismissUndoableToast(lastUndo.current.id)
    const expected = JSON.stringify(playerProfileDraft(getSettings()))
    const id = showUndoableToast(message, {
      label,
      undo: () => {
        if (JSON.stringify(playerProfileDraft(getSettings())) !== expected) throw new Error('Player setup changed')
        onUpdate(previous)
      },
    })
    lastUndo.current = { id, expected }
  }

  useLayoutEffect(() => {
    const pending = lastUndo.current
    if (pending && pending.expected !== JSON.stringify(playerProfileDraft(settings))) {
      dismissUndoableToast(pending.id)
      lastUndo.current = undefined
    }
  }, [settings])

  useLayoutEffect(() => {
    setHexDraft(settings.sponsorColor.toUpperCase())
    setInvalidHex(false)
    hexDirtyRef.current = false
  }, [settings.sponsorColor])

  const leftVisible = layout.left.filter(id => isBarControlVisible(layout, id))
  const centerVisible = (layout.center ?? []).filter(id => isBarControlVisible(layout, id))
  const rightVisible = layout.right.filter(id => isBarControlVisible(layout, id))
  const visibleBySide: Record<PlayerBarSide, PlayerBarControlId[]> = {
    left: leftVisible,
    center: centerVisible,
    right: rightVisible,
  }
  const hiddenControls = layout.hidden

  const gearLayout = playerMenuLayout(settings)
  const gearPages = menuPages(gearLayout)
  const gearRows = visiblePlayerMenu(gearLayout, id => !hiddenMenu.has(id))
  const preview = menuPages(gearRows).find(page => page.id === previewPage)
  const activeProfile = settings.playerProfiles.items.length > 1
    ? settings.playerProfiles.items.find(item => item.id === settings.playerProfiles.activeId)
    : undefined
  const totalGearCount = PLAYER_SETTINGS_MENU_ITEMS.length + 1
  const gearShownCount = menuOrder.length - hiddenMenu.size + (settings.showPlayerCustomizeShortcut ? 1 : 0)

  const settingsVisible = isBarControlVisible(layout, 'settings')

  useEffect(() => {
    if (!settingsVisible && previewGearOpen) setPreviewGearOpen(false)
    if (!previewGearOpen || !preview) setPreviewPage(undefined)
  }, [settingsVisible, previewGearOpen, preview?.id])

  useLayoutEffect(() => {
    if (!previewGearOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (previewGearRef.current?.contains(event.target as Node | null)) return
      setPreviewGearOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const inside = Boolean(document.activeElement && previewGearRef.current?.contains(document.activeElement))
      event.stopPropagation()
      setPreviewGearOpen(false)
      if (inside) previewGearBtnRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [previewGearOpen])

  useEffect(() => () => {
    cleanupDragRef.current?.()
  }, [])

  useLayoutEffect(() => {
    const pending = pendingFocusRef.current
    if (!pending) return
    pendingFocusRef.current = null
    const container = containerRef.current
    if (!container) return
    if (pending.kind === 'add-controls') {
      container.querySelector<HTMLElement>('[data-add-controls] > summary')?.focus()
      return
    }
    const row = container.querySelector<HTMLElement>(pending.row)
    if (!row) return
    const trigger = row.querySelector<HTMLButtonElement>('.action-trigger')
    if (pending.kind === 'trigger') {
      trigger?.focus()
      return
    }
    const primary = row.querySelector<HTMLButtonElement>(`[data-inline-move="${pending.dir}"]`)
    if (primary && !primary.disabled) {
      primary.focus()
    } else {
      const oppositeDir = pending.dir === 'up' ? 'down' : 'up'
      const fallbackBtn = row.querySelector<HTMLButtonElement>(`[data-inline-move="${oppositeDir}"]`)
      if (fallbackBtn && !fallbackBtn.disabled) {
        fallbackBtn.focus()
      } else {
        trigger?.focus()
      }
    }
    row.removeAttribute('data-retain-focus')
  }, [layout, menuOrder])

  const startPointerDrag = (event: PointerEvent, list: DragList, id: string, commit: (drop: DropTarget) => void) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const container = containerRef.current
    if (!container) return

    cleanupDragRef.current?.()

    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    const target = event.currentTarget as HTMLElement
    try {
      target.setPointerCapture(pointerId)
    } catch {
      // Synthetic pointer events in tests may omit a browser-registered pointerId.
    }

    let active = false
    let latestDrop: DropTarget | null = null

    const finish = (drop: boolean) => {
      cleanup()
      setDragging(null)
      setDropTarget(null)
      if (drop && active && latestDrop) commit(latestDrop)
    }

    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) return
        active = true
        setDragging({ list, id })
      }
      if (moveEvent.cancelable) moveEvent.preventDefault()
      latestDrop = resolveDropTarget(container, list, moveEvent.clientX, moveEvent.clientY)
      setDropTarget(latestDrop)
    }

    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return
      if (active) {
        latestDrop = resolveDropTarget(container, list, upEvent.clientX, upEvent.clientY) ?? latestDrop
      }
      finish(true)
    }

    const onCancel = (cancelEvent: PointerEvent) => {
      if (cancelEvent.pointerId !== pointerId) return
      finish(false)
    }

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape') return
      keyEvent.preventDefault()
      finish(false)
    }

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKeyDown)
      try {
        if (target.hasPointerCapture?.(pointerId)) {
          target.releasePointerCapture(pointerId)
        }
      } catch {
        // Ignore if capture was already released.
      }
      cleanupDragRef.current = null
    }

    cleanupDragRef.current = cleanup
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKeyDown)
  }

  // a keyed row moved in the DOM drops its focus, so the layout effect puts it back on the same button
  const keepFocus = (row: string, on: 'trigger' | 'up' | 'down') => {
    if (on === 'trigger') {
      pendingFocusRef.current = { kind: 'trigger', row }
      return
    }
    pendingFocusRef.current = { kind: 'inline', row, dir: on }
    containerRef.current?.querySelector<HTMLElement>(row)?.setAttribute('data-retain-focus', 'true')
  }

  const dropBarControl = (id: PlayerBarControlId, drop: DropTarget) => {
    const side = drop.group as PlayerBarSide
    onUpdate({ playerBarLayout: moveVisibleBarControlToSide(layoutRef.current, id, side, drop.index) })
    setAnnouncement(`Moved ${PLAYER_BAR_CONTROL_META[id].label} to ${SIDE_LABELS[side]}.`)
  }

  const moveByStep = (id: PlayerBarControlId, delta: -1 | 1, fromInlineArrow: boolean) => {
    const nextLayout = moveVisibleBarControlByStep(layout, id, delta)
    if (nextLayout === layout) return
    keepFocus(barRow(id), fromInlineArrow ? (delta === -1 ? 'up' : 'down') : 'trigger')
    onUpdate({ playerBarLayout: nextLayout })
    setAnnouncement(`Moved ${PLAYER_BAR_CONTROL_META[id].label} ${delta === -1 ? 'up' : 'down'}.`)
  }

  const moveToOtherSide = (id: PlayerBarControlId, otherSide: PlayerBarSide) => {
    const sideLabel = SIDE_LABELS[otherSide]
    keepFocus(barRow(id), 'trigger')
    onUpdate({ playerBarLayout: moveVisibleBarControlToSide(layout, id, otherSide) })
    setAnnouncement(`Moved ${PLAYER_BAR_CONTROL_META[id].label} to ${sideLabel}.`)
  }

  const moveMenuItem = (
    id: PlayerSettingsMenuItemId,
    index: number,
    words: string,
    focus?: 'trigger' | 'up' | 'down',
  ) => {
    const order = menuOrderRef.current
    if (order.indexOf(id) === index) return
    if (focus) keepFocus(menuRow(id), focus)
    if (settings.playerMenuLayout) {
      const playerMenuLayout = moveMenuSettingByIndex(settings.playerMenuLayout, id, index)
      onUpdate({ playerMenuLayout, playerMenuOrder: menuItemOrder(playerMenuLayout) })
    } else {
      onUpdate({ playerMenuOrder: movePlayerMenuItem(order, id, index) })
    }
    // the position makes every move read differently, so a repeated move is announced again
    const position = `${index + 1} of ${order.length}`
    setAnnouncement(words ? `Moved ${MENU_LABELS[id]} ${words}, now ${position}.` : `Moved ${MENU_LABELS[id]} to position ${position}.`)
  }

  // a drop slot counts the dragged row itself, a final index does not
  const dropMenuItem = (id: PlayerSettingsMenuItemId, drop: DropTarget) => {
    const from = menuOrderRef.current.indexOf(id)
    const index = drop.index > from ? drop.index - 1 : drop.index
    moveMenuItem(id, index, '')
  }

  const hideControl = (id: PlayerBarControlId) => {
    pendingFocusRef.current = { kind: 'add-controls' }
    onUpdate({ playerBarLayout: toggleBarControlVisibility(layout, id) })
    setAnnouncement(`Hid ${PLAYER_BAR_CONTROL_META[id].label} from player bar.`)
  }

  const restoreControl = (id: PlayerBarControlId) => {
    onUpdate({ playerBarLayout: toggleBarControlVisibility(layout, id) })
    setAnnouncement(`Added ${PLAYER_BAR_CONTROL_META[id].label} to player bar.`)
  }

  const renderPreviewControl = (id: PlayerBarControlId, side: PlayerBarSide): ComponentChildren => {
    const Icon = CONTROL_ICONS[id]
    if (id === 'divider' || id === 'spacer') {
      return <span key={id} className='preview-pill' data-preview-control={id} aria-hidden='true' />
    }
    if (id === 'title' || id === 'speed') {
      return <span key={id} className='preview-pill' data-preview-control={id}>{id === 'title' ? 'Video title' : '1×'}</span>
    }
    if (id === 'time') {
      return <span key={id} className='preview-pill' data-preview-control={id}>02:14 / 08:30</span>
    }
    if (id === 'chapter') {
      return <span key={id} className='preview-pill' data-preview-control={id}>Intro</span>
    }
    if (id === 'autoplay') {
      return (
        <span key={id} className='preview-pill' data-preview-control={id} aria-label={PLAYER_BAR_CONTROL_META[id].label}>
          <span className='preview-switch'><span className='preview-switch-dot' /></span>
        </span>
      )
    }
    if (id === 'settings') {
      return (
        <div key={id} className='preview-settings' ref={previewGearRef}>
          <button
            ref={previewGearBtnRef}
            type='button'
            className='preview-pill preview-gear-btn'
            data-preview-control={id}
            aria-label='Preview gear menu'
            aria-expanded={previewGearOpen}
            onClick={() => setPreviewGearOpen(open => !open)}
          >
            <Icon size={14} strokeWidth={1.8} aria-hidden='true' />
          </button>
          {previewGearOpen
            ? (
              <div
                className='preview-gear-popover'
                data-preview-gear-menu
                data-align={side}
                role='region'
                aria-label='Preview gear menu items'
              >
                {!preview && settings.showPlayerCustomizeShortcut
                  ? (
                    <div className='preview-gear-item'>
                      <ArrowRight size={14} strokeWidth={1.7} aria-hidden='true' />
                      <span>Customize</span>
                    </div>
                  )
                  : undefined}
                {!preview && activeProfile && (
                  <div className='preview-gear-item'>
                    <LayoutPanelTop size={14} strokeWidth={1.7} aria-hidden='true' />
                    <span className='preview-profile'>Profile {activeProfile.name}</span>
                  </div>
                )}
                {preview && (
                  <button type='button' className='preview-gear-item' onClick={() => setPreviewPage(undefined)}>
                    <ArrowLeft size={14} aria-hidden='true' /> Back
                  </button>
                )}
                {(preview?.items ?? gearRows).map(itemId => {
                  if (typeof itemId !== 'string') return (
                    <button type='button' key={itemId.id} className='preview-gear-item' onClick={() => setPreviewPage(itemId.id)}>
                      <SlidersHorizontal size={14} aria-hidden='true' />
                      <span className='preview-profile'>{itemId.name}</span>
                    </button>
                  )
                  const ItemIcon = MENU_ICONS[itemId]
                  return (
                    <div key={itemId} className='preview-gear-item' data-preview-menu-item={itemId}>
                      <ItemIcon size={14} strokeWidth={1.7} aria-hidden='true' />
                      <span>{MENU_LABELS[itemId]}</span>
                    </div>
                  )
                })}
                {gearShownCount === 0 && !activeProfile
                  ? <div className='preview-gear-empty'>All menu items hidden</div>
                  : undefined}
              </div>
            )
            : undefined}
        </div>
      )
    }
    return (
      <span key={id} className='preview-pill' data-preview-control={id} aria-label={PLAYER_BAR_CONTROL_META[id].label}>
        <Icon size={14} strokeWidth={1.8} aria-hidden='true' />
      </span>
    )
  }

  const applySponsorColor = (color: string) => {
    hexDirtyRef.current = false
    setInvalidHex(false)
    setHexDraft(color.toUpperCase())
    if (color !== settings.sponsorColor) onUpdate({ sponsorColor: color })
  }

  const handleHexTyping = (raw: string) => {
    hexDirtyRef.current = true
    setHexDraft(raw)
    const trimmed = raw.trim()
    const bare = trimmed.replace(/^#/, '')
    if (/^[0-9a-f]{6}$/i.test(bare)) {
      const normalized = normalizeHexColor(`#${bare}`)
      if (normalized) {
        applySponsorColor(normalized)
        return
      }
    }
    setInvalidHex(!isHexEditableDraft(trimmed))
  }

  const commitHex = (rawOverride?: string) => {
    const trimmed = (rawOverride ?? hexDraft).trim()
    if (!trimmed) {
      if (hexDirtyRef.current) setInvalidHex(true)
      return
    }
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
    const normalized = normalizeHexColor(withHash)
    if (!normalized) {
      setInvalidHex(true)
      return
    }
    applySponsorColor(normalized)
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
      setHexDraft(settings.sponsorColor.toUpperCase())
      setInvalidHex(false)
    }
  }

  const handleResetSponsorColor = () => {
    const previousColor = settings.sponsorColor
    applySponsorColor(DEFAULT_SPONSOR_COLOR)
    setAnnouncement('Reset sponsor segment color to default.')
    if (previousColor !== DEFAULT_SPONSOR_COLOR) {
      offerUndo('Sponsor segment color reset to default', 'Reset sponsor segment color', { sponsorColor: previousColor })
    }
  }

  const handleReset = () => {
    const previous = playerCustomization(settings)
    resetPlayerCustomization()
    hexDirtyRef.current = false
    setInvalidHex(false)
    setHexDraft(DEFAULT_SPONSOR_COLOR.toUpperCase())
    setPreviewGearOpen(false)
    setAnnouncement('Reset player settings to defaults.')
    offerUndo('Player settings reset to default', 'Reset player settings', previous)
  }

  const isDefaultSponsorColor = settings.sponsorColor === DEFAULT_SPONSOR_COLOR
  const frameGenAvailable = frameGenSupported()

  return (
    <section
      ref={containerRef}
      css={style}
      aria-label='Player customization'
      data-keyboard-mode={settings.keyboardNavigation ? 'true' : undefined}
    >
      <p className='sr-only' role='status' aria-live='polite'>
        {announcement}
      </p>

      <div className='preview-section'>
        <div className='preview-header'>
          <h2 className='section-heading'>Player preview</h2>
          {activeProfile && (
            <select
              aria-label='Active player profile'
              value={settings.playerProfiles.activeId}
              onChange={(event: TargetedEvent<HTMLSelectElement>) => onUpdate(switchPlayerProfile(settings, event.currentTarget.value))}
            >
              {settings.playerProfiles.items.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          )}
          <button
            type='button'
            className='edit-layout'
            data-setting-target='edit-player-layout'
            aria-haspopup='dialog'
            onClick={(event: TargetedEvent<HTMLButtonElement>) => {
              event.currentTarget.focus({ preventScroll: true })
              setPreviewGearOpen(false)
              setEditing(true)
            }}
          >
            <LayoutPanelTop size={17} aria-hidden='true' /> {focusMenu ? 'Edit menu pages' : 'Edit player layout'}
          </button>
        </div>
        {editing && (
          <PlayerLayoutEditor
            settings={settings}
            focusMenu={focusMenu}
            menuDetails={{
              quality: settings.quality === 'auto' ? 'Auto' : `${settings.quality}p`,
              playbackSpeed: rateDetail(settings.playbackRate),
              subtitles: settings.captionsEnabled ? settings.captionsLanguage ?? 'On' : 'Off',
            }}
            onClose={() => setEditing(false)}
            onSave={(draft: PlayerProfileDraft) => {
              const previous = playerProfileDraft(settings)
              onUpdate(draft)
              setEditing(false)
              offerUndo('Player layout saved', 'Save player layout', previous)
            }}
          />
        )}
        <div className='player-preview' aria-label='Player bar preview'>
          <div className='preview-rail-wrap' aria-hidden='true'>
            {settings.showMostReplayed
              ? (
                <div className='preview-heatmap' data-replay-profile>
                  <svg viewBox='0 0 100 20' preserveAspectRatio='none'>
                    <path
                      d='M 0 20 L 0 18 C 12 18 18 14 30 14 C 45 14 50 3 62 3 C 74 3 82 15 100 16 L 100 20 Z'
                      fill='rgba(255, 255, 255, 0.36)'
                    />
                    <path
                      d='M 0 18 C 12 18 18 14 30 14 C 45 14 50 3 62 3 C 74 3 82 15 100 16'
                      fill='none'
                      stroke='rgba(255, 255, 255, 0.65)'
                      strokeWidth='1.2'
                    />
                  </svg>
                </div>
              )
              : undefined}
            <div className='preview-rail'>
              <div className='preview-rail-fill' />
              {markers.map((id, index) => (
                <div
                  key={id}
                  className='preview-rail-sponsor'
                  data-preview-segment={id}
                  data-preview-sponsor-marker={id === 'sponsor' ? 'true' : undefined}
                  style={{
                    backgroundColor: segmentColor(settings, id),
                    left: markers.length > 1 ? `${4 + index * 92 / markers.length}%` : undefined,
                    width: markers.length > 1 ? `${Math.min(14, 60 / markers.length)}%` : undefined,
                  }}
                />
              ))}
              {settings.showRepeatStartMarker
                ? <div className='preview-rail-repeat' data-preview-repeat-marker='true' />
                : undefined}
            </div>
          </div>
          <div className={centerVisible.length ? 'preview-bar has-center' : 'preview-bar'}>
            <div className='preview-left' data-preview-side='left'>
              {leftVisible.map(id => renderPreviewControl(id, 'left'))}
            </div>
            {centerVisible.length > 0 ? (
              <div className='preview-center' data-preview-side='center'>
                {centerVisible.map(id => renderPreviewControl(id, 'center'))}
              </div>
            ) : <span className='preview-spacer' />}
            {rightVisible.length > 0
              ? (
                <div className='preview-right' data-preview-side='right'>
                  {rightVisible.map(id => renderPreviewControl(id, 'right'))}
                </div>
              )
              : undefined}
          </div>
        </div>
      </div>

      <div data-settings-topic='bar'>
        <h2 className='section-heading'>Player bar</h2>
        <p className='section-hint'>Drag controls to reorder or move between sides, or use the menu on each row.</p>

        <div className={centerVisible.length ? 'toolbar-columns has-center' : 'toolbar-columns'} data-setting-target='player-bar-controls'>
          {SIDES.map((side) => {
            const visibleList = visibleBySide[side]
            if (side === 'center' && visibleList.length === 0) return null
            const sideLabel = SIDE_LABELS[side]
            const sideActive = dropTarget?.list === 'bar' && dropTarget.group === side && !dropTarget.overId

            return (
              <div
                key={side}
                className={sideActive ? 'side-column drop-active' : 'side-column'}
                data-bar-side={side}
                data-side-drop-active={sideActive ? 'true' : undefined}
                role='group'
                aria-label={`${sideLabel} player controls`}
              >
                <h3 className='side-title'>{sideLabel}</h3>
                <div className='control-list'>
                  {visibleList.length === 0
                    ? <div className='empty-side'>No controls on this side</div>
                    : visibleList.map((id, index) => {
                      const meta = PLAYER_BAR_CONTROL_META[id]
                      const Icon = CONTROL_ICONS[id]
                      const dropEdge = dropTarget?.list === 'bar' && dropTarget.group === side && dropTarget.overId === id
                        ? dropTarget.edge
                        : undefined

                      return (
                        <div
                          key={id}
                          className='control-row'
                          data-bar-control-row={id}
                          data-dragging={dragging?.list === 'bar' && dragging.id === id ? 'true' : undefined}
                          data-drop-edge={dropEdge}
                        >
                          <button
                            type='button'
                            tabIndex={-1}
                            className='drag-handle'
                            data-drag-handle={id}
                            aria-label={`Reorder ${meta.label}`}
                            onPointerDown={(event: PointerEvent) => startPointerDrag(event, 'bar', id, drop => dropBarControl(id, drop))}
                          >
                            <GripVertical size={16} strokeWidth={1.8} aria-hidden='true' />
                          </button>

                          <div className='row-main'>
                            <Icon size={16} strokeWidth={1.8} className='row-icon' aria-hidden='true' />
                            <span className='row-label'>{meta.label}</span>
                          </div>

                          <Menu
                            className='row-menu-wrap'
                            label={`${meta.label} actions`}
                            align='end'
                            trigger={(
                              <button
                                type='button'
                                className='action-trigger'
                                data-action-trigger={id}
                                aria-label={`Actions for ${meta.label}`}
                              >
                                <MoreVertical size={16} strokeWidth={1.8} aria-hidden='true' />
                              </button>
                            )}
                          >
                            <MenuItem
                              icon={ArrowUp}
                              label='Move up'
                              disabled={index === 0}
                              onSelect={() => moveByStep(id, -1, false)}
                            />
                            <MenuItem
                              icon={ArrowDown}
                              label='Move down'
                              disabled={index === visibleList.length - 1}
                              onSelect={() => moveByStep(id, 1, false)}
                            />
                            {SIDES.filter(target => target !== side).map(target => (
                              <MenuItem
                                key={target}
                                icon={SIDE_ICONS[target]}
                                label={`Move to ${target}`}
                                onSelect={() => moveToOtherSide(id, target)}
                              />
                            ))}
                            <MenuSeparator />
                            <MenuItem
                              icon={EyeOff}
                              label='Hide from bar'
                              onSelect={() => hideControl(id)}
                            />
                          </Menu>

                          {settings.keyboardNavigation
                            ? (
                              <div className='reorder-buttons'>
                                <button
                                  type='button'
                                  className='inline-move-btn'
                                  data-inline-move='up'
                                  aria-label={`Move ${meta.label} up`}
                                  disabled={index === 0}
                                  onClick={() => moveByStep(id, -1, true)}
                                >
                                  <ArrowUp size={15} strokeWidth={2} aria-hidden='true' />
                                </button>
                                <button
                                  type='button'
                                  className='inline-move-btn'
                                  data-inline-move='down'
                                  aria-label={`Move ${meta.label} down`}
                                  disabled={index === visibleList.length - 1}
                                  onClick={() => moveByStep(id, 1, true)}
                                >
                                  <ArrowDown size={15} strokeWidth={2} aria-hidden='true' />
                                </button>
                              </div>
                            )
                            : undefined}
                        </div>
                      )
                    })}
                </div>
              </div>
            )
          })}
        </div>

        {hiddenControls.length > 0
          ? (
            <details className='add-controls' data-add-controls>
              <summary>
                <Plus size={15} strokeWidth={2} aria-hidden='true' />
                <span>Add a control</span>
              </summary>
              <div className='restore-list' role='group' aria-label='Hidden player controls'>
                {hiddenControls.map((id) => {
                  const meta = PLAYER_BAR_CONTROL_META[id]
                  const Icon = CONTROL_ICONS[id]
                  return (
                    <button
                      key={id}
                      type='button'
                      className='restore-pill'
                      data-restore={id}
                      aria-label={`Add ${meta.label}`}
                      onClick={() => restoreControl(id)}
                    >
                      <Icon size={15} strokeWidth={1.8} aria-hidden='true' />
                      <span>{meta.label}</span>
                    </button>
                  )
                })}
              </div>
            </details>
          )
          : undefined}
      </div>

      <details className='gear-section' data-setting-target='player-menu-items' open data-settings-topic='menu'>
        <summary>
          <span>Show in gear menu</span>
          <span className='gear-count' data-gear-count>
            {`${gearShownCount} of ${totalGearCount} shown`}
          </span>
          <ChevronDown size={16} strokeWidth={1.8} className='disclosure-chevron' aria-hidden='true' />
        </summary>

        <label className='gear-item gear-pinned' data-player-customize-shortcut-row>
          <input
            type='checkbox'
            className='checkbox'
            data-setting-target='player-customize-shortcut'
            aria-label='Show Customize shortcut in settings menu'
            checked={settings.showPlayerCustomizeShortcut}
            onChange={() => onUpdate({ showPlayerCustomizeShortcut: !settings.showPlayerCustomizeShortcut })}
          />
          <ArrowRight size={16} strokeWidth={1.7} aria-hidden='true' />
          <span>Customize shortcut</span>
        </label>

        <div
          className={dropTarget?.list === 'menu' && !dropTarget.overId ? 'control-list gear-list drop-active' : 'control-list gear-list'}
          data-menu-order=''
          role='group'
          aria-label='Player settings menu items'
        >
          {menuOrder.map((id, index) => {
            const label = MENU_LABELS[id]
            const Icon = MENU_ICONS[id]
            const last = index === menuOrder.length - 1
            return (
              <div
                key={id}
                className='control-row'
                data-menu-item-row={id}
                data-dragging={dragging?.list === 'menu' && dragging.id === id ? 'true' : undefined}
                data-drop-edge={dropTarget?.list === 'menu' && dropTarget.overId === id ? dropTarget.edge : undefined}
              >
                <button
                  type='button'
                  tabIndex={-1}
                  className='drag-handle'
                  data-menu-drag-handle={id}
                  aria-label={`Reorder ${label} in settings menu`}
                  onPointerDown={(event: PointerEvent) => startPointerDrag(event, 'menu', id, drop => dropMenuItem(id, drop))}
                >
                  <GripVertical size={16} strokeWidth={1.8} aria-hidden='true' />
                </button>

                <label className='gear-item'>
                  <input
                    type='checkbox'
                    className='checkbox'
                    aria-label={`Show ${label} in settings menu`}
                    checked={!hiddenMenu.has(id)}
                    onChange={() => onUpdate({ playerMenuHidden: toggleSettingsMenuItem(settings.playerMenuHidden, id) })}
                  />
                  <Icon size={16} strokeWidth={1.7} aria-hidden='true' />
                  <span>{label}</span>
                  {settings.playerMenuLayout && <small>{gearPages.find(page => page.items.includes(id))?.name ?? 'Main menu'}</small>}
                </label>

                <Menu
                  className='row-menu-wrap'
                  label={`${label} settings menu actions`}
                  align='end'
                  trigger={(
                    <button
                      type='button'
                      className='action-trigger'
                      data-menu-action-trigger={id}
                      aria-label={`Actions for ${label} in settings menu`}
                    >
                      <MoreVertical size={16} strokeWidth={1.8} aria-hidden='true' />
                    </button>
                  )}
                >
                  <MenuItem
                    icon={ArrowUpToLine}
                    label='Move to top'
                    disabled={index === 0}
                    onSelect={() => moveMenuItem(id, 0, 'to top', 'trigger')}
                  />
                  <MenuItem
                    icon={ArrowUp}
                    label='Move up'
                    disabled={index === 0}
                    onSelect={() => moveMenuItem(id, index - 1, 'up', 'trigger')}
                  />
                  <MenuItem
                    icon={ArrowDown}
                    label='Move down'
                    disabled={last}
                    onSelect={() => moveMenuItem(id, index + 1, 'down', 'trigger')}
                  />
                  <MenuItem
                    icon={ArrowDownToLine}
                    label='Move to bottom'
                    disabled={last}
                    onSelect={() => moveMenuItem(id, menuOrder.length - 1, 'to bottom', 'trigger')}
                  />
                </Menu>

                {settings.keyboardNavigation
                  ? (
                    <div className='reorder-buttons'>
                      <button
                        type='button'
                        className='inline-move-btn'
                        data-inline-move='up'
                        aria-label={`Move ${label} up in settings menu`}
                        disabled={index === 0}
                        onClick={() => moveMenuItem(id, index - 1, 'up', 'up')}
                      >
                        <ArrowUp size={15} strokeWidth={2} aria-hidden='true' />
                      </button>
                      <button
                        type='button'
                        className='inline-move-btn'
                        data-inline-move='down'
                        aria-label={`Move ${label} down in settings menu`}
                        disabled={last}
                        onClick={() => moveMenuItem(id, index + 1, 'down', 'down')}
                      >
                        <ArrowDown size={15} strokeWidth={2} aria-hidden='true' />
                      </button>
                    </div>
                  )
                  : undefined}
              </div>
            )
          })}
        </div>
      </details>

      <div className='seek-section' data-settings-topic='seek'>
        <h2 className='section-heading'>Seek bar</h2>
        <label className='seek-option'>
          <input
            type='checkbox'
            className='checkbox'
            data-setting-target='show-most-replayed'
            aria-label='Show most replayed moments'
            checked={settings.showMostReplayed}
            onChange={() => onUpdate({ showMostReplayed: !settings.showMostReplayed })}
          />
          <span>Show most replayed moments</span>
        </label>
        <div className='seek-color-row' data-setting-target='sponsor-color'>
          <div className='seek-color-header'>
            <div className='seek-color-info'>
              <label htmlFor='sponsor-color-hex' className='seek-color-label'>
                Sponsor segment color
              </label>
              <p className='section-hint'>Shown on sponsor segments across desktop and mobile seek bars.</p>
            </div>
            <div className='seek-color-controls'>
              <span
                className='color-swatch'
                data-sponsor-swatch='true'
                style={{ backgroundColor: settings.sponsorColor }}
                aria-hidden='true'
              />
              <input
                type='color'
                className='color-picker'
                aria-label='Sponsor segment color picker'
                value={settings.sponsorColor}
                onInput={(event: TargetedEvent<HTMLInputElement>) => {
                  const normalized = normalizeHexColor(event.currentTarget.value)
                  if (normalized) applySponsorColor(normalized)
                }}
              />
              <input
                id='sponsor-color-hex'
                type='text'
                className='hex-input'
                aria-label='Sponsor segment hex color'
                aria-invalid={invalidHex}
                aria-describedby={invalidHex ? 'sponsor-color-error' : undefined}
                placeholder='#00D400'
                maxLength={7}
                autocomplete='off'
                spellcheck={false}
                value={hexDraft}
                onInput={(event: TargetedEvent<HTMLInputElement>) => handleHexTyping(event.currentTarget.value)}
                onBlur={(event: TargetedEvent<HTMLInputElement>) => commitHex(event.currentTarget.value)}
                onKeyDown={onHexKeyDown}
              />
              <button
                type='button'
                className='reset-color-btn'
                data-setting-target='reset-sponsor-color'
                disabled={isDefaultSponsorColor && !invalidHex}
                onClick={handleResetSponsorColor}
              >
                Reset color
              </button>
            </div>
          </div>
          {invalidHex
            ? (
              <p id='sponsor-color-error' className='error-text' role='alert'>
                Enter a valid hex color such as #00D400.
              </p>
            )
            : undefined}
        </div>
        <SegmentSettings settings={settings} onUpdate={onUpdate} />
      </div>

      <div data-settings-topic='repeat'>
        <h2 className='section-heading'>Repeat</h2>
        <div className='repeat-section'>
          <div className='repeat-row' data-setting-target='repeat-bar-action'>
            <div className='seek-color-info'>
              <span className='seek-color-label'>Repeat button click behavior</span>
            </div>
            <div className='repeat-choices' role='group' aria-label='Repeat button click behavior'>
              {REPEAT_BAR_ACTION_OPTIONS.map(option => (
                <button
                  key={option.value}
                  type='button'
                  className={settings.repeatBarAction === option.value ? 'repeat-choice active' : 'repeat-choice'}
                  aria-pressed={settings.repeatBarAction === option.value}
                  onClick={() => onUpdate({ repeatBarAction: option.value })}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <label className='seek-option'>
            <input
              type='checkbox'
              className='checkbox'
              data-setting-target='show-repeat-start-marker'
              aria-label='Show repeat start marker on seek bar'
              checked={settings.showRepeatStartMarker}
              onChange={(event: TargetedEvent<HTMLInputElement>) =>
                onUpdate({ showRepeatStartMarker: event.currentTarget.checked })}
            />
            <span>Show repeat start marker on seek bar</span>
          </label>
        </div>
      </div>

      <div className='seek-section' data-settings-topic='video'>
        <h2 className='section-heading'>Smooth video</h2>
        <label className='seek-option'>
          <input
            type='checkbox'
            className='checkbox'
            data-setting-target='frame-generation'
            aria-label={`Interpolate videos to ${FRAME_GEN_TARGET_FPS} fps`}
            aria-describedby='frame-generation-hint'
            checked={settings.frameGeneration}
            disabled={!frameGenAvailable && !settings.frameGeneration}
            onChange={() => onUpdate({ frameGeneration: !settings.frameGeneration })}
          />
          <span>{`Interpolate videos to ${FRAME_GEN_TARGET_FPS} fps`}</span>
        </label>
        <p id='frame-generation-hint' className='section-hint'>
          {frameGenAvailable ? 'Frames generated on your GPU by FlyHigh Engine.' : 'Needs WebGPU.'}
        </p>
      </div>

      <div className='menu-list' data-settings-topic='video'>
        <div className='menu-row' data-setting-row='show-fullscreen-actions'>
          <div className='menu-row-main'>
            <span>Show fullscreen action buttons</span>
          </div>
          <input
            type='checkbox'
            className='toggle'
            data-setting-target='show-fullscreen-actions'
            aria-label='Show fullscreen action buttons'
            checked={settings.showFullscreenActions}
            onChange={() => onUpdate({ showFullscreenActions: !settings.showFullscreenActions })}
          />
        </div>
      </div>

      <div className='actions-row'>
        <button
          type='button'
          className='reset-player'
          data-setting-target='reset-player-customization'
          onClick={handleReset}
        >
          Reset player settings
        </button>
      </div>
    </section>
  )
}
