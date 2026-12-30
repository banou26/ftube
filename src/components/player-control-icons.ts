import type { FunctionComponent } from 'preact'
import type { QualityBadge } from '../player/quality'
import { PLAYER_SETTINGS_MENU_ITEMS, type PlayerBarControlId, type PlayerSettingsMenuItemId } from '../player/control-layout'

import {
  AudioLines,
  Tv,
  Sparkles,
  MessageSquareQuote,
  LayoutPanelTop,
  PanelTop,
  MessageSquareText,
  Languages,
  Headphones,
  Moon,
  Bookmark,
  Captions,
  Clock,
  Maximize,
  MoveHorizontal,
  Music,
  Pencil,
  PictureInPicture,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  Repeat,
  RotateCcw,
  RotateCw,
  SeparatorVertical,
  Settings,
  SkipForward,
  ToggleRight,
  Type,
  Volume2,
} from 'lucide-react'
import { h } from 'preact'

type ControlIcon = FunctionComponent<{ size?: number, strokeWidth?: number, className?: string }>

const seek = (Arrow: ControlIcon, seconds: number): ControlIcon => props =>
  h(Arrow, props, h('text', {
    x: 12,
    y: 15,
    'text-anchor': 'middle',
    'font-size': 8,
    'font-weight': 700,
    fill: 'currentColor',
    stroke: 'none',
  }, seconds))

const qualityIcon = (glyph: string): ControlIcon => ({ size = 24, ...props }) =>
  h('svg', {
    ...props, width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true,
  },
  h('rect', { x: 2, y: 5, width: 20, height: 14, rx: 2 }),
  h('path', { d: glyph, 'stroke-width': 1.8 }))

const letterD = 'M14 9h1.4Q18 9 18 12t-2.6 3H14z'

/** The frame and letter strokes stay fixed across tier changes, including before the first frame. */
export const QUALITY_ICONS: Record<QualityBadge | 'sound' | 'pending', ControlIcon> = {
  SD: qualityIcon('M10 9H7.5a1.5 1.5 0 0 0 0 3h1a1.5 1.5 0 0 1 0 3H6' + letterD),
  HD: qualityIcon('M6 9v6m4-6v6m-4-3h4' + letterD),
  '4K': qualityIcon('M8 9l-2.5 4h5M10 10v5M14 9v6m4-6-4 3.5m1.5-1.3L18.5 15'),
  sound: qualityIcon('M6.5 11v2M9.3 9v6M12 10.5v3M14.7 9v6M17.5 11v2'),
  pending: qualityIcon('M8 12h.01M12 12h.01M16 12h.01'),
}

/** YouTube playback speed icon: open circular dial with center needle pointing to 2 o'clock. */
export const PlaybackSpeedIcon: ControlIcon = ({ size = 24, strokeWidth = 2, ...props }) =>
  h('svg', {
    ...props,
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': strokeWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': true,
    'data-speed-icon': 'true',
  },
  h('path', { d: 'M20.91 10.75A9 9 0 1 1 17.54 4.91' }),
  h('path', {
    d: 'M11.55 10.36L17.89 8.6L13.19 13.21A1.7 1.7 0 1 1 11.55 10.36Z',
    fill: 'currentColor',
    'stroke-width': 0.5,
  }))

/** Shared symbols for the menu, toolbar and layout editor. */
export const MENU_ICONS: Record<PlayerSettingsMenuItemId, ControlIcon> = {
  stableVolume: AudioLines,
  ambientMode: Tv,
  frameGeneration: Sparkles,
  annotations: MessageSquareQuote,
  stickyOnScroll: PanelTop,
  timedComments: MessageSquareText,
  pip: PictureInPicture2,
  repeat: Repeat,
  subtitles: Captions,
  audioTrack: Languages,
  audioChannel: Headphones,
  sleepTimer: Moon,
  playbackSpeed: PlaybackSpeedIcon,
  quality: QUALITY_ICONS.HD,
}

const { playbackSpeed, ...sharedIcons } = MENU_ICONS

/** Shared control symbols for the layout editor and the settings preview. */
export const CONTROL_ICONS: Record<PlayerBarControlId, ControlIcon> = {
  ...sharedIcons,
  profile: LayoutPanelTop,
  editLayout: Pencil,
  play: Play,
  next: SkipForward,
  volume: Volume2,
  time: Clock,
  chapter: Bookmark,
  autoplay: ToggleRight,
  identifySong: Music,
  captions: Captions,
  settings: Settings,
  miniplayer: PictureInPicture,
  theater: RectangleHorizontal,
  fullscreen: Maximize,
  back10: seek(RotateCcw, 10),
  forward10: seek(RotateCw, 10),
  back15: seek(RotateCcw, 15),
  forward15: seek(RotateCw, 15),
  speed: playbackSpeed,
  spacer: MoveHorizontal,
  divider: SeparatorVertical,
  title: Type,
}

export const MENU_LABELS = Object.fromEntries(PLAYER_SETTINGS_MENU_ITEMS.map(item => [item.id, item.label])) as Record<PlayerSettingsMenuItemId, string>
