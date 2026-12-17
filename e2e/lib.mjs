import puppeteer from 'puppeteer-core'

const { E2E_BASE: BASE, E2E_COOKIE: COOKIE, E2E_OUT: OUT, E2E_BROWSER, E2E_PROFILE } = process.env

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const failures = []

export function check(ok, message) {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${message}`)
  if (!ok) failures.push(message)
}

/** POSTs JSON to the API as the signed-in test user and returns the parsed body. */
export async function api(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: `session=${COOKIE}` },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new Error(`seed ${path} → ${res.status}: ${await res.text()}`)
  return res.json()
}

/** Launches a phone-sized, signed-in page, runs `fn(page, helpers)`, then exits
 *  non-zero if a check failed or the script threw (with a screenshot). */
export async function run(fn) {
  const browser = await puppeteer.launch({
    browser: 'firefox',
    executablePath: E2E_BROWSER,
    headless: true,
    userDataDir: E2E_PROFILE,
  })
  const page = await browser.newPage()
  await page.setViewport({ width: 412, height: 860 })
  page.on('pageerror', (e) => check(false, `page error: ${e.message}`))
  // Rethrown so anything the Content-Security-Policy blocks surfaces as a page error.
  await page.evaluateOnNewDocument(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      throw new Error(`CSP blocked ${e.blockedURI} (${e.effectiveDirective})`)
    })
  })
  // The cookie only sticks once the page is on the app's origin.
  await page.goto(`${BASE}/auth/me`)
  await page.setCookie({ name: 'session', value: COOKIE, url: BASE, path: '/' })

  const helpers = {
    base: BASE,
    shot: (name) => page.screenshot({ path: `${OUT}/${name}.png` }),
    /** The input/select inside the Field labelled `label`. */
    field: (label) =>
      `::-p-xpath(//label[span[normalize-space()='${label}']]//*[self::input or self::select])`,
    clickText: async (text, tag = 'button') =>
      (
        await page.waitForSelector(`::-p-xpath(//${tag}[normalize-space()='${text}'])`, {
          timeout: 5000,
        })
      ).click(),
    /** Message of the open confirmDialog, or null. */
    dialogText: () => page.$eval('div.fixed.inset-0 p', (e) => e.textContent).catch(() => null),
    fieldErrors: () => page.$$eval('span.text-red-600', (els) => els.map((e) => e.textContent)),
    /** Opens the n-th ActionMenu on the page (negative counts from the end) and picks `label`. */
    action: async (n, label) => {
      const menus = await page.$$('button[aria-label="Akce"]')
      await menus.at(n).click()
      await helpers.clickText(label)
    },
  }

  try {
    await fn(page, helpers)
  } catch (e) {
    check(false, `threw: ${e.message}`)
    await helpers.shot('zz-failure').catch(() => {})
  } finally {
    await browser.close()
  }
  process.exit(failures.length ? 1 : 0)
}
