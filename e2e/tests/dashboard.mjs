// Dashboard: a zero-cost category still shows and filters; the period lives in the URL.
import { api, check, run, sleep } from '../lib.mjs'

await api('/api/fuel-entries', {
  date: '2026-03-01',
  mileage_km: 1000,
  liters: 40,
  price_per_liter: 38.5,
  currency: 'CZK',
  full_tank: true,
})
await api('/api/service-entries', {
  date: '2026-04-01',
  mileage_km: 2000,
  type: 'oil_change',
  cost: 900,
})
await api('/api/service-entries', {
  date: '2026-05-01',
  mileage_km: 3000,
  type: 'vignette',
  description: 'Roční známka',
})

await run(async (page, h) => {
  await page.goto(`${h.base}/`, { waitUntil: 'networkidle0' })
  const title = await page.waitForSelector('::-p-xpath(//h2[normalize-space()="Náklady podle kategorie"])')
  await title.scrollIntoView()
  await sleep(1500)
  const card = (await title.evaluateHandle((e) => e.parentElement)).asElement()

  const labels = await card.$$eval('svg text', (t) => t.map((e) => e.textContent))
  check(labels.some((l) => l.startsWith('Dálniční')), 'zero-cost category is listed')
  check(labels.includes('0 Kč'), 'zero-cost category shows "0 Kč"')

  const tick = await card.$('::-p-xpath(.//*[local-name()="text"][starts-with(normalize-space(), "Dálniční")])')
  const box = await tick.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await sleep(600)
  check(
    (await card.$eval('summary', (e) => e.textContent)).endsWith('Dálniční známka'),
    'clicking the zero-cost category selects it',
  )
  const rows = await card.$$eval('details div.rounded-md', (r) => r.map((e) => e.textContent))
  check(rows.length === 1 && rows[0].includes('Roční známka'), 'its details list its entry')
  check(rows[0]?.includes('–') ?? false, 'the cost-less entry shows a dash')
  await h.shot('cost-breakdown')

  const selected = () =>
    page.$eval('[role="radio"][aria-checked="true"]', (e) => e.getAttribute('aria-label'))
  const period = () => page.evaluate(() => new URLSearchParams(location.search).get('period'))
  const pick = async (label) => {
    await (await page.waitForSelector(`button[role="radio"][aria-label="${label}"]`)).click()
    await sleep(400)
  }
  await pick('2026')
  check((await period()) === 'year:2026', 'picking a period writes it to the URL')
  await page.reload({ waitUntil: 'networkidle0' })
  check((await selected()) === '2026', 'reload restores the period from the URL')
  await pick('Vše')
  check((await page.evaluate(() => location.search)) === '', 'the default period is left out of the URL')
  await page.evaluate(() => history.back())
  await sleep(400)
  check((await selected()) === '2026', 'Back restores the previous period')
})
