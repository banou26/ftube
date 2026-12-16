import { deflateSync } from 'node:zlib'

import type { Locator, Page } from '@playwright/test'

import { installMockPlayback } from './mock-playback'
import { expect, hideFknNotice, test } from './test'

// 4x4 #2563eb WebP encoded via Chromium canvas (RIFF/WEBP + VP8X/ICCP/VP8)
const VALID_WEBP_BYTES = Buffer.from(
  'UklGRhwCAABXRUJQVlA4WAoAAAAgAAAAAwAAAwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDggLgAAANABAJ0BKgQABAABQCYloAJ0ugH4AAOwAP7vUS/+5wPZwPZwP46//mwIGaHzoAA=',
  'base64',
)

const crcTable = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    }
    table[n] = c >>> 0
  }
  return table
})()

const crc32 = (bytes: Uint8Array) => {
  let c = 0xffffffff
  for (const byte of bytes) {
    c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

const pngChunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 4, 'ascii')
  Buffer.from(data).copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

const makeSolidPng = (r: number, g: number, b: number, width = 4, height = 4) => {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB color type

  const rowBytes = 1 + width * 3
  const raw = Buffer.alloc(rowBytes * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowBytes
    raw[rowStart] = 0 // filter None
    for (let x = 0; x < width; x += 1) {
      const px = rowStart + 1 + x * 3
      raw[px] = r
      raw[px + 1] = g
      raw[px + 2] = b
    }
  }

  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

const VALID_PNG_BYTES = makeSolidPng(28, 125, 92)

const blockExternalNetwork = async (page: Page) => {
  await page.route('https://*.sdbx.app/**', route => route.abort())
  await page.route('https://www.youtube.com/**', route => route.abort())
}

const setRangeInput = async (slider: Locator, value: number) => {
  await slider.evaluate((el, nextValue) => {
    const input = el as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, String(nextValue))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
}

const expectNoHorizontalOverflow = async (page: Page, context: string) => {
  await expect.poll(async () => {
    return page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    }))
  }, { message: `expected zero horizontal overflow on ${context}` }).toEqual({ overflow: 0 })
}

