import { useEffect, useRef } from 'preact/hooks'
import { useLocation, useSearch } from 'wouter'

import { party } from '../party'
import { partySenderLabel } from '../party/over-screen'
import { normalizePartyPath, videoIdOfPath } from '../party/path'
import { useSuggestions } from '../party/use-party'
import { replaceQueue, useQueue } from '../player/queue'
import { getPlayerSession } from '../player/session'
import { queueRuns, settle } from './party-suggestions'
import { showToast } from './ui/toast'

/** Takes this tab where the party's leader goes, and its queue along. Mounted once above the router, so it works from every page. */
export const PartySync = () => {
  const [location, navigate] = useLocation()
  const path = normalizePartyPath(location, useSearch())
  const current = useRef(path)
  current.current = path

  useEffect(() => party.follow.onPage((next) => { if (next !== current.current) navigate(next) }), [navigate])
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
