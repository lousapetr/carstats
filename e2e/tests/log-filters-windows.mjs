// Log filters against a fixed browser clock (relative periods), and a log holding only drafts.
import { api, check, run, sleep } from '../lib.mjs'

const fuel = (date, mileage_km) =>
  api('/api/fuel-entries', { date, mileage_km, liters: 40, price_per_liter: 38, currency: 'CZK' })

await api('/api/fuel-entries', { is_draft: true, notes: 'koncept' })
await api('/api/service-entries', { is_draft: true, type: 'other', description: 'koncept' })

await run(async (page, h) => {
  // Shifts the page's clock; `window.setToday` moves it without a reload.
  await page.evaluateOnNewDocument(() => {
    const RealDate = Date
    let shift = 0
    window.setToday = (day) => {
      shift = new RealDate(`${day}T12:00:00`).getTime() - RealDate.now()
    }
    window.Date = class extends RealDate {
      constructor(...args) {
        super(...(args.length ? args : [RealDate.now() + shift]))
      }
      static now() {
        return RealDate.now() + shift
      }
    }
    window.setToday('2026-03-15')
  })

  const goto = (path) => page.goto(`${h.base}${path}`, { waitUntil: 'networkidle0' })
  const body = () => page.$eval('body', (b) => b.innerText)
  const cardCount = async () => (await page.$$('button[aria-label="Akce"]')).length
  /** Dates of the listed completed entries, newest first. */
  const dates = () =>
    page.$$eval('div.rounded-xl', (els) =>
      els
        .filter((e) => e.querySelector('button[aria-label="Akce"]'))
        .flatMap((e) => e.textContent.match(/\d\d\.\d\d\.\d{4}/)?.[0] ?? [])
        .join(' '),
    )
  const checkDates = async (expected, message) => {
    const actual = await dates()
    check(actual === expected, `${message} (${actual})`)
  }

  for (const path of ['/fuel?period=year:2024', '/maintenance?period=year:2024&type=tires']) {
    await goto(path)
    const text = await body()
    check((await cardCount()) === 1, `drafts only: draft is listed on ${path}`)
    check(
      (await page.$('[role="radiogroup"], button[aria-label^="Kategorie:"]')) === null &&
        !text.includes('Zrušit filtr') &&
        !text.includes('Filtru neodpovídá'),
      `drafts only: no filter controls on ${path}`,
    )
  }

  await api('/api/service-entries', { date: '2026-01-10', mileage_km: 1350, type: 'tires' })
  await goto('/maintenance?type=tires')
  check((await body()).includes('Zobrazeno 1 z 1 záznamu'), 'summary: singular total')

  await fuel('2025-03-31', 1000)
  await fuel('2025-04-01', 1100)
  await fuel('2025-12-31', 1200)
  await fuel('2026-01-01', 1300)
  await fuel('2026-03-15', 1400)
  await fuel('2026-03-16', 1500)

  await goto('/fuel?period=12m')
  await checkDates(
    '15.03.2026 01.01.2026 31.12.2025 01.04.2025',
    '12m: from the first day of the month 11 months back through today',
  )
  await goto('/fuel?period=year:2025')
  await checkDates('31.12.2025 01.04.2025 31.03.2025', 'year: ends on 31 December')
  await goto('/fuel?period=ytd')
  await checkDates('15.03.2026 01.01.2026', 'ytd: from 1 January through today')

  await page.evaluate(() => window.setToday('2026-03-16'))
  await h.action(0, 'Upravit')
  await sleep(400)
  await checkDates('16.03.2026 15.03.2026 01.01.2026', 'ytd: follows the day changing in an open page')
})
