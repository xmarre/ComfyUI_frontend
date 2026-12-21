// Review evidence copy. Run from a worktree at gh/24731 by copying to
// src/platform/assets/composables/ and invoking pnpm test:unit on that path.
// The oracle below transcribes count_previewable_outputs, is_previewable and
// project_job_outputs from ComfyUI PR 18136 head 4fe1df9c4640c7641a9de9310be6a3025e367ae6.
import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import { parseTaskOutput } from '@comfyorg/api-client/results/resultItemParsing'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isPlainObject } from 'es-toolkit'
import { describe, expect, it, vi } from 'vitest'

import { createHistoryOutputRequests } from '@/platform/assets/composables/historyOutputRequests'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

const PREVIEWABLE_MEDIA_TYPES = ['images', 'video', 'audio', '3d', 'text']
const THREE_D_EXTENSIONS = ['.obj', '.fbx', '.gltf', '.glb', '.usdz']
const TEXT_EXTENSIONS = ['.txt', '.md', '.json']

type OutputMap = Record<string, Record<string, unknown>>

function descriptorItem(item: unknown, mediaType: string) {
  if (!isPlainObject(item)) return undefined
  const hasFilename = typeof item.filename === 'string'
  const hasTextContent =
    mediaType === 'text' && typeof item.content === 'string'
  return hasFilename || hasTextContent ? item : undefined
}

function isPreviewable(mediaType: string, item: Record<string, unknown>) {
  if (PREVIEWABLE_MEDIA_TYPES.includes(mediaType)) return true
  const format = item.format
  if (typeof format === 'string' && /^(video|audio)\//.test(format)) return true
  const filename =
    typeof item.filename === 'string' ? item.filename.toLowerCase() : ''
  return [...THREE_D_EXTENSIONS, ...TEXT_EXTENSIONS].some((ext) =>
    filename.endsWith(ext)
  )
}

function serverPreviewableCount(outputs: OutputMap) {
  let count = 0
  for (const node of Object.values(outputs)) {
    if (!isPlainObject(node)) continue
    for (const [mediaType, items] of Object.entries(node)) {
      if (mediaType === 'animated' || !Array.isArray(items)) continue
      for (const item of items) {
        const descriptor = descriptorItem(item, mediaType)
        if (descriptor && isPreviewable(mediaType, descriptor)) count++
      }
    }
  }
  return count
}

function serverProjectOutputs(outputs: OutputMap): TaskOutput {
  const projected: Record<string, Record<string, unknown>> = {}
  for (const [nodeId, nodeOutputs] of Object.entries(outputs)) {
    if (!isPlainObject(nodeOutputs)) continue
    const node: Record<string, unknown> = {}
    for (const [mediaType, items] of Object.entries(nodeOutputs)) {
      if (mediaType === 'text' && typeof items === 'string') {
        node[mediaType] = items
        continue
      }
      if (mediaType === 'animated') {
        if (Array.isArray(items)) node[mediaType] = items
        continue
      }
      if (!Array.isArray(items)) continue
      const selected: unknown[] = []
      for (const item of items) {
        if (mediaType === 'text' && typeof item === 'string') {
          selected.push(item)
          continue
        }
        const descriptor = descriptorItem(item, mediaType)
        if (descriptor) selected.push(descriptor)
      }
      if (selected.length) node[mediaType] = selected
    }
    const keys = Object.keys(node)
    if (keys.length && (keys.length > 1 || !('animated' in node))) {
      projected[nodeId] = node
    }
  }
  return projected as TaskOutput
}

const file = (filename: string, extra: Record<string, unknown> = {}) => ({
  filename,
  subfolder: '',
  type: 'output',
  ...extra
})

const cases: Record<string, OutputMap> = {
  'two saved images': { '9': { images: [file('a.png'), file('b.png')] } },
  'image plus inline text list': {
    '9': { images: [file('a.png')], text: ['done'] }
  },
  'image plus bare text string': {
    '9': { images: [file('a.png')], text: 'a large diagnostic report' }
  },
  'animated gif pair': { '9': { images: [file('a.gif')], animated: [true] } },
  'custom media typed by format': {
    '9': { ui: [file('clip.mp4', { format: 'video/mp4' })] }
  },
  'custom media typed by 3d extension': {
    '9': { ui: [file('model.obj')] }
  },
  'custom media typed by text extension': {
    '9': { ui: [file('notes.md')] }
  },
  'saved file with no renderer': {
    '9': { images: [file('a.png')], ui: [file('sample.latent')] }
  },
  'bare 3d filename item': { '9': { '3d': ['model.glb'] } },
  'item without a filename': {
    '9': { images: [file('a.png'), { subfolder: '', type: 'output' }] }
  },
  'text content without a filename': {
    '9': { text: [{ content: 'plain text result' }] }
  },
  'non previewable payload only': {
    '9': { ui: [{ report: 'five megabyte report' }] }
  }
}

describe('review probe: descriptor publication contract with ComfyUI#18136', () => {
  it('rejects when the expected previewable count exceeds the projection', async () => {
    const payload = serverProjectOutputs(cases['two saved images'])
    const parsed = parseTaskOutput(payload)
    vi.mocked(api.getJobOutputDescriptors).mockResolvedValue(payload)

    const source = createHistoryOutputRequests()(
      'job-1',
      [...filterPreviewableResults(parsed)],
      true,
      undefined,
      serverPreviewableCount(cases['two saved images']) + 1
    )

    expect(await source.load()).toBeUndefined()
    expect(reportError).toHaveBeenCalledTimes(1)
  })

  it('rejects a payload that omits the listed preview', async () => {
    const payload = serverProjectOutputs(cases['two saved images'])
    const other = parseTaskOutput(
      serverProjectOutputs({ '9': { images: [file('different.png')] } })
    )
    vi.mocked(api.getJobOutputDescriptors).mockResolvedValue(payload)

    const source = createHistoryOutputRequests()(
      'job-1',
      [...filterPreviewableResults(other)],
      true,
      undefined,
      undefined
    )

    expect(await source.load()).toBeUndefined()
  })

  it.each(Object.entries(cases))(
    'publishes descriptors for %s',
    async (_name, storedOutputs) => {
      const payload = serverProjectOutputs(storedOutputs)
      const expectedCount = serverPreviewableCount(storedOutputs)
      const parsed = parseTaskOutput(payload)
      const preview = [...filterPreviewableResults(parsed)]
      vi.mocked(api.getJobOutputDescriptors).mockResolvedValue(payload)

      const createSource = createHistoryOutputRequests()
      const source = createSource(
        'job-1',
        preview,
        true,
        undefined,
        expectedCount
      )

      const resolved = await source.load()

      expect(
        resolved,
        `expected ${expectedCount} previewable descriptors`
      ).toBeDefined()
      expect(reportError).not.toHaveBeenCalled()
    }
  )
})
