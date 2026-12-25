/** Inserts `insert` into `text` across the clamped `[start, end]` range and returns the updated text and caret offset. */
export const insertAtCursor = (
  text: string,
  start: number,
  end: number,
  insert: string,
): { value: string, cursor: number } => {
  const from = Math.max(0, Math.min(start, end, text.length))
  const to = Math.max(from, Math.min(Math.max(start, end), text.length))
  return {
    value: `${text.slice(0, from)}${insert}${text.slice(to)}`,
    cursor: from + insert.length,
  }
}
