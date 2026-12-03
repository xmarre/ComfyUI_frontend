import type { JobListItem } from '@comfyorg/api-client/jobs/jobTypes'
import { reportError } from '@comfyorg/telemetry/reportError'
import { createSharedComposable, useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'

import { mapTaskOutputToAssetItem } from '@/platform/assets/adapters/outputAssetMappers'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { api } from '@/scripts/api'
import { TaskItemImpl } from '@comfyorg/api-client/jobs/taskItem'
import type { PagedList } from '@/utils/pagedList'

import {
  associateHistoryOutputs,
  createHistoryOutputRequests
} from './historyOutputRequests'
import type { HistoryOutputSource } from './historyOutputRequests'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { isCloud } from '@/platform/distribution/types'
import type { OutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'

type HistoryEntry = {
  job: JobListItem
  asset: AssetItem
  outputs: HistoryOutputSource
}

const previewFields = [
  'nodeId',
  'filename',
  'subfolder',
  'type',
  'mediaType',
  'display_name',
  'content',
  'truncated',
  'format',
  'frame_rate',
  'assetId',
  'hash',
  'url',
  'previewUrl',
  'preview_id',
  'id',
  'mediaTypeIsResolved',
  'filenameIsDisplayName'
] as const

function sameOutputs(a: JobListItem, b: JobListItem) {
  return (
    a.create_time === b.create_time &&
    a.output_revision === b.output_revision &&
    a.previewable_outputs_count === b.previewable_outputs_count &&
    (a.previewable_outputs_count != null ||
      a.outputs_count === b.outputs_count) &&
    previewFields.every((key) =>
      Object.is(a.preview_output?.[key], b.preview_output?.[key])
    )
  )
}

const BATCH_SIZE = 200
const MAX_HISTORY_ITEMS = 1000

export const useJobOutputHistory = createSharedComposable(
  (): PagedList<AssetItem> => {
    const historyOffset = ref(0)
    const hasMoreHistory = ref(true)
    const isLoadingMore = ref(false)
    const historyAssets = shallowRef<AssetItem[]>([])
    const entries = new Map<string, HistoryEntry>()
    const createOutputs = createHistoryOutputRequests()
    let generation = 0
    let disposed = false
    let loadedJobs: JobListItem[] = []

    function applyHistory(jobs: JobListItem[]) {
      const current = new Map<string, HistoryEntry>()
      for (const job of jobs) {
        if (job.status !== 'completed' || !job.preview_output) {
          current.delete(job.id)
          continue
        }
        const previous = entries.get(job.id)
        const unchanged = previous && sameOutputs(previous.job, job)
        if (
          unchanged &&
          previous.job.execution_start_time === job.execution_start_time &&
          previous.job.execution_end_time === job.execution_end_time
        ) {
          current.set(job.id, previous)
          continue
        }

        const task = new TaskItemImpl(job)
        if (!task.previewOutput) {
          current.delete(job.id)
          continue
        }

        const preview = [...task.previewableOutputs]
        const outputCount =
          task.previewableOutputsCount ?? task.outputsCount ?? preview.length
        const asset = mapTaskOutputToAssetItem(task, task.previewOutput)
        const metadata: OutputAssetMetadata = {
          ...asset.user_metadata,
          outputCount,
          allOutputs: preview
        }
        asset.user_metadata = metadata

        if (!task.executionStartTimestamp && previous) {
          asset.created_at = previous.asset.created_at
          asset.updated_at = previous.asset.updated_at
        }

        const outputs = unchanged
          ? previous.outputs
          : createOutputs(
              job.id,
              preview,
              outputCount > preview.length ||
                job.preview_output.truncated === true,
              typeof job.output_revision === 'string'
                ? job.output_revision
                : undefined
            )
        associateHistoryOutputs(metadata, outputs)
        current.set(job.id, { job, asset, outputs })
      }

      const visible = [...current.values()]
        .sort(
          (a, b) =>
            Date.parse(b.asset.created_at) - Date.parse(a.asset.created_at)
        )
        .slice(0, MAX_HISTORY_ITEMS)
      const next = new Map(visible.map((entry) => [entry.job.id, entry]))
      for (const [id, entry] of entries) {
        if (entry.outputs !== next.get(id)?.outputs) entry.outputs.dispose()
      }
      entries.clear()
      for (const entry of visible) {
        entries.set(entry.job.id, entry)
        entry.outputs.retryRequested()
      }
      const previousAssets = historyAssets.value
      if (
        previousAssets.length !== visible.length ||
        visible.some(({ asset }, index) => asset !== previousAssets[index])
      ) {
        historyAssets.value = visible.map(({ asset }) => asset)
      }
    }

    function mergeLatestPage(page: JobListItem[]) {
      const lastJob = page.at(-1)
      if (isCloud || page.length < BATCH_SIZE || !lastJob) return page
      const boundary = loadedJobs.findIndex(({ id }) => id === lastJob.id)
      if (boundary < 0) return page
      const refreshedIds = new Set(page.map(({ id }) => id))
      const older = loadedJobs
        .slice(boundary + 1)
        .filter(({ id }) => !refreshedIds.has(id))
      return [...page, ...older]
    }

    const fetchHistoryAssets = async (
      loadMore: boolean,
      refreshWindow = false
    ): Promise<boolean> => {
      if (disposed) return false
      const requestGeneration = generation
      const offset = loadMore ? historyOffset.value : 0
      const limit =
        refreshWindow && !isCloud
          ? Math.max(historyOffset.value, BATCH_SIZE)
          : BATCH_SIZE
      const history = await api.getHistory(limit, {
        offset,
        throwOnError: true
      })
      if (requestGeneration !== generation) return false

      const retainedTail =
        !loadMore && !refreshWindow && history.length === limit
      const window = loadMore
        ? [...loadedJobs, ...history]
        : retainedTail
          ? mergeLatestPage(history)
          : history
      const hasOlderPages =
        retainedTail && window.length > history.length
          ? hasMoreHistory.value
          : history.length === limit
      loadedJobs = [...new Map(window.map((job) => [job.id, job])).values()]
      historyOffset.value = loadMore
        ? offset + history.length
        : loadedJobs.length
      applyHistory(loadedJobs)
      hasMoreHistory.value =
        hasOlderPages && historyAssets.value.length < MAX_HISTORY_ITEMS
      return true
    }

    const historyLoading = ref(false)
    let historyQueue = Promise.resolve()
    let refreshPromise: Promise<void> | undefined
    let loadMorePromise: Promise<boolean> | undefined
    let refreshRequest = 0
    let refreshWindowRequested = false

    const doUpdateHistory = async () => {
      if (disposed) return
      const requestGeneration = generation
      historyLoading.value = true
      try {
        let refreshedRequest: number
        do {
          refreshedRequest = refreshRequest
          const refreshWindow = refreshWindowRequested
          refreshWindowRequested = false
          try {
            if (!(await fetchHistoryAssets(false, refreshWindow))) break
          } catch (err) {
            if (requestGeneration !== generation) break
            reportError(err, {
              errorType: 'failure_loading_job_history',
              surface: 'assets'
            })
          }
        } while (refreshedRequest !== refreshRequest)
      } finally {
        if (requestGeneration === generation) historyLoading.value = false
      }
    }

    const updateHistory = (refreshWindow = false) => {
      refreshWindowRequested ||= refreshWindow
      refreshRequest++
      if (!refreshPromise) {
        refreshPromise = historyQueue.then(doUpdateHistory).finally(() => {
          refreshPromise = undefined
        })
        historyQueue = refreshPromise
      }
      return refreshPromise
    }

    const doLoadMoreHistory = async () => {
      if (disposed) return false
      const requestGeneration = generation
      isLoadingMore.value = true
      try {
        return await fetchHistoryAssets(true)
      } catch (err) {
        if (requestGeneration !== generation) return false
        reportError(err, {
          errorType: 'failure_loading_job_history',
          surface: 'assets'
        })
        return false
      } finally {
        if (requestGeneration === generation) isLoadingMore.value = false
      }
    }

    const loadMoreHistory = () => {
      if (!loadMorePromise) {
        const operation = historyQueue.then(() =>
          hasMoreHistory.value ? doLoadMoreHistory() : false
        )
        loadMorePromise = operation.finally(() => {
          loadMorePromise = undefined
        })
        historyQueue = operation.then(() => undefined)
      }
      return loadMorePromise
    }

    function clearEntries() {
      generation++
      for (const entry of entries.values()) entry.outputs.dispose()
      entries.clear()
      loadedJobs = []
    }

    onScopeDispose(() => {
      disposed = true
      clearEntries()
    })
    const workspaceStore = useTeamWorkspaceStore()
    watch(
      () => workspaceStore.activeWorkspaceId,
      () => {
        clearEntries()
        historyAssets.value = []
        historyOffset.value = 0
        hasMoreHistory.value = true
        historyLoading.value = false
        isLoadingMore.value = false
        const pending = historyQueue
        void pending.then(() => updateHistory())
      },
      { flush: 'sync' }
    )

    const outputAssets = {
      hasMore: hasMoreHistory,
      invalidate: () => updateHistory(true),
      isLoading: computed(() => historyLoading.value || isLoadingMore.value),
      items: historyAssets,
      loadMore: loadMoreHistory,
      loadNew: () => updateHistory()
    }
    useEventListener(api, 'execution_success', () => updateHistory())
    void loadMoreHistory()
    return outputAssets
  }
)
