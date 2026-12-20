// oxlint-disable comfy/use-global-pinia -- evidence probe: op counting only
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'

import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import { resetStorageAvailable } from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const P = 'workflows/perf.json'
const META = { name: 'perf', isTemporary: false }

function tab() {
  setActivePinia(createPinia())
  return useWorkflowDraftStoreV2()
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})

it('counts storage operations and parses for the first save and autosaves', () => {
  const store = tab()
  const real = {
    getItem: localStorage.getItem.bind(localStorage),
    setItem: localStorage.setItem.bind(localStorage),
    removeItem: localStorage.removeItem.bind(localStorage),
  }
  const counts = { get: 0, set: 0, remove: 0, parse: 0 }
  const spyGet = vi
    .spyOn(localStorage, 'getItem')
    .mockImplementation((key: string) => {
      counts.get += 1
      return real.getItem(key)
    })
  const spySet = vi
    .spyOn(localStorage, 'setItem')
    .mockImplementation((key: string, value: string) => {
      counts.set += 1
      real.setItem(key, value)
    })
  vi.spyOn(localStorage, 'removeItem').mockImplementation((key: string) => {
    counts.remove += 1
    real.removeItem(key)
  })
  const realParse = JSON.parse
  vi.spyOn(JSON, 'parse').mockImplementation(((text: string) => {
    if (typeof text === 'string' && text.startsWith('{"data":'))
      counts.parse += 1
    return realParse(text)
  }) as typeof JSON.parse)

  expect(store.saveDraft(P, '{"a":1}', META)).toBe(true)
  const first = { ...counts }
  counts.get = counts.set = counts.remove = counts.parse = 0

  expect(store.saveDraft(P, '{"a":2}', META)).toBe(true)
  expect(store.saveDraft(P, '{"a":3}', META)).toBe(true)
  const perAutosave = {
    get: counts.get / 2,
    set: counts.set / 2,
    remove: counts.remove / 2,
    parse: counts.parse / 2,
  }

  console.log(
    'PERF first-save:',
    JSON.stringify(first),
    'per-autosave:',
    JSON.stringify(perAutosave),
  )
  // Evidence target: identical operation counts to the production head.
  // `writePayload` validates its own write (one payload parse); that is head
  // behavior, not new work. The fix must add no further hot-path operations.
  expect(perAutosave).toEqual({ get: 4, set: 2, remove: 0, parse: 1 })
  spyGet.mockRestore()
  spySet.mockRestore()
  expect(hashPath(P)).toBeTruthy()
})
