import { computed, ref, watch } from 'vue'
import type { Ref } from 'vue'

import { getOutputAssetMetadata } from '@/platform/assets/types/outputAssetMetadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { getHistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import type { HistoryOutputSource } from '@/platform/assets/composables/historyOutputRequests'
import { getOutputKey } from '@/platform/assets/utils/outputKeyUtil'

export type OutputStackListItem = {
  id: string
  asset: AssetItem
  isChild?: boolean
}

type UseOutputStacksOptions = {
  assets: Ref<AssetItem[]>
}

export function useOutputStacks({ assets }: UseOutputStacksOptions) {
  const expandedStackJobIds = ref<Set<string>>(new Set())
  const stackChildrenByJobId = ref<Record<string, AssetItem[]>>({})
  const loadingStackJobIds = ref<Set<string>>(new Set())

  const historyRevisions = new Map<string, HistoryOutputSource>()
  watch(
    assets,
    (items) => {
      if (!historyRevisions.size) return
      const revisions = new Map(
        items.flatMap((asset) => {
          const metadata = getOutputAssetMetadata(asset.user_metadata)
          const revision = metadata && getHistoryOutputSource(metadata)
          return revision ? [[metadata.jobId, revision] as const] : []
        })
      )
      for (const [jobId, revision] of historyRevisions) {
        if (revisions.get(jobId) === revision) continue
        historyRevisions.delete(jobId)
        delete stackChildrenByJobId.value[jobId]
        expandedStackJobIds.value.delete(jobId)
        loadingStackJobIds.value.delete(jobId)
      }
    },
    { flush: 'sync' }
  )

  const assetItems = computed<OutputStackListItem[]>(() => {
    const items: OutputStackListItem[] = []

    for (const asset of assets.value) {
      const jobId = getStackJobId(asset)
      items.push({
        id: asset.id,
        asset
      })

      if (!jobId || !expandedStackJobIds.value.has(jobId)) {
        continue
      }

      const children = stackChildrenByJobId.value[jobId] ?? []
      for (const child of children) {
        items.push({
          id: child.id,
          asset: child,
          isChild: true
        })
      }
    }

    return items
  })

  const selectableAssets = computed(() =>
    assetItems.value.map((item) => item.asset)
  )

  function getStackJobId(asset: AssetItem): string | null {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    return metadata?.jobId ?? null
  }

  function isStackExpanded(asset: AssetItem): boolean {
    const jobId = getStackJobId(asset)
    if (!jobId) return false
    return expandedStackJobIds.value.has(jobId)
  }

  async function toggleStack(asset: AssetItem) {
    const jobId = getStackJobId(asset)
    if (!jobId) return

    if (expandedStackJobIds.value.has(jobId)) {
      const next = new Set(expandedStackJobIds.value)
      next.delete(jobId)
      expandedStackJobIds.value = next
      return
    }

    if (!stackChildrenByJobId.value[jobId]?.length) {
      if (loadingStackJobIds.value.has(jobId)) {
        return
      }
      const nextLoading = new Set(loadingStackJobIds.value)
      nextLoading.add(jobId)
      loadingStackJobIds.value = nextLoading

      const metadata = getOutputAssetMetadata(asset.user_metadata)
      const revision = metadata && getHistoryOutputSource(metadata)
      if (revision) historyRevisions.set(jobId, revision)

      const children = await resolveStackChildren(asset)
      if (revision && historyRevisions.get(jobId) !== revision) return

      const afterLoading = new Set(loadingStackJobIds.value)
      afterLoading.delete(jobId)
      loadingStackJobIds.value = afterLoading

      if (!children.length) {
        return
      }

      stackChildrenByJobId.value = {
        ...stackChildrenByJobId.value,
        [jobId]: children
      }
    }

    const nextExpanded = new Set(expandedStackJobIds.value)
    nextExpanded.add(jobId)
    expandedStackJobIds.value = nextExpanded
  }

  async function resolveStackChildren(asset: AssetItem): Promise<AssetItem[]> {
    const metadata = getOutputAssetMetadata(asset.user_metadata)
    if (!metadata) {
      return []
    }

    const excludeOutputKey =
      getOutputKey({
        nodeId: metadata.nodeId,
        subfolder: metadata.subfolder,
        filename: asset.name
      }) ?? undefined

    try {
      return await resolveOutputAssetItems(metadata, {
        createdAt: asset.created_at,
        excludeOutputKey
      })
    } catch (error) {
      console.error('Failed to resolve stack children:', error)
      return []
    }
  }

  return {
    assetItems,
    selectableAssets,
    isStackExpanded,
    toggleStack
  }
}
