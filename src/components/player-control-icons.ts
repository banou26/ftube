import type { FunctionComponent } from 'preact'
import type { PlayerBarControlId } from '../player/control-layout'

import {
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

/** Shared control symbols for the layout editor and the settings preview. */
export const CONTROL_ICONS: Record<PlayerBarControlId, ControlIcon> = {
  play: Play,
  next: SkipForward,
  volume: Volume2,
  time: Clock,
  chapter: Bookmark,
  autoplay: ToggleRight,
  repeat: Repeat,
  captions: Captions,
  quality: Hd,
  settings: Settings,
  miniplayer: PictureInPicture,
  pip: PictureInPicture2,
  theater: RectangleHorizontal,
  fullscreen: Maximize,
  back10: seek(RotateCcw, 10),
  forward10: seek(RotateCw, 10),
  back15: seek(RotateCcw, 15),
  forward15: seek(RotateCw, 15),
  speed: Gauge,
  spacer: MoveHorizontal,
  divider: SeparatorVertical,
  title: Type,
}
