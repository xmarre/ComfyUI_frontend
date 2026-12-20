// oxlint-disable comfy/use-global-pinia -- audit probe: two isolated store instances model two browser tabs
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { upsertEntry } from '@/platform/workflow/persistence/base/draftCacheV2'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readIndex,
  readPayload,
  resetStorageAvailable,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const WS = 'personal'
const P = 'workflows/alpha.json'
const KEY = hashPath(P)
const META = { name: 'alpha', isTemporary: false }
const L = { workflowId: 'wf-1', lineageSeq: 3 }

function tab() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const s = useWorkflowDraftStoreV2(pinia)
  return s
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})

describe('audit 14897 probes (real store APIs, two store instances = two tabs)', () => {
  it('R1 cross-tab: B.setLineage after A cached null; A autosave keeps lineage?', () => {
    const A = tab()
    const B = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    B.setLineage(P, L)
    expect(readPayload(WS, KEY)?.lineage).toEqual(L)
    expect(A.saveDraft(P, '{"n":2}', META)).toBe(true)
    console.log(
      'R1 lineage after A overwrite:',
      JSON.stringify(readPayload(WS, KEY)?.lineage),
    )
    expect(readPayload(WS, KEY)?.lineage).toEqual(L)
  })

  it('R2 cross-tab via read: A getDraft (no lineage) then B.setLineage then A save', () => {
    const B = tab()
    expect(B.saveDraft(P, '{"n":1}', META)).toBe(true)
    const A = tab()
    expect(A.getDraft(P)?.data).toBe('{"n":1}')
    B.setLineage(P, L)
    expect(A.saveDraft(P, '{"n":2}', META)).toBe(true)
    console.log(
      'R2 lineage after A overwrite:',
      JSON.stringify(readPayload(WS, KEY)?.lineage),
    )
    expect(readPayload(WS, KEY)?.lineage).toEqual(L)
  })

  it('R3 same tab: setLineage then save keeps lineage', () => {
    const A = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    A.setLineage(P, L)
    expect(A.saveDraft(P, '{"n":2}', META)).toBe(true)
    expect(readPayload(WS, KEY)?.lineage).toEqual(L)
  })

  it('R4 cross-tab new-code checkpoint: B checkpoint then A ordinary save keeps protection', () => {
    const A = tab()
    const B = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    expect(B.saveDraft(P, '{"n":2}', META, { evict: false })).toBe(true)
    expect(readPayload(WS, KEY)?.protectedFromEviction).toBe(true)
    expect(A.saveDraft(P, '{"n":3}', META)).toBe(true)
    console.log(
      'R4 payload prot:',
      readPayload(WS, KEY)?.protectedFromEviction,
      'index prot:',
      readIndex(WS)?.entries[KEY]?.protectedFromEviction,
    )
    expect(readPayload(WS, KEY)?.protectedFromEviction).toBe(true)
    expect(readIndex(WS)?.entries[KEY]?.protectedFromEviction).toBe(true)
  })

  it('R5 mixed-version: base-code writer checkpoint (payload-first, entry replaced w/o field) then A save', () => {
    const A = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    // Exact base-code (39dabadfd) saveDraft write sequence for evict:false:
    // writePayload({data, updatedAt, protectedFromEviction:true}) then
    // persistIndex(upsertEntry(index, path, {...meta, updatedAt}))
    const now = Date.now() + 10
    expect(
      writePayload(WS, KEY, {
        data: '{"n":2}',
        updatedAt: now,
        protectedFromEviction: true,
      }),
    ).toBe(true)
    expect(
      writeIndex(
        WS,
        upsertEntry(
          readIndex(WS)!,
          P,
          { ...META, updatedAt: now },
          Number.POSITIVE_INFINITY,
          KEY,
        ).index,
      ),
    ).toBe(true)
    expect(A.saveDraft(P, '{"n":3}', META)).toBe(true)
    console.log('R5 payload prot:', readPayload(WS, KEY)?.protectedFromEviction)
    expect(readPayload(WS, KEY)?.protectedFromEviction).toBe(true)
  })

  it('R6 mixed-version lineage: base-code setLineage (payload rewrite, index untouched) then A save', () => {
    const A = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    const p = readPayload(WS, KEY)!
    expect(writePayload(WS, KEY, { ...p, lineage: L })).toBe(true)
    expect(A.saveDraft(P, '{"n":2}', META)).toBe(true)
    console.log('R6 lineage:', JSON.stringify(readPayload(WS, KEY)?.lineage))
    expect(readPayload(WS, KEY)?.lineage).toEqual(L)
  })

  it('R7 production writer: A save, B checkpoint, A opens P (markDraftUsed), A autosave', () => {
    const A = tab()
    const B = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    expect(B.saveDraft(P, '{"n":2}', META, { evict: false })).toBe(true)
    A.markDraftUsed(P)
    console.log(
      'R7 after markDraftUsed index prot:',
      readIndex(WS)?.entries[KEY]?.protectedFromEviction,
      'payload prot:',
      readPayload(WS, KEY)?.protectedFromEviction,
    )
    expect(A.saveDraft(P, '{"n":3}', META)).toBe(true)
    console.log(
      'R7 after A save payload prot:',
      readPayload(WS, KEY)?.protectedFromEviction,
      'index:',
      readIndex(WS)?.entries[KEY]?.protectedFromEviction,
    )
    expect(readPayload(WS, KEY)?.protectedFromEviction).toBe(true)
  })

  it('R8 stale markDraftUsed drops another tab entry', () => {
    const Q = 'workflows/beta.json'
    const A = tab()
    const B = tab()
    expect(A.saveDraft(P, '{"n":1}', META)).toBe(true)
    expect(B.saveDraft(Q, '{"q":1}', { name: 'beta', isTemporary: true })).toBe(
      true,
    )
    A.markDraftUsed(P)
    const C = tab()
    console.log(
      'R8 Q entry present:',
      !!C.getDraft(Q),
      'Q payload present:',
      !!readPayload(WS, hashPath(Q)),
    )
    expect(C.getDraft(Q)?.data).toBe('{"q":1}')
  })
})
