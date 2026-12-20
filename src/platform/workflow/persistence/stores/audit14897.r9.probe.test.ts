// oxlint-disable comfy/use-global-pinia -- audit probe: two isolated store instances model two browser tabs
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, expect, it, vi } from 'vitest'

import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'
import {
  readPayload,
  resetStorageAvailable,
} from '@/platform/workflow/persistence/base/storageIO'
import { api } from '@/scripts/api'

import { useWorkflowDraftStoreV2 } from './workflowDraftStoreV2'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

function tab() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return useWorkflowDraftStoreV2(pinia)
}

beforeEach(() => {
  api.clientId = 'test-client'
  api.initialClientId = 'test-client'
  localStorage.clear()
  sessionStorage.clear()
  resetStorageAvailable()
})

it('R9 A saves file P (removeDraft) after B created temp draft Q; cold tab C loses Q', () => {
  const P = 'workflows/alpha.json'
  const Q = 'workflows/Unsaved Workflow (2).json'
  const A = tab()
  const B = tab()
  expect(A.saveDraft(P, '{"p":1}', { name: 'alpha', isTemporary: false })).toBe(
    true,
  )
  expect(
    B.saveDraft(Q, '{"q":1}', {
      name: 'Unsaved Workflow (2)',
      isTemporary: true,
    }),
  ).toBe(true)
  expect(A.removeDraft(P)).toBe(true)
  const C = tab()
  const q = C.getDraft(Q)
  console.log(
    'R9 Q visible to cold tab:',
    !!q,
    'Q payload after cold load:',
    !!readPayload('personal', hashPath(Q)),
  )
  expect(q?.data).toBe('{"q":1}')
})
