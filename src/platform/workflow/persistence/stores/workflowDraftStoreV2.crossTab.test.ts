import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  moveEntry,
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

const WORKSPACE = 'personal'
const PATH_A = 'workflows/alpha.json'
const PATH_B = 'workflows/beta.json'
const PATH_C = 'workflows/gamma.json'
const SLOT_A = hashPath(PATH_A)
const SLOT_A_FALLBACK = `${SLOT_A}:${PATH_A}`
const PAYLOAD_PREFIX = `${StorageKeys.prefixes.draftPayload}${WORKSPACE}:`

const GRAPH_A = '{"nodes":["a"]}'
const GRAPH_A_EDITED = '{"nodes":["a","a2"]}'
const GRAPH_C = '{"nodes":["c"]}'
const META_A = { name: 'alpha', isTemporary: false }

function indexAfterOtherTabRenames(): DraftIndexV2 {
  const moved = moveEntry(readIndex(WORKSPACE)!, PATH_A, PATH_B, 'beta')
  return moved!.index
}

function indexAfterOtherTabRenameChain(): DraftIndexV2 {
  const resaved = upsertEntry(indexAfterOtherTabRenames(), PATH_A, {
    ...META_A,
    updatedAt: Date.now(),
  }).index
  return moveEntry(resaved, PATH_A, PATH_C, 'gamma')!.index
}

function indexAfterOtherTabSaves(stale: DraftIndexV2): DraftIndexV2 {
  return upsertEntry(stale, PATH_A, { ...META_A, updatedAt: Date.now() }).index
}

let setItemSpy: MockInstance | null = null

function countPayloadWrites(): number {
  return (
    setItemSpy?.mock.calls.filter(([key]) =>
      String(key).startsWith(PAYLOAD_PREFIX),
    ).length ?? 0
  )
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
  setItemSpy = null
})

afterEach(() => {
  setItemSpy = null
  localStorage.clear()
  sessionStorage.clear()
})

describe('workflowDraftStoreV2 across two live tabs', () => {
  it('does not overwrite a renamed draft when autosaving the old path', () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    store.reset()
    expect(store.getDraft(PATH_B)).toMatchObject({
      data: GRAPH_A,
      name: 'beta',
    })
    expect(store.getDraft(PATH_A)).toMatchObject({ data: GRAPH_A_EDITED })
  })

  it('does not overwrite a draft parked on the fallback slot', () => {
    const store = useWorkflowDraftStoreV2()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)

    writeIndex(WORKSPACE, indexAfterOtherTabRenameChain())
    writePayload(WORKSPACE, SLOT_A_FALLBACK, {
      data: GRAPH_C,
      updatedAt: Date.now(),
    })

    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
    expect(readPayload(WORKSPACE, SLOT_A_FALLBACK)?.data).toBe(GRAPH_C)
    store.reset()
    expect(store.getDraft(PATH_B)).toMatchObject({
      data: GRAPH_A,
      name: 'beta',
    })
    expect(store.getDraft(PATH_C)).toMatchObject({
      data: GRAPH_C,
      name: 'gamma',
    })
    expect(store.getDraft(PATH_A)).toMatchObject({ data: GRAPH_A_EDITED })
  })

  it('does not stamp a renamed draft with the old path lineage', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.setLineage(PATH_A, { workflowId: 'wf-a', lineageSeq: 9 })
    store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)

    expect(readPayload(WORKSPACE, SLOT_A)?.lineage).toBeUndefined()
    store.reset()
    expect(store.getDraft(PATH_B)?.lineage).toBeUndefined()
    expect(store.getDraft(PATH_A)?.lineage).toEqual({
      workflowId: 'wf-a',
      lineageSeq: 9,
    })
  })

  it('does not delete a renamed draft when removing the old path', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.removeDraft(PATH_A)

    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('refuses a renamed draft whose slot another tab took back', async () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const beforeRename = readIndex(WORKSPACE)!

    store.moveDraft(PATH_A, PATH_B, 'beta')

    writePayload(WORKSPACE, SLOT_A, {
      data: GRAPH_A_EDITED,
      updatedAt: Date.now(),
    })
    writeIndex(WORKSPACE, indexAfterOtherTabSaves(beforeRename))

    expect(store.getDraft(PATH_B)).toBeNull()

    const { app } = await import('@/scripts/app')
    vi.mocked(app.loadGraphData).mockClear()
    expect(await store.loadPersistedWorkflow({ preferredPath: PATH_B })).toBe(
      false,
    )
    expect(app.loadGraphData).not.toHaveBeenCalled()
  })

  it('does not claim a renamed draft slot when renaming the old path', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.moveDraft(PATH_A, PATH_C, 'gamma')

    expect(readIndex(WORKSPACE)?.entries[SLOT_A]?.path).toBe(PATH_B)
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('moves a parked lineage with the rename, not onto the next workflow', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    writeIndex(WORKSPACE, indexAfterOtherTabRenames())

    store.setLineage(PATH_A, { workflowId: 'wf-a', lineageSeq: 9 })
    store.moveDraft(PATH_A, PATH_C, 'gamma')

    store.saveDraft(PATH_C, GRAPH_A, { name: 'gamma', isTemporary: false })
    store.saveDraft(PATH_A, GRAPH_A_EDITED, { name: 'new', isTemporary: false })

    expect(store.getDraft(PATH_A)?.lineage).toBeUndefined()
    expect(store.getDraft(PATH_C)?.lineage).toEqual({
      workflowId: 'wf-a',
      lineageSeq: 9,
    })
  })

  it('allocates no payload when an ordinary rename keeps its slot', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)

    const realSetItem = localStorage.setItem.bind(localStorage)
    setItemSpy = vi
      .spyOn(localStorage, 'setItem')
      .mockImplementation((key: string, value: string) =>
        realSetItem(key, value),
      )

    store.moveDraft(PATH_A, PATH_B, 'beta')

    expect(countPayloadWrites()).toBe(0)
  })
})

