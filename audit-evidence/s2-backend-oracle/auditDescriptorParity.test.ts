import type { TaskOutput } from '@comfyorg/api-client/executionTypes'
import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import { reportError } from '@comfyorg/telemetry/reportError'
import { appendFileSync } from 'node:fs'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { mapTaskOutputToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import { mapResolvedHistoryAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { api } from '@/scripts/api'

import cases from './auditBackendCases.json'
import { createHistoryOutputRequests } from './historyOutputRequests'

vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry/reportError'))

type Case = (typeof cases)[number]

// Mirrors useJobOutputHistory.createHistoryEntry / createOutputSource on local.
async function resolve(testCase: Case, payload: unknown) {
  vi.mocked(reportError).mockClear()
  const job = {
    id: 'job',
    status: 'completed',
    create_time: 1700000000000,
    priority: 0,
    output_revision: 'rev',
    ...testCase.row,
  } as JobListItem
  const task = new TaskItemImpl(job)
  if (!task.previewOutput) return { listed: false as const }
  const preview = [...task.previewableOutputs]
  const outputCount =
    task.previewableOutputsCount ?? task.outputsCount ?? preview.length
  const needsDetail =
    outputCount > preview.length || job.preview_output?.truncated === true
  const asset = mapTaskOutputToAssetItem(task, task.previewOutput)
  const metadata: OutputAssetMetadata = {
    ...asset.user_metadata,
    outputCount,
    allOutputs: preview,
  } as OutputAssetMetadata
  vi.mocked(api.getJobOutputDescriptors).mockResolvedValue(
    payload as TaskOutput,
  )
  const source = createHistoryOutputRequests()(
    job.id,
    preview,
    true,
    'rev',
    job.previewable_outputs_count ?? undefined,
  )
  const outputs = await source.load()
  return {
    listed: true as const,
    needsDetail,
    accepted: outputs !== undefined,
    errors: vi.mocked(reportError).mock.calls.length,
    names: outputs
      ? mapResolvedHistoryAssetItems(asset, metadata, outputs).map(
          (item) => `${item.name}|${item.preview_url ?? ''}`,
        )
      : undefined,
  }
}

describe('audit: descriptor and full-detail parity over real backend shapes', () => {
  beforeEach(() => vi.clearAllMocks())
  it.each(cases.map((testCase) => [testCase.name, testCase] as const))(
    '%s',
    async (_name, testCase) => {
      if (testCase.name === 'audio format non-string') {
        await expect(resolve(testCase, testCase.detail)).rejects.toThrow(
          TypeError,
        )
        return
      }
      const viaDescriptors = await resolve(testCase, testCase.descriptors)
      const viaDetail = await resolve(testCase, testCase.detail)
      appendFileSync(
        process.env.AUDIT_OUT ?? '/dev/null',
        JSON.stringify({ name: testCase.name, viaDescriptors, viaDetail }) +
          '\n',
      )
      expect(viaDescriptors).toEqual(viaDetail)
      if (viaDescriptors.listed) expect(viaDescriptors.accepted).toBe(true)
    },
  )
})
