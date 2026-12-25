/** `build`, run once: every later call gets the same promise. One that failed is dropped, so that the next call builds again. */
export const keepOnSuccess = <T>(build: () => Promise<T>) => {
  let pending: Promise<T> | undefined
  const run = () => pending ??= build().catch((error: unknown) => {
    pending = undefined
    throw error
  })
  run.reset = () => {
    pending = undefined
  }
  return run
}
