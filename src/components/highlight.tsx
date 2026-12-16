/** Render literal matches as text so a title containing markup remains an ordinary title. */
export const highlight = (text: string, term?: string) => {
  const query = term?.trim()
  if (!query) return text
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.split(new RegExp(`(${literal})`, 'giu')).map((part, index) =>
    index % 2 ? <mark key={index}>{part}</mark> : part)
}
