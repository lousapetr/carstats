// Completing a reminder against an existing service entry, from the dialog and the history.
import { api, check, run, sleep } from '../lib.mjs'

const entry = (date, mileage_km, description) =>
  api('/api/service-entries', { date, mileage_km, type: 'other', description })
await entry('2026-01-10', 10000, 'Olej A')
await entry('2026-03-10', 11000, 'Filtr B')
const brakes = await entry('2026-06-10', 12000, 'Brzdy C')
await entry('2026-09-10', 13000, 'Stěrače E')
await entry('2026-10-10', 14000, 'Svíčky F')
await api('/api/service-entries', { type: 'other', description: 'Koncept D', is_draft: true })

const oil = await api('/api/reminders', { title: 'Olej' })
const filter = await api('/api/reminders', { title: 'Filtr' })
const belt = await api('/api/reminders', { title: 'Rozvody' })
const fresh = await api('/api/reminders', { title: 'Nový servis' })

const rows = (page) =>
  page.$$eval('[role=radiogroup] label', (ls) => ls.map((l) => l.textContent.trim()))

const setDate = (page, value) =>
  page.$eval(
    'div[role=dialog] input[type=date]',
    (el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    },
    value,
  )

const detail = (page, id) =>
  page.evaluate(async (i) => (await fetch(`/api/reminders/${i}`)).json(), id)

const openDialog = async (page, h, id) => {
  await page.goto(`${h.base}/reminders/${id}`, { waitUntil: 'networkidle0' })
  await h.clickText('Hotovo')
  await h.clickText('Připojit existující', 'label')
}
const save = (page) => page.click('div[role=dialog] form button[type=submit]')
const badgeCount = (page) => page.$$eval('a[href^="/reminders/"]', (as) => as.length)

await run(async (page, h) => {
  // Dialog: ordering by distance to the date, drafts last, re-sorting on date change.
  await openDialog(page, h, oil.id)
  await setDate(page, '2026-03-12')
  await sleep(300)
  let list = await rows(page)
  check(list.length === 5, `picker shows the 5 closest (${list.length})`)
  await h.clickText('Zobrazit všechny (6)')
  list = await rows(page)
  check(list.length === 6, `"Zobrazit všechny" reveals every entry (${list.length})`)
  check(
    list[0].includes('Filtr B') && list[1].includes('Olej A') && list[2].includes('Brzdy C'),
    'rows are ordered by distance from the date',
  )
  check(list.at(-1).includes('koncept'), 'the undated draft comes last')
  await setDate(page, '2026-06-01')
  await sleep(300)
  list = await rows(page)
  check(list[0].includes('Brzdy C'), 'changing the date re-sorts the list')
  await h.shot('link-picker')

  // No selection is refused and nothing is saved.
  await save(page)
  await sleep(800)
  const errors = await page.$$eval('p.text-red-600', (els) => els.map((e) => e.textContent))
  check(errors.includes('Vyber servisní záznam'), 'missing choice shows an error')
  check((await detail(page, oil.id)).completions.length === 0, 'nothing saved without a choice')

  await page.click('[role=radiogroup] input[type=radio]')
  await save(page)
  await page.waitForSelector('::-p-xpath(//a[contains(., "Brzdy C")])', { timeout: 5000 })
  check(
    (await detail(page, oil.id)).completions[0].service_entry_id === brakes.id,
    'history shows the entry and the completion stored it',
  )

  // A second reminder on the same entry: tagged, still selectable, two badges on the log.
  await openDialog(page, h, filter.id)
  await setDate(page, '2026-06-01')
  await sleep(300)
  list = await rows(page)
  check(list[0].includes('propojeno: Olej'), 'linked entry carries the "propojeno" tag')
  await page.click('[role=radiogroup] input[type=radio]')
  await save(page)
  await page.waitForSelector('::-p-xpath(//a[contains(., "Brzdy C")])', { timeout: 5000 })
  await page.goto(`${h.base}/maintenance`, { waitUntil: 'networkidle0' })
  const badges = await page.$$eval('a[href^="/reminders/"]', (as) =>
    as.map((a) => [a.textContent.trim(), a.getAttribute('href')]),
  )
  check(
    badges.length === 2 &&
      badges.some(([t, href]) => t === 'Splněno: Olej' && href === `/reminders/${oil.id}`) &&
      badges.some(([t]) => t === 'Splněno: Filtr'),
    `two "Splněno" badges link to the reminders (${JSON.stringify(badges)})`,
  )
  await h.shot('link-badges')

  // History: attach afterwards, then detach and see the badge go without a reload.
  await page.goto(`${h.base}/reminders/${belt.id}`, { waitUntil: 'networkidle0' })
  await h.clickText('Hotovo')
  await save(page)
  await page.waitForFunction(() => !document.body.textContent.includes('Zatím nesplněno'))
  await h.action(-1, 'Připojit existující záznam')
  await page.waitForSelector('[role=radiogroup]')
  await page.click('[role=radiogroup] input[type=radio]')
  await h.clickText('Připojit')
  const toasted = await page
    .waitForFunction(
      () => [...document.querySelectorAll('[role=status]')].some((e) =>
        e.textContent.includes('Servisní záznam připojen.')),
      { timeout: 5000 },
    )
    .then(() => true, () => false)
  check(toasted, 'attaching from the history toasts')
  await sleep(500)
  check(
    (await detail(page, belt.id)).completions[0].service_entry_id !== null,
    'history link is stored',
  )

  await page.goto(`${h.base}/maintenance`, { waitUntil: 'networkidle0' })
  const before = await badgeCount(page)
  check(before === 3, `maintenance shows the new badge (${before})`)
  await page.$eval(`a[href="/reminders/${belt.id}"]`, (a) => a.click())
  await page.waitForSelector('::-p-xpath(//a[contains(@href, "/maintenance?edit=")])')
  await h.action(-1, 'Odpojit servisní záznam')
  await sleep(800)
  await page.$eval('a[href="/maintenance"]', (a) => a.click())
  await sleep(1000)
  const after = await badgeCount(page)
  check(after === 2, `the badge is gone after unlinking (${after})`)

  // Regression: "Vytvořit nový" still prefills the service form and links.
  await page.goto(`${h.base}/reminders/${fresh.id}`, { waitUntil: 'networkidle0' })
  await h.clickText('Hotovo')
  await h.clickText('Vytvořit nový', 'label')
  await save(page)
  await page.waitForSelector('::-p-xpath(//span[contains(., "propojen se splněním")])', {
    timeout: 5000,
  })
  await page.type(h.field('Stav tachometru (km)'), '20000')
  await h.clickText('Zapsat servis')
  await sleep(1500)
  check(
    (await detail(page, fresh.id)).completions[0].service_entry_id !== null,
    'create-new flow links the saved entry',
  )
})
