import type { HomeTag } from '../feeds/home-tags'

import { css } from '@emotion/react'
import { ChevronRight, FolderPlus, House, Pencil } from 'lucide-react'
import { useState } from 'preact/hooks'
import { Link } from 'wouter'

import { useDocumentTitle } from '../app'
import { ChannelUploads } from '../components/channel-uploads'
import { formatCount, safeDecode } from '../components/format'
import GroupDialog from '../components/group-dialog'
import { addTags, tagKey } from '../feeds/home-tags'
import { getFeedViewSettings, updateFeedViewSettings, useFeedViewSettings } from '../feeds/settings'
import { directSubgroups, groupAncestors, groupChannelsWithDescendants, groupHrefFor, useGroups } from '../groups/store'
import { groupEmptyPageAction } from '../groups/picker'
import { useSession } from '../session'
import { signIn } from '../sign-in'
import { useFollows } from '../subscriptions/follows'

const style = css`
  padding: 2.4rem 1.6rem;

  .crumbs {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin-bottom: 1.2rem;
    font-size: 1.3rem;
    color: var(--text-secondary);
  }

  .crumb-segment {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }

  .crumb {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.2rem 0.6rem;
    border-radius: 0.6rem;
    color: var(--text-secondary);
    transition: background 0.15s ease, color 0.15s ease;
  }

  .crumb:hover {
    background: var(--bg-hover);
    color: var(--text-primary);
  }

  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1.6rem;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .subgroups {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
    margin-top: 1.6rem;
  }

  .subgroup {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.4rem;
    padding: 0 1.2rem;
    border-radius: 1.7rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    transition: background 0.15s ease;
  }

  .subgroup:hover {
    background: var(--bg-chip-hover);
  }

  .subgroup-count {
    font-size: 1.2rem;
    font-weight: 400;
    color: var(--text-secondary);
  }

  .icon {
    flex: none;
    width: 6.4rem;
    height: 6.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 50%;
    background: var(--bg-chip);
    font-size: 3.2rem;
  }

  /* wide enough for a name: without the room for it beside them, the buttons go below */
  .info {
    flex: 1 0 20rem;
    min-width: 0;
  }

  .info .name {
    margin: 0;
    font-size: 2.8rem;
    font-weight: 700;
    line-height: 3.6rem;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .info .meta {
    margin-top: 0.4rem;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  .edit {
    flex: none;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    height: 3.6rem;
    padding: 0 1.6rem;
    border: none;
    border-radius: 1.8rem;
    background: var(--bg-chip);
    color: var(--text-primary);
    font-size: 1.4rem;
    font-weight: 500;
    text-decoration: none;
    cursor: pointer;
    transition: background 0.15s ease;
  }

  .edit:hover {
    background: var(--bg-chip-hover);
  }

  .edit[aria-pressed='true'] {
    background: var(--bg-inverse);
    color: var(--text-inverse);
  }

  .empty-state {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1.2rem;
    margin: 0 0 2.4rem;
  }

  .empty-state .notice {
    margin: 0;
    font-size: 1.4rem;
    color: var(--text-secondary);
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.8rem;
  }

  .not-found {
    color: var(--text-secondary);
  }
`

const ShowOnHome = ({ groupId }: { groupId: string }) => {
  const tag: HomeTag = { kind: 'group', value: groupId }
  const isThis = (item: HomeTag) => tagKey(item) === tagKey(tag)
  const shown = useFeedViewSettings().home.tags.some(isThis)
  const toggle = () => {
    const { home } = getFeedViewSettings()
    updateFeedViewSettings({ home: shown ? { ...home, tags: home.tags.filter(item => !isThis(item)) } : addTags(home, 'tags', [tag]) })
  }
  return (
    <button type='button' className='edit' aria-pressed={shown} onClick={toggle}>
      <House size={18} strokeWidth={1.5} />
      Show on Home
    </button>
  )
}

