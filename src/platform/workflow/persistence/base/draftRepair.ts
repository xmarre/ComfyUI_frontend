import { restoreMissingSlots, revertEntriesMetadata } from './draftCacheV2'
import { readRegistration } from './draftOwnership'
import {
  decodeDraftPayload,
  draftLocks,
  draftPayloadStorage,
} from './draftPayloadStore'
import type { DraftEntryMeta, DraftIndexV2 } from './draftTypes'
import {
  isStorageAvailable,
  readIndexSnapshot,
  readPayload,
  readPayloadRaw,
} from './storageIO'

interface Repair {
  batch: Map<string, DraftEntryMeta>
  running: boolean
  retry?: ReturnType<typeof setTimeout>
}

function readGraph(scope: string, key: string) {
  if (draftPayloadStorage() === 'indexedDB')
    return readPayload(scope, key) ?? undefined
  const raw = readPayloadRaw(scope, key)
  return raw ? decodeDraftPayload(raw) : raw === undefined ? undefined : null
}

/** Resolve displacement vs rollback from the live slot, not event order. */
function resolveObservation(
  scope: string,
  key: string,
  observed: DraftEntryMeta,
) {
  const payload = readGraph(scope, key)
  if (!payload) return payload
  if (payload.generation !== observed.generation) return null
  const content = observed.payloadUpdatedAt ?? observed.updatedAt
  if (payload.updatedAt !== content)
    return payload.updatedAt < content ? undefined : null
  if (!observed.generation) return { payload, entry: observed }
  const owner = readRegistration(scope, key)
  if (owner === undefined) return undefined
  if (owner?.generation !== observed.generation) return null
  const entry =
    owner.updatedAt >= observed.updatedAt
      ? { ...observed, ...owner, payloadUpdatedAt: content }
      : observed
  return { payload, entry }
}

function reconcile(
  scope: string,
  current: DraftIndexV2,
  batch: Map<string, DraftEntryMeta>,
) {
  const valid = new Map<string, DraftEntryMeta>()
  const payloads = new Map()
  for (const [key, meta] of batch) {
    const stored = Object.hasOwn(current.entries, key)
      ? current.entries[key]
      : undefined
    if (
      stored &&
      (stored.generation !== meta.generation ||
        stored.updatedAt >= meta.updatedAt)
    )
      continue
    const resolved = resolveObservation(scope, key, meta)
    if (resolved === undefined) return null
    if (!resolved) continue
    valid.set(key, resolved.entry)
    payloads.set(key, resolved.payload)
  }
  const moved = revertEntriesMetadata(current, valid)
  return restoreMissingSlots(moved, valid, (key) => payloads.get(key) ?? null)
}

/** A failed pass gets one delayed retry. Later activity can re-arm the scope. */
export function createDraftRepair(
  currentScope: () => string,
  publish: (scope: string, index: DraftIndexV2) => boolean,
) {
  const scopes = new Map<string, Repair>()
  function drop(scope: string) {
    clearTimeout(scopes.get(scope)?.retry)
    scopes.delete(scope)
  }
  function apply(scope: string, repair: Repair) {
    if (scope !== currentScope() || !isStorageAvailable()) return false
    const current = readIndexSnapshot(scope)
    if (current === null) return false
    const batch = new Map(repair.batch)
    if (current) {
      const next = reconcile(scope, current, batch)
      if (!next || (next !== current && !publish(scope, next))) return false
    }
    for (const [key, entry] of batch)
      if (repair.batch.get(key) === entry) repair.batch.delete(key)
    return true
  }
  function run(scope: string, repair: Repair, retry = true) {
    if (repair.running || scopes.get(scope) !== repair) return
    clearTimeout(repair.retry)
    repair.running = true
    const pass = () => {
      if (scopes.get(scope) !== repair) return
      let complete = false
      try {
        complete = apply(scope, repair)
      } catch (error) {
        console.warn('[Workflow Drafts] Index repair failed', error)
      } finally {
        repair.running = false
        if (!repair.batch.size) drop(scope)
        else if (complete) run(scope, repair)
        else if (retry && currentScope() === scope)
          repair.retry = setTimeout(() => run(scope, repair, false), 250)
      }
    }
    const locks = draftLocks()
    if (locks)
      void locks
        .request('comfy:draft-index:' + scope, pass)
        .catch(() => queueMicrotask(pass))
    else queueMicrotask(pass)
  }
  function queue(scope: string, key: string, entry: DraftEntryMeta) {
    let repair = scopes.get(scope)
    if (!repair) {
      const oldest = scopes.keys().next().value
      if (scopes.size >= 16 && oldest !== undefined) drop(oldest)
      repair = { batch: new Map(), running: false }
      scopes.set(scope, repair)
    }
    const previous = repair.batch.get(key)
    if (
      !previous ||
      previous.generation !== entry.generation ||
      previous.updatedAt <= entry.updatedAt
    )
      repair.batch.set(key, entry)
    run(scope, repair)
  }
  return {
    queue,
    pending: (scope: string) => scopes.get(scope)?.batch,
    rearm(scope: string) {
      const repair = scopes.get(scope)
      if (repair) run(scope, repair)
    },
    dispose() {
      for (const scope of scopes.keys()) drop(scope)
    },
  }
}
