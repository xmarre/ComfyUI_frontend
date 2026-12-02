import { fireEvent, render, screen } from '@testing-library/vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

import AssetsListItemPreview from './AssetsListItemPreview.vue'

const thumbnail = '/api/view?filename=one.png&res=128'

function mountPreview(previewUrl = thumbnail) {
  return render(AssetsListItemPreview, {
    props: { previewUrl, previewAlt: 'preview', isVideoPreview: false }
  })
}

describe('queue image requests', () => {
  afterEach(() => vi.useRealTimers())

  it('tries the same thumbnail again after a transient failure', async () => {
    vi.useFakeTimers()
    mountPreview()
    await fireEvent.error(screen.getByAltText('preview'))
    await vi.advanceTimersByTimeAsync(500)

    expect(screen.getByAltText('preview')).toHaveAttribute('src', thumbnail)
  })
})
