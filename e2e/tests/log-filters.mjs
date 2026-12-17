// Fuel and service log filters: period, categories, URL state, drafts, link flow.
import { api, check, run, sleep } from '../lib.mjs'

const fuel = (date, mileage_km, liters = 40) =>
  api('/api/fuel-entries', {
    date,
    mileage_km,
    liters,
    price_per_liter: 38,
    currency: 'CZK',
    full_tank: true,
  })
await fuel('2025-03-01', 1000)
await fuel('2025-06-01', 1500)
await fuel('2026-02-01', 2200)
await fuel('2026-05-01', 2800)
const fuelDraft = await api('/api/fuel-entries', { is_draft: true, notes: 'koncept tankování' })

const service = (date, mileage_km, type) =>
  api('/api/service-entries', { date, mileage_km, type, description: `${type} ${date}` })
await service('2025-04-01', 1200, 'oil_change')
await service('2025-07-01', 1600, 'tires')
await service('2026-03-01', 2400, 'inspection')
await service('2026-04-01', 2500, 'oil_change')
await api('/api/service-entries', { is_draft: true, type: 'other', description: 'koncept servisu' })

const reminder = await api('/api/reminders', { title: 'Propojit', due_date: '2027-05-01' })

await run(async (page, h) => {
  const settle = () => sleep(400)
  const goto = async (path) => {
    await page.goto(`${h.base}${path}`, { waitUntil: 'networkidle0' })
  }
  const cards = () =>
    page.$$eval('div.rounded-xl', (els) =>
      els.filter((e) => e.querySelector('button[aria-label="Akce"]')).map((e) => e.textContent ?? ''),
    )
  const body = () => page.$eval('body', (b) => b.innerText)
  const search = () => page.evaluate(() => location.search)
  const year = async (y) => (await page.waitForSelector(`button[aria-label="${y}"]`)).click()
  const setDate = (label, value) =>
    page.$eval(
      h.field(label),
      (el, v) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      },
      value,
    )
  const openTypes = async () => (await page.waitForSelector('button[aria-expanded]')).click()
  const pickType = async (label) =>
    (await page.waitForSelector(`::-p-xpath(//label[contains(., '${label}')]/input)`)).click()

  // Fuel
  await goto('/fuel')
  let all = await cards()
  check(all.length === 5, `fuel: unfiltered shows all 5 cards (${all.length})`)
  check(!(await body()).includes('Zobrazeno'), 'fuel: no summary without a filter')
  const consumptionOf = (list, month) => list.find((t) => t.includes(month))?.match(/[\d,]+ l\/100 km/)?.[0]
  const baseline = consumptionOf(all, '01.02.2026')
  check(Boolean(baseline), `fuel: first fill of 2026 has a consumption (${baseline})`)

  await year(2026)
  await settle()
  const f2026 = await cards()
  check(f2026.length === 3, `fuel: 2026 shows 2 fill-ups + draft (${f2026.length})`)
  check(f2026[0].includes('koncept'), 'fuel: draft stays on top')
  check((await body()).includes('Zobrazeno 2 z 4 záznamy'), 'fuel: summary counts completed entries')
  check((await search()).includes('period=year%3A2026') || (await search()).includes('period=year:2026'), 'fuel: URL has the period')
  check(consumptionOf(f2026, '01.02.2026') === baseline, 'fuel: consumption unchanged by the filter')
  await h.shot('fuel-year')

  await page.reload({ waitUntil: 'networkidle0' })
  check((await cards()).length === 3, 'fuel: reload keeps the filter')

  await (await page.waitForSelector('button[aria-label="Vlastní období"]')).click()
  await setDate('Od', '2025-05-01')
  await setDate('Do', '2026-02-28')
  await h.clickText('Použít')
  await settle()
  const range = await cards()
  check(range.length === 3, `fuel: custom range shows 2 fill-ups + draft (${range.length})`)
  check(range.some((t) => t.includes('01.06.2025')) && range.some((t) => t.includes('01.02.2026')), 'fuel: custom range picks the right entries')
  await h.shot('fuel-range')

  await goto(`/fuel?period=year:2025&edit=${fuelDraft.id}`)
  await sleep(600)
  check((await page.$('form')) !== null, 'fuel: ?edit opens the form with a period set')
  check((await search()).includes('period='), 'fuel: ?edit removal keeps the period')
  check(!(await search()).includes('edit='), 'fuel: edit param removed')

  await goto('/fuel?period=year:2024')
  check((await body()).includes('Filtru neodpovídá žádný záznam.'), 'fuel: empty filter result message')
  check((await cards()).length === 1, 'fuel: draft listed under an empty result')
  check((await page.$$('::-p-xpath(//button[normalize-space()="Zrušit filtr"])')).length === 1, 'fuel: one clear button')

  // Service
  await goto('/maintenance')
  all = await cards()
  check(all.length === 5, `service: unfiltered shows all 5 cards (${all.length})`)
  check(!(await body()).includes('Zobrazeno'), 'service: no summary without a filter')
  await openTypes()
  await pickType('Výměna oleje')
  await pickType('STK')
  await settle()
  const popover = await page.$eval('[role="group"]', (e) => e.textContent)
  check(popover.includes('Výměna oleje(2)') && popover.includes('Pneumatiky(1)'), 'service: popover shows counts')
  const popBox = await page.$eval('[role="group"]', (e) => {
    const r = e.getBoundingClientRect()
    return { left: r.left, right: r.right, width: innerWidth }
  })
  check(popBox.left >= 0 && popBox.right <= popBox.width, 'service: popover fits the viewport')
  await h.shot('service-popover')
  await page.keyboard.press('Escape')
  await settle()
  check((await page.$('[role="group"]')) === null, 'service: Esc closes the popover')
  check(
    (await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'))) === 'false',
    'service: focus returns to the button',
  )
  check((await page.$eval('button[aria-expanded]', (e) => e.textContent)).includes('STK, Výměna oleje'), 'service: button text lists 2 categories')
  check((await search()).includes('type=oil_change%2Cinspection') || (await search()).includes('type=oil_change,inspection'), 'service: URL has the types in canonical order')
  const typed = await cards()
  check(typed.length === 4, `service: 3 entries + draft (${typed.length})`)
  check((await body()).includes('Zobrazeno 3 z 4 záznamy'), 'service: summary')
  await h.shot('service-types')

  await year(2026)
  await settle()
  check((await cards()).length === 3, 'service: type combined with year')

  await page.reload({ waitUntil: 'networkidle0' })
  check((await cards()).length === 3, 'service: reload keeps the filters')

  await year(2025)
  await openTypes()
  await pickType('Výměna oleje')
  await pickType('STK')
  await pickType('Pokuty')
  await settle()
  check((await body()).includes('Filtru neodpovídá žádný záznam.'), 'service: empty result message')
  await page.keyboard.press('Escape')
  await h.clickText('Zrušit filtr')
  await settle()
  check((await cards()).length === 5 && (await search()) === '', 'service: Zrušit filtr clears period and type together')

  await goto('/maintenance?type=neexistujici')
  check((await cards()).length === 5, 'service: unknown type is ignored')
  check((await body()).includes('Všechny kategorie'), 'service: unknown type shows all categories')

  // Filter change keeps the reminder link
  await goto(`/reminders/${reminder.id}`)
  await h.clickText('Hotovo')
  await page.waitForSelector('div.fixed.inset-0 form')
  await (await page.waitForSelector(h.field('Stav tachometru (km)'))).type('3000')
  await (await page.waitForSelector('::-p-xpath(//label[contains(., "Vytvořit servisní záznam")]/input)')).click()
  await (await page.waitForSelector('div.fixed.inset-0 button[type="submit"]')).click()
  await page.waitForSelector('::-p-xpath(//*[contains(., "Záznam bude propojen")])')
  await year(2026)
  await openTypes()
  await pickType('STK')
  await page.keyboard.press('Escape')
  await settle()
  check((await body()).includes('Záznam bude propojen'), 'link: banner survives filter changes')
  await h.clickText('Zapsat servis')
  await page.waitForFunction(() => !document.body.innerText.includes('Záznam bude propojen'))
  const detail = await fetch(`${h.base}/api/reminders/${reminder.id}`, {
    headers: { Cookie: `session=${process.env.E2E_COOKIE}` },
  }).then((r) => r.json())
  check(
    detail.completions.length === 1 && detail.completions[0].service_entry_id !== null,
    'link: saved entry is linked to the completion',
  )
})
