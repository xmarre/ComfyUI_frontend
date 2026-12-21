import { appendFileSync } from 'node:fs'

import { fireEvent, render, screen } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'

import AssetsListItemPreview from './AssetsListItemPreview.vue'

const thumbnail = '/api/view?filename=one.png&res=128'

it('audit: traced bounded retry sequence', async () => {
  vi.useFakeTimers()
  const log: unknown[] = []
  const original = HTMLImageElement.prototype.dispatchEvent
  HTMLImageElement.prototype.dispatchEvent = function (event: Event) {
    log.push(['dispatch', event.type, event.isTrusted, vi.getTimerCount()])
    return original.call(this, event)
  }
  render(AssetsListItemPreview, {
    props: {
      previewUrl: thumbnail,
      previewAlt: 'preview',
      isVideoPreview: false,
      videoFailed: false,
    },
  })
  try {
    for (const delay of [500, 1000, 2000, 4000, 8000]) {
      const failedImage = screen.getByAltText('preview')
      log.push(['before-error', delay, vi.getTimerCount()])
      await fireEvent.error(failedImage)
      log.push(['after-error', delay, vi.getTimerCount()])
      await vi.advanceTimersByTimeAsync(delay - 1)
      const same = screen.getByAltText('preview') === failedImage
      log.push(['after-advance', delay, vi.getTimerCount(), same])
      expect(same).toBe(true)
      await vi.advanceTimersByTimeAsync(1)
    }
  } finally {
    HTMLImageElement.prototype.dispatchEvent = original
    appendFileSync(process.env.AUDIT_OUT ?? '/dev/null', JSON.stringify(log) + '\n')
  }
})
