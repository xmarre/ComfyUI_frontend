import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as distribution from '@/platform/distribution/types'
import { useReconnectQueueRefresh } from '@/platform/queue/runtime/useReconnectQueueRefresh'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/distribution/types'), { spy: true })

async function sixOrdinaryUpdates() {
  const queue = useQueueStore()
  await queue.update()
  await queue.update()
  await queue.update()
  await queue.update()
  await queue.update()
  await queue.update()
}

describe('unreadableSnapshot24637 probe', () => {
  beforeEach(() => {
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockResolvedValue([])
    vi.mocked(api.getJobDetail).mockResolvedValue(undefined)
    useExecutionStore().bindExecutionEvents()
  })

  afterEach(() => {
    useExecutionStore().unbindExecutionEvents()
  })

  async function refreshThenPollSixTimes(isCloud: boolean) {
    const cloud = vi
      .spyOn(distribution, 'isCloud', 'get')
      .mockReturnValue(isCloud)
    const executionStore = useExecutionStore()
    executionStore.activeJobId = 'missing'
    executionStore.queuedJobs['missing'] = { nodes: {} }

    const refresh = useReconnectQueueRefresh()
    const first = refresh()
    await vi.runAllTimersAsync()
    await first
    const detailCallsAfterRefresh = vi.mocked(api.getJobDetail).mock.calls
      .length

    await sixOrdinaryUpdates()
    await vi.runAllTimersAsync()

    const result = {
      detailCallsAfterRefresh,
      detailCalls: vi.mocked(api.getJobDetail).mock.calls.length,
      queueCalls: vi.mocked(api.getQueue).mock.calls.length,
      activeJobId: useExecutionStore().activeJobId,
    }
    cloud.mockRestore()
    return result
  }

  it('behaves the same on cloud and desktop', async () => {
    const cloud = await refreshThenPollSixTimes(true)
    vi.clearAllMocks()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockResolvedValue([])
    vi.mocked(api.getJobDetail).mockResolvedValue(undefined)
    const desktop = await refreshThenPollSixTimes(false)

    expect(cloud).toEqual(desktop)
    expect(cloud.detailCalls).toBe(2)
    expect(cloud.activeJobId).toBe('missing')
  })
})
