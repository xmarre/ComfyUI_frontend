import { describe, expect, it, vi } from 'vitest'

import { fetchHistory } from './fetchJobs'
import { clearJobsAuthBackoff } from './jobsAuthBackoff'
import type { RawJobListItem } from './jobTypes'

type JobsFetchApi = Parameters<typeof fetchHistory>[0]

const clock = 1_700_000_000_000

const cloudJob = (): RawJobListItem => ({
  id: '0f6f1a2e-0000-4000-8000-000000000001',
  status: 'completed',
  create_time: clock,
  execution_start_time: clock + 1,
  execution_end_time: clock + 2,
  outputs_count: 1,
  previewable_outputs_count: 1,
  can_cancel: false,
  can_delete: true,
})

const responseWithTotal = (total: number) => ({
  ok: true,
  status: 200,
  json: () =>
    Promise.resolve({
      jobs: [cloudJob()],
      pagination: { offset: 0, limit: 64, total, has_more: false },
    }),
})

describe('historyPriority24637 probe', () => {
  it('moves a stored history job whose server payload did not change', async () => {
    clearJobsAuthBackoff()
    const fetchApi = vi
      .fn()
      .mockResolvedValueOnce(
        responseWithTotal(5) as unknown,
      )
      .mockResolvedValueOnce(
        responseWithTotal(6) as unknown,
      )

    const first = await fetchHistory(fetchApi, 64, 0)
    const second = await fetchHistory(fetchApi, 64, 0)

    expect(first[0]).not.toHaveProperty('update_time')
    expect(second[0]).not.toHaveProperty('update_time')
    expect(first[0].priority).toBe(5)
    expect(second[0].priority).toBe(6)
  })
})
