import { writeFile } from 'node:fs/promises'

import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { describe, expect, it, vi } from 'vitest'

import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

const clock = 1_700_000_000_000
const historySize = 64

function historyJob(index: number): JobListItem {
  return {
    id: `job-${index}`,
    status: 'completed',
    create_time: clock - index,
    update_time: clock - index,
    last_state_update: clock - index,
    outputs_count: 1,
    previewable_outputs_count: 1,
    priority: historySize - index,
    preview_output: {
      filename: `frame-${index}.png`,
      type: 'output',
      nodeId: '3',
      mediaType: 'images',
    },
  }
}

const payload = () =>
  Array.from({ length: historySize }, (_, index) => historyJob(index))

const payloadWithPriorityOffset = (offset: number) =>
  Array.from({ length: historySize }, (_, index) => ({
    ...historyJob(index),
    priority: historySize - index + offset,
  }))

describe('reconcileWork24637 probe', () => {
  it('builds no task objects on equivalent snapshots of a full history page', async () => {
    vi.useRealTimers()
    const constructions = vi.spyOn(
      TaskItemImpl.prototype,
      'calculateFlatOutputs',
    )
    const flattens = vi.spyOn(TaskItemImpl.prototype, 'flatten')
    const store = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => payload())

    await store.update()
    void store.flatTasks.length
    expect(constructions.mock.calls.length).toBe(historySize)
    constructions.mockClear()
    flattens.mockClear()

    const started = performance.now()
    const poll = async () => {
      await store.update()
      void store.flatTasks.length
    }
    await poll()
    await poll()
    await poll()
    await poll()
    await poll()
    await poll()
    const elapsedMs = performance.now() - started

    await writeFile(
      'temp/review24637-perf.json',
      JSON.stringify({
        revision: process.env.REVIEW_REVISION ?? 'head',
        polls: 6,
        historySize,
        constructions: constructions.mock.calls.length,
        flattens: flattens.mock.calls.length,
        elapsedMs,
      }),
    )
    expect(constructions.mock.calls.length).toBe(0)
    expect(flattens.mock.calls.length).toBe(0)
  })

  it('rebuilds the whole history page when the pagination total moves', async () => {
    const constructions = vi.spyOn(
      TaskItemImpl.prototype,
      'calculateFlatOutputs',
    )
    const store = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockResolvedValue(payloadWithPriorityOffset(0))

    await store.update()
    constructions.mockClear()

    vi.mocked(api.getHistory).mockResolvedValue(payloadWithPriorityOffset(1))
    await store.update()

    await writeFile(
      'temp/review24637-priority.json',
      JSON.stringify({
        revision: process.env.REVIEW_REVISION ?? 'head',
        rebuiltTasks: constructions.mock.calls.length,
        historySize,
      }),
    )
    expect(constructions.mock.calls.length).toBe(historySize)
  })
  it('leaves the held list as a fresh array on every equivalent snapshot', async () => {
    const store = useQueueStore()
    vi.mocked(api.getQueue).mockResolvedValue({ Running: [], Pending: [] })
    vi.mocked(api.getHistory).mockImplementation(async () => payload())

    await store.update()
    const held = store.heldTasks
    const running = store.runningTasks

    await store.update()

    expect(store.runningTasks).toBe(running)
    expect(store.heldTasks).not.toBe(held)
  })
})
