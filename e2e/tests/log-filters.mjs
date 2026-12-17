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
  const typesButton = () =>
    page.$eval('button[aria-label^="Kategorie:"] > span', (e) => e.textContent)
  const popoverOpen = async () => (await page.$('[role="group"]')) !== null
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
  check((await body()).includes('Zobrazeno 2 z 4 záznamů'), 'fuel: summary counts completed entries')
  check((await search()).includes('period=year%3A2026') || (await search()).includes('period=year:2026'), 'fuel: URL has the period')
  check(consumptionOf(f2026, '01.02.2026') === baseline, 'fuel: consumption unchanged by the filter')
  await h.shot('fuel-year')

  await page.reload({ waitUntil: 'networkidle0' })
  check((await cards()).length === 3, 'fuel: reload keeps the filter')

  await page.evaluate(() => history.back())
  await settle()
  check((await cards()).length === 5 && (await search()) === '', 'fuel: Back restores the previous filter')

  await (await page.waitForSelector('button[aria-label="Vlastní období"]')).click()
  await setDate('Od', '2025-06-01')
  await setDate('Do', '2026-02-01')
  await h.clickText('Použít')
  await settle()
  const range = await cards()
  check(range.length === 3, `fuel: custom range shows 2 fill-ups + draft (${range.length})`)
  check(range.some((t) => t.includes('01.06.2025')) && range.some((t) => t.includes('01.02.2026')), 'fuel: custom range includes both end days')
  await h.shot('fuel-range')

  for (const bad of ['nesmysl', 'year:20', 'range:2026-12-31..2025-01-01']) {
    await goto(`/fuel?period=${bad}`)
    check(
      (await cards()).length === 5 && !(await body()).includes('Zobrazeno'),
      `fuel: malformed period "${bad}" shows everything`,
    )
  }

  await goto(`/fuel?period=year:2025&edit=${fuelDraft.id}`)
  await sleep(600)
  check((await page.$eval(h.field('Poznámka'), (e) => e.value)) === 'koncept tankování', 'fuel: ?edit opens the form with a period set')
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
  check((await typesButton()) === 'Všechny kategorie', 'service: button says all categories')
  await openTypes()
  await (await page.waitForSelector('::-p-xpath(//*[@role="group"]//label/span[.="STK"])')).click()
  await settle()
  check(await popoverOpen(), 'service: clicking a label keeps the popover open')
  check((await typesButton()) === 'STK', 'service: button text names 1 category')
  await pickType('Výměna oleje')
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
  check(!(await popoverOpen()), 'service: Esc closes the popover')
  check(
    (await page.evaluate(() => document.activeElement?.getAttribute('aria-expanded'))) === 'false',
    'service: focus returns to the button',
  )
  check((await typesButton()) === 'STK, Výměna oleje', 'service: button text lists 2 categories')
  check((await search()).includes('type=oil_change%2Cinspection') || (await search()).includes('type=oil_change,inspection'), 'service: URL has the types in canonical order')
  const typed = await cards()
  check(typed.length === 4, `service: 3 entries + draft (${typed.length})`)
  check((await body()).includes('Zobrazeno 3 z 4 záznamů'), 'service: summary')
  await h.shot('service-types')

  await year(2025)
  await settle()
  const combined = await cards()
  check(
    combined.length === 2 && combined[1].includes('oil_change 2025-04-01'),
    `service: type combined with year (${combined.length})`,
  )

  await page.reload({ waitUntil: 'networkidle0' })
  check((await cards()).length === 2, 'service: reload keeps the filters')

  await openTypes()
  const scoped = await page.$eval('[role="group"]', (e) => e.textContent)
  check(
    ['Výměna oleje(1)', 'Pneumatiky(1)', 'STK(0)'].every((t) => scoped.includes(t)),
    'service: counts follow the period, not the selected categories',
  )
  await pickType('Výměna oleje')
  await pickType('STK')
  await pickType('Pokuty')
  await settle()
  check((await body()).includes('Filtru neodpovídá žádný záznam.'), 'service: empty result message')
  const unmatched = await cards()
  check(
    unmatched.length === 1 && unmatched[0].includes('koncept servisu'),
    'service: draft listed under an empty result',
  )
  await page.keyboard.press('Escape')
  await h.clickText('Zrušit filtr')
  await settle()
  check((await cards()).length === 5 && (await search()) === '', 'service: Zrušit filtr clears period and type together')

  await goto('/maintenance?type=neexistujici')
  check((await cards()).length === 5, 'service: unknown type is ignored')
  check((await typesButton()) === 'Všechny kategorie', 'service: unknown type shows all categories')

  await goto('/maintenance?type=oil_change,inspection,tires')
  check((await typesButton()) === '3 kategorie', 'service: button text counts 3 categories')
  await openTypes()
  await page.focus('[role="group"] button')
  await page.keyboard.press('Tab')
  await settle()
  check(!(await popoverOpen()), 'service: tabbing out closes the popover')
  await openTypes()
  await h.clickText('Zrušit výběr')
  await settle()
  check((await search()) === '', 'service: Zrušit výběr removes the type parameter')
  await page.keyboard.press('Escape')
  await settle()
  check(!(await popoverOpen()), 'service: Esc closes the popover after Zrušit výběr')
  await openTypes()
  const reopened = await popoverOpen()
  await (await page.waitForSelector('h1')).click()
  await settle()
  check(reopened && !(await popoverOpen()), 'service: clicking outside closes the popover')

  // Filter change keeps the reminder link
  await goto(`/reminders/${reminder.id}`)
  await h.clickText('Hotovo')
  await page.waitForSelector('div.fixed.inset-0 form')
  await (await page.waitForSelector(h.field('Stav tachometru (km)'))).type('3000')
  await (await page.waitForSelector('::-p-xpath(//label[contains(., "Vytvořit servisní záznam")]/input)')).click()
  await (await page.waitForSelector('div.fixed.inset-0 button[type="submit"]')).click()
  await page.waitForSelector('::-p-xpath(//*[contains(., "Záznam bude propojen")])')
  const historyLength = await page.evaluate(() => history.length)
  await year(2026)
  await openTypes()
  await pickType('STK')
  await page.keyboard.press('Escape')
  await settle()
  check((await body()).includes('Záznam bude propojen'), 'link: banner survives filter changes')
  check((await search()).includes('type=inspection'), 'link: the filter is applied')
  check(
    (await page.evaluate(() => history.length)) === historyLength,
    'link: filter changes replace the history entry',
  )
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
