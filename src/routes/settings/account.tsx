import type { PreferenceProps } from '../../components/settings-fields'
import type { SessionState } from '../../session'
import type { Access, SetupView } from '../../social'
import type { LiveActivitySettings } from '../../social/live-activity-settings'

import { ArrowUpRight, ChevronRight, Copy } from 'lucide-react'
import { useEffect, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { EXTENSION_URL } from '../../components/extension-notice'
import { CheckboxRow, Disclosure, SelectRow, SettingsGroup } from '../../components/settings-fields'
import { showToast } from '../../components/ui/toast'
import { YouTubeAccountSettings } from '../../components/youtube-account-settings'
import { YoutubeLinksSettings } from '../../components/youtube-links-settings'
import { checkGroups, useGroupSyncStatus } from '../../groups/sync-live'
import { atHandle } from '../../session'
import { getSettings } from '../../settings'
import { loadedLiveActivitySocial, loadLiveActivitySocial, type LiveActivitySocial } from '../../social/live-activity-bridge'
import { LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS } from '../../social/live-activity-settings'

const SettingsSync = () => {
  const { settingsState, lib } = useGroupSyncStatus()
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    if (!lib || busy) return
    setBusy(true)
    try {
      if (settingsState === 'signed-out' && !await lib.account.login()) return
      if (settingsState === 'locked' && !await lib.fs.unlock()) return
      await checkGroups()
    } catch {
      showToast('Could not sync settings. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const status = settingsState === 'synced' ? 'Synced with FKN'
    : settingsState === 'signed-out' ? 'Signed out of FKN'
    : settingsState === 'locked' ? 'Storage locked'
    : settingsState === 'error' ? 'Sync failed. Changes saved locally.'
    : settingsState === 'unavailable' ? 'Sync unavailable' : 'Checking FKN…'
  return (
    <SettingsGroup title='Settings sync'>
      <div className='row' data-setting-target='settings-sync' tabIndex={-1}>
        <span className='row-label' role='status'>{busy ? 'Syncing…' : status}</span>
        {lib && settingsState && (
          <button type='button' className='choice' disabled={busy} onClick={() => void sync()}>
            {settingsState === 'signed-out' ? 'Sign in to FKN' : settingsState === 'locked' ? 'Unlock' : 'Sync now'}
          </button>
        )}
      </div>
    </SettingsGroup>
  )
}

type SessionProps = { session: SessionState }

/** Keep YouTube's active identity separate from the FKN account that syncs preferences. */
export const AccountSettings = ({ settings, onUpdate, session, extension }: PreferenceProps & SessionProps & {
  extension: boolean | undefined
}) => {
  const handle = session.signedIn && session.handle ? atHandle(session.handle) : undefined
  const copyHandle = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      showToast('Channel handle copied')
    } catch {
      showToast('Copy failed')
    }
  }
  return (
    <>
      <SettingsGroup title='YouTube account'>
        <div className='row'>
          <span className='row-label'>
            {session.signedIn ? session.name ?? handle ?? 'Signed in'
              : session.retry ? 'Account unavailable' : session.ready ? 'Signed out' : 'Checking account…'}
          </span>
          {session.retry ? (
            <button type='button' className='choice' data-setting-target='youtube-account' onClick={session.retry}>Retry account check</button>
          ) : (
            <Link className='action-pill' data-setting-target='youtube-account' href={session.signedIn ? '/account' : '/signin'}>
              {session.signedIn ? 'Manage account' : 'Sign in'}
            </Link>
          )}
        </div>
        {handle && (
          <div className='row'>
            <span className='row-label'>Channel handle</span>
            <button type='button' className='choice' data-setting-target='channel-handle' aria-label={`Copy channel handle ${handle}`}
              onClick={() => void copyHandle(handle)}>
              {handle}<Copy size={15} aria-hidden='true' />
            </button>
          </div>
        )}
      </SettingsGroup>
      <SettingsSync />
      <SettingsGroup title='Browser extension'>
        <div className='row'>
          <span className='row-label'>{extension === undefined ? 'Checking extension…' : extension ? 'FKN extension connected' : 'FKN relay'}</span>
          {extension === false && (
            <a className='action-pill' href={EXTENSION_URL} target='_blank' rel='noreferrer'>
              Get the extension <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          )}
        </div>
        {extension === false && (
          <CheckboxRow label='Offer the extension in the header' targetId='offer-extension' checked={settings.suggestExtension}
            onChange={() => onUpdate({ suggestExtension: !settings.suggestExtension })} />
        )}
        <YoutubeLinksSettings />
      </SettingsGroup>
    </>
  )
}

/** Signed-out viewers have one sign-in action. Channel-specific preferences live in the subscription directory. */
export const NotificationSettings = ({ session }: SessionProps) => (
  <>
    {session.signedIn && (
      <SettingsGroup title='Subscriptions'>
        <Link className='settings-action' data-setting-target='channel-notifications' href='/feed/channels'>
          Manage channel notifications <ChevronRight size={18} aria-hidden='true' />
        </Link>
      </SettingsGroup>
    )}
    <YouTubeAccountSettings page='NOTIFICATIONS' signedIn={session.signedIn} />
  </>
)

const UNAVAILABLE: Access = { ready: false, reason: 'unavailable' }

/**
 * `@banou/social`, loaded with the broker frame as the page opens, and Social's access as it answers now and after
 * each change. Social's popup opens only from a call made inside the click, before any await, which a lazy import in
 * the click would come after.
 */
const useSocial = () => {
  const [social, setSocial] = useState<LiveActivitySocial | undefined>(loadedLiveActivitySocial)
  const [access, setAccess] = useState<Access>()
  const load = async () => {
    const loaded = await loadLiveActivitySocial()
    setSocial(loaded)
    return loaded
  }
  const failed = () => setAccess(UNAVAILABLE)
  useEffect(() => { void load().catch(failed) }, [])
  useEffect(() => social?.onAccess(setAccess), [social])
  return { social, access, retry: () => void load().then(loaded => loaded.access()).then(setAccess, failed) }
}

/** How Social stands with Discord, the press that goes with it and the part of Social's popup that opens. */
const DISCORD = {
  connected: ['Connected', 'Discord settings', 'integrations'],
  paused: ['Paused', 'Discord settings', 'integrations'],
  disconnected: ['Not connected', 'Connect', 'integrations/discord'],
  expired: ['Discord sign-in expired', 'Reconnect', 'integrations/discord'],
} as const

/** Social tells this only to an app allowed live activity. Its 0.1.4 client passes it on, but has no types for it yet. */
const discordOf = (access: Access | undefined) => {
  const { discord } = (access as { integrations?: { discord?: string } } | undefined)?.integrations ?? {}
  return discord && Object.hasOwn(DISCORD, discord) ? discord as keyof typeof DISCORD : undefined
}

const activityChoices = [
  ['videos', 'Share videos', 'videos'],
  ['shorts', 'Share Shorts', 'shorts'],
  ['livestreams', 'Share livestreams', 'livestreams'],
  ['showChannel', 'Show channel name and avatar', 'channel'],
  ['showThumbnail', 'Show video thumbnail', 'thumbnail'],
  ['showTimestamps', 'Show playback progress', 'timestamps'],
  ['showButtons', 'Show Watch on FTube button and links', 'buttons'],
  ['showWhilePaused', 'Keep showing while paused', 'paused'],
] as const

const Activity = ({ settings, onUpdate }: PreferenceProps) => {
  const { social, access, retry } = useSocial()
  const options = settings.liveActivity
  const patch = (values: Partial<LiveActivitySettings>) => onUpdate({ liveActivity: { ...getSettings().liveActivity, ...values } })

  const place = (what: 'posts' | 'activity', label: string, targetId: string, on: boolean, set: (on: boolean) => void) => {
    const allowed = access?.ready && (what === 'posts' ? access.posts.includes('watched') : access.activity)
    const away = access && !access.ready && access.reason === 'unavailable'
    // its popup signs in, unlocks and picks a name first where that is missing
    const ask = () => void social?.ask(what === 'posts' ? { posts: ['watched'] } : { activity: true })
    return (
      <>
        <CheckboxRow label={label} targetId={targetId} checked={on} onChange={() => {
          if (on) void social?.stop(what)
          // before Social's first answer it may well allow this already
          else if (access && !allowed) ask()
          set(!on)
        }} />
        {on && access && !allowed && (
          <div className='row' data-activity-step={what}>
            {away && <span className='sub-note' role='status'>Social is not available right now</span>}
            <button type='button' className='choice' onClick={away ? retry : ask}>{away ? 'Try again' : 'Allow it on Social'}</button>
          </div>
        )}
      </>
    )
  }

  const discord = discordOf(access)
  return (
    <SettingsGroup title='Activity'>
      {place('posts', 'Post finished videos to FKN Social', 'post-finished-videos', settings.postFinishedVideos,
        postFinishedVideos => onUpdate({ postFinishedVideos }))}
      {place('activity', 'Share live activity on Discord', 'share-live-activity', settings.shareLiveActivity,
        shareLiveActivity => onUpdate({ shareLiveActivity }))}
      {settings.shareLiveActivity && (
        <>
          {discord && (
            <div className='row' data-discord-state={discord}>
              <span className='sub-note' role='status'>{DISCORD[discord][0]}</span>
              <button type='button' className='choice' onClick={() => void social?.setup(DISCORD[discord][2] as SetupView)}>{DISCORD[discord][1]}</button>
            </div>
          )}
          <Disclosure title='What to share' id='activity-options' open>
            {activityChoices.map(([key, label, target]) => (
              <CheckboxRow key={key} label={label} targetId={'live-activity-' + target} checked={options[key]}
                onChange={() => patch({ [key]: !options[key] })} />
            ))}
            <CheckboxRow
              label='Auto-start Watch together'
              targetId='live-activity-watch-together'
              hint='Starts a Watch together room when Discord Rich Presence is active and shares the join link instead of the video link.'
              checked={options.autoWatchTogether}
              onChange={() => patch({ autoWatchTogether: !options.autoWatchTogether })}
            />
            <SelectRow id='live-activity-status-display' label='Status text' value={options.statusDisplay}
              options={LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS} onChange={(statusDisplay: LiveActivitySettings['statusDisplay']) => patch({ statusDisplay })} />
          </Disclosure>
        </>
      )}
    </SettingsGroup>
  )
}

/** History, sharing and YouTube privacy controls have independent consent and storage. */
export const PrivacySettings = ({ settings, onUpdate, session }: PreferenceProps & SessionProps) => (
  <>
    <SettingsGroup title='Sharing'>
      <CheckboxRow label='Quick share button' targetId='quick-share-button' checked={settings.quickShareButton}
        hint='Copy the link on click. Shift-click opens the share dialog.'
        onChange={() => onUpdate({ quickShareButton: !settings.quickShareButton })} />
    </SettingsGroup>
    <Activity settings={settings} onUpdate={onUpdate} />
    <SettingsGroup title='History & data'>
      <Link className='settings-action' data-setting-target='watch-history' href='/feed/history'>
        Watch history <ChevronRight size={18} aria-hidden='true' />
      </Link>
      <Link className='settings-action' data-setting-target='privacy-policy' href='/privacy'>
        Privacy policy <ChevronRight size={18} aria-hidden='true' />
      </Link>
    </SettingsGroup>
    <YouTubeAccountSettings page='PRIVACY' signedIn={session.signedIn} />
  </>
)
