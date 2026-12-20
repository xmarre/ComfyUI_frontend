import { safeLocalStorage } from '@/base/storage/safeStorage'

import type { DraftEntryMeta } from './draftTypes'
import { StorageKeys } from './storageKeys'

/** One small independent registration per allocation. Index snapshots cannot
 * roll back ownership. Ordinary edits leave the registration unchanged. */
interface Registration {
  isTemporary: boolean
  generation: string
  path: string
  name: string
  updatedAt: number
}

function keyFor(scope: string, slot: string) {
  return (
    StorageKeys.prefixes.draftOwner + scope + ':' + encodeURIComponent(slot)
  )
}

/** undefined indicates failed or malformed storage, null a definite miss. */
export function readRegistration(
  scope: string,
  slot: string,
): Registration | null | undefined {
  const result = safeLocalStorage.read(keyFor(scope, slot))
  if (!result.ok) return undefined
  if (result.value === null) return null
  try {
    const value: unknown = JSON.parse(result.value)
    if (
      typeof value === 'object' &&
      value !== null &&
      'isTemporary' in value &&
      typeof value.isTemporary === 'boolean' &&
      'generation' in value &&
      typeof value.generation === 'string' &&
      'path' in value &&
      typeof value.path === 'string' &&
      'name' in value &&
      typeof value.name === 'string' &&
      'updatedAt' in value &&
      typeof value.updatedAt === 'number'
    )
      return {
        generation: value.generation,
        isTemporary: value.isTemporary,
        path: value.path,
        name: value.name,
        updatedAt: value.updatedAt,
      }
  } catch {
    return undefined
  }
  return undefined
}

export function forgetRegistration(
  scope: string,
  slot: string,
  generation: string,
): boolean {
  const current = readRegistration(scope, slot)
  if (current === undefined) return false
  return (
    current?.generation !== generation ||
    safeLocalStorage.remove(keyFor(scope, slot)).ok
  )
}

/** Publish ownership before the index. Roll back only our own registration. */
export function publishRegistration(
  scope: string,
  slot: string,
  entry: DraftEntryMeta,
  publish: () => boolean,
): boolean {
  const { generation, path, name, updatedAt } = entry
  if (!generation) return publish()
  const key = keyFor(scope, slot)
  const before = safeLocalStorage.read(key)
  if (!before.ok) return false
  const raw = JSON.stringify({
    generation,
    path,
    name,
    updatedAt,
    isTemporary: entry.isTemporary,
  })
  if (safeLocalStorage.write(key, raw).result !== 'ok') return false
  let committed = false
  try {
    committed = publish()
    return committed
  } finally {
    if (!committed && safeLocalStorage.getItem(key) === raw) {
      if (before.value === null) safeLocalStorage.removeItem(key)
      else safeLocalStorage.write(key, before.value)
    }
  }
}

/** Only cold initialization and explicit deletion of a missing path enumerate
 * registrations. A path hash cannot identify a draft after it moves. */
export function* registeredSlots(scope: string) {
  const prefix = StorageKeys.prefixes.draftOwner + scope + ':'
  for (const key of safeLocalStorage.keys()) {
    if (!key.startsWith(prefix)) continue
    const slot = key.slice(prefix.length)
    if (slot.includes(':')) continue
    try {
      yield decodeURIComponent(slot)
    } catch {
      continue
    }
  }
}
