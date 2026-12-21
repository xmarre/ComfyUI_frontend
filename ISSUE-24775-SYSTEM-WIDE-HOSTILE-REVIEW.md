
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
| #24765 + #24766 | both | matrix log |
| #24637 + #24731 | queue + assets union, 12 files | matrix log |
| #24731 + #24636 | assets + URL union, 10 files | matrix log |
| #24637 + #24636 | queue + URL union, 6 files | matrix log |
| All five on `39dabadf` | union of 16 files | 315 passed |
| All five on `upstream/main` `00cdc30e99` | union of 16 files | matrix log |
| `upstream/main` alone, control | same union | matrix log |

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
