// Review evidence copy. Run from a worktree at gh/24636 by copying to
// src/platform/assets/components/ and invoking pnpm test:unit on that path.
// At 39dabadfd7 the same file fails its first case with "got 1".
import { fireEvent, render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AssetsListItemPreview from './AssetsListItemPreview.vue'

const thumbnail = '/api/view?filename=deleted.png&res=128'
const fullSize = '/api/view?filename=deleted.png'

function mountPreview(previewUrl: string) {
  return render(AssetsListItemPreview, {
    props: {
      previewUrl,
      previewAlt: 'preview',
      isVideoPreview: false,
      videoFailed: false
    }
  })
}

// Drives a row whose image never loads until the element disappears.
// Returns every src the component asked the browser to fetch.
async function requestSequence(previewUrl: string) {
  const requested: string[] = []
  const seen = new Set<Element>()
  const record = () => {
    const element = screen.queryByAltText('preview')
    if (element && !seen.has(element)) {
      seen.add(element)
      requested.push(element.getAttribute('src') ?? '')
    }
  }
  const { unmount } = mountPreview(previewUrl)
  record()
  for (let attempt = 0; attempt < 12; attempt++) {
    const element = screen.queryByAltText('preview')
    if (!element) break
    await fireEvent.error(element)
    await vi.advanceTimersByTimeAsync(10_000)
    record()
  }
  unmount()
  return requested
}

describe('review probe: queue row thumbnail degradation budget', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  it('spends six thumbnail requests per mount and never requests the original', async () => {
    const first = await requestSequence(thumbnail)
    const afterRemount = await requestSequence(thumbnail)

    expect(first).toHaveLength(6)
    expect(first.every((src) => src.includes('res=128'))).toBe(true)
    expect(first.some((src) => !src.includes('res='))).toBe(false)
    expect(afterRemount).toHaveLength(6)
  })

  it('spends one request per mount for a row without a thumbnail parameter', async () => {
    const requested = await requestSequence(fullSize)

    expect(requested).toEqual([fullSize])
  })
})
