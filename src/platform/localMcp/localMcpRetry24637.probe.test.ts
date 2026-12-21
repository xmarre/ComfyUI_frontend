import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/queue/services/jobOutputCache'), { spy: true })

const NOW = 1_000_000

const historyJob = (): JobListItem => ({
  id: 'job-1',
  status: 'completed',
  create_time: NOW + 10,
  update_time: NOW + 10,
  last_state_update: NOW + 10,
  outputs_count: 0,
  previewable_outputs_count: 0,
  priority: 1,
})

const clone = (job: JobListItem): JobListItem => ({ ...job })

const flush = async () => {
  for (let i = 0; i < 4; i++) await Promise.resolve()
}

describe('localMcpRetry24637 probe', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getJobDetail).mockReset()
    vi.mocked(getJobDetail).mockResolvedValue(undefined)
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => [
      clone(historyJob()),
    ])
  })

  it('reads job detail once while later queue snapshots stay equivalent', async () => {
    const store = useLocalMcpStore()
    store.startWatching()

    const queueStore = useQueueStore()
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()

    expect(queueStore.historyTasks).toHaveLength(1)
    expect(getJobDetail).toHaveBeenCalledTimes(1)
  })

  it('reaches MAX_DETAIL_ATTEMPTS only while history keeps changing', async () => {
    const store = useLocalMcpStore()
    store.startWatching()

    const queueStore = useQueueStore()
    await queueStore.update()
    await flush()

    vi.mocked(api.getHistory).mockImplementation(async () => [
      clone(historyJob()),
      { ...historyJob(), id: 'job-2' },
    ])
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()

    expect(getJobDetail).toHaveBeenCalledTimes(3)
  })
})
