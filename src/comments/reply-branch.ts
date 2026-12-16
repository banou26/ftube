type Reply = {
  id: string
  author?: { id: string } | null
  isCreator?: boolean | null
  text: string
  runs?: readonly { emojiUrl?: string | null }[] | null
}

/** Only a direct, available uploader response belongs under this parent. A heart conveys no authorship. */
export const firstCreatorReply = <T extends Reply>(items: readonly T[]) =>
  items.find(item => item.id && item.author?.id && item.isCreator === true
    && (item.text.trim() || item.runs?.some(run => run.emojiUrl)))

/** A continuation may have no total, or a provisional zero even when it contains replies. */
export const replyLabel = (count: number) =>
  count > 0 ? (count === 1 ? '1 reply' : `${count} replies`) : 'Replies'
