import type { PreferenceProps } from '../../components/settings-fields'
import type { SessionState } from '../../session'
import type { Access, SetupView } from '../../social'
import type { LiveActivitySocial } from '../../social/live-activity-bridge'
import type { LiveActivitySettings } from '../../social/live-activity-settings'

import { ArrowUpRight, ChevronRight, Copy } from 'lucide-react'
import { useId, useState } from 'preact/hooks'
import { Link } from 'wouter'

import { EXTENSION_URL, useExtensionExposed } from '../../components/extension-notice'
import { CheckboxRow, Disclosure, SelectRow, SettingsGroup } from '../../components/settings-fields'
import { ConfirmDialog } from '../../components/ui/confirm-dialog'
import { openDialogFromButton } from '../../components/ui/dialog'
import { showToast } from '../../components/ui/toast'
import { YouTubeAccountSettings } from '../../components/youtube-account-settings'
import { YoutubeLinksSettings } from '../../components/youtube-links-settings'
import { usesAccount } from '../../engine/signed-in'
import { deleteEverything, signedInAnywhere } from '../../forget'
import { checkGroups, useGroupSyncStatus } from '../../groups/sync-live'
import { atHandle } from '../../session'
import { getSettings } from '../../settings'
import { LIVE_ACTIVITY_STATUS_DISPLAY_OPTIONS } from '../../social/live-activity-settings'
import { placesOf } from '../../social/places'
import { useSocial } from '../../social/use-social'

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
export const AccountSettings = ({ session }: SessionProps) => {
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
    </>
  )
}

