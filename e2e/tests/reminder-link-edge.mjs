// Linking edge cases: an empty service log, errors shown together, a stale choice, long text.
import { api, check, run, sleep } from '../lib.mjs'

const reminder = await api('/api/reminders', { title: 'Olej', recurrence_days: 30 })

const dialog = 'div[role=dialog]'
const pickerError = (page) =>
  page.$$eval(`${dialog} p.text-red-600`, (els) => els.map((e) => e.textContent))
const overflows = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)

await run(async (page, h) => {
  // Empty log: the dialog's option is disabled, the history modal says why.
  await page.goto(`${h.base}/reminders/${reminder.id}`, { waitUntil: 'networkidle0' })
  await h.clickText('Hotovo')
  const disabled = await page.$eval(`${dialog} input[value=existing]`, (el) => el.disabled)
  check(disabled, '"Připojit existující" is disabled with an empty service log')
  await page.click(`${dialog} form button[type=submit]`)
  await page.waitForFunction(() => !document.body.textContent.includes('Zatím nesplněno'))
  await h.action(-1, 'Připojit existující záznam')
  await page.waitForSelector('::-p-xpath(//p[contains(., "Zatím žádné servisní záznamy.")])', {
    timeout: 5000,
  })
  const attachDisabled = await page.$eval(
    `::-p-xpath(//div[@role="dialog"]//button[normalize-space()="Připojit"])`,
    (b) => b.disabled,
  )
  check(attachDisabled, '"Připojit" is disabled with nothing to pick')
  await h.clickText('Zrušit')

  const long = 'Velmi dlouhý popis servisu '.repeat(12).trim()
  const entry = await api('/api/service-entries', {
    date: '2026-03-10',
    mileage_km: 10000,
    type: 'other',
    description: long,
  })
  const spare = await api('/api/service-entries', {
    date: '2026-01-10',
    mileage_km: 9000,
    type: 'other',
    description: 'Rezerva',
  })

  // A bad km and a missing choice are reported together.
  await page.goto(`${h.base}/reminders/${reminder.id}`, { waitUntil: 'networkidle0' })
  await h.clickText('Hotovo')
  await page.$eval(h.field('Stav tachometru (km)'), (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '-5')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await h.clickText('Připojit existující', 'label')
  await page.waitForSelector('[role=radiogroup]')
  check(!(await overflows(page)), 'a long description does not widen the picker')
  await h.shot('edge-long-picker')
  await page.click(`${dialog} form button[type=submit]`)
  await sleep(500)
  const errors = [...(await h.fieldErrors()), ...(await pickerError(page))]
  check(
    errors.includes('Musí být 0 nebo více') && errors.includes('Vyber servisní záznam'),
    `km and choice errors show at once (${JSON.stringify(errors)})`,
  )

  // A choice deleted elsewhere is dropped after the refused save.
  await page.$eval(h.field('Stav tachometru (km)'), (el) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '')
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.click(`[role=radiogroup] input[value="${spare.id}"]`)
  await page.evaluate((id) => fetch(`/api/service-entries/${id}`, { method: 'DELETE' }), spare.id)
  await page.click(`${dialog} form button[type=submit]`)
  await sleep(1500)
  const left = await page.$$eval('[role=radiogroup] input[type=radio]', (rs) =>
    rs.map((r) => ({ value: r.value, checked: r.checked })),
  )
  check(
    left.length === 1 && left[0].value === String(entry.id),
    `the deleted entry leaves the picker (${JSON.stringify(left)})`,
  )
  check(!left.some((r) => r.checked), 'the stale choice is cleared')
  await page.click(`${dialog} form button[type=submit]`)
  await sleep(500)
  check(
    (await pickerError(page)).includes('Vyber servisní záznam'),
    'saving again asks for a new choice',
  )

  // A long description wraps on the maintenance log without widening the page.
  await page.click(`[role=radiogroup] input[value="${entry.id}"]`)
  await page.click(`${dialog} form button[type=submit]`)
  await sleep(1000)
  await page.goto(`${h.base}/maintenance`, { waitUntil: 'networkidle0' })
  check(!(await overflows(page)), 'the maintenance log does not overflow')
  await h.shot('edge-long-log')
})
