import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import {
  associateHistoryOutputs,
  createHistoryOutputRequests
} from '@/platform/assets/composables/historyOutputRequests'
import { api } from '@/scripts/api'

import { expandAssetsForDownload } from './assetExportPlan'

vi.mock(import('@/scripts/api'))

it('fails grouped download expansion when the selected output revision is retired', async () => {
  vi.mocked(api.getJobOutputDescriptors).mockImplementation(
    async (_id, signal) =>
      new Promise((resolve) => {
        signal?.addEventListener('abort', () => resolve(undefined), {
          once: true
        })
      })
  )
  const metadata = {
    jobId: 'target',
    subfolder: '',
    outputCount: 2,
    allOutputs: [fromPartial({ filename: 'preview.png' })]
  }
  const asset = fromPartial<AssetItem>({
    id: 'target',
    name: 'preview.png',
    tags: ['output'],
    user_metadata: metadata
  })
  const source = createHistoryOutputRequests()('target', [], true, 'first')
  associateHistoryOutputs(metadata, source)

  const expansion = expandAssetsForDownload([asset])
  expect(api.getJobOutputDescriptors).toHaveBeenCalledTimes(1)
  source.dispose()

  await expect(expansion).resolves.toBeUndefined()
})