describe('shared draft index mutations', () => {
  const lineage = { workflowId: 'wf-a', lineageSeq: 7 }

  function publishTemporaryDraft() {
    const current = readIndex(WORKSPACE)!
    const updatedAt = Date.now()
    const { index } = upsertEntry(current, PATH_B, {
      name: 'beta',
      isTemporary: true,
      updatedAt,
    })
    expect(
      writePayload(WORKSPACE, hashPath(PATH_B), { data: GRAPH_C, updatedAt }),
    ).toBe(true)
    expect(writeIndex(WORKSPACE, index)).toBe(true)
  }

  type Store = ReturnType<typeof useWorkflowDraftStoreV2>
  const mutations: Record<string, (store: Store) => void> = {
    touch: (store) => store.markDraftUsed(PATH_A),
    remove: (store) => expect(store.removeDraft(PATH_A)).toBe(true),
    rename: (store) => store.moveDraft(PATH_A, PATH_C, 'gamma'),
    tryRename: (store) =>
      expect(store.tryMoveDraft(PATH_A, PATH_C, 'gamma')).toBe(true),
    save: (store) =>
      expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true),
    prune: (store) => {
      localStorage.removeItem(PAYLOAD_PREFIX + SLOT_A)
      expect(store.getDraft(PATH_A)).toBeNull()
    },
  }

  it.for(Object.keys(mutations))(
    'keeps a peer temporary draft across %s and a cold read',
    (operation) => {
      const store = useWorkflowDraftStoreV2()
      expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
      publishTemporaryDraft()
      mutations[operation](store)
      store.reset()
      expect(store.getDraft(PATH_B)).toMatchObject({
        data: GRAPH_C,
        isTemporary: true,
      })
    },
  )

  it('refuses to replace an unreadable index with a single entry', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const key = StorageKeys.draftIndex(WORKSPACE)
    localStorage.setItem(key, '{')
    expect(store.saveDraft(PATH_B, GRAPH_C, META_A)).toBe(false)
    expect(localStorage.getItem(key)).toBe('{')
    expect(readPayload(WORKSPACE, SLOT_A)?.data).toBe(GRAPH_A)
  })

  it('reads a scoped legacy confirmation before the storage event arrives', () => {
    const store = useWorkflowDraftStoreV2()
    store.setAuthSubject('account')
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const key = StorageKeys.draftPayload(PATH_A, store.getScope())
    localStorage.setItem(
      key,
      JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), lineage }),
    )
    expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)
    expect(store.getDraft(PATH_A)?.lineage).toEqual(lineage)
  })

  it('refuses to rename over another tab’s temporary graph', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publishTemporaryDraft()
    store.moveDraft(PATH_A, PATH_B, 'beta')
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_B)?.data).toBe(GRAPH_C)
  })

  function seedLineage(store: Store, lineageSeq?: number) {
    if (lineageSeq) store.setLineage(PATH_A, { ...lineage, lineageSeq })
  }

  it.for([undefined, 2])(
    'keeps a payload-only confirmation after previously observing sequence %s',
    (lineageSeq) => {
      const store = useWorkflowDraftStoreV2()
      seedLineage(store, lineageSeq)
      store.saveDraft(PATH_A, GRAPH_A, META_A)
      expect(store.getDraft(PATH_A)?.lineage?.lineageSeq).toBe(lineageSeq)
      const previous = readPayload(WORKSPACE, SLOT_A)!
      writePayload(WORKSPACE, SLOT_A, { ...previous, lineage })
      expect(store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)).toBe(true)
      expect(readPayload(WORKSPACE, SLOT_A)?.lineage).toEqual(lineage)
    },
  )

  it('keeps checkpoint protection when opening and autosaving after a peer checkpoint', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    const index = readIndex(WORKSPACE)!
    index.entries[SLOT_A].protectedFromEviction = true
    writeIndex(WORKSPACE, index)
    writePayload(WORKSPACE, SLOT_A, {
      ...readPayload(WORKSPACE, SLOT_A)!,
      protectedFromEviction: true,
    })
    store.markDraftUsed(PATH_A)
    expect(readIndex(WORKSPACE)?.entries[SLOT_A].protectedFromEviction).toBe(
      true,
    )
    store.saveDraft(PATH_A, GRAPH_A_EDITED, META_A)
    expect(readPayload(WORKSPACE, SLOT_A)?.protectedFromEviction).toBe(true)
  })

  it('leaves a valid payload between publication and the index commit intact', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writePayload(WORKSPACE, hashPath(PATH_B), {
      data: GRAPH_C,
      updatedAt: Date.now(),
    })
    store.reset()
    expect(store.getDraft(PATH_A)?.data).toBe(GRAPH_A)
    expect(readPayload(WORKSPACE, hashPath(PATH_B))?.data).toBe(GRAPH_C)
  })

  it('does not republish a removed entry on a stale touch or rename', () => {
    const store = useWorkflowDraftStoreV2()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    writeIndex(WORKSPACE, {
      v: 2,
      entries: {},
      order: [],
      updatedAt: Date.now(),
    })
    store.markDraftUsed(PATH_A)
    store.moveDraft(PATH_A, PATH_C, 'gamma')
    expect(readIndex(WORKSPACE)?.order).toEqual([])
  })
})

