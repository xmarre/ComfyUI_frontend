import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

describe('job output descriptor compatibility', () => {
  it.for([
    { isCloud: false, supportsDescriptors: true, suffix: '/outputs' },
    { isCloud: false, supportsDescriptors: false, suffix: '' },
    { isCloud: true, supportsDescriptors: true, suffix: '' }
  ])(
    'uses the supported route for $isCloud / $supportsDescriptors',
    async ({ isCloud, supportsDescriptors, suffix }) => {
      const client = new ComfyApi({
        isCloud,
        featureFlagOverride: () => undefined,
        onFreeMemory: () => {}
      })
      vi.spyOn(client, 'getServerFeature').mockReturnValue(supportsDescriptors)
      const outputs = {
        '1': { images: [{ filename: 'fixture.png' }], text: ['inline'] }
      }
      const job = {
        id: 'fixture',
        status: 'completed',
        create_time: 1,
        outputs_count: 1,
        previewable_outputs_count: 1
      }
      const fetchApi = vi
        .spyOn(client, 'fetchApi')
        .mockImplementation(async () => Response.json({ ...job, outputs }))
      const { signal } = new AbortController()

      expect(await client.getJobOutputDescriptors(job.id, signal)).toEqual(
        outputs
      )
      expect(fetchApi).toHaveBeenCalledExactlyOnceWith(
        `/jobs/${job.id}${suffix}`,
        { signal }
      )
    }
  )

  it('does not fetch a full record when a job was removed from a compatible server', async () => {
    const client = new ComfyApi({
      isCloud: false,
      featureFlagOverride: () => undefined,
      onFreeMemory: () => {}
    })
    vi.spyOn(client, 'getServerFeature').mockReturnValue(true)
    const fetchApi = vi
      .spyOn(client, 'fetchApi')
      .mockImplementation(async () => new Response(null, { status: 404 }))

    expect(await client.getJobOutputDescriptors('removed')).toBeUndefined()
    expect(fetchApi).toHaveBeenCalledTimes(1)
  })
})
