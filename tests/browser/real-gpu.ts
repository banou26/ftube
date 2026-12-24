import type { Page } from '@playwright/test'

/** Whether WebGPU runs on a graphics card here. Chrome's software adapter is far too slow for FlyHigh Engine. */
export const hasRealGpu = (page: Page) => page.evaluate(async () => {
  const adapter = await navigator.gpu?.requestAdapter()
  return Boolean(adapter) && !adapter!.info.isFallbackAdapter && adapter!.info.architecture !== 'swiftshader'
})
