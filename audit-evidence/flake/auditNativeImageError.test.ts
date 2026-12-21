import { render, screen } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'

import AssetsListItemPreview from './AssetsListItemPreview.vue'

it('audit: happy-dom fires image error events on its own', async () => {
  vi.useRealTimers()
  const seen: string[] = []
  const original = HTMLImageElement.prototype.dispatchEvent
  HTMLImageElement.prototype.dispatchEvent = function (event: Event) {
    seen.push(event.type)
    return original.call(this, event)
  }
  render(AssetsListItemPreview, {
    props: {
      previewUrl: '/api/view?filename=one.png&res=128',
      previewAlt: 'preview',
      isVideoPreview: false,
      videoFailed: false,
    },
  })
  const first = screen.getByAltText('preview')
  await new Promise((done) => setTimeout(done, 1500))
  HTMLImageElement.prototype.dispatchEvent = original
  console.warn('AUDIT events', JSON.stringify(seen), 'replaced', screen.queryByAltText('preview') !== first)
  expect(seen).toEqual([])
})