export const ExtensionSettings = ({ settings, onUpdate }: PreferenceProps) => {
  const extension = useExtensionExposed()
  return (
    <>
      <SettingsGroup title='FKN extension'>
        <div className='row' data-setting-target='extension-status' tabIndex={-1}>
          <span className='row-label'>{extension === undefined ? 'Checking extension…' : extension ? 'FKN extension connected' : 'FKN relay'}</span>
          {extension === false && (
            <a className='action-pill' href={EXTENSION_URL} target='_blank' rel='noreferrer'>
              Get the extension <ArrowUpRight size={16} aria-hidden='true' />
            </a>
          )}
        </div>
        <YoutubeLinksSettings />
      </SettingsGroup>
      <SettingsGroup title='Header'>
        <CheckboxRow label='Show tips in the header' targetId='offer-extension' checked={settings.suggestExtension}
          onChange={() => onUpdate({ suggestExtension: !settings.suggestExtension })} />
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

/** How Social stands with Discord, the press that goes with it and the part of Social's popup that opens. */
const DISCORD = {
  connected: ['Connected', 'Discord settings', 'integrations'],
  paused: ['Paused', 'Discord settings', 'integrations'],
  disconnected: ['Not connected', 'Connect', 'integrations/discord'],
  expired: ['Discord sign-in expired', 'Reconnect', 'integrations/discord'],
} as const

/** Why Social cannot say what it allows, and the press that goes with it. */
const AWAY = {
  'signed-out': ['Signed out of FKN', 'Sign in'],
  locked: ['Storage locked', 'Unlock'],
  unavailable: ['Social is not available right now', 'Try again'],
} as const

const Place = ({ name, status, action, onOpen }: { name: string, status: string, action: string, onOpen: () => void }) => {
  const id = useId()
  return (
    <div className='row' data-activity-place={name}>
      <span className='row-label' id={id}>{name}<span className='sub-note' role='status'>{status}</span></span>
      <button type='button' className='choice' aria-describedby={id} onClick={onOpen}>{action}</button>
    </div>
  )
}

/** A switch that is Social's own answer: on while Social allows `what`, and while the person's yes is still missing there. */
const SocialSwitch = ({ what, label, targetId, social, access }: {
  what: 'posts' | 'activity', label: string, targetId: string, social: LiveActivitySocial | undefined, access: Access | undefined
}) => {
  // what was pressed, until Social has answered it
  const [pressed, setPressed] = useState<boolean>()
  const on = pressed ?? isOn(access, what)
  const settle = (press: boolean, answer: Promise<Access> | undefined) => {
    setPressed(press)
    void answer?.finally(() => setPressed(undefined))
  }
  // its popup signs in, unlocks and picks a name first where that is missing
  const ask = () => settle(true, social?.ask(what === 'posts' ? { posts: ['watched'] } : { activity: true }))
  return (
    <>
      <CheckboxRow label={label} targetId={targetId} checked={on} disabled={!social || !access}
        onChange={() => on ? settle(false, social?.stop(what)) : ask()} />
      {access?.ready && access.asked.includes(what) && (
        <div className='row' data-activity-step={what}>
          <button type='button' className='choice' onClick={ask}>Allow it on Social</button>
        </div>
      )}
    </>
  )
}

const isOn = (access: Access | undefined, what: 'posts' | 'activity') => Boolean(access?.ready && (
  access.asked.includes(what) || (what === 'posts' ? access.posts.includes('watched') : access.activity)
))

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
  const { friends, discord } = placesOf(access)
  const discordRow = discord && Object.hasOwn(DISCORD, discord) ? DISCORD[discord as keyof typeof DISCORD] : undefined
  // a name that is still missing is asked for by the press on a switch
  const away = access && !access.ready && access.reason !== 'setup' ? access.reason : undefined
  return (
    <SettingsGroup title='Activity'>
      {away && (
        <div className='row' data-social-away={away}>
          <span className='row-label' role='status'>{AWAY[away][0]}</span>
          <button type='button' className='choice' onClick={away === 'unavailable' ? retry : () => void social?.setup()}>{AWAY[away][1]}</button>
        </div>
      )}
      <SocialSwitch what='posts' label='Post finished videos to FKN Social' targetId='post-finished-videos' social={social} access={access} />
      <SocialSwitch what='activity' label='Share live activity' targetId='share-live-activity' social={social} access={access} />
      {isOn(access, 'activity') && (
        <>
          {typeof friends === 'boolean' && (
            <Place name='Friends on Social' status={friends ? 'On' : 'Off'} action={friends ? 'Change' : 'Turn on'} onOpen={() => void social?.setup('apps')} />
          )}
          {discordRow && (
            <Place name='Discord' status={discordRow[0]} action={discordRow[1]} onOpen={() => void social?.setup(discordRow[2] as SetupView)} />
          )}
          <Disclosure title='What to share' id='activity-options' open>
            {activityChoices.map(([key, label, target]) => (
              <CheckboxRow key={key} label={label} targetId={'live-activity-' + target} checked={options[key]}
                onChange={() => patch({ [key]: !options[key] })} />
            ))}
            <CheckboxRow
              label='Auto-start Watch together'
              targetId='live-activity-watch-together'
              hint='Discord and your friends on Social see a join link instead of the video link.'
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

const LOST = 'followed channels, groups, playlists, watch history, kept videos and settings will be deleted'

const DeleteEverything = () => {
  // as it was asked: signing out would change it
  const [question, setQuestion] = useState<string>()
  const [deleting, setDeleting] = useState(false)
  const ask = () => setQuestion(signedInAnywhere() ? `You will be signed out, and your ${LOST}, except what is on your account.` : `Your ${LOST}.`)
  const onDelete = async () => {
    setDeleting(true)
    const failed = await deleteEverything()
    if (!failed) return
    setDeleting(false)
    showToast(`Could not sign out of ${failed}, so nothing was deleted. Try again.`)
  }
  return (
    <>
      <button type='button' className='settings-action' data-setting-target='delete-everything' onClick={openDialogFromButton(ask)}>
        Delete everything in this browser
      </button>
      {question && (
        <ConfirmDialog
          title='Delete everything in this browser?'
          action='Delete'
          busy={deleting ? 'Deleting…' : undefined}
          onClose={() => setQuestion(undefined)}
          onConfirm={() => void onDelete()}
        >
          {question}
        </ConfirmDialog>
      )}
    </>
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
      {!usesAccount() && (
        <Link className='settings-action' data-setting-target='move-subscriptions' href='/feed/channels'>
          Import or export subscriptions <ChevronRight size={18} aria-hidden='true' />
        </Link>
      )}
      <Link className='settings-action' data-setting-target='privacy-policy' href='/privacy'>
        Privacy policy <ChevronRight size={18} aria-hidden='true' />
      </Link>
      <DeleteEverything />
    </SettingsGroup>
    <YouTubeAccountSettings page='PRIVACY' signedIn={session.signedIn} />
  </>
)
