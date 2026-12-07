import { chromium } from '@playwright/test'

const URL = process.env.APP_URL || 'http://localhost:4173/app-menu-house/'

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } })
const problems = []
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message))
page.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()) })

await page.goto(URL, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('[data-testid="rent-toggle"]', { state: 'attached', timeout: 30000 })
await page.locator('[data-testid="rent-section"]').scrollIntoViewIfNeeded()
await page.waitForTimeout(400)

await page.fill('#electricity-old', '100')
await page.fill('#electricity-new', '200')
await page.waitForTimeout(500)

const summary = page.locator('.result-box').filter({ hasText: 'Tổng Điện & Nước' }).first()
const section = page.locator('[data-testid="rent-section"]')
const opacity = () => section.evaluate((el) => getComputedStyle(el).opacity)
const total = async () => (await summary.locator('.text-2xl').first().innerText()).trim()
const summaryText = () => summary.innerText()
const modal = page.locator('.fixed.inset-0').first()
const closeModal = () => page.locator('button[title="Đóng chi tiết"]').click()

console.log('== BẬT (mặc định) ==')
const onOpacity = await opacity()
const onTotal = await total()
console.log('opacity =', onOpacity, '| opacity == 1 :', Number(onOpacity) === 1)
console.log('tổng =', onTotal, '| có dòng tiền nhà:', (await summaryText()).includes('Tiền Nhà'))
await page.screenshot({ path: '.verify-shots/rent-on.png' })

await page.click('[data-testid="rent-toggle"]')
await page.waitForTimeout(600)
console.log('== TẮT ==')
const offOpacity = await opacity()
const offTotal = await total()
const offText = await summaryText()
console.log('opacity =', offOpacity, '| bị làm mờ (0.4):', Math.abs(Number(offOpacity) - 0.4) < 0.01)
console.log('hint hiện:', await page.locator('[data-testid="rent-excluded-hint"]').isVisible())
console.log('tổng =', offTotal, '| còn dòng tiền nhà:', offText.includes('Tiền Nhà'))
await page.screenshot({ path: '.verify-shots/rent-off.png' })

await page.getByRole('button', { name: /Xem Chi Tiết/ }).click()
await page.waitForTimeout(700)
const offModal = await modal.innerText()
console.log('modal TẮT | có "Tiền Nhà":', offModal.includes('Tiền Nhà'), '| nhãn tổng:', offModal.includes('Tổng Điện Nước + Tiền Nhà') ? 'Điện Nước + Nhà' : (offModal.includes('Tổng Điện Nước') ? 'Điện Nước' : '?'))
console.log('modal TẮT | nội dung tổng:', offModal.split('\n').filter(l => /Tổng Cộng|Tổng Điện/.test(l)).join(' / '))
await page.screenshot({ path: '.verify-shots/rent-off-modal.png' })
await closeModal()
await page.waitForTimeout(500)

await page.click('[data-testid="rent-toggle"]')
await page.waitForTimeout(600)
console.log('== BẬT LẠI ==')
const backOpacity = await opacity()
const backTotal = await total()
console.log('opacity =', backOpacity, '| tổng =', backTotal, '| khôi phục:', backTotal === onTotal)
await page.getByRole('button', { name: /Xem Chi Tiết/ }).click()
await page.waitForTimeout(700)
const onModal = await modal.innerText()
console.log('modal BẬT | có "Tiền Nhà":', onModal.includes('Tiền Nhà'))
console.log('modal BẬT | nội dung tổng:', onModal.split('\n').filter(l => /Tổng Cộng|Tổng Điện/.test(l)).join(' / '))
await page.screenshot({ path: '.verify-shots/rent-on-modal.png' })

console.log('== LỖI TRANG ==', problems.length ? problems.join(' ; ') : 'không có')
await browser.close()
