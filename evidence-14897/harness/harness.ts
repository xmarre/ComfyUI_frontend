// fallow-ignore-file unused-file -- mirror-branch-only test harness, never shipped
/**
 * Real-browser cross-tab persistence harness (mirror-branch test tool, never
 * shipped). Drives the production draft store through real storage, real
 * storage events, and real Web Locks between multiple pages of one origin.
 */
import { createPinia, setActivePinia } from 'pinia'

import {
  createEmptyIndex,
  upsertEntry,
} from '@/platform/workflow/persistence/base/draftCacheV2'
import {
  draftIndexKey,
  draftPayloadStorage,
  hydrateDraftPayloads,
} from '@/platform/workflow/persistence/base/draftPayloadStore'
import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  getPayloadKeys,
  readIndex,
  writeIndex,
  writePayload,
} from '@/platform/workflow/persistence/base/storageIO'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'

setActivePinia(createPinia())
void hydrateDraftPayloads()

const store = useWorkflowDraftStoreV2()
const scope = () => store.getScope()
const held = new Map<string, () => void>()

type DraftIndex = ReturnType<typeof createEmptyIndex>

const api = {
  ready: () => draftPayloadStorage() !== 'pending',
  env: () => ({
    secure: window.isSecureContext,
    locks: !!navigator.locks,
    storage: draftPayloadStorage(),
    scope: scope(),
    indexKey: draftIndexKey(scope()),
  }),
  save: (path: string, data: string) =>
    store.saveDraft(path, data, { name: path, isTemporary: true }),
  saveLoop: async (first: number, count: number) => {
    const created: string[] = []
    for (let i = first; i < first + count; i++) {
      const path = `workflows/draft-${String(i).padStart(3, '0')}.json`
      if (
        store.saveDraft(path, `{"n":${i}}`, {
          name: path,
          isTemporary: true,
        })
      )
        created.push(path)
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return created
  },
  rename: (oldPath: string, newPath: string) =>
    store.moveDraft(oldPath, newPath, newPath),
  remove: (path: string) => store.removeDraft(path),
  read: (path: string) => store.getDraft(path, { fresh: true })?.data ?? null,
  indexPaths: () =>
    Object.values(readIndex(scope())?.entries ?? {}).map((e) => e.path),
  payloadKeys: () => getPayloadKeys(scope()),
  snapshot: () => localStorage.getItem(draftIndexKey(scope())),
  /** Replay a publication built from an older snapshot, as a racing tab. */
  publishStale: (
    snapshotJson: string | null,
    addPath: string | null,
    data: string,
  ) => {
    const base = snapshotJson
      ? (JSON.parse(snapshotJson) as DraftIndex)
      : createEmptyIndex()
    if (!addPath) return writeIndex(scope(), base)
    const updatedAt = Date.now()
    if (!writePayload(scope(), hashPath(addPath), { data, updatedAt }))
      return false
    return writeIndex(
      scope(),
      upsertEntry(base, addPath, {
        name: addPath,
        isTemporary: true,
        updatedAt,
      }).index,
    )
  },
  /** Block the scope's repair lock until releaseLock(key). */
  blockLock: (key: string) => {
    // DOM types declare `locks` as always present; Chromium omits it on
    // insecure origins.
    if (!('locks' in navigator)) return false
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    held.set(key, release)
    void navigator.locks.request(`comfy:draft-index:${scope()}`, () => gate)
    return true
  },
  releaseLock: (key: string) => {
    const release = held.get(key)
    if (!release) return false
    held.delete(key)
    release()
    return true
  },
  /** Yield long enough for queued microtasks, locks, and IDB flushes. */
  settle: async (ms = 150) => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  },
  close: () => window.close(),
  setAuthSubject: (subject: string | undefined) =>
    store.setAuthSubject(subject),
}

Object.defineProperty(window, 'crosstab', { value: api })
