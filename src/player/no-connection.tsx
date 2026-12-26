import { css } from '@emotion/react'
import { useEffect, useState } from 'preact/hooks'

import { fknIsSilent, lineAnswers, lineIsGone } from '../engine/line'
import { FKN_SILENT } from '../frame/protocol'

const ASK_EVERY_MS = 3_000
// in a row, over all tries of a video: about 20 s without an answer. The first one takes 1 to 3 s, and up to 18 s on an emulated
// phone (measured 2026-12-25)
const SILENT_LOOKS = 4
// a jump to a place that is loaded takes less
const JUMP_MS = 500

let silentLooks = 0

/**
 * What a player that is `waiting` for its video says of the line, or of FKN's servers behind it, once nothing comes from there. The
 * line is asked only then. A start over a slow line is no such wait: it fills the line, and over 400 kbit/s the answer then took up
 * to 27 s in Firefox (measured 2026-12-25).
 */
export const useLineGone = (waiting: boolean) => {
  const [gone, setGone] = useState<string>()
  useEffect(() => {
    if (!waiting) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = async (known: boolean) => {
      const own = timer
      const answers = !known && await lineAnswers()
      if (timer !== own) return
      silentLooks = answers && fknIsSilent() ? silentLooks + 1 : 0
      setGone(!answers ? 'No connection' : silentLooks >= SILENT_LOOKS ? FKN_SILENT : undefined)
      timer = setTimeout(look, ASK_EVERY_MS, false)
    }
    // whoever asked for what comes next can know it before the video stops
    const known = lineIsGone()
    timer = setTimeout(look, known ? JUMP_MS : ASK_EVERY_MS, known)
    return () => {
      clearTimeout(timer)
      timer = undefined
      setGone(undefined)
    }
  }, [waiting])
  return waiting ? gone : undefined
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
export const NoConnection = ({ gone }: { gone: string | undefined }) => (
  <div css={style} role='status'>{gone ? <span>{gone}</span> : undefined}</div>
)
