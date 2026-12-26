/** A worker that does no more than say that it is there, as `src/engine/egress.worker.ts` does once its code runs. */
export class MockWorker extends EventTarget {
  constructor() {
    super()
    queueMicrotask(() => this.dispatchEvent(new Event('message')))
  }

  postMessage() {}
  terminate() {}
}
