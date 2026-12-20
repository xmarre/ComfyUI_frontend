// oxlint-disable comfy/use-global-pinia -- evidence probe: op counting only
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, it, vi } from 'vitest'

import { resetStorageAvailable } from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  resetStorageAvailable()
})

it('counts storage operations per draft operation', () => {
  setActivePinia(createPinia())
  const store = useWorkflowDraftStoreV2()
  const META = { name: 'p', isTemporary: false }
  Array.from({ length: 20 }, (_, i) =>
    store.saveDraft(`workflows/bg-${i}.json`, '{"x":1}', META),
  )
  const counts = { get: 0, set: 0, remove: 0, parse: 0, keys: 0 }
  const real = {
    getItem: localStorage.getItem.bind(localStorage),
    setItem: localStorage.setItem.bind(localStorage),
    removeItem: localStorage.removeItem.bind(localStorage),
    key: localStorage.key.bind(localStorage),
  }
  vi.spyOn(localStorage, 'getItem').mockImplementation(
    (k: string) => (counts.get++, real.getItem(k)),
  )
  vi.spyOn(localStorage, 'setItem').mockImplementation(
    (k: string, v: string) => (counts.set++, real.setItem(k, v)),
  )
  vi.spyOn(localStorage, 'removeItem').mockImplementation(
    (k: string) => (counts.remove++, real.removeItem(k)),
  )
  vi.spyOn(localStorage, 'key').mockImplementation(
    (i: number) => (counts.keys++, real.key(i)),
  )
  const parse = JSON.parse
  vi.spyOn(JSON, 'parse').mockImplementation(
    ((t: string) => (counts.parse++, parse(t))) as typeof JSON.parse,
  )
  const take = () => {
    const snapshot = { ...counts }
    counts.get = counts.set = counts.remove = counts.parse = counts.keys = 0
    return snapshot
  }
  take()
  store.saveDraft('workflows/p.json', '{"a":1}', META)
  const first = take()
  store.saveDraft('workflows/p.json', '{"a":2}', META)
  const autosave = take()
  store.moveDraft('workflows/p.json', 'workflows/q.json', 'q')
  const rename = take()
  store.removeDraft('workflows/q.json')
  const remove = take()
  console.log('OPS', JSON.stringify({ first, autosave, rename, remove }))
})
