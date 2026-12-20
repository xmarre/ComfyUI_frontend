// fallow-ignore-file unused-file -- mirror-branch-only test harness, never shipped
/**
 * Real Chromium cross-tab persistence runner (mirror-branch test tool).
 *
 * Serves the harness with the real persistence modules and drives multiple
 * pages that share one browser context (one storage partition per origin):
 * a secure origin (loopback, Web Locks present) and an ordinary LAN HTTP
 * origin (insecure, no Web Locks). Verifies the actual `isSecureContext` and
 * Web Locks availability in each; no lock manager is ever mocked.
 *
 * Usage: node tools/crosstab-harness/run.mjs [--scenario=name] [--origin=all|secure|insecure]
 */
import { networkInterfaces } from 'node:os'

import { chromium } from '@playwright/test'

const PORT = Number(process.env.HARNESS_PORT ?? 5213)
const args = process.argv.slice(2)
const argValue = (name) => {
  const found = args.find((a) => a.startsWith(`--${name}=`))
  return found ? found.split('=')[1] : undefined
}
const only = argValue('scenario') ?? 'all'
const originFilter = argValue('origin') ?? 'all'

const lanAddress = () => {
  for (const infos of Object.values(networkInterfaces()))
    for (const info of infos ?? [])
      if (info.family === 'IPv4' && !info.internal) return info.address
  throw new Error('no non-internal IPv4 interface')
}

const results = []
let failures = 0
const check = (scenario, name, pass, detail = '') => {
  results.push({ scenario, name, pass, detail })
  if (!pass) failures += 1
  console.log(
    `${pass ? 'PASS' : 'FAIL'} [${scenario}] ${name}${detail ? ` — ${detail}` : ''}`,
  )
}

const openPage = async (context, origin) => {
  const page = await context.newPage()
  await page.goto(`${origin}/harness.html`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.crosstab?.ready(), null, {
    timeout: 30_000,
  })
  return page
}

const freshReader = async (context, origin) => {
  const page = await openPage(context, origin)
  await page.evaluate(() => window.crosstab.settle(300))
  return page
}

const indexHealth = async (page) =>
  page.evaluate(() => {
    const paths = window.crosstab.indexPaths()
    const payloadKeys = window.crosstab.payloadKeys()
    const dupes = paths.filter((p, i) => paths.indexOf(p) !== i)
    return { paths, count: paths.length, payloadCount: payloadKeys.length, dupes }
  })

/** Scenario A: environment truth per origin. */
const scenarioEnv = async (context, origin, kind) => {
  const page = await openPage(context, origin)
  const env = await page.evaluate(() => window.crosstab.env())
  check('env', `${kind}: secure context flag`, env.secure === (kind === 'secure'), JSON.stringify(env))
  check('env', `${kind}: Web Locks present iff secure`, !!env.locks === (kind === 'secure'), JSON.stringify(env))
  // IndexedDB payloads require the migration lock, which insecure origins
  // lack; the supported backend there is localStorage.
  check(
    'env',
    `${kind}: backend is ${kind === 'secure' ? 'indexedDB' : 'localStorage'}`,
    env.storage === (kind === 'secure' ? 'indexedDB' : 'localStorage'),
    `storage=${env.storage}`,
  )
  await page.close()
}

/** Scenario B: 80 concurrent independent drafts from two live tabs. */
const scenarioStress80 = async (context, origin, kind) => {
  const a = await openPage(context, origin)
  const b = await openPage(context, origin)
  const runs = await Promise.all([
    a.evaluate(() => window.crosstab.saveLoop(0, 40)),
    b.evaluate(() => window.crosstab.saveLoop(40, 40)),
  ])
  await a.evaluate(() => window.crosstab.settle(400))
  const reader = await freshReader(context, origin)
  const health = await indexHealth(reader)
  const expected = Array.from({ length: 80 }, (_, i) => `workflows/draft-${String(i).padStart(3, '0')}.json`)
  const missing = expected.filter((p) => !health.paths.includes(p))
  const created = runs[0].length + runs[1].length
  check('stress80', `${kind}: all 80 logical drafts reachable after cold read`, missing.length === 0, `created=${created} missing=${JSON.stringify(missing.slice(0, 6))}`)
  check('stress80', `${kind}: no duplicate registrations`, health.dupes.length === 0, JSON.stringify(health.dupes))
  check('stress80', `${kind}: payload count matches index`, health.payloadCount === health.count, `index=${health.count} payloads=${health.payloadCount}`)
  const spot = await Promise.all(
    expected.filter((_, i) => i % 20 === 0).map((p) => reader.evaluate((path) => window.crosstab.read(path), p)),
  )
  const spotOk = expected
    .filter((_, i) => i % 20 === 0)
    .every((p, i) => spot[i] === `{"n":${expected.indexOf(p)}}`)
  check('stress80', `${kind}: payload contents correct`, spotOk)
  await a.close().catch(() => {})
  await b.close().catch(() => {})
  await reader.close()
}

