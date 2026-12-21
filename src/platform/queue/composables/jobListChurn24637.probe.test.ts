import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { render } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useJobList } from '@/platform/queue/composables/useJobList'
import type {
  JobState,
  BuildJobDisplayCtx,
} from '@/platform/queue/presentation/queueDisplay'
import { buildJobDisplay } from '@/platform/queue/presentation/queueDisplay'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

const clock = 1_700_000_000_000

const historyJob = (index: number): JobListItem => ({
  id: `job-${index}`,
  status: 'completed',
  create_time: clock - index,
  update_time: clock - index,
  last_state_update: clock - index,
  outputs_count: 1,
  previewable_outputs_count: 1,
  priority: 100 - index,
})

const payload = () => Array.from({ length: 8 }, (_, index) => historyJob(index))

vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/queue/presentation/queueDisplay'), { spy: true })
vi.mock(import('@/i18n'), () => ({
  st: vi.fn((key: string) => key),
  resolveNodeDefText: vi.fn((field: string) => field),
}))

const placeholderJobDisplay = (
  task: Parameters<typeof buildJobDisplay>[0],
  state: JobState,
  options: BuildJobDisplayCtx,
) => ({
  primary: `Job ${task.jobId}`,
  secondary: `${state} meta`,
  iconName: `${state}-icon`,
  iconImageUrl: undefined,
  showClear: state === 'failed',
  options,
})

const mountUseJobList = () => {
  let composable: ReturnType<typeof useJobList>
  render(
    {
      template: '<div />',
      setup() {
        composable = useJobList()
        return {}
      },
    },
    { global: { plugins: [createI18n({ legacy: false, locale: 'en' })] } },
  )
  return composable!
}

const flush = async () => {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('jobListChurn24637 probe', () => {
  it('reuses task objects but rebuilds the sorted job list', async () => {
    vi.mocked(buildJobDisplay).mockImplementation(placeholderJobDisplay)
    const store = useQueueStore()
    const jobList = mountUseJobList()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => payload())

    await store.update()
    await flush()
    const first = jobList.allTasksSorted.value

    await store.update()
    await flush()
    const second = jobList.allTasksSorted.value

    expect(second).not.toBe(first)
    expect(second[0]).toBe(first[0])
  })
})
