import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

export const activePreviewLoads = new WeakMap<LGraphNode, AbortController>()
export const managedVideoWidgets = new WeakMap<LGraphNode, IBaseWidget>()

export function removeManagedVideoWidget(node: LGraphNode) {
  const widget = managedVideoWidgets.get(node)
  if (!widget) return
  managedVideoWidgets.delete(node)
  node.videoContainer = undefined
  if (node.widgets?.includes(widget)) node.removeWidget(widget)
}