/** Scenario C: rename versus unrelated concurrent writes (R10 in browser). */
const scenarioRenameVsWrite = async (context, origin, kind) => {
  const a = await openPage(context, origin)
  const b = await openPage(context, origin)
  await a.evaluate(() => window.crosstab.save('workflows/old.json', '{"v":1}'))
  const snapshot = await a.evaluate(() => window.crosstab.snapshot())
  await a.evaluate(() => window.crosstab.rename('workflows/old.json', 'workflows/new.json'))
  // B publishes from its stale snapshot; A observes a real storage event.
  await b.evaluate(
    ([snap, path]) => window.crosstab.publishStale(snap, path, '{"other":1}'),
    [snapshot, 'workflows/other.json'],
  )
  await a.evaluate(() => window.crosstab.settle(400))
  const paths = await a.evaluate(() => window.crosstab.indexPaths())
  check('renameVsWrite', `${kind}: rename survives the stale write`, paths.includes('workflows/new.json'), JSON.stringify(paths))
  check('renameVsWrite', `${kind}: unrelated concurrent slot survives`, paths.includes('workflows/other.json'), JSON.stringify(paths))
  check('renameVsWrite', `${kind}: old path not resurrected`, !paths.includes('workflows/old.json'), JSON.stringify(paths))
  const data = await a.evaluate(() => window.crosstab.read('workflows/new.json'))
  check('renameVsWrite', `${kind}: renamed draft keeps its content`, data === '{"v":1}', String(data))
  await a.evaluate(() => window.crosstab.save('workflows/new.json', '{"v":2}'))
  const after = await indexHealth(a)
  check('renameVsWrite', `${kind}: no duplicate slot from later autosave`, after.count === paths.length, `before=${paths.length} after=${after.count}`)
  await a.close()
  await b.close()
}

/** Scenario D: deletion versus delayed repair (displaced slot). */
const scenarioDeleteVsRepair = async (context, origin, kind) => {
  const a = await openPage(context, origin)
  const b = await openPage(context, origin)
  let resurrections = 0
  for (let round = 0; round < 5; round++) {
    const path = `workflows/todelete-${round}.json`
    const emptySnapshot = await a.evaluate(() => {
      localStorage.clear()
      return null
    })
    await a.evaluate((p) => window.crosstab.save(p, '{"x":1}'), path)
    // A racing publication from a pre-save snapshot drops the new entry.
    await b.evaluate((snap) => window.crosstab.publishStale(snap, null, ''), emptySnapshot)
    await a.evaluate((p) => window.crosstab.remove(p), path)
    await a.evaluate(() => window.crosstab.settle(300))
    const paths = await a.evaluate(() => window.crosstab.indexPaths())
    if (paths.includes(path)) resurrections += 1
    const payloads = await a.evaluate(() => window.crosstab.payloadKeys())
    if (paths.length === 0 && payloads.length !== 0 && process.env.VERBOSE)
      console.log(`(note ${kind} round ${round}: ${payloads.length} orphan payloads remain)`)
  }
  check('deleteVsRepair', `${kind}: deleted drafts never resurrect`, resurrections === 0, `resurrections=${resurrections}`)
  const health = await indexHealth(a)
  check('deleteVsRepair', `${kind}: index stays empty and consistent`, health.count === 0, JSON.stringify(health.paths))
  const hasLocks = await a.evaluate(() => !!navigator.locks)
  if (hasLocks) {
    // Deterministic window: the repair is queued while the lock is held and
    // runs after the deletion.
    await b.evaluate(() => window.crosstab.blockLock('kd'))
    await b.evaluate(() => window.crosstab.settle(50))
    await a.evaluate(() => {
      localStorage.clear()
      return null
    })
    await a.evaluate(() => window.crosstab.save('workflows/held.json', '{"h":1}'))
    await b.evaluate(() => window.crosstab.publishStale(null, null, ''))
    await a.evaluate(() => window.crosstab.remove('workflows/held.json'))
    await b.evaluate(() => window.crosstab.releaseLock('kd'))
    await a.evaluate(() => window.crosstab.settle(400))
    const paths = await a.evaluate(() => window.crosstab.indexPaths())
    check(
      'deleteVsRepair',
      `${kind}: deletion wins against a repair released afterwards`,
      !paths.includes('workflows/held.json'),
      JSON.stringify(paths),
    )
  }
  await a.close()
  await b.close()
}

