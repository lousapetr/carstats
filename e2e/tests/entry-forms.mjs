// Fuel/service forms: the koncept prompt, optional service cost, Upravit scrolling.
import { api, check, run, sleep } from '../lib.mjs'

for (let i = 1; i <= 10; i++) {
  await api('/api/fuel-entries', {
    date: `2026-${String(i).padStart(2, '0')}-10`,
    mileage_km: 1000 * i,
    liters: 40,
    price_per_liter: 38.5,
    currency: 'CZK',
    full_tank: true,
  })
}
for (let i = 1; i <= 8; i++) {
  await api('/api/service-entries', {
    date: `2026-11-1${i}`,
    mileage_km: 10000 + i * 100,
    type: 'oil_change',
    cost: i * 100,
    description: `olej ${i}`,
  })
}

const euroEntry = await api('/api/fuel-entries', {
  date: '2026-11-25',
  mileage_km: 20000,
  liters: 40,
  price_per_liter: 1.5,
  currency: 'EUR',
})

/** Scrolls to the bottom, opens the last entry's Upravit and returns the form's top edge. */
async function editLastEntry(page, h) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  await sleep(300)
  const before = await page.evaluate(() => window.scrollY)
  await h.action(-1, 'Upravit')
  await sleep(1500)
  const formTop = await page.$eval('form', (f) => f.getBoundingClientRect().top)
  return { before, after: await page.evaluate(() => window.scrollY), formTop }
}

await run(async (page, h) => {
  await page.goto(`${h.base}/fuel`, { waitUntil: 'networkidle0' })
  await page.type(h.field('Stav tachometru (km)'), '99999')
  await h.clickText('Zapsat tankování')
  await sleep(400)
  check(
    (await h.dialogText()) === 'Některé údaje chybí. Uložit jako koncept?',
    'incomplete fill-up asks to save as koncept',
  )
  await h.shot('fuel-koncept-dialog')

  await h.clickText('Zrušit')
  await sleep(400)
  check((await h.fieldErrors()).length === 2, 'Zrušit marks the two missing fields')
  check(
    (await page.evaluate(() => document.activeElement?.getAttribute('name'))) === 'liters',
    'Zrušit focuses the first missing field',
  )
  check(
    (await page.$eval(h.field('Stav tachometru (km)'), (e) => e.value)) === '99999',
    'Zrušit keeps the typed input',
  )

  await h.clickText('Zapsat tankování')
  await sleep(400)
  await h.clickText('Uložit koncept')
  await sleep(1000)
  const badges = await page.$$eval('span', (s) => s.filter((e) => e.textContent.trim() === 'koncept').length)
  check(badges === 1, 'confirmed koncept appears with its badge')
  await h.shot('fuel-koncept-saved')

  const fuel = await editLastEntry(page, h)
  check(fuel.before > 300 && Math.abs(fuel.formTop) < 60, `fuel Upravit scrolls to the form (top ${fuel.formTop}px)`)
  await h.shot('fuel-upravit')

  await page.goto(`${h.base}/fuel?edit=${euroEntry.id}`, { waitUntil: 'networkidle0' })
  const rateField = h.field('Kurz k CZK (ČNB)')
  check(
    Number(await page.$eval(rateField, (e) => e.value)) === euroEntry.exchange_rate,
    'editing shows the rate saved with the entry',
  )
  await page.select(h.field('Měna'), 'HUF')
  await sleep(1000)
  const forint = Number(await page.$eval(rateField, (e) => e.value))
  check(forint > 0 && forint < 1, `changing the currency shows its rate (${forint})`)
  await h.shot('fuel-rate')

  await page.goto(`${h.base}/maintenance`, { waitUntil: 'networkidle0' })
  await page.type(h.field('Stav tachometru (km)'), '12000')
  await page.select(h.field('Typ'), 'vignette')
  await page.type(h.field('Popis'), 'Roční známka')
  await h.clickText('Zapsat servis')
  await sleep(1200)
  check((await h.dialogText()) === null, 'service without cost saves without a prompt')
  check((await h.fieldErrors()).length === 0, 'service without cost shows no field errors')
  await h.shot('service-no-cost')

  const service = await editLastEntry(page, h)
  check(service.before > 300 && Math.abs(service.formTop) < 60, `service Upravit scrolls to the form (top ${service.formTop}px)`)
})
