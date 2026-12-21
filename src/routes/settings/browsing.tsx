import type { PreferenceProps } from '../../components/settings-fields'
import type { HomePreferences } from '../../feeds/home-tags'

import { Keyboard } from 'lucide-react'
import { createPortal } from 'preact/compat'
import { useRef, useState } from 'preact/hooks'

import { formatCommentLanguageName, resolveCommentTargetLanguage } from '../../comments/translate'
import { COMMENT_VIEWS } from '../../comments/views'
import { clearDismissed, getDismissed, restoreDismissed, useDismissed } from '../../components/dismissed-videos'
import { EmojiPickerCustomization } from '../../components/emoji-picker-customization'
import { CheckboxRow, SelectRow, SettingsGroup } from '../../components/settings-fields'
import { Grid, List } from '../../components/symbols'
import type { FeedViewSettings } from '../../feeds/settings'

import { tagKey } from '../../feeds/home-tags'
import {
  DEFAULT_FEED_VIEW_SETTINGS, getFeedViewSettings, setFeedLayout, SUBSCRIPTION_VIEWS, updateFeedHide, updateFeedViewSettings, useFeedViewSettings,
} from '../../feeds/settings'
import { merge } from '../../merge'
import { COMMON_CAPTION_LANGUAGES } from '../../frame/captions'
import Keycaps from '../../navigation/keycaps'
import { GLOBAL_SHORTCUTS } from '../../navigation/spatial'
import { getFullscreenElement } from '../../player/fullscreen'
import { ShortcutsDialog } from '../../player/shortcuts'
import { showUndoableToast } from '../../undo'

/** A declined interest and an excluded keyword have different effects on ordinary Home cards. */
const HiddenTopics = ({ home }: { home: HomePreferences }) => {
  const heading = useRef<HTMLElement>(null)
  const keywords = home.excluded.filter(tag => tag.kind === 'keyword')
  const count = keywords.length + home.hiddenTopics.length
  if (!count) return null
  const restore = (change: (home: HomePreferences) => HomePreferences) => {
    // Restoring removes the focused button and, on the last item, the entire disclosure.
    const target = count > 1 ? heading.current : document.querySelector<HTMLElement>('[data-setting-target="home-topics"]')
    target?.focus({ preventScroll: true })
    updateFeedViewSettings({ home: change(getFeedViewSettings().home) })
  }
  return (
    <details className='hidden-topics'>
      <summary ref={heading}>Hidden topics ({count})</summary>
      {keywords.map(tag => (
        <div className='row' key={`excluded:${tag.value}`}>
          <div className='row-label'>{tag.value} <span className='sub-note'>Excluded on Home</span></div>
          <button type='button' className='choice' aria-label={`Restore ${tag.value} on Home`}
            onClick={() => restore(now => ({ ...now, excluded: now.excluded.filter(item => tagKey(item) !== tagKey(tag)) }))}>
            Restore
          </button>
        </div>
      ))}
      {home.hiddenTopics.map(label => (
        <div className='row' key={`suggestion:${label}`}>
          <div className='row-label'>{label} <span className='sub-note'>Dismissed suggestion</span></div>
          <button type='button' className='choice' aria-label={`Restore ${label} suggestion`}
            onClick={() => restore(now => ({ ...now, hiddenTopics: now.hiddenTopics.filter(item => item !== label) }))}>
            Restore
          </button>
        </div>
      ))}
    </details>
  )
}

