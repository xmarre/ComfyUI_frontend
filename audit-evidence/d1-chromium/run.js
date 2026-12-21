const { chromium } = require('playwright')
const base = 'http://127.0.0.1:8971'
;(async () => {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  await page.goto(base + '/page.html')
  const hits = async () => (await (await fetch(base + '/hits')).json())
  const reset = () => fetch(base + '/reset')
  const out = {}
  for (const mode of ['404', '503']) {
    await reset()
    const t0 = Date.now()
    const first = await page.evaluate((s) => mountRow(s, { fetchpriority: 'low' }), `/view?filename=x.png&res=128&mode=${mode}`)
    const firstMs = Date.now() - t0
    const firstHits = (await hits()).length
    const second = await page.evaluate((s) => mountRow(s, { fetchpriority: 'low' }), `/view?filename=x.png&res=128&mode=${mode}`)
    out[mode] = { first, firstMs, firstHits, remount: second, totalHits: (await hits()).length }
  }
  await reset()
  const ok1 = await page.evaluate((s) => mountRow(s), '/view?filename=y.png&res=128&mode=ok')
  const ok2 = await page.evaluate((s) => mountRow(s), '/view?filename=y.png&res=128&mode=ok')
  await page.reload()
  const ok3 = await page.evaluate((s) => mountRow(s), '/view?filename=y.png&res=128&mode=ok')
  out.ok = { ok1, ok2, afterReload: ok3, hits: await hits() }
  console.log(JSON.stringify(out, null, 1))
  await browser.close()
})()
