import { css } from '@emotion/react'
import { useEffect, useState } from 'preact/hooks'

import { lineAnswers, lineIsGone } from '../engine/line'
import { lineIsBusy } from '../engine/slow-start'

const ASK_EVERY_MS = 3_000
// a jump to a place that is loaded takes less
const JUMP_MS = 500

/** Whether the line is gone, for a player that is `waiting` for its video. It is asked only then. */
export const useLineGone = (waiting: boolean) => {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (!waiting) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (known: boolean) => {
      const own = timer
      // a first visit over a slow line keeps it so full that no answer comes in time
      const answers = !known && (lineIsBusy() || await lineAnswers())
      if (timer !== own) return
      setGone(!answers)
      timer = setTimeout(look, ASK_EVERY_MS, false)
    }
    // whoever asked for what comes next can know it before the video stops
    const known = lineIsGone()
    timer = setTimeout(look, known ? JUMP_MS : ASK_EVERY_MS, known)
    return () => {
      clearTimeout(timer)
      timer = undefined
      setGone(false)
    }
  }, [waiting])
  return waiting && gone
}

const style = css`
  position: absolute;
  top: calc(50% + 3.2rem);
  left: 0;
  right: 0;
  display: grid;
  justify-items: center;
  pointer-events: none;

  span {
    padding: 0.4rem 1rem;
    border-radius: 0.8rem;
    background: rgba(0, 0, 0, 0.6);
    color: #ffffff;
    font: 500 1.4rem/2rem system-ui, sans-serif;
  }
`

/** Goes below the spinner of a player, and is there before its words, so that a screen reader says them. */
export const NoConnection = ({ gone }: { gone: boolean }) => (
  <div css={style} role='status'>{gone ? <span>No connection</span> : undefined}</div>
)
