import { fetchHistory } from '@comfyorg/api-client/jobs/fetchJobs'
import { clearJobsAuthBackoff } from '@comfyorg/api-client/jobs/jobsAuthBackoff'
import type { RawJobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const PAGE = 64
const clock = 1_700_000_000_000

// Cloud-shaped entry: no priority, nulls dropped (exclude_none).
const cloudJob = (n: number): RawJobListItem => ({
  id: `job-${n}`,
  status: 'completed',
  create_time: clock + n,
  execution_start_time: clock + n + 1,
  execution_end_time: clock + n + 2,
  outputs_count: 1,
  previewable_outputs_count: 1,
  can_cancel: false,
  can_delete: true,
  preview_output: {
    filename: `f-${n}.png`,
    type: 'output',
    nodeId: '9',
    mediaType: 'images',
  },
})

// Server page: newest create_time first (cloud default sort_by=create_time desc).
function pageResponse(createdIds: number[], total: number) {
  const jobs = [...createdIds]
    .sort((a, b) => b - a)
    .slice(0, PAGE)
    .map(cloudJob)
  return {
    ok: true,
    status: 200,
    json: () =>
      Promise.resolve({
        jobs,
        pagination: { offset: 0, limit: PAGE, total, has_more: total > PAGE },
      }),
  } as unknown as Response
}

async function snapshot(createdIds: number[], total: number) {
  clearJobsAuthBackoff()
  const jobs = await fetchHistory(
    async () => pageResponse(createdIds, total),
    PAGE,
    0,
  )
  vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
  vi.mocked(api.getHistory).mockResolvedValue(jobs)
  await useQueueStore().update()
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('audit24637: synthetic history priority rebuild frequency', () => {
  let constructions: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    constructions = vi.spyOn(TaskItemImpl.prototype, 'calculateFlatOutputs')
  })

  it('FIFO completion of the newest job rebuilds only the new row', async () => {
    const ids = range(1, 100)
    await snapshot(ids, 100)
    const before = [...useQueueStore().historyTasks]
    constructions.mockClear()

    await snapshot([...ids, 101], 101)

    const after = useQueueStore().historyTasks
    expect(constructions.mock.calls.length).toBe(1)
    expect(after.slice(1).every((task, i) => task === before[i])).toBe(true)
  })

  it('out-of-order completion rebuilds only the rows created after it', async () => {
    // jobs 101..103 completed earlier; job 100 (older) completes last
    const ids = [...range(1, 99), 101, 102, 103]
    await snapshot(ids, ids.length)
    constructions.mockClear()

    await snapshot([...ids, 100], ids.length + 1)

    // new row (job-100) + the 3 newer rows above it whose priority moved
    expect(constructions.mock.calls.length).toBe(4)
  })

  it('deleting a history row rebuilds only the rows above it plus the row entering the page', async () => {
    const ids = range(1, 100)
    await snapshot(ids, 100)
    constructions.mockClear()

    // delete job-90 (index 10 on the page)
    await snapshot(
      ids.filter((id) => id !== 90),
      99,
    )

    // 10 rows above the deletion shift, plus job-36 entering the page bottom
    expect(constructions.mock.calls.length).toBe(11)
  })

  it('total moving without the page changing rebuilds the whole page', async () => {
    const ids = range(1, 100)
    await snapshot(ids, 100)
    constructions.mockClear()

    // a job older than every row on the page reaches history
    await snapshot([0, ...ids], 101)

    expect(constructions.mock.calls.length).toBe(PAGE)
  })
})