/** A display reset only affects presentation. Personal interests, blocked items and filters survive. */
export const HomeSettings = ({ settings, onUpdate }: PreferenceProps) => {
  const feed = useFeedViewSettings()
  const dismissed = useDismissed()
  const dismissedCount = dismissed.videos.size + dismissed.channels.size
  const [shortcuts, setShortcuts] = useState(false)
  const resetDisplay = () => {
    const display = ({ layouts, cardStyles, subscriptionsView, showDuration, showChannelDescriptions }: FeedViewSettings) =>
      ({ layouts, cardStyles, subscriptionsView, showDuration, showChannelDescriptions })
    const defaults = display(DEFAULT_FEED_VIEW_SETTINGS)
    updateFeedViewSettings(defaults)
    showUndoableToast('Feed display reset', {
      label: 'Reset feed display',
      // only what the reset changed, over what another tab may have set since
      undo: () => { updateFeedViewSettings(merge(display(getFeedViewSettings()), defaults, display(feed)) as typeof defaults) },
    })
  }
  return (
    <>
      <SettingsGroup title='Feed display' action={
        <button type='button' className='text-action' aria-label='Reset feed display' data-setting-target='reset-feed-display'
          onClick={resetDisplay}>Reset display</button>
      }>
        <SelectRow id='subscriptions-view' label='Default Subscriptions view' value={feed.subscriptionsView}
          options={SUBSCRIPTION_VIEWS}
          onChange={(subscriptionsView: typeof feed.subscriptionsView) => updateFeedViewSettings({ subscriptionsView })} />
        {(['subscriptions', 'channel'] as const).map(surface => {
          const label = surface === 'subscriptions' ? 'Subscriptions layout' : 'Channel Videos layout'
          return (
            <div className='row' key={surface}>
              <span className='row-label'>{surface === 'subscriptions' ? 'Subscriptions' : 'Channel videos'}</span>
              <div className='choices segmented' role='group' aria-label={label}
                data-setting-target={surface === 'subscriptions' ? 'subscriptions-layout' : 'channel-videos-layout'}>
                {(['grid', 'list'] as const).map(mode => {
                  const Icon = mode === 'grid' ? Grid : List
                  const active = feed.layouts[surface] === mode
                  return (
                    <button type='button' key={mode} className={active ? 'choice active' : 'choice'}
                      aria-pressed={active} onClick={() => setFeedLayout(surface, mode)}>
                      <Icon aria-hidden='true' size={17} filled={active} />{mode === 'grid' ? 'Grid' : 'List'}
                    </button>
                  )
                })}
              </div>
            </div>
          )
        })}
        <CheckboxRow label='Show video durations' targetId='feed-show-duration' checked={feed.showDuration}
          onChange={() => updateFeedViewSettings({ showDuration: !feed.showDuration })} />
        <CheckboxRow label='Show descriptions on channel videos' targetId='feed-show-channel-descriptions'
          checked={feed.showChannelDescriptions}
          onChange={() => updateFeedViewSettings({ showChannelDescriptions: !feed.showChannelDescriptions })} />
        <CheckboxRow label='Video preview on hover' targetId='hover-preview'
          checked={settings.hoverPreview} onChange={() => onUpdate({ hoverPreview: !settings.hoverPreview })} />
      </SettingsGroup>

      <SettingsGroup title='Recommendations'>
        <CheckboxRow label='In case you missed it on Home' targetId='home-missed' checked={!feed.hide.homeMissed}
          onChange={() => updateFeedHide({ homeMissed: !feed.hide.homeMissed })} />
        <CheckboxRow label='In case you missed it on channel pages' targetId='channel-missed' checked={!feed.hide.channelMissed}
          onChange={() => updateFeedHide({ channelMissed: !feed.hide.channelMissed })} />
        <CheckboxRow label='Group videos by topic on Home' targetId='home-topics' checked={!feed.hide.homeTopics}
          onChange={() => updateFeedHide({ homeTopics: !feed.hide.homeTopics })} />
        <CheckboxRow label='News shelves on Home' targetId='home-news' checked={!feed.hide.homeNews}
          onChange={() => updateFeedHide({ homeNews: !feed.hide.homeNews })} />
        <HiddenTopics home={feed.home} />
        <div className='row' data-setting-row='reset-hidden-recommendations' tabIndex={-1}>
          <span className='row-label'>Hidden videos and channels ({dismissedCount})</span>
          <button type='button' className='choice' aria-label='Reset hidden recommendations'
            data-setting-target='reset-hidden-recommendations' disabled={!dismissedCount}
            onClick={() => {
              const snapshot = getDismissed()
              clearDismissed()
              showUndoableToast('Hidden recommendations reset', {
                label: 'Reset hidden recommendations',
                undo: () => {
                  const { videos, channels } = getDismissed()
                  restoreDismissed({ videos: new Set([...snapshot.videos, ...videos]), channels: new Set([...snapshot.channels, ...channels]) })
                },
              })
            }}>Restore all</button>
        </div>
      </SettingsGroup>

      <SettingsGroup title='Shorts'>
        <SelectRow id='hide-shorts' label='Show Shorts' value={settings.hideShorts ? 'none' : feed.hide.homeShorts ? 'except-home' : 'all'}
          options={[
            { value: 'all', label: 'Everywhere' },
            { value: 'except-home', label: 'Except on Home' },
            { value: 'none', label: 'Nowhere' },
          ]}
          onChange={(scope: string) => {
            if (scope !== 'none') updateFeedHide({ homeShorts: scope === 'except-home' })
            onUpdate({ hideShorts: scope === 'none' })
          }} />
        {!settings.hideShorts && (
          <CheckboxRow label='Auto-advance Shorts' targetId='shorts-auto-advance' checked={settings.shortsAutoAdvance}
            onChange={() => onUpdate({ shortsAutoAdvance: !settings.shortsAutoAdvance })} />
        )}
      </SettingsGroup>

      <SettingsGroup title='Library & navigation'>
        <CheckboxRow label='Remove fully watched videos from Watch later' targetId='remove-watched-later'
          checked={settings.removeWatchedLater} onChange={() => onUpdate({ removeWatchedLater: !settings.removeWatchedLater })} />
        <CheckboxRow label='Full keyboard navigation' targetId='keyboard-navigation' checked={settings.keyboardNavigation}
          hint='Use arrow keys or H, J, K and L to move between controls.'
          onChange={() => onUpdate({ keyboardNavigation: !settings.keyboardNavigation })} />
        <button type='button' className='choice' data-setting-target='keyboard-shortcuts'
          aria-keyshortcuts={GLOBAL_SHORTCUTS.shortcutsDialog.ariaKeyShortcuts} onClick={() => setShortcuts(true)}>
          <Keyboard size={18} aria-hidden='true' /> Keyboard shortcuts
          {settings.keyboardNavigation && <Keycaps keys={GLOBAL_SHORTCUTS.shortcutsDialog.keys} dataHint='shortcuts' />}
        </button>
      </SettingsGroup>
      {shortcuts && createPortal(<ShortcutsDialog onClose={() => setShortcuts(false)} />, getFullscreenElement() ?? document.body)}
    </>
  )
}

