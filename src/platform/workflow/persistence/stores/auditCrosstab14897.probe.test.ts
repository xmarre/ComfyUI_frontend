/**
 * Audit-only probes for PR 14897 cross-tab repair (not for merge).
 * The production store in this page is the observing tab. Publications by
 * other tabs are written through the real storageIO functions and delivered
 * as the StorageEvent a browser dispatches to every other same-origin page.
 * Each probe asserts the behavior the PR claims; a failure is a finding.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createEmptyIndex,
  upsertEntry,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import type { DraftIndexV2 } from '@/platform/workflow/persistence/base/draftTypes'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readIndex,
  readPayload,
  resetStorageAvailable,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const WS = 'personal'
const INDEX_KEY = StorageKeys.draftIndex(WS)
const META = { name: 'draft', isTemporary: true }

const paths = () =>
  Object.values(readIndex(WS)?.entries ?? {})
    .map((entry) => entry.path)
    .sort()

function publish(from: DraftIndexV2, next: DraftIndexV2) {
  expect(writeIndex(WS, next)).toBe(true)
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: INDEX_KEY,
      oldValue: JSON.stringify(from),
      newValue: JSON.stringify(next),
    }),
  )
}

/** Another tab saves `path` from an index snapshot it read earlier. */
function staleInsert(snapshot: DraftIndexV2, path: string): DraftIndexV2 {
  const updatedAt = Date.now()
  expect(
    writePayload(WS, hashPath(path), { data: '{"other":1}', updatedAt }),
  ).toBe(true)
  return upsertEntry(
    snapshot,
    path,
    { name: path, isTemporary: true, updatedAt },
    Number.POSITIVE_INFINITY,
  ).index
}