test('Solid, Gradient, and Dimmer update Home preview and real browsing pages across Dark and Light themes (APP-1161)', async ({ page }) => {
  await blockExternalNetwork(page)
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/settings?section=customization')
  const panel = page.locator('#custom-appearance')
  await expect(panel).toBeVisible()

  await panel.getByRole('button', { name: 'Dark', exact: true }).click()

  const bgRadioGroup = panel.getByRole('radiogroup', { name: 'Background type' })
  await expect(bgRadioGroup.getByRole('radio', { name: 'Default', exact: true })).toHaveAttribute('aria-checked', 'true')

  const homePreview = panel.locator('[data-appearance-preview-page="home"]')
  await expect(homePreview).toHaveAttribute('data-backdrop-active', 'false')
  await expect(panel.locator('[data-preview-scope-status="true"]')).toHaveText('Applied on browsing pages')

  // 1. Solid background color -> reveals scope checkboxes (Browsing checked, Watch unchecked by default)
  await bgRadioGroup.getByRole('radio', { name: 'Solid', exact: true }).click()
  await expect(panel.getByRole('checkbox', { name: 'Browsing pages', exact: true })).toBeChecked()
  await expect(panel.getByRole('checkbox', { name: 'Watch', exact: true })).not.toBeChecked()

  const solidHex = panel.getByLabel('Background solid color hex')
  await solidHex.fill('#1c2d4a')
  await solidHex.press('Enter')

  const previewBackdrop = homePreview.locator('[data-page-backdrop-layer="true"]')
  await expect(homePreview).toHaveAttribute('data-backdrop-active', 'true')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'solid')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-color', 'rgb(28, 45, 74)')
  await expect(previewBackdrop.locator('.page-backdrop-dimmer')).toHaveCSS('background-color', 'rgb(15, 15, 15)')

  // Invalid solid hex preserves previous valid solid backdrop
  await solidHex.fill('#12')
  await solidHex.blur()
  await expect(panel.locator('#appearance-bg-solid-error')).toBeVisible()
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-color', 'rgb(28, 45, 74)')

  // 2. Gradient presets + live angle slider + live dimmer slider
  await bgRadioGroup.getByRole('radio', { name: 'Gradient', exact: true }).click()
  await panel.getByLabel('Gradient start color hex').fill('#0e223d')
  await panel.getByLabel('Gradient start color hex').press('Enter')
  await panel.getByLabel('Gradient end color hex').fill('#3b1d4a')
  await panel.getByLabel('Gradient end color hex').press('Enter')

  await panel.getByRole('group', { name: 'Gradient direction presets' }).getByRole('button', { name: '180 deg', exact: true }).click()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-angle', '180')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(.*rgb\(14, 34, 61\).*rgb\(59, 29, 74\)\)/)

  await panel.getByRole('group', { name: 'Gradient direction presets' }).getByRole('button', { name: '90 deg', exact: true }).click()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-angle', '90')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(90deg/)

  const angleSlider = panel.getByRole('slider', { name: 'Gradient direction' })
  await setRangeInput(angleSlider, 127)
  await expect(panel.locator('[data-gradient-angle-value="true"]')).toHaveText('127 deg')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-angle', '127')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(127deg/)

  const dimmerSlider = panel.getByRole('slider', { name: 'Background dimmer' })
  await setRangeInput(dimmerSlider, 45)
  await expect(panel.locator('[data-background-dimmer-value="true"]')).toHaveText('45%')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-dimmer', '45')
  await expect.poll(async () => {
    const opacity = await previewBackdrop.locator('.page-backdrop-dimmer').evaluate(el => Number(getComputedStyle(el).opacity))
    return Number(opacity.toFixed(2))
  }).toBe(0.45)

  // Keyboard arrow updates slider as well
  await dimmerSlider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(panel.locator('[data-background-dimmer-value="true"]')).toHaveText('46%')

  // Real Settings shell reflects backdrop immediately
  const realBackdrop = page.locator('#app > div > [data-page-backdrop-layer="true"]')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'gradient')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-angle', '127')
  await expect(realBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(127deg/)
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.pageBackdrop)).toBe('true')

  // 3. Real browsing pages (/ and /privacy) render matching backdrop and translucent chrome in Dark & Light themes
  await page.goto('/')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'gradient')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-scope', 'browsing')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-angle', '127')
  await expect(realBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(127deg/)
  await expect.poll(async () => {
    return page.locator('header').first().evaluate((el) => {
      const cs = getComputedStyle(el)
      return {
        bg: cs.backgroundColor,
        backdropFilter: cs.backdropFilter,
        rootBackdrop: document.documentElement.dataset.pageBackdrop ?? null,
        headerClass: el.className,
      }
    })
  }).toMatchObject({
    rootBackdrop: 'true',
    backdropFilter: 'blur(12px)',
  })
  const headerBg = await page.locator('header').first().evaluate(el => getComputedStyle(el).backgroundColor)
  const slashAlpha = /\/\s*([0-9.]+)\s*\)$/.exec(headerBg)
  const rgbaAlpha = /rgba\([^,]+,\s*[^,]+,\s*[^,]+,\s*([0-9.]+)\)/.exec(headerBg)
  const headerAlpha = slashAlpha ? Number(slashAlpha[1]) : rgbaAlpha ? Number(rgbaAlpha[1]) : 1
  expect(headerAlpha, `unexpected header background ${headerBg}`).toBeLessThan(0.95)
  await expectNoHorizontalOverflow(page, 'desktop / with gradient backdrop')

  await page.goto('/privacy')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'gradient')
  await expect(realBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(127deg/)

  // Light theme switches dimmer tint to light --bg-base while preserving active backdrop
  await page.goto('/settings?section=customization')
  await panel.getByRole('button', { name: 'Light', exact: true }).click()
  await expect(homePreview.locator('.page-backdrop-dimmer')).toHaveCSS('background-color', 'rgb(249, 249, 249)')
  await page.goto('/privacy')
  await expect(realBackdrop.locator('.page-backdrop-dimmer')).toHaveCSS('background-color', 'rgb(249, 249, 249)')
  await expect(realBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(127deg/)

  // Mobile 390x844 and narrow 320x740 stay free of horizontal scroll
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/settings?section=customization')
  await expectNoHorizontalOverflow(page, '390x844 customization')
  await page.goto('/')
  await expectNoHorizontalOverflow(page, '390x844 /')

  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto('/settings?section=customization')
  await expectNoHorizontalOverflow(page, '320x740 customization')
  await page.goto('/')
  await expectNoHorizontalOverflow(page, '320x740 /')
})

