import { installMockChannel, still } from './mock-channel'
import { expect, test } from './test'

test('a reduced product has its old price struck through beside the new one, and named as the old one', async ({ page }) => {
  await installMockChannel(page, { tabs: { STORE: { store: [{ title: 'Featured', products: [
    { title: 'Soft hoodie', url: 'https://shop.example/hoodie', thumbnail: still(200, 200), price: '$49.99', oldPrice: '$69.99', merchant: 'From Demo store' },
    { title: 'Mug', url: 'https://shop.example/mug', thumbnail: still(200, 200), price: '$14.99', merchant: 'From Demo store' },
  ] }] } } })
  await page.goto('/@demo/store')

  await expect(page.getByRole('link', { name: 'Soft hoodie $49.99 was $69.99 From Demo store', exact: true })).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('link', { name: 'Mug $14.99 From Demo store', exact: true })).toBeVisible()
  const price = page.locator('.product-price').first()
  const old = price.locator('s')
  await expect(old).toHaveCSS('text-decoration-line', 'line-through')
  const [now, before] = [(await price.boundingBox())!, (await old.boundingBox())!]
  expect(before.y).toBeGreaterThanOrEqual(now.y)
  expect(before.y + before.height).toBeLessThanOrEqual(now.y + now.height)
})
