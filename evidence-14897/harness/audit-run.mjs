// fallow-ignore-file unused-file -- audit-only browser runner, never shipped
/**
 * Audit scenarios for PR 14897 in real Chromium. Pages share one browser
 * context (one storage partition per origin); nothing is mocked. Every page
 * counts its own index writes, so repair amplification is measured.
 *
 * Usage: node audit-run.mjs [--scenario=name] [--origin=all|secure|insecure] [--runs=n]
 */
import { networkInterfaces } from 'node:os'

import { chromium } from '@playwright/test'

const PORT = Number(process.env.HARNESS_PORT ?? 5213)
const args = process.argv.slice(2)
const arg = (name, fallback) =>
  args.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback
const only = arg('scenario', 'all')
const originFilter = arg('origin', 'all')
const repetitions = Number(arg('runs', '1'))
const runs = 1
let currentRep = 0

const lan = () => {
  for (const infos of Object.values(networkInterfaces()))
    for (const info of infos ?? [])
      if (info.family === 'IPv4' && !info.internal) return info.address
  throw new Error('no LAN address')
}

let failures = 0
const report = (scenario, rawName, pass, detail) => {
  const name = `[rep ${currentRep}] ${rawName}`
  if (!pass) failures++
  console.log(`${pass ? 'PASS' : 'FAIL'} [${scenario}] ${name} — ${detail}`)
}

const COUNT_INDEX_WRITES = () => {
  const original = Storage.prototype.setItem
  window.__indexWrites = 0
  Storage.prototype.setItem = function (key, value) {
    if (String(key).startsWith('Comfy.Workflow.DraftIndex'))
      window.__indexWrites++
    return original.call(this, key, value)
  }
}

const open = async (context, origin) => {
  const page = await context.newPage()
  await page.goto(`${origin}/harness.html`)
  await page.waitForFunction(() => window.crosstab?.ready(), null, {
    timeout: 30_000,
  })
  return page
}

const writes = (pages) =>
  Promise.all(pages.map((p) => p.evaluate(() => window.__indexWrites)))

/** Full health: every index entry has a readable payload; no duplicate paths. */
const health = (page) =>
  page.evaluate(() => {
    const paths = window.crosstab.indexPaths()
    const ghosts = paths.filter((p) => window.crosstab.read(p) === null)
    const dupes = paths.filter((p, i) => paths.indexOf(p) !== i)
    return {
      paths,
      ghosts,
      dupes,
      payloads: window.crosstab.payloadKeys().length,
    }
  })

/** Waits until the index document stops changing for `quietMs`. */
const quiesce = async (page, quietMs = 1500, limitMs = 15000) =>
  page.evaluate(
    async ([quiet, limit]) => {
      const start = performance.now()
      let last = window.crosstab.snapshot()
      let stableSince = performance.now()
      while (performance.now() - start < limit) {
        await new Promise((r) => setTimeout(r, 50))
        const now = window.crosstab.snapshot()
        if (now !== last) {
          last = now
          stableSince = performance.now()
        } else if (performance.now() - stableSince >= quiet)
          return performance.now() - start
      }
      return -1
    },
    [quietMs, limitMs],
  )

const name = (prefix, i) => `workflows/${prefix}-${String(i).padStart(3, '0')}.json`

/** A1: rename, then a publication that predates creation drops the slot. */
async function renamedDisplacement(context, origin, kind) {
  const a = await open(context, origin)
  const b = await open(context, origin)
  await a.evaluate(() => window.crosstab.save('workflows/a.json', '{"a":1}'))
  await a.evaluate(() => window.crosstab.settle(200))
  await a.evaluate(() =>
    window.crosstab.rename('workflows/a.json', 'workflows/renamed.json'),
  )
  await b.evaluate(() =>
    window.crosstab.publishStale(null, 'workflows/other.json', '{"o":1}'),
  )
  await a.evaluate(() => window.crosstab.settle(500))
  const reader = await open(context, origin)
  await reader.evaluate(() => window.crosstab.settle(300))
  const h = await health(reader)
  const data = await reader.evaluate(() =>
    window.crosstab.read('workflows/renamed.json'),
  )
  report(
    'renamedDisplacement',
    `${kind}: renamed draft reachable for a fresh reader`,
    data === '{"a":1}',
    `read=${data} index=${JSON.stringify(h.paths)} payloads=${h.payloads}`,
  )
  for (const p of [a, b, reader]) await p.close()
}