test('Image upload, invalid file preservation, live crop, reload persistence, and missing-image fallback (APP-1161)', async ({ page }) => {
  await blockExternalNetwork(page)
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/settings?section=customization')
  const panel = page.locator('#custom-appearance')
  const bgRadioGroup = panel.getByRole('radiogroup', { name: 'Background type' })
  const homePreview = panel.locator('[data-appearance-preview-page="home"]')
  const previewBackdrop = homePreview.locator('[data-page-backdrop-layer="true"]')
  const realBackdrop = page.locator('#app > div > [data-page-backdrop-layer="true"]')
  const fileInput = panel.locator('input[data-setting-target="page-background-image-input"]')

  // Seed an active Solid backdrop first
  await bgRadioGroup.getByRole('radio', { name: 'Solid', exact: true }).click()
  await panel.getByLabel('Background solid color hex').fill('#1f3a52')
  await panel.getByLabel('Background solid color hex').press('Enter')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-color', 'rgb(31, 58, 82)')

  // Switching to Image before uploading preserves the last valid Solid backdrop
  await bgRadioGroup.getByRole('radio', { name: 'Image', exact: true }).click()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'solid')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-color', 'rgb(31, 58, 82)')

  // Uploading SVG disguised as PNG shows error alert and keeps Solid active
  await fileInput.setInputFiles({
    name: 'broken.png',
    mimeType: 'image/png',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'),
  })
  await expect(panel.locator('[data-background-image-error="true"]')).toBeVisible()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'solid')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'solid')

  // Upload valid PNG -> activates Image, updates name, crop sliders adjust object/background position
  await fileInput.setInputFiles({
    name: 'aurora.png',
    mimeType: 'image/png',
    buffer: VALID_PNG_BYTES,
  })
  await expect(panel.locator('[data-background-image-error="true"]')).toHaveCount(0)
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('aurora.png')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /blob:/)

  await setRangeInput(panel.getByRole('slider', { name: 'Image horizontal position' }), 78)
  await setRangeInput(panel.getByRole('slider', { name: 'Image vertical position' }), 22)
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-pos', '78% 22%')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-position', '78% 22%')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-pos', '78% 22%')

  await panel.getByRole('button', { name: 'Center crop', exact: true }).click()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-pos', '50% 50%')

  // Invalid WebP while valid PNG is active preserves the saved PNG image
  const previousBgImage = await previewBackdrop.locator('.page-backdrop-media').evaluate(el => getComputedStyle(el).backgroundImage)
  await fileInput.setInputFiles({
    name: 'corrupt.webp',
    mimeType: 'image/webp',
    buffer: Buffer.from('not a real webp file'),
  })
  await expect(panel.locator('[data-background-image-error="true"]')).toBeVisible()
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('aurora.png')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', previousBgImage)

  // Valid WebP upload replaces PNG cleanly and persists across reload
  await fileInput.setInputFiles({
    name: 'cobalt.webp',
    mimeType: 'image/webp',
    buffer: VALID_WEBP_BYTES,
  })
  await expect(panel.locator('[data-background-image-error="true"]')).toHaveCount(0)
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('cobalt.webp')
  await setRangeInput(panel.getByRole('slider', { name: 'Image horizontal position' }), 64)
  await setRangeInput(panel.getByRole('slider', { name: 'Image vertical position' }), 35)

  await page.reload()
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('cobalt.webp')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-pos', '64% 35%')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /blob:/)

  await page.goto('/privacy')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-pos', '64% 35%')

  // Deleting IndexedDB image falls back gracefully without broken icon
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('ftube-backgrounds', 1)
      req.onsuccess = () => {
        const db = req.result
        const tx = db.transaction('images', 'readwrite')
        tx.objectStore('images').clear()
        tx.oncomplete = () => {
          db.close()
          resolve()
        }
        tx.onerror = () => reject(tx.error)
      }
      req.onerror = () => reject(req.error)
    })
  })

  await page.goto('/settings?section=customization')
  await expect(panel.locator('[data-background-missing-notice="true"]')).toBeVisible()
  await expect(homePreview).toHaveAttribute('data-backdrop-active', 'false')
  await expect(realBackdrop).toHaveCount(0)
})

