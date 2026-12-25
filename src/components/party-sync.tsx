import { useEffect, useRef } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { party } from '../party'
import { partySenderLabel } from '../party/over-screen'
import { partyPath, videoIdOfPath } from '../party/path'
import { RESUMED_INVITE } from '../party/store'
import { useSuggestions } from '../party/use-party'
import { playerHref, watchIn } from '../player/links'
import { playOverPage } from '../player/over-page'
import { replaceQueue, useQueue } from '../player/queue'
import { getPlayerSession, usePlayerSession } from '../player/session'
import { queueRuns, settle } from './party-suggestions'
import { showToast } from './ui/toast'

/** How long the name of a host may take. It comes with the first words of its tab, unless it has none. */
const NAME_COMES_MS = 2_000

/** The party whose host this tab was with, also before it was loaded anew. */
let met = RESUMED_INVITE

/** Says whom somebody who came by a link is with, the first time that they are taken along. */
const greet = async () => {
  const state = party.getState()
  // whoever opened the room and gave the lead away did not come by a link
  if (state.status !== 'active' || state.isLeader || state.isOwner || state.invite === met) return
  met = state.invite
  const { leader } = state
  const { promise: named, resolve } = Promise.withResolvers<void>()
  const off = party.onPresence(() => { if (party.nameOf(leader)) resolve() })
  if (party.nameOf(leader)) resolve()
  const timer = setTimeout(resolve, NAME_COMES_MS)
  await named
  clearTimeout(timer)
  off()
  if (party.leaderId() === leader) showToast(`Watching with ${partySenderLabel({ from: leader, self: false, resolvedName: party.nameOf(leader) })}`)
}

/** Takes this tab where the party's leader goes, and its queue along. Mounted once above the router, so it works from every page. */
export const PartySync = () => {
  const [location, navigate] = useLocation()
  const page = `${location}?${useSearch()}`
  const current = useRef(page)
  current.current = page
  // the miniplayer, and full screen, go on to the next video while the page stays
  const path = playerHref(usePlayerSession()) ?? page

  useEffect(() => party.follow.onPage((next) => {
    const video = watchIn(next.split('?')[1] ?? '')
    // Back leads to where somebody came from, not to the page of the link
    if (!(video && playOverPage(video)) && next !== partyPath(current.current)) navigate(next, { replace: current.current.startsWith('/party?') })
    void greet()
  }), [navigate])
  useEffect(() => party.follow.setPage(path), [path])
  useEffect(() => party.onLeaderChange(({ previousLeaderId, leaderId, reason }) => {
    if (leaderId !== party.selfId() || leaderId === previousLeaderId || reason === 'reclaim' || party.roster().length < 2) return
    showToast('You are the host now')
  }), [])
  useEffect(() => party.suggest.onAsked((suggestion) => {
    if (!party.isLeader()) return
    const verdict = queueRuns(getPlayerSession()) ? 'queued' : 'played'
    const { from, title } = suggestion
    showToast(`${partySenderLabel({ from, self: false, resolvedName: party.nameOf(from) })} suggests ${title}`, {
      label: verdict === 'queued' ? 'Add to queue' : 'Play now',
      onAction: () => { if (party.isLeader()) settle(party, suggestion, verdict, navigate) },
    })
  }), [navigate])
  // a suggestion is played once whoever leads is on its page, however it came there
  const suggestions = useSuggestions()
  useEffect(() => {
    const id = videoIdOfPath(path)
    if (id && party.isLeader() && suggestions.some(one => one.id === id)) party.suggest.settle(id, 'played')
  }, [path, suggestions])
  useEffect(() => party.suggest.onSettled(({ from, title }, verdict) => {
    if (from !== party.selfId() || party.isLeader() || verdict === 'played') return
    showToast(`${verdict === 'queued' ? 'Added to the queue' : 'Declined'}: ${title}`)
  }), [])
  useEffect(() => party.queue.onTake(next => replaceQueue(next, getPlayerSession().videoId)), [])
  const queue = useQueue()
  useEffect(() => party.queue.set(queue), [queue])
  useEffect(() => { void party.resume() }, [])

  return null
}

export default PartySync
