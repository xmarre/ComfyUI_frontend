
# System-wide hostile review — issue #24775 (long-session performance)

Review-only. No production PR, PR description or upstream collaborator was
touched. Read `git log` on this branch for the checkpoint sequence.

Method: reconstruct the lifecycle from source, review each PR against it, then
test the seams that no single PR's suite covers. Evidence labels:

- **Measured** — a command run in a review worktree, output recorded here.
- **Source** — read from the named revision's code.
- **Claim** — reported by a PR or issue, not reproduced here.

## 1. Verified repository and PR topology

Read 2026-12-21 with `git` 2.52.0 and `gh` 2.82.0 (Measured).

| Item | Value |
| --- | --- |
| Upstream | `Comfy-Org/ComfyUI_frontend` |
| Upstream `main` | `00cdc30e9917305e983cc1c964818aedfe0abdac` (#25816), 2026-12-21 16:58 +0000 |
| Shared parent of all five PRs | `39dabadfd7f069c86f4f06b9ac6d36d02c6ad8ab` (#25798), 2026-12-20 07:57 +0000 |
| `pnpm-lock.yaml` blob at parent, every PR head and `upstream/main` | `9dc6bb4ae18c74191acde9b1fe4d5936e2aa73f9` — one dependency graph for the whole review |
| Fork / mirror branch | `xmarre/ComfyUI_frontend` → `mirror/issue-24775-system-review-20261221` |

| PR | Branch | Head (single commit) | Parent | Files | +/− |
| --- | --- | --- | --- | ---: | --- |
| #24637 | `fix/queue-snapshot-ownership` | `6075711686ef4cb8619fce6a7c77c498048ad66b` | `39dabadf` | 7 | +231 / −72 |
| #24731 | `fix/retain-resolved-asset-history` | `9c9fb8650cb1b51f64fc437d967ba07356fdfb25` | `39dabadf` | 22 | +2334 / −189 |
| #24636 | `perf/local-queue-row-thumbnails` | `6701bd9d8fc0f68233cbd71663c0b4549bf89a9f` | `39dabadf` | 6 | +203 / −7 |
| #24765 | `fix/cancel-obsolete-node-previews` | `4869bc612d5b82500c2888e61fb29a45e0df269b` | `39dabadf` | 2 | +205 / −57 |
| #24766 | `fix/retire-obsolete-render-loops` | `cc19aa39fbc29abfddfd49cd5b7bd22c9275c79e` | `39dabadf` | 5 | +110 / −28 |

Topology facts that change the review:

- The five heads are **siblings, not a stack**: every head's parent is
  `39dabadf`, and no PR's file set intersects another's. The stack the PR
  bodies describe lives in ComfyUI Patcher overlays, not in Git.
- `git merge-tree --write-tree upstream/main <head>` merges cleanly for all
  five (Measured).
- Main moved 138 files past `39dabadf`. Three of them are also PR files:
  `packages/api-client/src/ComfyApi.ts` (#24731),
  `src/components/graph/GraphCanvas.vue` and
  `src/lib/litegraph/src/LGraphCanvas.ts` (#24766). Upstream's edits there are
  link visibility, slot-menu ordering and topbar markup — disjoint from the
  render-loop and descriptor regions (Source). Verified by test, section 3.
- Review state: #24637 `APPROVED` by `dante01yoon` at `6075711686` ("No
  blocking findings") after a `CHANGES_REQUESTED` cycle that removed the
  ownership/recovery half of the PR. #24731, #24636, #24765 and #24766 have
  CodeRabbit review only. All five are `mergeStateStatus=BLOCKED`.
- The approval at `6075711686` is nominally at the current head, but
  `gh api compare/4195fe2a53...6075711686` shows the Local MCP watcher
  (`useLocalMcpStore.ts` +2/−2) and the queue refresh counter
  (`queueStore.ts` +28/−36) landed after the 2026-12-20 re-approval
  (Measured). The approval body lists only the queue and preview files, so the
  review depth of that delta is not evidenced.
- CI: every `pull_request` workflow run on all five heads is
  `completed/action_required` (Measured, `actions/runs?head_sha=`). Upstream CI
  has never executed on a reviewed head; only `cla-assistant`, Socket and
  CodeRabbit ran. `dante01yoon` recorded the same limitation independently in
  all three of his reviews.

Backend items (Comfy-Org/ComfyUI), all OPEN, single commit unless noted:

| Item | Role | Head |
| --- | --- | --- |
| #18107 paginated job history work | Request-shape intent; the frontend PRs do not require it to run | `3728648d9110c19b8f4ffddf294fe449d2cc1c62` |
| #18136 stored output descriptors, `output_revision`, `job_output_descriptors` flag | Optional capability for #24731 | `4fe1df9c4640c7641a9de9310be6a3025e367ae6` |
| #18108 bounded `/view` thumbnails, `view_image_resize` flag | Optional capability for #24636 | `b1bc70acf90f220f2f088ddaba7a66a16ef16292` |
| #16927 `res=` downscaled JPEG proposal, 11 commits | Related proposal; #18108 supersedes its shape | `5a99e4439e5d5125c607ca13d7ac30727dc59b2d` |
| #18142 (issue) long-session API performance tracker | Tracking | — |
| #18143 (issue) Wan VAE single-frame residency | Independent workstream, not a dependency | — |
| Extension fixes (`DoRA-Dynamic-LoRA-Loader#95`, `KJNodes#6`, `llm-prompt-studio#1`) | Independent; not dependencies | — |

Required-versus-optional split, read from the frontend code rather than from the
issue checklist: #24637, #24765 and #24766 need no backend change. #24731
degrades to the existing full-detail path without #18136. #24636 degrades to
the existing preview URL without #18108 (Source).

## 2. Architectural dependency graph

Lifecycle, with the owner of each fact and the invariant that must survive each
hop. All Source at the heads in section 1.

```
queue_prompt POST
  └─ websocket executing / executed / execution_success / execution_error
       ├─ executionStore        job→workflow map, progress
       └─ queueStore.update()   getQueue + getHistory(64), parallel, allSettled
            ├─ reconcileTaskItems → runningTasks / pendingTasks / historyTasks
            │     invariant: array or element identity changes ⇔ a real change
            ├─ successfulQueueRefreshes++ → localMCP job-detail inspection
            │     invariant: one inspection per job, ≤3 attempts, no duplicates
            ├─ useJobList / QueueProgressOverlay / useQueueEstimates
            │     invariant: derived values recompute when inputs change; the
            │     wall clock is its own ref (nowTs), not the array identity
            ├─ assetsSidebarBadgeStore / useQueueNotificationBanners
            │     invariant: any content change changes array identity
            └─ jobPreviewStore   running-job blob previews
                  invariant: released references == acquired references

api 'execution_success' ─┬─ useReconnectQueueRefresh (reconnect path only)
                         └─ useJobOutputHistory.updateHistory()
                              └─ getHistory(200 … window ≤ 2000 jobs)
                                   └─ applyHistory → entry reuse on sameOutputs()
                                        invariant: a retained entry keeps both its
                                        resolved descriptors and its asset object
                                        identity; a material change rebuilds both
                                        └─ historyOutputRequests source, per job
                                             invariant: ≤2 in flight, one pending
                                             request per source, an obsolete
                                             response cannot publish, disposal
                                             aborts
                                             └─ api.getJobOutputDescriptors
                                                  ├─ /jobs/{id}/outputs (#18136,
                                                  │   revision-guarded), or
                                                  └─ getJobDetail (fallback)
                                        └─ consumers: assetsStore WrappedList,
                                             useOutputStacks, linearMode
                                             useOutputHistory, assetExportPlan
                                             invariant: a consumer must not act
                                             on a source or metadata older than
                                             the row it renders

canvas node preview ── useNodePreview.loadImages
  ├─ activePreviewLoads WeakMap: newest batch aborts the previous one
  ├─ per-attempt AbortController: timeout or supersede ⇒ src removed, native
  │  resource released
  └─ graph 'node:before-removed' → abort
        invariant: no element reaches a container after its batch lost

GraphCanvas.vue onMounted ── startupController (AbortController)
  └─ comfyApp.setup(canvas, signal) → new LGraphCanvas → startRendering()
        ├─ renderLoopGeneration + cancelPendingRenderFrame
        │     invariant: at most one live frame callback per canvas, and a
        │     callback already dispatched from a retired loop does nothing
        └─ onUnmounted → abort → stopRendering
```

Two independent history caches exist and both remain: `queueStore` keeps the
latest 64 jobs for the queue UI, `useJobOutputHistory` keeps up to 2 000 jobs
for the assets UI, and they call `api.getHistory` on different schedules. That
is pre-existing and unchanged, and it bounds what "zero additional requests"
can mean — section 8.

## 3. Cross-PR compatibility matrix

Merge level (Measured, `git cherry-pick -n` then `git write-tree` in
`D:/temp/review-24775-order`):

| Application order | Result |
| --- | --- |
| #24637 → #24731 → #24636 → #24765 → #24766 | tree `a5d0f5f29eed03f57924ead37da8ed53b9164ace` |
| #24766 → #24765 → #24636 → #24731 → #24637 | `a5d0f5f29e…`, identical |
| #24637 → #24765 → #24766 → #24731 → #24636 (Patcher shape) | `a5d0f5f29e…`, identical |
| #24731 → #24637 → #24636 → #24766 → #24765 | `a5d0f5f29e…`, identical |

No text conflict and no order dependence in any tested order, so the overlay
ordering hazard does not exist at file level. Semantic overlaps were tested, not
assumed:

| Combination | Suites run | Result |
| --- | --- | --- |
| #24637 alone | queue store, Local MCP, preview store, reconnect refresh | 159 passed, 4 files |
| #24731 alone | descriptor API, resolver, cloud fallback, stacks ×2, export plan, linear history, assets history | 113 passed, 8 files |
| #24636 alone | URL builder, preview row component, includes 2 review probes | 18 passed, 3 files |
| #24765 alone | node media preview | 9 passed, 1 file |
| #24766 alone | render loop, GraphCanvas | matrix log, section 7 |
| #24766 alone | render loop, GraphCanvas | 127 passed, 2 files |
| #24765 + #24766 | both | 136 passed, 3 files |
| #24637 + #24731 | queue + assets union, 12 files | 272 passed |
| #24731 + #24636 | assets + URL union, 10 files | 129 passed |
| #24637 + #24636 | queue + URL union, 6 files | 175 passed |
| All five on `39dabadf` | union of 16 files | 315 passed |
| All five on `upstream/main` `00cdc30e99` | union of 17 files | 424 passed; an earlier invocation reported one flake, 7.4 |
| `upstream/main` alone, control | the 12 of those files that exist at main | 361 passed |

Read a passing row as "the PRs' own assertions do not contradict each other",
not as proof of correctness: each suite was written by the PR it tests. The
review probes in section 7 are the tests written from outside that loop.

Semantic seams examined, and what keeps each one safe (Source):

| Seam | Interaction | Verdict |
| --- | --- | --- |
| #24637 identity reuse → #24636 row URL | `useJobList` rebuilds `jobItems` only when a task array changes; a reused row's URL derives from the unchanged job | Safe |
| #24637 identity reuse → #24731 `sameOutputs` | Different comparisons — deep `isEqual` vs 20 named fields — over different data. A field #24637 sees and #24731 ignores is `outputs_count` while `previewable_outputs_count` is set; #24731 derives `outputCount` from the previewable count, so the ignored field drives nothing | Safe, documented divergence |
| #24636 retry state → #24731 flattened rows | `useRetryableMediaSrc` rebinds on URL change and resets per component instance; sidebar rows carry no `res` on local, so the retry path stays closed | Safe |
| #24765 media release → #24766 render loop | #24765 calls `setDirtyCanvas` on the captured graph; a retired loop redraws nothing and a dirty flag survives a restart | Safe |
| #24731 `getJobAssetsResult` → #24637's untouched `getJobDetail` | Shared LRU and in-flight maps keep their contracts; only the assets cache gained `complete` | Safe |
| #24636 `res` → viewer and download | `resultItemUrl` for download and `resultItemPreviewUrl` without `localThumbnailSize` for the viewer are unchanged; only `JobAssetsList` passes a size | Safe |

## 4. Confirmed defects, ordered by severity

### D1 — #24636: a failing queue-row thumbnail costs six requests per mount and never falls back to the original

Severity: medium-low. Introduced by the reviewed change (differential, section
7). Confidence: high for the mechanism and the counts, low for how often real
servers produce the trigger.

Location: `src/platform/assets/components/AssetsListItemPreview.vue`
(`imageSrc`, `onImageError`) with `src/composables/media/useRetryableMediaSrc.ts`
(`onError`, `RETRY_DELAYS_MS`, `bind`).

Violated invariant: a row must not display less than it displayed before, and a
request that cannot succeed must not be re-paid on every mount.

Sequence, all production-reachable:

1. `JobAssetsList.getJobPreviewUrl` asks for `res=128` because the server
   advertises `view_image_resize`.
2. That URL errors. Three reachable causes: the output file was deleted while
   the job stayed in history; ComfyUI#18108 returns `503` with `Retry-After: 1`
   when thumbnail admission is full (`workers=2`, `max_pending=128`, Source);
   a proxy or gateway that drops the query string.
3. `useRetryableMediaSrc.onError` retries the *same* URL five times over
   ≈15.5 s. `<img :key="imageSrc"` replaces the element per attempt, so each
   attempt is a fresh network request.
4. The budget is spent; `imageSrc` becomes `undefined` and the row renders a
   state icon. The original at the same path without `res` is never requested,
   even though #18108's own contract text offers exactly that recovery: "omit
   `res` and `preview` to request the original".
5. `bind()` resets `retriesUsed` per component instance, so a recycled row in
   the virtualized list, a tab switch or a sidebar reopen pays the six requests
   again for the same permanently failing file.

Contributing factors, not root causes: `fetchpriority="low"` makes the request
lose races, and `:key` turnover defeats the browser's own image cache for a
failing URL. The root cause is a failure path that knows only one
representation.

Alternatives ruled out: not a harness artifact — the identical probe under the
identical harness returns one request at `39dabadfd7` and one request at head
for a URL without `res`, so the six requests track the new `res` branch. Not a
#24731 interaction: #24731 does not touch this component, and the pair run
(section 3) passes.

Minimal correction, not implemented: on budget exhaustion, retry once with the
`res` parameter removed before giving up — a second source inside
`useRetryableMediaSrc`, or set `failedImageUrl` to the `res`-stripped URL in
`onImageError`. Regression risk: one original-size request per failing row,
which is the current base behaviour; a guard is needed so a thumbnail failure
cannot replace a thumbnail that later succeeds, and so the fallback itself is
not retried six times.

## 5. Suspected defects without the discriminating evidence

Each entry states the mechanism, what would confirm it, and why it was not
raised to section 4.

**S1 — #24731 × ComfyUI#18136: the descriptor path forwards `text` payloads
verbatim.** `project_job_outputs` keeps `node['text']` when it is a bare string
and appends every string item under `text`, with no truncation (Source,
`comfy_execution/jobs.py` at `4fe1df9c`), and the frontend parser keeps them
too (`parseNodeOutputDescriptors`). A job whose large payload is a `text`
output therefore transfers that payload through the "lightweight" path per
resolution. Confirmation needs the output shape of the captured workload: which
media type carried the 5 MB report. If it was `text`, the descriptor saving for
that workload is the removal of `prompt` and `extra_data`, not of the payload.

**S2 — #24731: two validation rules duplicate server behaviour in the client.**
`countPreviewableDescriptors` and `includesOutput` re-implement #18136's
`count_previewable_outputs`, `is_previewable` and `project_job_outputs` in
TypeScript. A probe over 12 output shapes with the backend rule as the oracle
found no divergence today, including two negative controls (section 7). The
residual risk is drift: the rules live in two languages, one comment ties them,
and no fixture is shared. A one-sided change fails silently in the user-visible
way — the response is rejected, the row keeps only its preview, and each source
reports `failure_loading_job_history` once.

**S3 — #24731: the first history resolution can wait five seconds on a server
without `output_revision`.** `ComfyApi.getJobOutputDescriptors` calls
`waitForServerFeatureFlags`, capped by `SERVER_FEATURE_FLAGS_TIMEOUT_MS = 5000`,
when the server is local, no revision was supplied and a socket exists. On
backends without #18136 — every current release — the revision is absent, so the
first two resolutions (concurrency 2) wait for the feature-flags message before
falling back to full detail. Confirmation needs flag-arrival latency from a real
local socket; over a healthy websocket this is milliseconds, so the impact is
limited to slow or proxied websocket setups.

**S4 — #24731: rebuilding a parent row collapses an expanded stack.**
`reconcileHistoryEntry` rebuilds the entry when `can_delete` or an execution
timestamp changes, and `useOutputStacks` clears children and expansion for any
job whose source identity changed. A user expanding a stack while a permission
or timing change lands loses the expansion. Confirmation needs a UI-level
reproduction; `can_delete` changes are rare and the timing change normally
precedes any expansion.

**S5 — #24765: failure codes from a superseded video load can join the newer
load's failure message.** `errorCodes` is per node, not per load. `onLoadStart`
clears it when a new `showPreview` starts, but a superseded element that errors
afterwards still pushes its code, and `onFailedLoading` reports through
`videoFailureMessageKey(errorCodes)`. This is pre-existing shape, narrowed by
#24765's reset rather than removed, so it is not a regression. Confirmation
needs a browser-level repro of the two-load ordering.

**S6 — #24637: `onScopeDispose(clearAllPreviews)` revokes live object URLs.**
Revocation on scope disposal is correct if nothing renders the previews. In
production the root Pinia scope lives for the page, so the reachable paths are
HMR and test teardown. Confirmation needs a production path that disposes the
store; none was found.

**S7 — #24731 × ComfyUI#18107: deep pagination re-reads the whole retained
window.** After any head refresh that keeps older rows, `windowNeedsValidation`
is true, so the next `loadMoreHistory` first calls
`fetchHistoryAssets(false, true)` → `readHistoryWindow(limit)` with `limit` up to
`MAX_LOADED_JOBS = 2000`, and on local that is a single `/jobs?limit=2000`
request because the server honours `limit` without clamping
(`comfy_execution/jobs.py:554`, `jobs = jobs[:limit]`). Each page click therefore
re-summarises up to 2 000 jobs, which is exactly the per-page cost
ComfyUI#18107 reduces. So "the backend changes can land independently" holds for
correctness and not for cost, and the PR description does not record it.
Confirmation needs `GET /jobs?limit=2000` timing on a 2 000-job local database
with and without #18107; no backend was available here. Mitigating fact: the
re-read is what keeps a server-deleted row from skewing `historyOffset`, the
concern raised on `useJobOutputHistory.ts:192`, so any fix must preserve that.

## 6. Rejected hypotheses and why

Rejection here means the mechanism was traced to a concrete reason it cannot
occur, not that a test happened to pass.

| Hypothesis | Rejected because |
| --- | --- |
| #24637's suppressed snapshot starves the queue poller | `useQueuePolling` keys on `activeJobsCount` and the `isLoading` edge, neither of which is task identity; the poll still runs and reschedules |
| Suppressed snapshots freeze elapsed or estimate labels | `useQueueEstimates` receives `nowTs: Ref<number>` as its clock, so time-driven text does not depend on the queue arrays |
| Suppressed snapshots stop the assets-sidebar badge | the watcher recomputes from `previewableOutputsCount`/`outputsCount`, and any change to those fields makes `isEqual` false, so the array changes |
| The idle completion banner misses a late completion | a new or changed history job always produces a new element, hence a new array; for unchanged history the base code already withheld the assignment, so #24637 does not remove a signal that existed |
| The Electron completion telemetry misses the running→history transition | that transition changes both `runningTasks` and `historyTasks`, so the watcher fires; the invariant its comment states still holds |
| `historyOutputRequests` leaks a concurrency slot on cancellation | a queued controller is deleted from the queue map before `running++`; a running one always decrements in `finally`, and `cancelPending` only aborts it |
| `loadingStackJobIds` sticks when a stack revision changes mid-load | the `flush: 'sync'` watcher deletes the same jobId whenever it deletes the matching revision, so the `has()` guard cannot stay true |
| The descriptor path breaks on 3D filename strings or animated-only nodes | #18136 projects both into shapes the frontend parser accepts and counts the same way; probe cases `bare 3d filename item` and `animated gif pair` pass |
| Frontend and backend previewable counts diverge on custom media types | compared rule by rule against `is_previewable`, `THREE_D_EXTENSIONS`, `TEXT_EXTENSIONS` and `PREVIEWABLE_MEDIA_TYPES` at `4fe1df9c`, then probed over 12 shapes |
| Feature-flag keys mismatch | #18136 publishes `job_output_descriptors`; `ComfyApi` reads the same key |
| `res=128` is outside the server's accepted range | #18108 accepts `MIN_SIZE=64` to `MAX_SIZE=1024` |
| Thumbnail detection breaks when the API is mounted under a path | both the producer and the detector build from `api.apiURL('/view?')` |
| #24766 leaves a second render loop alive | `is_rendering` is written only by `startRendering` and `stopRendering` in this repository (grep over `src/lib/litegraph`), and `startRendering` cancels any pending frame before starting |
| #24766's aborted startup leaves `comfyApp.canvas` unusable | the next mount's `setup` assigns a fresh canvas; the abandoned one is stopped through the abort listener and dropped |
| `--disable-assets` proves a backend asset-DB root cause | the flag also publishes `"assets": not args.disable_assets` as a server feature flag that the frontend reads as `assetsEnabled`, so the same flag disables the frontend asset path. It cannot separate frontend request amplification from backend asset work without request counts |
| The previously reported Local MCP retry regression still exists | the current head adds `successfulQueueRefreshes` to the watcher source; the suite covers retry, overlap, cancellation and watcher restart, and passes at the head (159 tests) |

## 7. Differential tests and exact results

All runs in `D:/temp/review-24775-int`, `pnpm test:unit <paths>` (Vitest 5.0.5),
Windows, one dependency graph (`pnpm-lock.yaml` blob `9dc6bb4a…` everywhere).
Command output is reproduced in `matrix.log` and the probe files on this branch.

### 7.1 Review probes, written outside the PRs' own suites

**Probe 1 — descriptor publication contract**
`src/platform/assets/composables/reviewProbeDescriptorContract.test.ts`, at
`gh/24731`: **14 passed**.

Twelve output shapes were fed to `createHistoryOutputRequests()` as the payload
ComfyUI#18136's `project_job_outputs` would send, with
`expectedPreviewableCount` taken from a transcription of the backend's
`count_previewable_outputs` at `4fe1df9c`. Shapes: two saved images; image plus
inline text list; image plus bare `text` string; animated gif pair; custom media
typed by `format: video/mp4`; by `.obj`; by `.md`; a saved file with no renderer
alongside an image; a bare 3D filename item; an item without a filename; text
content without a filename; a non-previewable payload only. All twelve publish.
Two controls prove the probe can fail: expecting one more previewable descriptor
than the projection contains yields `undefined` plus exactly one
`failure_loading_job_history` report, and a payload that omits the listed preview
yields `undefined`.

What this establishes: at these two heads, the client's validation cannot reject
a payload the server can send for these shapes, so the descriptor path does not
silently fall back. What it does not establish: any other shape, or the future of
either rule.

**Probe 2 — thumbnail degradation budget**
`src/platform/assets/components/reviewProbeThumbnailRetryBudget.test.ts`.

| Revision | Row with `res=128`, image never loads | Row without `res`, image never loads |
| --- | --- | --- |
| `gh/24636` (`6701bd9d`) | 6 requests, all carrying `res=128`, none without it; 6 more after remount | 1 request |
| base `39dabadfd7` | **fails: 1 request** (`expected [ Array(1) ] to have a length of 6 but got 1`) | 1 request |

The failure at base is the differential: the six-request budget and the missing
fallback belong to #24636, not to the component's prior behaviour, and the
identical second case at both revisions rules out a harness or environment
cause. Reproduce with
`pnpm test:unit src/platform/assets/components/reviewProbeThumbnailRetryBudget.test.ts`
after copying the file from this branch into a worktree at the stated revision.

### 7.2 Per-PR and combination runs

| Scenario | Tree | Files | Result |
| --- | --- | ---: | --- |
| #24637 alone | `gh/24637` | 4 | 159 passed |
| #24731 alone | `gh/24731` | 8 | 113 passed |
| #24636 alone, probes included | `gh/24636` | 3 | 18 passed |
| #24765 alone | `6ebb5ffd96925ec863ac39b050d4b36bf1fe2ec9` | 1 | 9 passed |
| #24766 alone | `5ef7a8dbd7c1bf536bf0899ca6e5fd103d801174` | 2 | 127 passed |
| #24765 + #24766 | `e93dd00ef42caadc514ca0b68bd78fe0479d89df` | 3 | 136 passed |
| #24637 + #24731 | `27c5bd2edf097eabf8e0e817b131810b3842f444` | 12 | 272 passed |
| All five on `39dabadf` | `a5d0f5f29eed03f57924ead37da8ed53b9164ace` | 16 | 315 passed |
| #24731 + #24636 | `cf0a25d8afd79fb6353355d1505fb9519ed25459` | 10 | 129 passed |
| #24637 + #24636 | `c65bfee59a52bbbe183208e51681708cc3a2a863` | 6 | 175 passed |
| All five on `upstream/main` | `9f5d19b6b4b0db204dc0b5055d227ca21bc3e7d3` | 17 | 424 passed; one earlier invocation reported 1 failed — see 7.4 |
| `upstream/main` control, same list | `3a472d54bb356beb4efa3d58a771e4959f3ba1d2` | 12 applicable, 5 absent | 361 passed |
| Full unit suite, all five on `39dabadf` | `a5d0f5f29e…` | whole repo | see 7.5 |

### 7.4 One flaky test inside #24636's new suite

The first invocation of the 17-file list on tree `9f5d19b6b4…` reported
`FAIL src/platform/assets/components/AssetsListItemPreview.test.ts > local
thumbnail retry lifetime > …` (1 failed, 423 passed). Four further invocations of
the identical tree, plus a run of that file alone, reported 424 passed. The
matrix log does not record which of the three tests in that block failed.

Reported rather than hidden, for two reasons: it is a new test, so CI noise from
it would be attributed to the PR, and its assertions depend on `advanceTimers`
ordering across fake-timer callbacks, which is the shape that breaks under worker
contention. The regression risk of the retry logic itself is unaffected by this
observation. A repeat count of 5 is the minimum evidence needed before calling it
stable, and the observed rate here is 1 in 5 invocations.

### 7.5 Whole-repo suite on the five-PR tree

Command `pnpm test:unit` in `D:/temp/review-24775-full` at tree
`a5d0f5f29e…` (five PRs on `39dabadfd7`); log `full-suite-A.log` on this branch.
The run had not printed its final summary when this review closed, so the table
below reads the failure list the run had emitted, and the attribution comes from
a targeted control run of the same files at plain `upstream/main` `00cdc30e99`
(Measured: 10 failed files, 65 failed / 307 passed of 372 tests).

| File | Five-PR tree | `upstream/main` control | Verdict |
| --- | ---: | ---: | --- |
| `browser_tests/playwrightSelection.test.ts` | 8 failed | 8 failed | environment |
| `browser_tests/fixtures/data/agent/agentConversation.test.ts` | 1 | 1 | environment |
| `scripts/agentConversationFromLangfuse.test.ts` | 4 | 4 | environment |
| `scripts/registry-census/matrix_runner.test.ts` | 1 | 1 | environment |
| `src/composables/node/useNodePricing.test.ts` | 32 | 32 | pre-existing, unrelated module |
| `src/stores/modelStore.test.ts` | 1 | 1 | pre-existing |
| `src/router.signedOutReroute.test.ts` | 1 | 1 | pre-existing |
| `src/platform/billing/api/customerEventsService.test.ts` | 3 | 3 | pre-existing |
| `...scriptionTransitionPreviewWorkspaceReactivation.test.ts` | 12 | 12 | pre-existing |
| `...wngradeRemoveMembersDialogContent.test.ts` | 2 | 2 | pre-existing |
| `src/platform/workspace/platformFrame/platformFrameStore.test.ts` | 1 | not in the emitted list | not reproducible: 185 passed on the five-PR tree in 3 of 3 isolated runs |
| `\|tooling\|` project: `tools/ci/**`, `scripts/**`, `tools/test-recorder/**`, `tools/snapshot-updates/**` | 13 files, for example `check-binary-size` 20/20, `perf-report` 14/14, `extract-playwright-counts` 19/19, `coverage-slack-notify` 11/11 | not compared | environment-bound: these invoke external commands or need a `dist/` build this worktree does not have |

No suite that covers code the five PRs change appears in the failure list, and
every suite the PRs ship passes in section 7.2. So this row adds no evidence
against the PRs and does not clear them either: the missing artifact is a clean
whole-repo baseline at plain `upstream/main`, which is exactly what a maintainer's
workflow approval would produce.

`pending` rows were still running when this section was written; the completed
values are appended in a later commit on this branch. Two of the four PRs' own
suite counts include the review probes where the probe targets that PR.

A passing combination row means the two PRs' assertions coexist in one tree. It
does not test a behaviour neither PR asserts, which is why 7.1 exists.

### 7.3 Things that were *not* run

No Playwright E2E (section 13 gives the readiness output), no Storybook, no
ComfyUI-side pytest, no browser profile or heap measurement, no run of the
`pnpm comfy-test plan` recorder flow, and no `pnpm build` on the combined tree —
the last because the type-check and lint gates are what CI would add, and CI is
blocked on approval rather than on this review.

## 8. Performance claims: independently supported or not established

| Claim | Status | Reasoning and discriminating evidence |
| --- | --- | --- |
| Full job-detail requests 4 744 → 0, HAR body 25.39 GB → 0 | **Mechanism supported, magnitude not established** | The base amplification is visible in code: one full-detail request per newly listed multi-output history row, unbounded by a cache-keyed revision. HAR body sizes are decoded transfer accounting, not wire bytes, and the two captures differ in length and workload, as the issue states. A single session measured before and after, same workflow and browser, would settle it |
| Prompt submission 5.21 s → median 44.1 ms | **Not established** | 5.05 s of the 5.21 s was time to first byte, i.e. server-side, so it cannot be attributed to a frontend patch. Browser (Electron → Chrome) and sampler also changed |
| Twelve equivalent refreshes send zero additional requests; one new job sends one | **Supported for the resolution path** | Source-supported: entry reuse on `sameOutputs`, source reuse, and `load(true)` returning early when `outputs.value` is set. Scope caveat: `queueStore` still issues `getHistory(64)` per poll and `useJobOutputHistory` issues its own history reads, so "zero requests" means zero *output resolution* requests, not zero traffic |
| 200 jobs × 5 MB non-media report: 1.055 GB → 55 070 B | **Shape-dependent; not established for `text` payloads** | #18136's projection drops payloads without a filename and non-`text` strings, but forwards `text` verbatim (S1). 55 070 B / 200 jobs ≈ 275 B per job, so the fixture's payload was one the projection drops |
| 111.65 MB of previews vs 164 KB of thumbnails; ≈1.07 GiB RGBA8-equivalent | **Not established as a general effect** | #24636 changes only `JobAssetsList` rows: `JOB_THUMBNAIL_SIZE = 128`, gated on `view_image_resize` and on a `.jpg`/`.png` filename. The assets sidebar, the viewer and canvas node previews still request originals, and the issue itself records that decoded retention was never measured |
| Chromium fixture: outstanding image requests 6 → 2, 50 superseded requests canceled | **Claim; consistent with source; not reproduced** | Per-attempt `AbortController` plus `removeAttribute('src')` and `video.load()` is the mechanism. No browser session was available in this review |
| Long sessions stay responsive after the combined stack plus the move to Chrome | **Confounded** | Browser, sampler, extensions and server state all changed together. Not attributable to any one PR |
| `--disable-assets` restores 10-20× faster queuing | **Cannot be attributed** | The flag also publishes `"assets": not args.disable_assets` as a server feature flag the frontend reads as `assetsEnabled`, so it disables the frontend asset path and the backend asset manager at once. Request counts with and without the flag in one session would separate them |
| Model residency (#18084, #18143) and the three extension fixes | **Out of scope here; neither supported nor refuted** | Independent code paths; the issue labels them as separate workstreams |

Two measurement limits of this review, stated plainly: no ComfyUI backend or
browser session was available, so no request count, response body, event-loop
or frame-time number in this document was produced by this review. Everything
above is either code reading or a restatement of the issue's own numbers.

## 9. Proposed minimal remediations and regression risk

1. **D1 — fall back to the original representation.** In
   `AssetsListItemPreview.onImageError`, when the thumbnail budget is exhausted,
   retry once with the `res` parameter stripped. Regression risk: one
   original-size request per permanently failing row, which equals base
   behaviour; the fallback must not fire while a thumbnail is still loading, and
   must not itself be retried six times.
2. **S2 — pin the descriptor contract with a shared fixture.** One JSON fixture
   consumed by a Vitest case here and by a pytest case in ComfyUI would turn
   today's silent rejection into a failed build. The probe added in this branch
   (`reviewProbeDescriptorContract.test.ts`, 14 cases including two controls) is
   a starting point; the backend rule is transcribed there, so drift in either
   language shows up as a mismatch.
3. **S3 — do not wait for feature flags when the fallback is free.** Issue the
   full-detail request immediately when no revision is present and switch to
   descriptors from the next resolution once flags settle. Regression risk: one
   extra full-detail request for a server that does support descriptors but has
   not yet published a revision.
4. **S1 — cap or defer large `text` payloads.** Either truncate in the server
   projection, or skip prefetch and resolve on expansion for text-heavy jobs.
   Regression risk: inline text rows appear only after expansion.
5. **S7 — bound the window re-read.** `windowNeedsValidation` makes every deep
   `loadMore` first re-read the whole retained window, up to 2 000 rows in one
   request on local. Revalidate only the boundary row instead. Regression risk:
   a deleted row inside the retained window can survive one extra refresh —
   the case CodeRabbit raised on `useJobOutputHistory.ts:192`, which the
   validation path already covers, so any narrower fix must keep that property.
6. **Process — run upstream CI.** All five heads need a maintainer to approve
   the fork workflow runs. No claim in this document substitutes for that,
   and none of the E2E, Storybook, billing or binary-size gates has ever run on
   these commits.

## 10. Merge conflicts, review blockers and CI limitations

- No merge conflicts: each head merges cleanly onto `upstream/main` `00cdc30e99`
  (Measured with `git merge-tree`), and every tested application order yields
  one identical tree (Measured).
- Review blockers, from `reviewThreads` (Measured): #24637 8 threads with 1
  unresolved — `dante01yoon`'s non-blocking `question:` that `.passthrough()`
  schemas make `isEqual(task.job, job)` compare any extra server field, so a
  future per-request field would silently end reuse. Correct, and already
  acknowledged in the PR description. #24731 24 threads with 3 unresolved, two
  of them CodeRabbit "Major" findings: retained-suffix pagination after a server
  deletion (`useJobOutputHistory.ts:192`) and stack child loading
  (`useOutputStacks.ts:172`). #24765 3 threads with 2 unresolved: a video element
  kept alive when a node switches from video to image
  (`useNodeImage.ts:174`), which matches a real gap in the PR's release paths and
  deserves an answer either way; and one further item at `useNodeImage.ts:238`.
  #24636 1 thread, resolved. #24766 has no review threads.
- Per team policy, resolving is the reviewer's prerogative on PRs authored here;
  the counts above are the state to clear or answer, not a claim that each one is
  a defect.
- CI limitation, applies to all five: 19 to 22 `pull_request` workflow runs per
  head sit in `completed/action_required`, so unit, lint, typecheck, E2E,
  Storybook, billing and dist gates have never executed on these commits
  (Measured). Only `cla-assistant`, Socket Security and CodeRabbit ran. Local
  hooks and the suites in section 7 are the only executed evidence.
- `pnpm comfy-test check` output is recorded in section 13 for the E2E
  availability question.

## 11. Recommended merge and dependency order

No PR depends on another for correctness; every capability is negotiated or
falls back. The order below minimises review load, rollback cost and the time a
behaviour change is reachable without its companion:

1. **#24637** — smallest production delta (72 non-test lines, 231 test lines),
   already approved, fixes a real stale-preview bug, no backend dependency.
2. **#24766** — 78 non-test lines, no capability negotiation, and it retires
   loops that can double-run. Highest regression surface per line in the set, so
   it benefits most from an E2E pass before merge.
3. **#24765** — 189 non-test lines, independent of #24766 although they pair
   naturally.
4. **#24731** — 1 363 non-test and 1 160 test lines, the largest review load.
   Mergeable without any backend change because it keeps the full-detail
   fallback; the descriptor path activates when #18136 lands. Its cost profile on
   deep pagination improves with #18107 (S7), which is an argument for pairing
   the two in release notes, not for ordering them.
5. **#24636** — merge last, or land it behind its backend companion #18108, so
   the thumbnail retry behaviour meets a server that implements the documented
   "omit `res`" recovery while D1 is open.

## 12. Independent merge readiness

| PR | Verdict | Basis |
| --- | --- | --- |
| #24637 | Ready on code; blocked on CI execution only | Approved at head, 159 targeted tests pass locally, clean merge on main tip, no dependency. One answered-but-unresolved reviewer question |
| #24766 | Ready on code; recommend one browser pass | 127 targeted tests pass locally including the loop-retirement regressions; clean merge with upstream's concurrent `LGraphCanvas.ts` edits. Touches the core render loop |
| #24765 | Ready after answering two review threads | 9 targeted tests pass locally; the video-to-image release gap is a legitimate open question, not a demonstrated regression |
| #24731 | Not ready as-is | Needs a human review, three open threads to answer, and the cost disclosure in S7 recorded in the PR description. 113 targeted tests pass locally; the descriptor contract probe passes on 12 shapes |
| #24636 | Not ready as-is | D1 should be fixed or explicitly accepted; the PR description currently presents "no fallback to full resolution" as a design choice without the deleted-file and 503 consequences measured here |

## 13. Operational disclosures and unverified assumptions

- Review branch: `xmarre/ComfyUI_frontend` →
  `mirror/issue-24775-system-review-20261221`. This file and the review probes
  live there; the final checkpoint commit is recorded at the bottom.
- Worktrees used, all under `D:/temp`: `review-24775-system` (this branch),
  `review-24775-int` (scenario runs), `review-24775-full` (full suite on the
  five-PR tree), `review-24775-base` (base reading), `review-24775-order`
  (merge-order trees). No existing worktree, PR branch, mirror branch, tag or
  the WSL checkout was written to; the local PR refs
  `refs/heads/gh/24637…gh/24766` were fetched read-only from upstream.
- Review probes are scratch evidence, not proposed changes: they are formatted
  for readability, not to the repository's formatter, and they were run in
  detached scratch trees only.
- Environment: Windows, Node/pnpm from the repository store, no ComfyUI backend
  checkout, no ComfyUI server, no browser session. E2E status:
  E2E was not run. The repository's own readiness check,
  `pnpm comfy-test check --distribution local` (Measured in the main checkout),
  reports `❌ ComfyUI backend not running on :8188`, `chromium executable
  missing` with the remedy `pnpm exec playwright install chromium --with-deps`,
  and `⚠️ Node.js v25.2.1 (this repo needs v26.8.2 up to but not including v27)`.
  The Node warning does not affect Vitest, which ran throughout; the blocking
  facts are the absent backend and the absent browser binary.
- Unverified assumptions, each of which would change a conclusion if false:
  that the reported workload runs the backend heads reviewed here; that the
  issue's captures came from the setup it describes; that CodeRabbit threads not
  quoted in section 10 contain no additional defect (review *bodies* were read in
  full, inline threads were sampled by resolution state, not read exhaustively);
  that the Patcher overlay applies whole-PR diffs rather than hand-edited
  variants, since the order-invariance result in section 3 only holds for whole
  diffs.
- Deliberate non-actions: no PR was rebased, no comment was resolved, no CI run
  was requested, no upstream collaborator was contacted.

---

Checkpoint sequence: `git log --oneline mirror/issue-24775-system-review-20261221`
on `xmarre/ComfyUI_frontend`. The tip of that branch after the commit titled
`docs: close the review with the whole-repo suite attribution` is the final
checkpoint for this review; its hash is reported in the handoff message.
Evidence copies: `review-probes/` in this branch — the two probe files with their
run instructions in the file headers, plus `matrix.log` and
`flake-repeat.log` as emitted by the scenario and repeat-count runs.
