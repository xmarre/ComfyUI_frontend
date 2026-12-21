# Retry-lifetime test flake

Tree: five PRs on `39dabadf` (`a5d0f5f29e…`). Vitest 5.0.5, Node 22.23.5, 4 vCPU Linux.
Contention: four busy-loop shell processes plus four concurrent single-file runs.

| Condition | Runs | Failed |
| --- | ---: | ---: |
| PR test as written, contention | 40 | 15 |
| PR test as written, no contention, sequential | 20 | 0 |
| Same file with `vi.useFakeTimers({ shouldAdvanceTime: false })`, contention | 40 | 0 |
| Traced copy (`auditRetryTrace.test.ts`), contention | 32 | 5 |

Every failure is `expect(screen.getByAltText('preview')).toBe(failedImage)` at
line 43, after `advanceTimersByTimeAsync(delay - 1)`, for the 1000, 2000, 4000
or 8000 ms step. The trace shows the retry timer already fired (timer count 0)
inside a `delay - 1` advance. `vite.config.mts` sets
`fakeTimers: { now: TEST_SYSTEM_TIME, shouldAdvanceTime: true }`, so the fake
clock also follows wall time; a 1 ms boundary assertion fails whenever more
than 1 ms of real time passes inside the window. No native happy-dom image
event occurs (`auditNativeImageError.test.ts` passes).
