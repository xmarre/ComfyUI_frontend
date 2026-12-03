import { shallowRef, toRaw } from 'vue'

import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { filterPreviewableResults } from '@comfyorg/api-client/results/resultItem'
import { parseTaskOutput } from '@comfyorg/api-client/results/resultItemParsing'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import { api } from '@/scripts/api'

const MAX_CONCURRENT_REQUESTS = 2

type HistoryOutputs = AugmentedResultItem[] | undefined

function historyFiles(outputs: AugmentedResultItem[]) {
  return filterPreviewableResults(outputs).filter(({ filename }) => filename)
}

export function createHistoryOutputRequests() {
  const background = new Map<AbortController, () => Promise<void>>()
  const interactive = new Map<AbortController, () => Promise<void>>()
  let running = 0

  function drain() {
    while (running < MAX_CONCURRENT_REQUESTS) {
      const queue = interactive.size ? interactive : background
      const next = queue.entries().next().value
      if (!next) return
      const [controller, run] = next
      queue.delete(controller)
      running++
      void run().finally(() => {
        running--
        drain()
      })
    }
  }

  return function createSource(
    jobId: string,
    preview: AugmentedResultItem[],
    expectedFiles: number | undefined,
    needsDetail: boolean
  ) {
    const outputs = shallowRef<HistoryOutputs>(
      needsDetail ? undefined : preview
    )
    let disposed = false
    let observed = false
    let pending:
      | {
          controller: AbortController
          result: ReturnType<typeof Promise.withResolvers<HistoryOutputs>>
          interactive: boolean
        }
      | undefined

    function cancelPending() {
      if (!pending) return
      const { controller, result } = pending
      pending = undefined
      background.delete(controller)
      interactive.delete(controller)
      controller.abort()
      result.resolve(undefined)
    }

    function load(prefetch = false): Promise<HistoryOutputs> {
      if (disposed) return Promise.resolve(undefined)
      if (outputs.value) return Promise.resolve(outputs.value)
      if (pending) {
        const { controller, result } = pending
        const queued = background.get(controller)
        if (!prefetch) {
          pending.interactive = true
          if (queued) {
            background.delete(controller)
            interactive.set(controller, queued)
          }
        }
        return result.promise
      }

      const controller = new AbortController()
      const request = Promise.withResolvers<HistoryOutputs>()
      pending = { controller, result: request, interactive: !prefetch }
      const queue = prefetch ? background : interactive
      queue.set(controller, async () => {
        let result: HistoryOutputs
        try {
          const raw = await api.getJobOutputDescriptors(
            jobId,
            controller.signal
          )
          if (raw && !controller.signal.aborted) {
            const parsed = parseTaskOutput(raw)
            if (parsed.length) {
              result = parsed
              if (
                expectedFiles === undefined ||
                historyFiles(parsed).length >= expectedFiles
              ) {
                outputs.value = parsed
              }
            }
          }
        } catch (error) {
          if (!controller.signal.aborted) {
            console.warn('Failed to resolve job outputs:', error)
          }
        } finally {
          if (pending?.controller === controller) pending = undefined
          request.resolve(result)
        }
      })
      drain()
      return request.promise
    }

    return {
      outputs,
      load,
      observe() {
        if (!observed) {
          observed = true
          void load()
        }
        return outputs.value
      },
      retryIfObserved() {
        if (observed && !outputs.value) void load()
      },
      cancelPrefetch() {
        if (pending && !pending.interactive) cancelPending()
      },
      dispose() {
        disposed = true
        cancelPending()
      }
    }
  }
}

export type HistoryOutputSource = ReturnType<
  ReturnType<typeof createHistoryOutputRequests>
>

const historySources = new WeakMap<OutputAssetMetadata, HistoryOutputSource>()

export function associateHistoryOutputs(
  metadata: OutputAssetMetadata,
  source: HistoryOutputSource
) {
  historySources.set(metadata, source)
}

export function getHistoryOutputSource(metadata: OutputAssetMetadata) {
  return historySources.get(toRaw(metadata))
}
