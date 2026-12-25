import type { Client } from 'urql'

import { useEffect, useRef } from 'preact/hooks'
import { useClient } from 'urql'

import { gql } from '../generated'

const CHANNEL_PICTURE = gql(`
  query ChannelPicture($id: ID!) {
    channelPicture(id: $id) {
      id
      avatar
    }
  }
`)

const onScreen = new Set<string>()
const asked = new Set<string>()
let isAsking = false

// one after the other, as somebody can follow hundreds. The answer goes to where the channel is kept (src/graphql.ts)
const askForPictures = async (client: Client) => {
  if (isAsking) return
  isAsking = true
  for (const id of onScreen) {
    onScreen.delete(id)
    if (asked.has(id)) continue
    asked.add(id)
    await client.query(CHANNEL_PICTURE, { id }).toPromise()
  }
  isAsking = false
}

/** The letter that stands for a channel without a picture, which asks YouTube for one as soon as it is on the screen. */
export const ChannelLetter = ({ channel: { id, name }, className }: { channel: { id: string, name: string }, className?: string }) => {
  const client = useClient()
  const letter = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.at(-1)?.isIntersecting) return onScreen.delete(id)
      onScreen.add(id)
      void askForPictures(client)
    })
    observer.observe(letter.current!)
    return () => {
      observer.disconnect()
      onScreen.delete(id)
    }
  }, [client, id])

  return <span ref={letter} className={className} aria-hidden='true'>{name.slice(0, 1).toUpperCase()}</span>
}