/** Reading and composing comments share a page with the inline emoji picker. */
export const CommentSettings = ({ settings, onUpdate }: PreferenceProps) => {
  const language = settings.commentTranslateLanguage
  const options = COMMON_CAPTION_LANGUAGES.map(lang => ({ label: `${lang.label} (${lang.code})`, value: lang.code }))
  if (language && !options.some(option => option.value === language)) {
    options.push({ label: formatCommentLanguageName(language), value: language })
  }
  return (
    <>
      <SettingsGroup title='Comments'>
        <SelectRow id='default-comment-view' label='Default comment tab'
          options={COMMENT_VIEWS.map(view => ({ label: view.label, value: view.id }))}
          value={settings.defaultCommentView} onChange={(defaultCommentView: typeof settings.defaultCommentView) => onUpdate({ defaultCommentView })} />
        <CheckboxRow label='Auto-translate comments' targetId='auto-translate-comments' checked={settings.autoTranslateComments}
          hint='Translates comments outside your browser languages automatically when Browser default is selected.'
          onChange={() => onUpdate({ autoTranslateComments: !settings.autoTranslateComments })} />
        <SelectRow id='comment-translate-language' label='Comment translation language' value={language ?? ''}
          options={[{ value: '', label: `Browser default (${formatCommentLanguageName(resolveCommentTargetLanguage(undefined))})` }, ...options]}
          onChange={(value: string) => onUpdate({ commentTranslateLanguage: value || undefined })} />
      </SettingsGroup>
      <EmojiPickerCustomization settings={settings} onUpdate={onUpdate} />
    </>
  )
}
