import type { FunctionComponent } from 'preact'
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
  Gauge,
  Hd,
  Maximize,
  MoveHorizontal,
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
  playbackSpeed: Gauge,
  quality: Hd,
}

const { playbackSpeed, ...sharedIcons } = MENU_ICONS

/** Shared control symbols for the layout editor and the settings preview. */
export const CONTROL_ICONS: Record<PlayerBarControlId, ControlIcon> = {
  ...sharedIcons,
  profile: LayoutPanelTop,
  play: Play,
  next: SkipForward,
  volume: Volume2,
  time: Clock,
  chapter: Bookmark,
  autoplay: ToggleRight,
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
