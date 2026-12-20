// oxlint-disable comfy/use-global-pinia -- several stores model several tabs
/**
 * Hostile probes for the ownership-registration candidate (not for merge).
 * The global store is the observing tab; extra Pinia instances model other
 * tabs that share storage.
 */
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  createEmptyIndex,
  upsertEntry,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import { readRegistration } from '@/platform/workflow/persistence/base/draftOwnership'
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
const A = 'workflows/a.json'
const B = 'workflows/b.json'

const paths = () =>
  Object.values(readIndex(WS)?.entries ?? {})
    .map((entry) => entry.path)
    .sort((x, y) => x.localeCompare(y))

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

/** A client without generations rewrites the entry and graph for `path`. */
function legacyWrite(path: string, data: string) {
  const updatedAt = Date.now() + 5
  const index = readIndex(WS) ?? createEmptyIndex()
  expect(
    writePayload(WS, hashPath(path), { data, updatedAt, isModified: true }),
  ).toBe(true)
  const next = upsertEntry(
    index,
    path,
    { name: path, isTemporary: true, updatedAt, isModified: true },
    Number.POSITIVE_INFINITY,
  ).index
  next.entries[hashPath(path)] = {
    path,
    name: path,
    isTemporary: true,
    updatedAt,
    isModified: true,
  }
  expect(writeIndex(WS, next)).toBe(true)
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

const tabs: { $dispose(): void }[] = []

function otherTab() {
  setActivePinia(createPinia())
  const store = useWorkflowDraftStoreV2()
  tabs.push(store)
  return store
}

/** Each test's tabs close with it, as a page would. */
afterEach(() => {
  tabs.splice(0).forEach((store) => store.$dispose())
})

beforeEach(() => {
  vi.useRealTimers()
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
  setActivePinia(createPinia())
})

describe('mixed-version clients', () => {
  it('HX1: a draft last written by a client without generations can be deleted', async () => {
    const store = otherTab()
    expect(store.saveDraft(A, '{"a":1}', META)).toBe(true)
    await settle()
    legacyWrite(A, '{"a":"legacy"}')
    expect(store.getDraft(A, { fresh: true })?.data).toBe('{"a":"legacy"}')
    const removed = store.removeDraft(A)
    expect({
      removed,
      paths: paths(),
      payload: readPayload(WS, hashPath(A)),
    }).toEqual({ removed: true, paths: [], payload: null })
  })

  it('HX2: deleting a displaced legacy draft is not undone by queued repair', async () => {
    const store = otherTab()
    legacyWrite(A, '{"a":"legacy"}')
    expect(store.getDraft(A)?.data).toBe('{"a":"legacy"}')
    const release = holdLocks()
    publish(
      readIndex(WS),
      staleInsert(createEmptyIndex(), 'workflows/other.json'),
    )
    const removed = store.removeDraft(A)
    release()
    await settle()
    expect({ removed, paths: paths() }).toEqual({
      removed,
      paths: ['workflows/other.json'],
    })
  })
})

describe('same path in two tabs', () => {
  it('HX3: a save of a displaced path in another tab, then deletion, stays deleted for a cold reader', async () => {
    const tabA = otherTab()
    expect(tabA.saveDraft(A, '{"v":"A"}', META)).toBe(true)
    await settle()
    const release = holdLocks()
    publish(
      readIndex(WS),
      staleInsert(createEmptyIndex(), 'workflows/other.json'),
    )
    const tabB = otherTab()
    expect(tabB.saveDraft(A, '{"v":"B"}', META)).toBe(true)
    release()
    await settle()
    const owners = Object.values(readIndex(WS)!.entries).filter(
      (entry) => entry.path === A,
    ).length
    expect(tabB.removeDraft(A)).toBe(true)
    await settle()
    const cold = otherTab()
    const resurrected = cold.getDraft(A)?.data ?? null
    await settle()
    expect({ owners, resurrected, coldPaths: paths() }).toEqual({
      owners: 1,
      resurrected: null,
      coldPaths: ['workflows/other.json'],
    })
  })

  it('HX4: a renamed draft and a new draft at its old path stay independent', async () => {
    const store = otherTab()
    expect(store.saveDraft(A, '{"v":"first"}', META)).toBe(true)
    store.moveDraft(A, B, 'b')
    expect(store.saveDraft(A, '{"v":"second"}', META)).toBe(true)
    await settle()
    expect(store.removeDraft(A)).toBe(true)
    await settle()
    const cold = otherTab()
    expect({
      a: cold.getDraft(A)?.data ?? null,
      b: cold.getDraft(B)?.data ?? null,
      paths: paths(),
    }).toEqual({ a: null, b: '{"v":"first"}', paths: [B] })
  })
})

describe('generation disagreement', () => {
  it('HX5: a displaced draft whose graph an older client rewrote is recovered', async () => {
    const store = otherTab()
    expect(store.saveDraft(A, '{"a":1}', META)).toBe(true)
    await settle()
    const updatedAt = Date.now() + 5
    expect(
      writePayload(WS, hashPath(A), { data: '{"a":"legacy"}', updatedAt }),
    ).toBe(true)
    publish(
      readIndex(WS),
      staleInsert(createEmptyIndex(), 'workflows/other.json'),
    )
    await settle()
    expect(otherTab().getDraft(A)?.data ?? null).toBe('{"a":"legacy"}')
  })

  it('HX6: two same-path allocations that interleaved still save, read and delete', async () => {
    const store = otherTab()
    expect(store.saveDraft(A, '{"v":"first"}', META)).toBe(true)
    await settle()
    const key = hashPath(A)
    const entry = readIndex(WS)!.entries[key]
    const competing = {
      ...readRegistration(WS, key)!,
      generation: 'f'.repeat(24),
      updatedAt: entry.updatedAt + 1,
      payloadUpdatedAt: entry.updatedAt + 1,
    }
    localStorage.setItem(
      StorageKeys.prefixes.draftOwner + WS + ':' + key,
      JSON.stringify(competing),
    )
    expect(
      writePayload(WS, key, {
        data: '{"v":"competing"}',
        updatedAt: entry.updatedAt + 1,
        generation: competing.generation,
      }),
    ).toBe(true)
    const cold = otherTab()
    const read = cold.getDraft(A)?.data ?? null
    const saved = cold.saveDraft(A, '{"v":"next"}', META)
    const after = cold.getDraft(A, { fresh: true })?.data ?? null
    const removed = cold.removeDraft(A)
    expect({ read, saved, after, removed, paths: paths() }).toEqual({
      read: '{"v":"competing"}',
      saved: true,
      after: '{"v":"next"}',
      removed: true,
      paths: [],
    })
  })
})