function holdLocks() {
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  vi.stubGlobal('navigator', {
    locks: {
      request: async (_name: string, run: () => void) => {
        await held
        run()
      },
    },
  })
  return release
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

beforeEach(() => {
  vi.useRealTimers()
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})

describe('H1 metadata-only rename, then complete displacement', () => {
  it('P1-control: a displaced slot that was never renamed is restored', async () => {
    const store = useWorkflowDraftStoreV2()
    const empty = createEmptyIndex()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    await settle()
    publish(readIndex(WS)!, staleInsert(empty, 'workflows/other.json'))
    await settle()
    expect(paths()).toEqual(['workflows/a.json', 'workflows/other.json'])
  })

  it('P1: a renamed slot displaced by a publication that predates its creation is restored', async () => {
    const store = useWorkflowDraftStoreV2()
    const empty = createEmptyIndex()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    await settle()
    store.moveDraft('workflows/a.json', 'workflows/renamed.json', 'renamed')
    publish(readIndex(WS)!, staleInsert(empty, 'workflows/other.json'))
    await settle()
    const entry = readIndex(WS)?.entries[hashPath('workflows/a.json')]
    const payload = readPayload(WS, hashPath('workflows/a.json'))
    console.log(
      'P1 index paths',
      paths(),
      'payload.updatedAt',
      payload?.updatedAt,
      'entry',
      entry?.updatedAt,
    )
    store.reset()
    expect(
      store.getDraft('workflows/renamed.json', { fresh: true })?.data,
    ).toBe('{"a":1}')
  })

  it('P1b: rename lands while the creation repair is still queued under a held lock', async () => {
    const release = holdLocks()
    const store = useWorkflowDraftStoreV2()
    const empty = createEmptyIndex()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    store.moveDraft('workflows/a.json', 'workflows/renamed.json', 'renamed')
    publish(readIndex(WS)!, staleInsert(empty, 'workflows/other.json'))
    release()
    await settle()
    console.log('P1b index paths', paths())
    expect(paths()).toContain('workflows/renamed.json')
  })
})

describe('H2 pending batch keeps the strongest observation', () => {
  it('P2: two stale writers in sequence must not replace a newer queued revision', async () => {
    const release = holdLocks()
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    const rev1 = readIndex(WS)!
    store.moveDraft('workflows/a.json', 'workflows/b.json', 'b')
    const rev2 = readIndex(WS)!
    store.moveDraft('workflows/b.json', 'workflows/c.json', 'c')
    const rev3 = readIndex(WS)!
    // Writer X republishes its rev2 snapshot, then writer Y its rev1 snapshot.
    publish(rev3, rev2)
    publish(rev2, rev1)
    release()
    await settle()
    console.log('P2 index paths', paths())
    expect(paths()).toEqual(['workflows/c.json'])
  })
})

describe('H3 path ownership on delayed metadata restoration', () => {
  it('P3: a delayed revert must not give one path two slots', async () => {
    const release = holdLocks()
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    const before = readIndex(WS)!
    store.moveDraft('workflows/a.json', 'workflows/b.json', 'b')
    const renamed = readIndex(WS)!
    publish(renamed, staleInsert(before, 'workflows/other.json'))
    // The editor autosaves b.json before the queued repair runs.
    expect(store.saveDraft('workflows/b.json', '{"a":2}', META)).toBe(true)
    release()
    await settle()
    const owners = Object.entries(readIndex(WS)!.entries).filter(
      ([, entry]) => entry.path === 'workflows/b.json',
    )
    console.log(
      'P3 owners of b.json',
      owners.map(([key, entry]) => [
        key,
        entry.updatedAt,
        readPayload(WS, key)?.data,
      ]),
    )
    expect(owners).toHaveLength(1)
  })
})

describe('H5 repair batch is not dropped on transient failure', () => {
  class FaultStorage implements Storage {
    [key: string]: unknown
    readonly map = new Map<string, string>()
    failRead = false
    failWrite = false
    faults = 0
    get length() {
      return this.map.size
    }
    key(i: number) {
      return [...this.map.keys()][i] ?? null
    }
    getItem(key: string) {
      if (this.failRead && key === INDEX_KEY) {
        this.faults++
        throw new DOMException('busy', 'UnknownError')
      }
      return this.map.get(key) ?? null
    }
    setItem(key: string, value: string) {
      if (this.failWrite && key === INDEX_KEY) {
        this.faults++
        throw new DOMException('full', 'QuotaExceededError')
      }
      this.map.set(key, value)
    }
    removeItem(key: string) {
      this.map.delete(key)
    }
    clear() {
      this.map.clear()
    }
  }
  let real: Storage
  let fault: FaultStorage
  beforeEach(() => {
    real = globalThis.localStorage
    fault = new FaultStorage()
    Object.defineProperty(globalThis, 'localStorage', {
      value: fault,
      configurable: true,
      writable: true,
    })
    resetStorageAvailable()
  })
  afterEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: real,
      configurable: true,
      writable: true,
    })
  })

  async function displaceA(mode: 'read' | 'write') {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    await settle()
    const withA = readIndex(WS)!
    const stale = staleInsert(createEmptyIndex(), 'workflows/other.json')
    expect(writeIndex(WS, stale)).toBe(true)
    if (mode === 'read') fault.failRead = true
    else fault.failWrite = true
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: INDEX_KEY,
        oldValue: JSON.stringify(withA),
        newValue: JSON.stringify(stale),
      }),
    )
    await settle()
    fault.failRead = false
    fault.failWrite = false
    const faults = fault.faults
    // Storage recovers; this tab keeps working, but no further event arrives.
    expect(store.saveDraft('workflows/other.json', '{"o":2}', META)).toBe(true)
    await settle()
    return { faults, paths: paths() }
  }

  it('P4a: a transient unreadable index does not lose the queued repair', async () => {
    const { faults, paths: after } = await displaceA('read')
    console.log('P4a faults', faults, 'paths', after)
    expect(faults).toBeGreaterThan(0)
    expect(after).toContain('workflows/a.json')
  })

  it('P4b: a quota failure on the repair write does not lose the queued repair', async () => {
    const { faults, paths: after } = await displaceA('write')
    console.log('P4b faults', faults, 'paths', after)
    expect(faults).toBeGreaterThan(0)
    expect(after).toContain('workflows/a.json')
  })
})

describe('H4 deletion must not remove another draft payload', () => {
  it('P5: removing a path whose derived slot holds an unindexed renamed draft keeps that payload', async () => {
    const store = useWorkflowDraftStoreV2()
    const empty = createEmptyIndex()
    expect(store.saveDraft('workflows/a.json', '{"a":1}', META)).toBe(true)
    await settle()
    store.moveDraft('workflows/a.json', 'workflows/renamed.json', 'renamed')
    publish(readIndex(WS)!, staleInsert(empty, 'workflows/other.json'))
    await settle()
    // Closing a reused temporary path such as a.json removes its draft.
    store.removeDraft('workflows/a.json')
    const survivor = readPayload(WS, hashPath('workflows/a.json'))
    console.log('P5 renamed draft payload after removeDraft(a.json)', survivor)
    expect(survivor?.data).toBe('{"a":1}')
  })
})