/** A2: legitimate deletions observed by an idle tab must not leave ghosts. */
async function deletionGhosts(context, origin, kind) {
  for (let run = 0; run < runs; run++) {
    const a = await open(context, origin)
    const observer = await open(context, origin)
    await a.evaluate(() => localStorage.clear())
    await a.evaluate(() => window.crosstab.saveLoop(0, 40))
    await a.evaluate(() => window.crosstab.settle(300))
    await observer.evaluate(() => (window.__indexWrites = 0))
    await a.evaluate(async () => {
      for (let i = 0; i < 40; i++) {
        window.crosstab.remove(`workflows/draft-${String(i).padStart(3, '0')}.json`)
        await new Promise((r) => setTimeout(r, 0))
      }
    })
    const ms = await a.evaluate(() => window.crosstab.settle(800))
    void ms
    const reader = await open(context, origin)
    const h = await health(reader)
    const [observerWrites] = await writes([observer])
    report(
      'deletionGhosts',
      `${kind} run ${run}: all 40 deletions durable, no ghost entries`,
      h.paths.length === 0,
      `entries=${h.paths.length} ghosts=${h.ghosts.length} payloads=${h.payloads} observerIndexWrites=${observerWrites}`,
    )
    for (const p of [a, observer, reader]) await p.close()
  }
}

/** A3: three concurrent writers plus an idle observer; convergence and cost. */
async function threeWriters(context, origin, kind) {
  for (let run = 0; run < runs; run++) {
    const pages = await Promise.all([0, 1, 2, 3].map(() => open(context, origin)))
    await pages[0].evaluate(() => localStorage.clear())
    await Promise.all(pages.map((p) => p.evaluate(() => (window.__indexWrites = 0))))
    const t0 = Date.now()
    await Promise.all(
      [0, 1, 2].map((w) =>
        pages[w].evaluate((first) => window.crosstab.saveLoop(first, 30), w * 30),
      ),
    )
    const settleMs = await quiesce(pages[3])
    const elapsed = Date.now() - t0
    const counts = await writes(pages)
    const reader = await open(context, origin)
    const h = await health(reader)
    const expected = Array.from({ length: 90 }, (_, i) => name('draft', i))
    const wrong = []
    for (const p of expected) {
      const data = await reader.evaluate((path) => window.crosstab.read(path), p)
      if (data !== `{"n":${expected.indexOf(p)}}`) wrong.push(p)
    }
    report(
      'threeWriters',
      `${kind} run ${run}: 90/90 drafts reachable with correct contents`,
      wrong.length === 0 && h.dupes.length === 0 && h.ghosts.length === 0,
      `wrongOrMissing=${wrong.length} dupes=${h.dupes.length} ghosts=${h.ghosts.length} entries=${h.paths.length} payloads=${h.payloads} indexWrites=${JSON.stringify(counts)} (90 saves) quiesceMs=${settleMs} totalMs=${elapsed}`,
    )
    for (const p of [...pages, reader]) await p.close()
  }
}

/** A4: natural race: one tab renames its drafts while another creates new ones. */
async function renameRace(context, origin, kind) {
  for (let run = 0; run < runs; run++) {
    const a = await open(context, origin)
    const b = await open(context, origin)
    const observer = await open(context, origin)
    await a.evaluate(() => localStorage.clear())
    await a.evaluate(() => window.crosstab.saveLoop(0, 30))
    await a.evaluate(() => window.crosstab.settle(300))
    await Promise.all([
      a.evaluate(async (delay) => {
        for (let i = 0; i < 30; i++) {
          const n = String(i).padStart(3, '0')
          window.crosstab.rename(`workflows/draft-${n}.json`, `workflows/renamed-${n}.json`)
          await new Promise((r) => setTimeout(r, 0))
        }
      }, renameDelay),
      b.evaluate(() => window.crosstab.saveLoop(100, 30)),
    ])
    await quiesce(observer)
    const reader = await open(context, origin)
    const h = await health(reader)
    const renamedOk = []
    for (let i = 0; i < 30; i++) {
      const data = await reader.evaluate(
        (p) => window.crosstab.read(p),
        name('renamed', i),
      )
      if (data === `{"n":${i}}`) renamedOk.push(i)
    }
    const oldNames = h.paths.filter((p) => /draft-0[0-2]\d\.json$/.test(p))
    const created = h.paths.filter((p) => /draft-1\d\d\.json$/.test(p))
    report(
      'renameRace',
      `${kind} run ${run}: 30 renames and 30 concurrent creations all survive`,
      renamedOk.length === 30 && oldNames.length === 0 && created.length === 30 && h.dupes.length === 0,
      `renamedReachable=${renamedOk.length} oldNamesBack=${oldNames.length} created=${created.length} dupes=${h.dupes.length} ghosts=${h.ghosts.length} entries=${h.paths.length} payloads=${h.payloads}`,
    )
    for (const p of [a, b, observer, reader]) await p.close()
  }
}