test('Home and Watch previews match Watch ambient modes and real /watch parity (APP-1161)', async ({ page }) => {
  await blockExternalNetwork(page)
  await hideFknNotice(page)
  await installMockPlayback(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/settings?section=customization')
  const panel = page.locator('#custom-appearance')
  const previewTablist = panel.getByRole('tablist', { name: 'Appearance preview page' })
  const bgRadioGroup = panel.getByRole('radiogroup', { name: 'Background type' })

  await bgRadioGroup.getByRole('radio', { name: 'Gradient', exact: true }).click()
  await panel.getByLabel('Gradient start color hex').fill('#14213d')
  await panel.getByLabel('Gradient start color hex').press('Enter')
  await panel.getByLabel('Gradient end color hex').fill('#432344')
  await panel.getByLabel('Gradient end color hex').press('Enter')
  await setRangeInput(panel.getByRole('slider', { name: 'Gradient direction' }), 135)
  await setRangeInput(panel.getByRole('slider', { name: 'Background dimmer' }), 30)

  // Switch preview to Watch: Watch checkbox starts unchecked, draft edits preserved, ambient defaults to 'around'
  await previewTablist.getByRole('tab', { name: 'Watch', exact: true }).click()
  const watchPreview = panel.locator('[data-appearance-preview-page="watch"]')
  await expect(watchPreview).toBeVisible()
  await expect(panel.locator('[data-preview-scope-status="true"]')).toHaveText('Off on Watch')
  await expect(watchPreview).toHaveAttribute('data-backdrop-active', 'false')
  await expect(watchPreview).not.toHaveAttribute('data-ambient-full-page', 'true')
  await expect(watchPreview.locator('[data-watch-preview-ambient-glow="stage"]')).toBeVisible()
  await expect(panel.getByRole('slider', { name: 'Gradient direction' })).toHaveValue('135')

  // Enable Watch scope -> backdrop appears strictly below ambient glow
  await panel.getByRole('checkbox', { name: 'Watch', exact: true }).check()
  await expect(panel.locator('[data-preview-scope-status="true"]')).toHaveText('Applied on Watch')
  await expect(watchPreview).toHaveAttribute('data-backdrop-active', 'true')
  await expect(watchPreview).toHaveAttribute('data-watch-layer-order', 'base,page-backdrop,ambient-glow,content,chrome')
  await expect(watchPreview.locator('[data-page-backdrop-layer="true"]')).toHaveAttribute('data-backdrop-kind', 'gradient')
  await expect(watchPreview.locator('[data-page-backdrop-layer="true"]')).toHaveAttribute('data-backdrop-angle', '135')

  // Interactive Watch preview controls (More actions opaque menu, Ambient toggle)
  await watchPreview.getByRole('button', { name: 'Watch preview more actions' }).click()
  const previewMenu = watchPreview.locator('[data-watch-preview-menu="true"]')
  await expect(previewMenu).toBeVisible()
  await expect.poll(async () => {
    const bg = await previewMenu.evaluate(el => getComputedStyle(el).backgroundColor)
    return bg.startsWith('rgb(') && !bg.startsWith('rgba(')
  }).toBe(true)
  await page.keyboard.press('Escape')
  await expect(previewMenu).toHaveCount(0)

  const ambientSwitch = panel.getByRole('switch', { name: /Watch ambient mode/ })
  await expect(ambientSwitch).toHaveAttribute('aria-checked', 'true')
  await expect(watchPreview).toHaveAttribute('data-ambient-glow-active', 'true')

  // Toggle ambient mode OFF and back ON
  await ambientSwitch.click()
  await expect(ambientSwitch).toHaveAttribute('aria-checked', 'false')
  await expect(watchPreview).toHaveAttribute('data-ambient-glow-active', 'false')
  await expect(watchPreview).toHaveAttribute('data-watch-layer-order', 'base,page-backdrop,content,chrome')
  await expect(watchPreview).toHaveAttribute('data-backdrop-active', 'true')
  await ambientSwitch.click()
  await expect(watchPreview).toHaveAttribute('data-ambient-glow-active', 'true')
  await expect(watchPreview).toHaveAttribute('data-watch-layer-order', 'base,page-backdrop,ambient-glow,content,chrome')

  // Switching to Full-page ambient mode updates Watch preview to full-page stage parity
  await page.goto('/settings?section=playback')
  await page.getByRole('combobox', { name: 'Ambient area' }).selectOption('full-page')
  await page.goto('/settings?section=customization')
  await previewTablist.getByRole('tab', { name: 'Watch', exact: true }).click()
  await expect(watchPreview).toHaveAttribute('data-ambient-full-page', 'true')
  await expect(watchPreview).toHaveAttribute('data-watch-layer-order', 'base,page-backdrop,ambient-glow,content,chrome')
  await expect(watchPreview.locator('[data-watch-preview-ambient-glow="full-page"]')).toBeVisible()

  // Switching back to Home keeps draft & scope intact
  await previewTablist.getByRole('tab', { name: 'Home', exact: true }).click()
  await expect(panel.locator('[data-appearance-preview-page="home"]')).toHaveAttribute('data-backdrop-active', 'true')
  await expect(panel.locator('[data-preview-scope-status="true"]')).toHaveText('Applied on browsing pages')

  // Visit real /watch and verify exact parity + layer order (backdrop below ambient)
  await page.goto('/watch?v=dockvid0001')
  const video = page.locator('main [data-player-root] video')
  await expect(video).toBeVisible({ timeout: 30_000 })

  const realBackdrop = page.locator('#app > div > [data-page-backdrop-layer="true"]')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-kind', 'gradient')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-scope', 'watch')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-angle', '135')
  await expect(realBackdrop).toHaveAttribute('data-backdrop-dimmer', '30')
  await expect(realBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /linear-gradient\(135deg/)

  const watchMain = page.locator('main[data-watch-layer-order]')
  await expect(watchMain).toHaveAttribute('data-watch-layer-order', 'base,page-backdrop,ambient-glow,content,chrome')
  await expect(watchMain).toHaveAttribute('data-ambient-full-page', 'true')
  await expect(page.locator('[data-ambient-glow][data-ambient-area="full-page"]')).toBeVisible()

  // Verify z-order: page backdrop zIndex (-2) < watch ambient glow zIndex (-1)
  const layerOrder = await page.evaluate(() => {
    const backdrop = document.querySelector('#app > div > [data-page-backdrop-layer="true"]')
    const ambient = document.querySelector('[data-ambient-glow][data-ambient-area="full-page"]')
    return {
      backdropZ: backdrop ? Number(getComputedStyle(backdrop).zIndex) : NaN,
      ambientZ: ambient ? Number(getComputedStyle(ambient).zIndex) : NaN,
    }
  })
  expect(layerOrder.backdropZ).toBeLessThan(layerOrder.ambientZ)

  // Turn Watch scope OFF while keeping Browsing ON -> /watch returns to theme base without backdrop
  await page.goto('/settings?section=customization')
  await panel.getByRole('checkbox', { name: 'Watch', exact: true }).uncheck()
  await page.goto('/watch?v=dockvid0001')
  await expect(video).toBeVisible({ timeout: 30_000 })
  await expect(realBackdrop).toHaveCount(0)
})

test('Reset background and Reset custom appearance stay independent with Undo restoring image blobs (APP-1161)', async ({ page }) => {
  await blockExternalNetwork(page)
  await hideFknNotice(page)
  await page.setViewportSize({ width: 1280, height: 900 })

  await page.goto('/settings?section=customization')
  const panel = page.locator('#custom-appearance')
  const bgRadioGroup = panel.getByRole('radiogroup', { name: 'Background type' })
  const homePreview = panel.locator('[data-appearance-preview-page="home"]')
  const previewBackdrop = homePreview.locator('[data-page-backdrop-layer="true"]')
  const fileInput = panel.locator('input[data-setting-target="page-background-image-input"]')

  // Customize appearance controls AND upload image background
  await panel.getByLabel('Custom primary color hex').fill('#c026d3')
  await panel.getByLabel('Custom primary color hex').press('Enter')

  await panel.locator('details[data-setting-target="seek-bar-handle"] > summary').click()
  await panel.getByRole('tablist', { name: 'Seek bar handle type' }).getByRole('tab', { name: 'Icon', exact: true }).click()
  await panel.getByRole('group', { name: 'Seek handle icons' }).locator('button').first().click()
  const customHandleSummary = await panel.locator('[data-handle-summary]').textContent()
  expect(customHandleSummary).toBeTruthy()
  expect(customHandleSummary).not.toBe('Default')

  await panel.locator('details[data-setting-target="web-app-icon"] > summary').click()
  await panel.getByRole('group', { name: 'Web app icon variants' }).locator('button').nth(1).click()
  const customIconSummary = await panel.locator('[data-icon-summary]').textContent()
  expect(customIconSummary).toBeTruthy()
  expect(customIconSummary).not.toBe('Classic')

  await bgRadioGroup.getByRole('radio', { name: 'Image', exact: true }).click()
  await fileInput.setInputFiles({
    name: 'reset-undo.png',
    mimeType: 'image/png',
    buffer: VALID_PNG_BYTES,
  })
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await panel.getByRole('checkbox', { name: 'Watch', exact: true }).check()

  // Reset background clears only the background while keeping accent, handle, and app icon
  await panel.getByRole('button', { name: 'Reset background', exact: true }).click()
  await expect(bgRadioGroup.getByRole('radio', { name: 'Default', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(homePreview).toHaveAttribute('data-backdrop-active', 'false')
  await expect(panel.getByLabel('Custom primary color hex')).toHaveValue(/^#c026d3$/i)
  await expect(panel.locator('[data-handle-summary]')).toHaveText(customHandleSummary!)
  await expect(panel.locator('[data-icon-summary]')).toHaveText(customIconSummary!)

  // Undo restores the image blob from cache back into IndexedDB cleanly
  await page.getByRole('button', { name: 'Undo', exact: true }).click()
  await expect(bgRadioGroup.getByRole('radio', { name: 'Image', exact: true })).toHaveAttribute('aria-checked', 'true')
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('reset-undo.png')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(panel.getByRole('checkbox', { name: 'Watch', exact: true })).toBeChecked()

  // Reload to confirm the Undo-restored image persisted in IndexedDB
  await page.reload()
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(previewBackdrop.locator('.page-backdrop-media')).toHaveCSS('background-image', /blob:/)

  // Reset custom appearance resets accent/handle/icon while retaining custom background
  await panel.getByRole('button', { name: 'Reset custom appearance', exact: true }).click()
  await expect(panel.getByLabel('Custom primary color hex')).toHaveValue(/^#ff0033$/i)
  await expect(panel.locator('[data-handle-summary]')).toHaveText('Default')
  await expect(panel.locator('[data-icon-summary]')).toHaveText('Classic')
  await expect(previewBackdrop).toHaveAttribute('data-backdrop-kind', 'image')
  await expect(panel.locator('[data-background-image-name="true"]')).toHaveText('reset-undo.png')
})
