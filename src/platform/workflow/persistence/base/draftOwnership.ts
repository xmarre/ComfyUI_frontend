import { safeLocalStorage } from '@/base/storage/safeStorage'

import type { DraftEntryMeta } from './draftTypes'
import { StorageKeys } from './storageKeys'

/** One small independent registration per allocation. Index snapshots cannot
 * roll back ownership. Ordinary edits leave the registration unchanged. */
interface Registration {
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
  const raw = JSON.stringify({ generation, path, name, updatedAt })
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
