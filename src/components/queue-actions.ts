import type { QueueEntry } from '../player/queue'

import { party } from '../party'
import { appendQueueEntry, removeFromQueueById } from '../player/queue'
import { getPlayerSession, openPlayer } from '../player/session'
import { showUndoableToast } from '../undo'
import { showToast } from './ui/toast'

/** Puts a video at the end of the queue, and starts it when nothing plays. */
export const addToQueue = (video: QueueEntry) => {
  const { id, title, thumbnail } = video
  const added = appendQueueEntry(video)
  const idle = !getPlayerSession().videoId
  if (idle) openPlayer({ videoId: id, title, poster: thumbnail ?? undefined })
  if (added) {
    showUndoableToast('Added to queue', {
      label: `Add ${title} to queue`,
      undo: () => removeFromQueueById(id),
      undoneMessage: 'Removed from queue',
    })
  } else {
    showToast(idle ? 'Playing from queue' : 'Already in queue')
  }
}

const ANSWERS = {
  asked: 'Suggested to the host',
  known: 'Already suggested',
  full: '10 of your suggestions are still waiting',
  failed: 'Could not suggest it',
}

/** Suggests a video to whoever leads this tab's party. */
export const suggestVideo = (video: QueueEntry) => { showToast(ANSWERS[party.suggest.ask(video)]) }
