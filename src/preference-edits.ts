const listeners = new Set<() => void>()

/** Saved search and download options have no mounted settings store. */
export const onPreferenceEdit = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Notify account sync only after the new value is available to readers. */
export const preferenceEdited = () => {
  for (const listener of listeners) listener()
}