const GroupPage = ({ params }: { params: { id: string } }) => {
  const { signedIn, ready } = useSession()
  const follows = useFollows()
  const groups = useGroups()
  const group = groups.find(candidate => candidate.id === safeDecode(params.id))
  useDocumentTitle(group?.name ?? 'Group')
  const [editing, setEditing] = useState(false)
  const [creatingSubgroup, setCreatingSubgroup] = useState(false)
  const ancestors = group ? groupAncestors(groups, group.id) : []
  const subgroups = group ? directSubgroups(groups, group.id) : []
  const channels = group ? groupChannelsWithDescendants(groups, group.id) : []

  if (!group) {
    return (
      <main css={style}>
        <p className='not-found'>Group not found</p>
      </main>
    )
  }

  const metaText = subgroups.length > 0
    ? `${formatCount(channels.length, 'channel')} • ${formatCount(subgroups.length, 'subfolder')}`
    : formatCount(channels.length, 'channel')

  return (
    <main css={style}>
      {ancestors.length > 0
        ? (
          <nav className='crumbs' aria-label='Parent folders'>
            <Link href='/feed/groups' className='crumb'>Groups</Link>
            {ancestors.map(ancestor => (
              <span key={ancestor.id} className='crumb-segment'>
                <ChevronRight size={14} strokeWidth={1.5} aria-hidden='true' />
                <Link href={groupHrefFor(ancestor.id)} className='crumb'>
                  <span aria-hidden='true'>{ancestor.emoji}</span>
                  {ancestor.name}
                </Link>
              </span>
            ))}
          </nav>
        )
        : undefined}
      <div className='top'>
        <span className='icon' aria-hidden='true'>{group.emoji}</span>
        <div className='info'>
          <h1 className='name'>{group.name}</h1>
          <div className='meta'>{metaText}</div>
        </div>
        <div className='actions'>
          <ShowOnHome groupId={group.id} />
          <button type='button' className='edit' onClick={() => setCreatingSubgroup(true)}>
            <FolderPlus size={18} strokeWidth={1.5} />
            New subfolder
          </button>
          <button type='button' className='edit' onClick={() => setEditing(true)}>
            <Pencil size={18} strokeWidth={1.5} />
            Edit
          </button>
        </div>
      </div>
      {subgroups.length > 0
        ? (
          <div className='subgroups' aria-label='Subfolders'>
            {subgroups.map(child => {
              const childChannels = groupChannelsWithDescendants(groups, child.id).length
              return (
                <Link key={child.id} href={groupHrefFor(child.id)} className='subgroup'>
                  <span aria-hidden='true'>{child.emoji}</span>
                  <span>{child.name}</span>
                  <span className='subgroup-count'>{childChannels}</span>
                </Link>
              )
            })}
          </div>
        )
        : undefined}
      <ChannelUploads key={group.id} channels={channels} emptyTitle='No videos from the channels in this group'>
        {channels.length === 0
          ? (() => {
            const emptyState = groupEmptyPageAction({ canPick: signedIn || Boolean(follows?.length), hasSubgroups: subgroups.length > 0 })
            return (
              <div className='empty-state'>
                <p className='notice'>{emptyState.message}</p>
                <div className='empty-actions'>
                  {emptyState.primaryAction === 'pick-subscriptions'
                    ? (
                      <button type='button' className='edit' onClick={() => setEditing(true)}>
                        Pick from subscriptions
                      </button>
                    )
                    : ready
                      ? (
                        <button type='button' className='edit' onClick={signIn}>
                          Sign in
                        </button>
                      )
                      : undefined}
                  <Link href={emptyState.browseHref} className='edit'>{emptyState.browseLabel}</Link>
                </div>
              </div>
            )
          })()
          : undefined}
      </ChannelUploads>
      {editing ? <GroupDialog group={group} onClose={() => setEditing(false)} /> : undefined}
      {creatingSubgroup ? <GroupDialog parentId={group.id} onClose={() => setCreatingSubgroup(false)} /> : undefined}
    </main>
  )
}

export default GroupPage