describe('delayed registration checks', () => {
  function holdVerification() {
    const gate = Promise.withResolvers<void>()
    const request = vi.fn((_name: string, run: () => void) =>
      gate.promise.then(run),
    )
    vi.spyOn<{ locks?: { request: typeof request } }, 'locks'>(
      navigator,
      'locks',
      'get',
    ).mockReturnValue({ request })
    return async () => {
      expect(request).toHaveBeenCalledOnce()
      gate.resolve()
      await request.mock.results[0].value
    }
  }

  it('restores a displaced slot without disturbing the concurrent insertion', async () => {
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    expect(store.saveDraft(PATH_A, GRAPH_A, META_A)).toBe(true)
    publishCompetingIndex()
    await release()
    expect(store.getDraft(PATH_A, { fresh: true })?.data).toBe(GRAPH_A)
    expect(store.getDraft(PATH_B, { fresh: true })?.data).toBe(GRAPH_C)
  })

  it('does not republish a removed draft when the lock becomes available', async () => {
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    expect(store.removeDraft(PATH_A)).toBe(true)
    await release()
    expect(readIndex(WORKSPACE)?.order).toEqual([])
  })

  it('cancels a queued repair when the account changes and changes back', async () => {
    const store = useWorkflowDraftStoreV2()
    const release = holdVerification()
    store.saveDraft(PATH_A, GRAPH_A, META_A)
    publishCompetingIndex()
    store.setAuthSubject('other')
    store.setAuthSubject(undefined)
    await release()
    expect(readIndex(WORKSPACE)?.order).toEqual([hashPath(PATH_B)])
  })

  function publishCompetingIndex() {
    const updatedAt = Date.now()
    const { index } = upsertEntry(
      { v: 2, order: [], entries: {}, updatedAt },
      PATH_B,
      { name: 'beta', isTemporary: true, updatedAt },
    )
    writePayload(WORKSPACE, hashPath(PATH_B), { data: GRAPH_C, updatedAt })
    writeIndex(WORKSPACE, index)
  }
})