/** A5: natural H1: create then rename immediately while another tab creates. */
const renameDelay = Number(
  process.argv.find((a) => a.startsWith('--rename-delay='))?.split('=')[1] ?? 0
)
async function createRenameRace(context, origin, kind) {
  for (let run = 0; run < runs; run++) {
    const a = await open(context, origin)
    const b = await open(context, origin)
    const observer = await open(context, origin)
    await a.evaluate(() => localStorage.clear())
    await Promise.all([
      a.evaluate(async (delay) => {
        for (let i = 0; i < 30; i++) {
          const n = String(i).padStart(3, '0')
          window.crosstab.save(`workflows/new-${n}.json`, `{"n":${i}}`)
          if (delay > 0) await new Promise((r) => setTimeout(r, delay))
          window.crosstab.rename(`workflows/new-${n}.json`, `workflows/final-${n}.json`)
          await new Promise((r) => setTimeout(r, 0))
        }
      }, renameDelay),
      b.evaluate(() => window.crosstab.saveLoop(100, 30)),
    ])
    await quiesce(observer)
    const reader = await open(context, origin)
    const h = await health(reader)
    let finalOk = 0
    for (let i = 0; i < 30; i++) {
      const data = await reader.evaluate((p) => window.crosstab.read(p), name('final', i))
      if (data === `{"n":${i}}`) finalOk++
    }
    const created = h.paths.filter((p) => /draft-1\d\d\.json$/.test(p)).length
    const stray = h.paths.filter((p) => /new-\d+\.json$/.test(p)).length
    report(
      'createRenameRace',
      `${kind} run ${run} (rename delay ${renameDelay} ms): 30 create+rename drafts and 30 concurrent creations all reachable`,
      finalOk === 30 && created === 30 && stray === 0 && h.dupes.length === 0,
      `finalReachable=${finalOk} created=${created} strayOldNames=${stray} dupes=${h.dupes.length} ghosts=${h.ghosts.length} entries=${h.paths.length} payloads=${h.payloads}`,
    )
    for (const p of [a, b, observer, reader]) await p.close()
  }
}


/** A6: two tabs save the same 30 paths concurrently, then one deletes them.
 * Every path must stay readable and deletion must survive cold readers. */
async function samePathRace(context, origin, kind) {
  for (let run = 0; run < runs; run++) {
    const a = await open(context, origin)
    const b = await open(context, origin)
    await a.evaluate(() => localStorage.clear())
    const writer = (tab) => async (t) => {
      for (let i = 0; i < 30; i++) {
        const n = String(i).padStart(3, '0')
        window.crosstab.save(`workflows/same-${n}.json`, `{"t":"${t}","n":${i}}`)
        await new Promise((r) => setTimeout(r, 0))
      }
    }
    await Promise.all([
      a.evaluate(writer('A'), 'A'),
      b.evaluate(writer('B'), 'B'),
    ])
    await quiesce(a)
    const reader = await open(context, origin)
    const h = await health(reader)
    let readable = 0
    for (let i = 0; i < 30; i++) {
      const data = await reader.evaluate((p) => window.crosstab.read(p), name('same', i))
      if (data === `{"t":"A","n":${i}}` || data === `{"t":"B","n":${i}}`) readable++
    }
    const removed = await a.evaluate(() => {
      let ok = 0
      for (let i = 0; i < 30; i++)
        if (window.crosstab.remove(`workflows/same-${String(i).padStart(3, '0')}.json`)) ok++
      return ok
    })
    await quiesce(a)
    const cold = await open(context, origin)
    await quiesce(cold)
    const cold2 = await open(context, origin)
    const after = await health(cold2)
    const left = after.paths.filter((p) => p.includes('/same-')).length
    report(
      'samePathRace',
      `${kind} run ${run}: same-path saves stay readable and deletion survives cold readers`,
      readable === 30 && h.dupes.length === 0 && h.ghosts.length === 0 && removed === 30 && left === 0,
      `readable=${readable} dupes=${h.dupes.length} ghosts=${h.ghosts.length} removed=${removed} leftAfterCold=${left} payloadsAfter=${after.payloads}`,
    )
    for (const p of [a, b, reader, cold, cold2]) await p.close()
  }
}

const scenarios = {
  renamedDisplacement,
  deletionGhosts,
  threeWriters,
  renameRace,
  createRenameRace,
  samePathRace,
}
const browser = await chromium.launch()
console.log(`chromium ${browser.version()}`)
try {
  const origins = {
    secure: `http://127.0.0.1:${PORT}`,
    insecure: `http://${lan()}:${PORT}`,
  }
  for (const [kind, origin] of Object.entries(origins)) {
    if (originFilter !== 'all' && originFilter !== kind) continue
    for (const [label, run] of Object.entries(scenarios)) {
      if (only !== 'all' && only !== label) continue
      // Each repetition gets a fresh storage partition (localStorage and
      // IndexedDB), so no repetition observes another's payloads.
      for (let rep = 0; rep < repetitions; rep++) {
      currentRep = rep
      const context = await browser.newContext()
      await context.addInitScript(COUNT_INDEX_WRITES)
      const envPage = await open(context, origin)
      const env = await envPage.evaluate(() => window.crosstab.env())
      await envPage.close()
      console.log(`[${kind}] ${label} env ${JSON.stringify(env)}`)
      try {
        await run(context, origin, kind)
      } catch (error) {
        report(label, `${kind}: completed`, false, String(error))
      }
      await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
process.exitCode = failures ? 1 : 0
