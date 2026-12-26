import type { PlayerBarControlId, PlayerBarSide } from '../player/control-layout'
import type { PlayerProfileDraft } from '../player/control-profiles'
import type { PreferenceProps } from './settings-fields'

import { css } from '@emotion/react'
import { Pencil } from 'lucide-react'
import { useCallback, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { toggleActionRow } from '../player/action-layout'
import { isBarControlVisible } from '../player/control-layout'
import { playerCustomization, playerProfileDraft, switchPlayerProfile } from '../player/control-profiles'
import { rateDetail } from '../player/rates'
import { REPEAT_BAR_ACTION_OPTIONS } from '../player/repeat'
import { CATEGORY_IDS, segmentAction, segmentColor } from '../player/segment-options'
import { getSettings } from '../settings'
import { dismissUndoableToast, showUndoableToast } from '../undo'
import { ActionPreview } from './player-action-canvas'
import { CONTROL_ICONS } from './player-control-icons'
import { PlayerLayoutEditor } from './player-layout-editor'
import { SeekBarColor } from './seek-bar-color'
import { CheckboxRow, SelectRow, SettingsGroup } from './settings-fields'

const launcher = css`
  width: 100%;
  border: 1px solid var(--border-strong);
  border-radius: 1.4rem;
  display: block;
  background: #171717;
  padding: 1.6rem 1.8rem;
  color: white;
  color-scheme: dark;
  font: inherit;
  text-align: left;
  margin: 0 0 1.2rem;
  cursor: pointer;
  position: relative;
  container-type: inline-size;

  &:hover { border-color: var(--text-secondary); }
  .top, .edit, .preview-bar, .controls { display: flex; align-items: center; gap: 1rem; }
  .top { justify-content: space-between; font-weight: 500; }
  .edit { background: #fff; color: #141414; padding: 0.8rem 1.5rem; border-radius: 2.5rem; font-size: 1.4rem; }
  &:hover .edit { background: #ddd; }
  .action-preview { display: flex; justify-content: flex-end; margin-top: 1.6rem; }
  .action-preview:empty { display: none; }
  .timeline { position: relative; display: block; padding-top: 4.6rem; }
  .timeline svg { position: absolute; bottom: 0; left: 0; width: 100%; height: 3.6rem; }
  .rail, .played, .mark { display: block; height: 0.4rem; }
  .rail { background: #555; position: relative; }
  .played { background: var(--seek-color); width: 34%; }
  .played::after {
    position: absolute;
    content: '';
    width: 1.2rem;
    height: 1.2rem;
    bottom: -0.4rem;
    left: 34%;
    background: var(--seek-color);
    border-radius: 50%;
  }
  .mark { position: absolute; top: 0; }
  .repeat-mark { width: 0.3rem; background: white; left: 15%; }
  .preview-bar { justify-content: space-between; flex-wrap: wrap; margin-top: 1.2rem; gap: 0.6rem; }
  .controls { min-width: 0; gap: clamp(0.55rem, 2cqw, 1.8rem); flex-wrap: wrap; }
  .controls > span { display: inline-grid; place-items: center; min-height: 2.4rem; font-size: 1.3rem; }
  .controls.right { margin-left: auto; justify-content: flex-end; }
  .controls.center { margin-inline: auto; justify-content: center; }
  [data-preview-control=spacer] { width: 2rem; }
  [data-preview-control=divider] { border-left: 1px solid #888; }
  @container(max-width: 43rem) {
    .top { flex-wrap: wrap; font-size: 1.35rem; }
    .controls svg { width: 1.6rem; }
    .controls > span { font-size: 1.15rem; }
  }
`

const Control = ({ id }: { id: PlayerBarControlId }) => {
  const Icon = CONTROL_ICONS[id]
  const text = id === 'time' ? '1:23 / 4:05' : id === 'chapter' ? 'Intro'
    : id === 'title' ? 'Video title' : id === 'spacer' || id === 'divider' ? '' : undefined
  return <span data-preview-control={id}>{text ?? <Icon size={19} />}</span>
}

/** A single launcher previews the current layout. All placement, visibility and profile edits share one draft. */
export const PlayerCustomization = ({ settings, onUpdate }: PreferenceProps) => {
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  const [, navigate] = useLocation()
  const search = useSearch()
  const openEditor = useCallback(() => {
    opener.current?.focus({ preventScroll: true })
    setEditing(true)
  }, [])

  // Honor saved Settings links once. Reload and Back should not reopen a dismissed draft.
  useLayoutEffect(() => {
    if (new URLSearchParams(search).get('edit') !== 'layout') return
    openEditor()
    navigate('/settings?section=player', { replace: true })
  }, [search, navigate, openEditor])

  const lastUndo = useRef<{ id: number, expected: string } | undefined>(undefined)
  const layout = settings.playerBarLayout
  const profiles = settings.playerProfiles
  const markers = settings.skipSponsors ? CATEGORY_IDS.filter(id => segmentAction(settings.sponsorRules, id) !== 'ignore') : []
  const bar = (side: PlayerBarSide) => {
    const visible = layout[side]?.filter(id => isBarControlVisible(layout, id))
    if (!visible?.length) return null
    return (
      <span className={`controls ${side}`} data-preview-side={side}>
        {visible.map(id => <Control key={id} id={id} />)}
      </span>
    )
  }
  const change = (draft: Partial<PlayerProfileDraft>, message: string) => {
    if (lastUndo.current) dismissUndoableToast(lastUndo.current.id)
    const previous = playerProfileDraft(settings)
    onUpdate(draft)
    const expected = JSON.stringify(playerProfileDraft(getSettings()))
    const id = showUndoableToast(message, {
      label: message,
      undo: () => {
        if (JSON.stringify(playerProfileDraft(getSettings())) !== expected) throw new Error('Player setup changed')
        onUpdate(previous)
      },
    })
    lastUndo.current = { id, expected }
  }

  // An old Undo must never overwrite a newer edit or another active profile.
  useLayoutEffect(() => {
    const pending = lastUndo.current
    if (pending && pending.expected !== JSON.stringify(playerProfileDraft(settings))) {
      dismissUndoableToast(pending.id)
      lastUndo.current = undefined
    }
  }, [settings])

  return (
    <div aria-label='Player customization' role='region'>
      <button ref={opener} type='button' css={launcher} className='player-preview' aria-label='Edit player layout'
        aria-haspopup='dialog' data-setting-target='edit-player-layout' onClick={openEditor}>
        <span className='top'>
          <span>Player layout</span>
          <span className='edit'><Pencil size={15} aria-hidden='true' /> Edit layout</span>
        </span>
        <span className='action-preview'><ActionPreview settings={settings} /></span>
        <span className='timeline' aria-hidden='true'>
          {settings.showMostReplayed && (
            <svg data-replay-profile viewBox='0 0 100 20' preserveAspectRatio='none'>
              <path d='M0 20V18C12 18 18 14 30 14S50 3 62 3S74 18 84 15L100 20Z' fill='#ffffff38' />
            </svg>
          )}
          <span className='rail'>
            <span className='played' />
            {markers.map((id, i) => (
              <span key={id} className='mark' data-preview-segment={id} data-preview-sponsor-marker={id === 'sponsor' || undefined}
                style={{ left: `${48 + i * 50 / markers.length}%`, width: `${Math.min(9, 38 / markers.length)}%`, backgroundColor: segmentColor(settings, id) }} />
            ))}
            {settings.showRepeatStartMarker && <span className='mark repeat-mark' data-preview-repeat-marker />}
          </span>
        </span>
        <span className='preview-bar' aria-hidden='true'>{bar('left')}{bar('center')}{bar('right')}</span>
      </button>
      {editing && (
        <PlayerLayoutEditor settings={settings}
          menuDetails={{
            quality: settings.quality === 'auto' ? 'Auto' : `${settings.quality}p`,
            playbackSpeed: rateDetail(settings.playbackRate),
            subtitles: settings.captionsEnabled ? settings.captionsLanguage ?? 'On' : 'Off',
          }}
          onClose={() => setEditing(false)}
          onSave={(draft: PlayerProfileDraft) => {
            change(draft, 'Player layout saved')
            setEditing(false)
          }}
        />
      )}

      <SettingsGroup title='Layout'>
        {profiles.items.length > 1 && (
          <SelectRow id='active-player-profile' label='Active player profile' value={profiles.activeId}
            options={profiles.items.map(item => ({ label: item.name, value: item.id }))}
            onChange={(id: string) => onUpdate(switchPlayerProfile(settings, id))} />
        )}
        <CheckboxRow label='Show “Edit player layout” in the gear menu' targetId='player-customize-shortcut'
          checked={settings.showPlayerCustomizeShortcut}
          onChange={() => onUpdate({ showPlayerCustomizeShortcut: !settings.showPlayerCustomizeShortcut })} />
        <CheckboxRow label='Show fullscreen action buttons' targetId='show-fullscreen-actions'
          checked={settings.showFullscreenActions}
          onChange={() => onUpdate(toggleActionRow(settings.fullscreenActionLayout, settings.showFullscreenActions))} />
      </SettingsGroup>

      <SettingsGroup title='Seek bar & repeat'>
        <SeekBarColor value={settings.seekBarColor} onChange={(seekBarColor?: string) => onUpdate({ seekBarColor })} />
        <CheckboxRow label='Show most replayed moments' targetId='show-most-replayed'
          checked={settings.showMostReplayed} onChange={() => onUpdate({ showMostReplayed: !settings.showMostReplayed })} />
        <CheckboxRow label='Show repeat start marker on seek bar' targetId='show-repeat-start-marker'
          checked={settings.showRepeatStartMarker} onChange={() => onUpdate({ showRepeatStartMarker: !settings.showRepeatStartMarker })} />
        <SelectRow id='repeat-bar-action' label='Repeat button action' options={REPEAT_BAR_ACTION_OPTIONS}
          value={settings.repeatBarAction} onChange={(repeatBarAction: PreferenceProps['settings']['repeatBarAction']) => onUpdate({ repeatBarAction })} />
      </SettingsGroup>

      <button type='button' className='text-action' data-setting-target='reset-player-customization' onClick={() => {
        const defaults = playerCustomization()
        change({
          ...defaults,
          sponsorColor: settings.sponsorColor,
          sponsorRules: settings.sponsorRules,
          frameGeneration: settings.frameGeneration,
        }, 'Player controls reset')
      }}>
        Reset player controls
      </button>
    </div>
  )
}
