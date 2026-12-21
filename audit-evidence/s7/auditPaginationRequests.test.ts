import { appendFileSync } from 'node:fs'

import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { expect, it, vi } from 'vitest'
import { toValue } from 'vue'

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/composables/useFeatureFlags'))

function job(index: number): JobListItem {
  return {
    id: `job-${index}`,
    status: 'completed',
    create_time: 1_700_000_000_000 - index * 1000,
    priority: 0,
    outputs_count: 1,
    previewable_outputs_count: 1,
    preview_output: {
      filename: `${index}.png`,
      mediaType: 'images',
      nodeId: '1',
      subfolder: '',
      type: 'output',
    },
  }
}

it('audit: request sizes for head refresh and consecutive loadMore', async () => {
  vi.mocked(fetch).mockImplementation(async () => new Response('[]'))
  let all = Array.from({ length: 3000 }, (_, index) => job(index + 1))
  const calls: string[] = []
  vi.mocked(api.getHistory).mockImplementation(async (limit, options) => {
    const offset = options?.offset ?? 0
    calls.push(`limit=${limit} offset=${offset}`)
    return structuredClone(all.slice(offset, offset + (limit ?? 200)))
  })
  const store = useAssetsStore()
  const list = store.outputAssets
  await vi.waitFor(() => expect(toValue(list.items)).toHaveLength(200))
  const step = async (name: string, action: () => Promise<unknown>) => {
    calls.push(`-- ${name}`)
    await action()
  }
  await step('loadMore 1', () => list.loadMore())
  await step('loadMore 2', () => list.loadMore())
  await step('loadMore 3', () => list.loadMore())
  all = [job(0), ...all]
  await step('head refresh (new job)', () => list.loadNew())
  await step('loadMore 4', () => list.loadMore())
  await step('loadMore 5', () => list.loadMore())
  all = all.filter((item) => item.id !== 'job-300')
  await step('head refresh (deleted row inside window)', () => list.loadNew())
  await step('loadMore 6', () => list.loadMore())
  appendFileSync(process.env.AUDIT_OUT ?? '/dev/null', calls.join('\n') + '\n')
  const names = toValue(list.items).map((asset) => asset.name)
  expect(new Set(names).size).toBe(names.length)
  expect(names).not.toContain('300.png')
})
