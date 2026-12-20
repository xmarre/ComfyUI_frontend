import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { upsertEntry } from '@/platform/workflow/persistence/base/draftCacheV2'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readIndex,
  resetStorageAvailable,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const WS = 'personal'
const X = 'workflows/x.json'
const Y = 'workflows/y.json'
const INDEX_KEY = 'Comfy.Workflow.DraftIndex.v2:personal'

function setLocks(value: unknown) {
  Object.defineProperty(navigator, 'locks', { value, configurable: true })
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})
afterEach(() => setLocks(undefined))

async function displaceNewSlot() {
  const A = useWorkflowDraftStoreV2()
  const before = readIndex(WS) ?? {
    v: 2 as const,
    updatedAt: 0,
    order: [],
    entries: {},
  }
  expect(A.saveDraft(X, '{"x":1}', { name: 'x', isTemporary: true })).toBe(true)
  const withX = localStorage.getItem(INDEX_KEY)!
  const now = Date.now()
  expect(
    writePayload(WS, hashPath(Y), { data: '{"y":1}', updatedAt: now }),
  ).toBe(true)
  const stale = upsertEntry(
    before,
    Y,
    { name: 'y', isTemporary: true, updatedAt: now },
    Number.POSITIVE_INFINITY,
  ).index
  expect(writeIndex(WS, stale)).toBe(true)
  window.dispatchEvent(
    new StorageEvent('storage', {
      key: INDEX_KEY,
      oldValue: withX,
      newValue: JSON.stringify(stale),
    }),
  )
  await new Promise((r) => setTimeout(r, 20))
  return Object.values(readIndex(WS)!.entries)
    .map((e) => e.path)
    .sort()
}

it('R11a secure context (Web Locks present): displaced slot is repaired', async () => {
  setLocks({
    request: (_n: string, cb: () => unknown) => Promise.resolve().then(cb),
  })
  const paths = await displaceNewSlot()
  console.log('R11a', paths)
  expect(paths).toEqual([X, Y])
})

it('R11b insecure http origin (no Web Locks): displaced slot is repaired', async () => {
  setLocks(undefined)
  const paths = await displaceNewSlot()
  console.log('R11b', paths)
  expect(paths).toEqual([X, Y])
})
