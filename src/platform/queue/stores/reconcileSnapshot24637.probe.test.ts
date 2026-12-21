import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { describe, expect, it, vi } from 'vitest'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const clock = 1_700_000_000_000

function historyJob(
  id: string,
  priority: number,
  previewOutput?: {
    filename: string
    type: 'output'
    nodeId: string
    mediaType: string
  },
): JobListItem {
  return {
    id,
    status: 'completed',
    create_time: clock,
    update_time: clock,
    last_state_update: clock,
    outputs_count: 1,
    previewable_outputs_count: 1,
    can_cancel: false,
    can_delete: true,
    priority,
    ...(previewOutput ? { preview_output: previewOutput } : {}),
  }
}

const preview = {
  filename: 'frame.png',
  type: 'output' as const,
  nodeId: '3',
  mediaType: 'images',
}

async function snapshot(history: JobListItem[]) {
  vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
  vi.mocked(api.getHistory).mockResolvedValue(history)
  await useQueueStore().update()
}

describe('reconcileSnapshot24637 probe', () => {
  it('keeps an untouched history task when the payload is byte-equal', async () => {
    const store = useQueueStore()
    await snapshot([historyJob('a', 10), historyJob('b', 9, preview)])
    const original = store.historyTasks[1]

    await snapshot([historyJob('a', 10), historyJob('b', 9, preview)])

    expect(store.historyTasks[1]).toBe(original)
  })

  it('rebuilds every history task when only the synthetic priority moves', async () => {
    const store = useQueueStore()
    await snapshot([historyJob('a', 10, preview), historyJob('b', 9, preview)])
    const originals = [...store.historyTasks]

    await snapshot([historyJob('a', 11, preview), historyJob('b', 10, preview)])

    expect(store.historyTasks.map((task) => task.jobId)).toEqual(['a', 'b'])
    expect(store.historyTasks[0]).not.toBe(originals[0])
    expect(store.historyTasks[1]).not.toBe(originals[1])
    expect(store.historyTasks[0].job.priority).toBe(11)
  })

  it('rebuilds a history task when preview_output moves from null to absent', async () => {
    const store = useQueueStore()
    await snapshot([historyJob('a', 10), historyJob('b', 9, preview)])
    const original = store.historyTasks[0]

    await snapshot([
      { ...historyJob('a', 10), preview_output: null },
      historyJob('b', 9, preview),
    ])

    expect(store.historyTasks[0]).not.toBe(original)
  })

  it('rebuilds an untouched pending task when a sibling changes', async () => {
    const store = useQueueStore()
    const pending = (id: string, canCancel: boolean): JobListItem => ({
      id,
      status: 'pending',
      create_time: clock,
      update_time: clock,
      last_state_update: clock,
      priority: 1,
      can_cancel: canCancel,
      can_delete: true,
    })
    vi.mocked(api.getHistory).mockResolvedValue([])
    vi.mocked(api.getQueue).mockResolvedValue({
      Running: [],
      Pending: [pending('keep', false), pending('move', false)],
    })
    await store.update()
    const kept = store.pendingTasks[0]

    vi.mocked(api.getQueue).mockResolvedValue({
      Running: [],
      Pending: [pending('keep', false), pending('move', true)],
    })
    await store.update()

    expect(store.pendingTasks[0]).toBe(kept)
    expect(store.pendingTasks[1].job.can_cancel).toBe(true)
  })
})
