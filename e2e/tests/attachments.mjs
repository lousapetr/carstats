// Service entry attachments: upload, download, reject an unsupported type, delete.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { api, check, run, sleep } from '../lib.mjs'

// 1×1 transparent PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)
const dir = mkdtempSync(join(tmpdir(), 'e2e-files-'))
const png = join(dir, 'uctenka.png')
const txt = join(dir, 'poznamka.txt')
writeFileSync(png, PNG)
writeFileSync(txt, 'not an image')

await api('/api/service-entries', {
  date: '2026-06-01',
  mileage_km: 5000,
  type: 'oil_change',
  cost: 1200,
  description: 'výměna oleje',
})

await run(async (page, h) => {
  await page.goto(`${h.base}/maintenance`, { waitUntil: 'networkidle0' })
  const chips = () =>
    page.$$eval('a[href*="/attachments/"]', (links) => links.map((a) => a.textContent))

  await (await page.$('input[type=file]')).uploadFile(png)
  await page.waitForSelector('::-p-xpath(//a[normalize-space()="uctenka.png"])', { timeout: 5000 })
  check((await chips()).includes('uctenka.png'), 'uploaded file shows as a chip')
  await h.shot('attachment-uploaded')

  const href = await page.$eval('a[href*="/attachments/"]', (a) => a.href)
  const download = await page.evaluate(async (url) => {
    const res = await fetch(url)
    return { status: res.status, type: res.headers.get('content-type'), size: (await res.arrayBuffer()).byteLength }
  }, href)
  check(
    download.status === 200 && download.type === 'image/png' && download.size === PNG.length,
    `download returns the same PNG (${JSON.stringify(download)})`,
  )

  await (await page.$('input[type=file]')).uploadFile(txt)
  await sleep(1000)
  const alert = await page.$eval('p[role=alert]', (e) => e.textContent).catch(() => null)
  check(alert?.startsWith('Nepodporovaný typ souboru') ?? false, `text file is rejected (${alert})`)
  check(!(await chips()).includes('poznamka.txt'), 'rejected file adds no chip')

  await (await page.$('button[aria-label="Odebrat uctenka.png"]')).click()
  await sleep(300)
  check((await h.dialogText()) === 'Opravdu smazat přílohu uctenka.png?', 'delete asks for confirmation')
  await h.clickText('Smazat')
  await sleep(1000)
  check((await chips()).length === 0, 'deleted attachment disappears')
  const gone = await page.evaluate(async (url) => (await fetch(url)).status, href)
  check(gone === 404, `deleted attachment is no longer downloadable (${gone})`)
})