/** Scenario E: lifecycle — interruption while a repair is queued. */
const scenarioLifecycle = async (context, origin, kind) => {
  const a = await openPage(context, origin)
  const b = await openPage(context, origin)
  const hasLocks = await a.evaluate(() => !!navigator.locks)
  await a.evaluate(() => window.crosstab.save('workflows/survivor.json', '{"s":1}'))
  // Three live clients: author A, warm observer B, stale writer C. Storage
  // events reach A and B for C's writes (a page never observes its own), so
  // B holds repair knowledge independent of A.
  const w = await openPage(context, origin) // stale writer
  await b.evaluate(() => window.crosstab.save('workflows/observer.json', '{"o":1}'))
  const beforeAuthor = await a.evaluate(() => window.crosstab.snapshot())
  if (hasLocks) {
    // C holds the repair lock while work queues up in A and B.
    await w.evaluate(() => window.crosstab.blockLock('k1'))
    await w.evaluate(() => window.crosstab.settle(50))
    await a.evaluate(() =>
      window.crosstab.save('workflows/interrupted.json', '{"i":1}'),
    )
    // C's stale publication evicts the new entry while the queues cannot
    // drain; A and B both observe it, and A dies before its queue drains.
    await w.evaluate(
      (snap) => window.crosstab.publishStale(snap, null, ''),
      beforeAuthor,
    )
    await a.close() // the author tab dies mid-queue
    await w.evaluate(() => window.crosstab.releaseLock('k1'))
    await b.evaluate(() => window.crosstab.settle(500))
    const paths = await b.evaluate(() => window.crosstab.indexPaths())
    check(
      'lifecycle',
      `${kind}: surviving observer repairs after the author dies mid-queue`,
      paths.includes('workflows/interrupted.json'),
      JSON.stringify(paths),
    )
    const missing = await b.evaluate(
      () =>
        window.crosstab
          .indexPaths()
          .filter((path) => window.crosstab.read(path) === null),
    )
    check(
      'lifecycle',
      `${kind}: storage carries no entry without a payload`,
      missing.length === 0,
      JSON.stringify(missing),
    )
  }
  await a.close().catch(() => {})
  await b.close().catch(() => {})
  await w.close().catch(() => {})
  if (!hasLocks) return // the queued state would have drained before the switch
  // An auth transition must not drop queued repairs.
  const c = await openPage(context, origin)
  const d = await openPage(context, origin)
  await c.evaluate(() => window.crosstab.save('workflows/authdraft.json', '{"a":1}'))
  const authSnapshot = await c.evaluate(() => window.crosstab.snapshot())
  await d.evaluate(() => window.crosstab.blockLock('k2'))
  await d.evaluate(() => window.crosstab.settle(50))
  await c.evaluate(() =>
    window.crosstab.save('workflows/second.json', '{"s":2}'),
  )
  await d.evaluate(
    (snap) => window.crosstab.publishStale(snap, null, ''),
    authSnapshot, // omits workflows/second.json
  )
  await c.evaluate(() => window.crosstab.setAuthSubject('other-account'))
  await c.evaluate(() => window.crosstab.setAuthSubject(undefined))
  await d.evaluate(() => window.crosstab.releaseLock('k2'))
  await c.evaluate(() => window.crosstab.settle(500))
  const paths = await c.evaluate(() => window.crosstab.indexPaths())
  check(
    'lifecycle',
    `${kind}: queued repair completes across an auth round trip`,
    paths.includes('workflows/second.json'),
    JSON.stringify(paths),
  )
  await c.close()
  await d.close()
}

const scenarios = {
  env: scenarioEnv,
  stress80: scenarioStress80,
  renameVsWrite: scenarioRenameVsWrite,
  deleteVsRepair: scenarioDeleteVsRepair,
  lifecycle: scenarioLifecycle,
}

const browser = await chromium.launch({ channel: 'chrome' })
try {
  const origins = { secure: `http://127.0.0.1:${PORT}`, insecure: `http://${lanAddress()}:${PORT}` }
  for (const [kind, origin] of Object.entries(origins)) {
    if (originFilter !== 'all' && originFilter !== kind) continue
    // One context per origin run: fresh storage partition.
    const context = await browser.newContext()
    context.on('page', (page) =>
      page.on('pageerror', (error) => console.log(`PAGEERROR [${kind}] ${error.message}`)),
    )
    for (const [name, run] of Object.entries(scenarios)) {
      if (only !== 'all' && only !== name) continue
      try {
        await run(context, origin, kind)
      } catch (error) {
        check(name, `${kind}: scenario completed`, false, String(error))
      }
    }
    await context.close()
  }
} finally {
  await browser.close()
}

console.log(`\n${results.filter((r) => r.pass).length}/${results.length} checks passed`)
process.exitCode = failures ? 1 : 0