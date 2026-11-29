// Reminder detail: Upravit opens the edit form in view.
import { api, check, run, sleep } from '../lib.mjs'

const reminder = await api('/api/reminders', { title: 'STK', due_date: '2027-05-01' })

await run(async (page, h) => {
  await page.goto(`${h.base}/reminders/${reminder.id}`, { waitUntil: 'networkidle0' })
  await h.action(0, 'Upravit')
  await sleep(1500)
  const top = await page.$eval('form', (f) => f.getBoundingClientRect().top)
  const height = await page.evaluate(() => window.innerHeight)
  check(top >= 0 && top < height / 2, `edit form is in view (top ${Math.round(top)}px)`)
  await h.shot('reminder-upravit')
})
