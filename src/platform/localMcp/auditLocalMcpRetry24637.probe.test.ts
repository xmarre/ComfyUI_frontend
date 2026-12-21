import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'

import { useLocalMcpStore } from '@/platform/localMcp/useLocalMcpStore'
import { getJobDetail } from '@/platform/queue/services/jobOutputCache'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/queue/services/jobOutputCache'), { spy: true })

const NOW = 1_000_000

// Local-shaped entries: server-supplied priority, nulls pruned.
const job = (
  id: string,
  status: JobListItem['status'],
  priority: number,
): JobListItem => ({
  id,
  status,
  priority,
  create_time: NOW + priority,
  outputs_count: status === 'completed' ? 1 : 0,
})

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

const attemptsFor = (id: string) =>
  vi.mocked(getJobDetail).mock.calls.filter(([jobId]) => jobId === id).length

describe('audit24637: local MCP detail retry across a real run lifecycle', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getJobDetail).mockReset()
    vi.mocked(getJobDetail).mockResolvedValue(undefined)
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
  })

  it('counts detail attempts for a job across running -> history -> two post-run refreshes', async () => {
    const store = useLocalMcpStore()
    store.startWatching()
    const queueStore = useQueueStore()

    vi.mocked(api.getQueue).mockResolvedValue({
      Running: [job('job-1', 'in_progress', 1)],
      Pending: [],
    })
    vi.mocked(api.getHistory).mockResolvedValue([])
    await queueStore.update()
    await flush()

    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-1', 'completed', 1),
    ])
    await queueStore.update() // execution_success
    await flush()
    await queueStore.update() // status (queue_remaining: 0)
    await flush()
    await queueStore.update() // any later refresh
    await flush()

    // head: 1, base: 3
    expect({ attempts: attemptsFor('job-1') }).toMatchSnapshot()
  })

  it('a later completed job re-triggers the starved retry (recovery path)', async () => {
    const store = useLocalMcpStore()
    store.startWatching()
    const queueStore = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-1', 'completed', 1),
    ])
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()
    const starved = attemptsFor('job-1')

    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-2', 'completed', 2),
      job('job-1', 'completed', 1),
    ])
    await queueStore.update()
    await flush()

    expect({ starved, afterNextJob: attemptsFor('job-1') }).toMatchSnapshot()
  })

  it('refresh completion stays observable when snapshots are equivalent', async () => {
    const queueStore = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-1', 'completed', 1),
    ])
    let completions = 0
    let taskInvalidations = 0
    watch(
      () => queueStore.isLoading,
      (loading, wasLoading) => {
        if (wasLoading && !loading) completions++
      },
      { flush: 'sync' },
    )
    watch(
      () => queueStore.tasks,
      () => taskInvalidations++,
      { flush: 'sync' },
    )

    await queueStore.update()
    await queueStore.update()
    await queueStore.update()

    expect({ completions, taskInvalidations }).toMatchSnapshot()
  })

  it('QFN probe 2 rerun: per-job attempts behind the total of 3', async () => {
    const store = useLocalMcpStore()
    store.startWatching()
    const queueStore = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-1', 'completed', 10),
    ])
    await queueStore.update()
    await flush()
    vi.mocked(api.getHistory).mockImplementation(async () => [
      job('job-1', 'completed', 10),
      job('job-2', 'completed', 10),
    ])
    await queueStore.update()
    await flush()
    await queueStore.update()
    await flush()

    expect({
      total: vi.mocked(getJobDetail).mock.calls.length,
      job1: attemptsFor('job-1'),
      job2: attemptsFor('job-2'),
    }).toMatchSnapshot()
  })
})
