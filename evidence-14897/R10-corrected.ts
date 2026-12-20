import { beforeEach, expect, it, vi } from 'vitest'

import { upsertEntry } from '@/platform/workflow/persistence/base/draftCacheV2'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  draftIndexRegressions,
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

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})

it('R10 concurrent stale insert reverts a rename without being detected', async () => {
  const P1 = 'workflows/old.json'
  const P2 = 'workflows/new.json'
  const Y = 'workflows/other.json'
  const A = useWorkflowDraftStoreV2()
  expect(A.saveDraft(P1, '{"a":1}', { name: 'old', isTemporary: false })).toBe(
    true,
  )
  const staleSnapshot = readIndex(WS)!
  A.moveDraft(P1, P2, 'new')
  const renamedRaw = JSON.stringify(readIndex(WS))
  // Tab B publishes a new slot from the snapshot it read before the rename.
  const now = Date.now()
  expect(
    writePayload(WS, hashPath(Y), { data: '{"y":1}', updatedAt: now }),
  ).toBe(true)
  const staleWrite = upsertEntry(
    staleSnapshot,
    Y,
    { name: 'other', isTemporary: false, updatedAt: now },
    Number.POSITIVE_INFINITY,
  ).index
  expect(writeIndex(WS, staleWrite)).toBe(true)
  const key = "Comfy.Workflow.DraftIndex.v2:personal"
  const event = new StorageEvent('storage', {
    key,
    oldValue: renamedRaw,
    newValue: JSON.stringify(staleWrite),
  })
  const displaced = draftIndexRegressions(WS, event).reverted
  window.dispatchEvent(event)
  await new Promise(resolve=>setTimeout(resolve,20))
  console.log(
    'R10',
    'displaced:',
    displaced.length,
    'paths in index:',
    Object.values(readIndex(WS)!.entries).map((e) => e.path),
  )
  expect(Object.values(readIndex(WS)!.entries).map((e) => e.path)).toContain(P2)
})
