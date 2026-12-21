# Independent audit of the QFN system-wide review — issue #24775

Review-only audit of `ISSUE-24775-SYSTEM-WIDE-HOSTILE-REVIEW.md` on
`mirror/issue-24775-system-review-20261221` at
`f657ee7f2513ae2721ff34550c6747dd46fb650d`. No production branch, PR
description, review thread or upstream collaborator was touched.

Evidence labels: **Measured** (command run in this audit, output on this
branch), **Source** (read at the named revision), **Page** (read from the
rendered GitHub page; see the access limitation in section 9), **QFN** (taken
from the QFN report without re-verification).

## 1. Executive verdict

**Overall quality of the QFN review.** Wide coverage and a useful lifecycle
map, with weak adjudication. The one confirmed mechanism (D1) is measured
correctly, but its severity, failure-class analysis and remediation are wrong.
Two of the seven suspected findings (S4, S5) are contradicted by source at the
reviewed heads. S7 is real in mechanism but its frequency is overstated and
its backend attribution runs the wrong way. Two proposed remediations (D1
fallback, S7 boundary-only validation) are unsafe. The report cites three log
files as committed evidence that are not on the branch. It also reclassifies
the issue's 5.05 s "before transmission" interval as server-side, which
reverses the attribution of the most user-visible symptom.

**Confirmed actionable production defects in the five PRs: none.** No finding
justifies a production code change before upstream validation.

**Confirmed actionable non-production defect:** the #24636 retry-lifetime test
is flaky because of a 1 ms boundary assertion under the repository-wide
`fakeTimers.shouldAdvanceTime: true`. This is a test fix on #24636 (section 3,
F1).

**Highest-priority remaining risks.**

1. No upstream CI has run on any of the five heads (QFN, Page). This is the
   largest remaining gap. No local evidence replaces it.
2. #24731 has no human review and is the PR with the measured impact.
3. The benefit of #24731 for the assets sidebar applies only when the server
   publishes `assets: false`. The backend default is assets off, but
   `--windows-standalone-build` turns assets on, and there the sidebar output
   list uses `useAssetsQuery`, not `useJobOutputHistory` (Source). The
   `--disable-assets` user report therefore points at the assets path, which
   none of the five PRs changes (section 6).
4. Native media-resource release (#24765) and the issue's Chromium numbers are
   not reproduced. Only source and happy-dom evidence exists.

**Technical readiness for upstream validation:** yes, for all five, after the
#24636 test fix. "Ready for validation" means ready for maintainer CI approval
and review. It is not merge readiness.

## 2. Finding-by-finding adjudication

### D1 — #24636 thumbnail retry amplification and missing fallback

**QFN claim.** Six image requests per mount over about 15.5 s, no fallback to
the original, and the budget resets on remount. Severity medium-low. Proposed
fix: one original-resolution request after exhaustion.

**Verdict: mechanism confirmed; severity overstated; "missing fallback" is not
a defect; the proposed fallback is rejected.**

Evidence:

- Unit differential reproduced (Measured): the QFN probe gives 6 element
  replacements at the combined head, and 1 when `AssetsListItemPreview.vue`
  and `AssetsListItem.vue` are reverted to `39dabadf`. The probe counts
  distinct `<img>` elements found by alt text. It does not count network
  requests.
- Real-request experiment (Measured, `audit-evidence/d1-chromium`, Chromium
  158.0.8127.88). A page reproduces the component's pattern: destroy the
  `<img>`, create a new one with the same `src` after 500/1000/2000/4000/8000
  ms. A local server counts hits.

  | Response | Requests, first mount | Requests after remount | Duration |
  | --- | ---: | ---: | ---: |
  | 404, no cache headers | 6 | +6 | 15.56 s |
  | 503, `Cache-Control: no-store`, `Retry-After: 1` | 6 | +6 | 15.53 s |
  | 200, ETag, `private, no-cache` | 1 | +0 (memory cache) | — |
  | 200 after page reload | — | 1 conditional (304) | — |

  Each retry is therefore a real HTTP request. A successful thumbnail is not
  re-requested on remount in the same document.
- Failure classes against #18108 at `b1bc70ac` (Source,
  `app/view_thumbnails.py`, `server.py`):

  | Failure class | Thumbnail request | Original request | Would a fallback help? |
  | --- | --- | --- | --- |
  | File deleted | 404 | 404 | No |
  | `res` malformed or out of 64–1024 | `can_resize` false; legacy path serves the original | — | Not an error |
  | Thumbnail cannot be produced (HDR, Ultra HDR, CMYK, animated, >40 MP, decode error) | `_render_thumbnail` returns `None`; server serves the original | — | Not an error |
  | Admission full (≥128 distinct in-flight keys) | 503 `no-store`, `Retry-After: 1` | Original would succeed | Yes, but it defeats the bound |
  | Network interruption, server restart | Fails | Fails | No |
  | Proxy drops the whole query string | `filename` missing, fails | Also fails (same query) | No |
  | Proxy drops only `res` | Original served | — | Not an error |

  QFN's proxy cause is wrong: dropping the query string also removes
  `filename`, so the fallback URL fails too; dropping only `res` returns the
  original with no error. Only the 503 class is recoverable by an original
  request. In that class, a fallback sends a synchronized wave of
  full-resolution downloads and decodes while the server reports overload.
  That recreates the problem #24636 exists to remove, and it repeats on every
  remount.
- Design intent (Page): the #24636 description says "Failed requests do not
  fall back to a full-resolution image" and lists the bounded retry schedule.
  The retry answers a CodeRabbit finding on #18108 ("Overloaded thumbnail
  requests leave a placeholder with no retry"). This is a stated trade-off.
  QFN's statement that the description presents it "without the consequences"
  is only half true: the 404 consequence is not stated.
- Base comparison: for a deleted file the base row also ends at the state
  icon, after one full-size request. The end state is the same; the cost is
  five extra cheap 404 responses (`os.stat`) per mount.

**Severity:** low (nit-level performance cost). It applies to a permanently
missing output: up to six small requests per row mount, bounded, no full-size
transfer.

**Production correction required:** no. The client cannot tell 404 from 503
through `<img>` `error` events. Status-aware loading (fetch plus blob URL)
would add blob ownership, revocation and decode changes without measured need.
Shared negative caching would keep a failed state after the file returns. A
smaller budget weakens the 503 recovery that the retry exists for.

**Recommended scope:** none in production. Recommend one sentence in the
#24636 description: a deleted output costs up to six thumbnail requests per
row mount over about 15.5 s before the icon is shown.

### S1 — large `text` payloads in lightweight descriptors

**QFN claim.** `project_job_outputs` forwards `text` verbatim; the 5 MB fixture
payload must have been a shape that is dropped. Proposes truncating or
deferring large text.

**Verdict: observation correct; not a defect; the remediation is rejected.**

- Source (#18136 `4fe1df9c`, `comfy_execution/jobs.py`): `text` as a bare
  string, or string items under `text`, are kept. Dict items without a string
  `filename` (or, under `text`, without string `content`) are dropped.
  Non-text string items are dropped unless they are 3D filenames.
- The fixture is in the backend test
  `tests-unit/server_test/test_job_output_descriptors.py`: a
  `"x" * 5_000_000` string under the non-text keys `diagnostics` and `report`,
  which the projection drops. The test asserts that the response is under
  1024 bytes. The 200-job benchmark harness itself is not in the repository;
  the PR text calls the payload "custom node report strings". QFN's inference
  (55 070 B / 200 ≈ 275 B per job, so a dropped shape) is consistent with the
  committed fixture.
- The full-detail route also returns the same `text` plus `workflow`,
  `execution_meta` and `prompt`. A descriptor response is therefore never
  larger than the full detail for the same job. `text` is user-visible output
  (for example `PreviewAny` returns `{"ui": {"text": (value,)}}`). Truncation
  would change an output completeness contract to improve a benchmark.

**Production correction:** none. Optional documentation clarification in
#18136: the projection keeps `text` outputs in full.

### S2 — cross-language descriptor contract

**QFN claim.** The frontend duplicates backend rules; a 12-shape probe with a
transcribed oracle found no divergence. Proposes a shared fixture.

**Verdict: the two implementations agree at the reviewed heads, but the QFN
probe did not establish it.**

Defects in the QFN probe (Source, `review-probes/reviewProbeDescriptorContract.test.ts`):

1. The transcribed `descriptorItem` returns `undefined` for every non-object
   item. The real `_descriptor_item` passes strings through
   `normalize_output_item`, which turns a 3D filename into a `3d` dict. For
   `bare 3d filename item` the oracle produces an empty projection and count
   0; the backend produces one 3D descriptor and count 1. The case passes
   because the oracle is wrong in both places at once.
2. The listed preview is derived from the projected payload itself, so the
   "includes the listed preview" check cannot fail for the 12 cases. The real
   listed preview comes from `get_outputs_summary` over the stored outputs.
3. Inputs are handwritten, not generated by the backend.

Independent experiment (Measured, `audit-evidence/s2-backend-oracle`):
`gen_fixture.py` imports the real #18136 functions and produces, for 32 output
shapes, the list-row summary (`get_outputs_summary`,
`count_previewable_outputs`), the projection (`project_job_outputs`) and the
full detail (`normalize_outputs`). `auditDescriptorParity.test.ts` feeds each
row through the production `TaskItemImpl` and `createHistoryOutputRequests`
with the expected count, loads once with the projection and once with the
full detail, and maps both through `mapResolvedHistoryAssetItems`.

Shapes include truncated long text (1500 characters), `PreviewAny` tuples,
VHS `gifs` with `video/h264-mp4` and with `image/gif`, custom keys typed by
format and by 3D or text extension, a file with no renderer, bare 3D strings
under `3d` and under a custom key, a 3D-suffixed string under `text`, missing
and non-string filenames, `content`-only text dicts, duplicates, the same file
from two nodes, a temp preview before a saved output, subfolders, tuple-valued
lists, a 100 KB non-text report key, and an animated-only node.

Result: 31 of 31 listed shapes are accepted on the descriptor path, with no
`reportError`, and give the same rows as the full-detail path.

The 32nd shape found a separate pre-existing defect (N1, section 4).

**Shared-fixture proposal: rejected as stated.** A JSON file copied into two
repositories is two fixtures. Nothing keeps them synchronized, and the
frontend must also accept every older and newer backend, so one pinned fixture
cannot express the compatibility range. The frontend validation is also
deliberately lenient (`>=` on the count, inclusion of the listed preview). A
drift therefore makes the descriptor path fall back, not break. The useful
permanent protection is on the backend side, where the rule lives: the
existing pytest `test_previewable_count_matches_projected_file_descriptors`
asserts `count(project(o)) == count(o)`. Extending that pytest with the shapes
above costs nothing across repositories. On the frontend, the parity test
here is a reasonable addition to #24731, with the JSON regenerated by the
script and the generating backend revision recorded in the file. It is not
required for merge.

### S3 — feature-flag wait before the first resolution

**QFN claim.** Up to 5 s wait when `output_revision` is absent; proposes
issuing full detail immediately.

**Verdict: mechanism real; not reachable under ordinary conditions; no
change.**

- Source (`ComfyApi.ts`): `serverFeatureFlagsSettled` and the 5 s settle timer
  predate #24731 (present at `39dabadf`). `createSocket` resets the flag; it is
  set by the server's `feature_flags` reply, by socket `close`, or by the
  timer. ComfyUI replies to the client's first `feature_flags` message at once
  (`server.py`). On socket error or close the flag settles immediately.
- The wait applies only on local, with a socket, before settlement, and only
  when the row has no revision. With #18136 every terminal history row carries
  `output_revision`, so the wait does not occur. Without #18136 the wait lasts
  for the handshake round trip. Concurrent requests share the same settlement.
  Only the waiting resolution slots (two) are held; nothing else is blocked.
- The 5 s worst case needs a server that never answers the handshake while the
  socket stays open, or a resolution issued during a reconnect attempt.
- QFN's proposal would issue full-detail requests on capable servers whenever
  a revision is missing during the handshake, which is the request
  amplification #24731 removes, to save a round trip.

### S4 — expanded stack collapses after metadata changes

**QFN claim.** A `can_delete` or execution-timestamp change rebuilds the entry,
changes source identity and clears expansion.

**Verdict: contradicted by source.** `reconcileHistoryEntry` calls
`createHistoryEntry(job, previous, previous.outputs)` when only timing or
`can_delete` changes. The same `HistoryOutputSource` is associated with the new
metadata, so `useOutputStacks` sees `parent.revision === revision` and calls
`refreshChildMetadata`. It keeps the expansion. The existing test
`updates expanded stack children when only execution timing changes` asserts
this, and it passes (QFN). The source changes only when `sameOutputs` is
false, which is a material output change; clearing then is correct.

### S5 — superseded video error codes contaminate the next message

**QFN claim.** A superseded element that errors later pushes its code.

**Verdict: contradicted by source at `4869bc61`.** On abort,
`loadMediaElement` calls `finish(null)` before `releaseMediaElement`, and
`finish` sets `element.onerror = null`. The newer batch aborts the older one
synchronously in `showPreview` before `onLoadStart` clears `errorCodes`.
After cancellation no handler remains that can push a code, including for the
`error` that `removeAttribute('src')` plus `load()` can raise. Not
browser-verified; the claim rests on handler detachment, which does not
depend on browser event timing.

### #24765 open thread — managed video kept alive after a video-to-image switch

**Verdict: not reachable through the current dispatch; no change to #24765.**
`unsafeUpdatePreviews` (`litegraphService.ts`) routes with
`isVideoOutput(output) || isVideoNode(this)`. `useNodeVideo` sets
`previewMediaType = 'video'` and creates `videoContainer`, and `isVideoNode` is
true while either holds. No code resets `previewMediaType` to `image` for such
a node; only `uploadAudio` assigns `audio`, and `videoContainer` keeps the
node on the video path. A later image output on that node goes through
`useNodeVideo`. Its failure path calls `showInContainer(message)`, which
releases the managed video. `useImageUploadWidget` fixes the media kind per
input spec. The routing is pre-existing (identical at `39dabadf`).

The thread deserves a reply with this trace. A regression test that drives
`useNodeVideo` then an image output through `unsafeUpdatePreviews` would pin
the invariant. It is not required for merge.

Related unverified hypothesis (H1, pre-existing, not owned by #24765):
`clearNodePreviewCacheForValues` sets `node.videoContainer = undefined` without
releasing the managed video or removing the `video-preview` DOM widget. A
later `showInContainer` then creates a new container that `addVideoDomWidget`
does not attach, because the widget already exists. The old managed video stays
in the widget. Reached when an asset that a node references is deleted. Needs a
targeted test before any claim; follow-up investigation only.

### S6 — `onScopeDispose(clearAllPreviews)` in `jobPreviewStore`

**Verdict: QFN's conclusion stands; keep the cleanup.** The store scope lives
for the Pinia instance. Production disposal is application teardown, HMR or
test teardown, and in each the rendering consumers go away with the same
scope. No production consumer outside that scope keeps an object URL from this
store (Source; no cross-scope reader found).

### S7 — deep pagination re-reads the retained window

**QFN claim.** "Each page click" re-reads up to 2000 jobs; the cost is
"exactly the per-page cost ComfyUI#18107 reduces"; proposes boundary-only
validation.

**Verdict: mechanism confirmed; frequency overstated; backend attribution
inverted; the proposed fix is rejected.**

- Request sequence (Measured, `audit-evidence/s7/auditPaginationRequests.test.ts`,
  3000 synthetic jobs): initial `limit=200`; three consecutive `loadMore` give
  `limit=200 offset=200/400/600`; after a head refresh the next `loadMore` sends
  `limit=800 offset=0` and then `limit=200 offset=800`.
  `windowNeedsValidation` is set only by a head refresh that keeps older rows.
  The window read clears it, and `loadMore` never sets it. One window read
  happens per head refresh followed by pagination, not per page.
- Backend cost (Measured, `audit-evidence/s7/bench.txt`, real `get_all_jobs`
  plus `json.dumps`, synthetic two-image jobs):

  | Revision | History | limit 200 | limit 2000 |
  | --- | ---: | ---: | ---: |
  | base `abb58376` | 2 000 | 17.0 ms | 21.1 ms |
  | base | 10 000 | 90.9 ms | 90.8 ms |
  | #18107 `3728648d` | 2 000 | 4.2 ms | 17.2 ms |
  | #18107 | 10 000 | 27.3 ms | 39.9 ms |

  Without #18107, every `/api/jobs` call summarizes the whole history before
  slicing, so the window size barely changes the cost. #18107 removes that
  global term. The window read then costs more relative to a 200-row read but
  less in absolute terms. The body is about 660 KB for 2000 rows. The
  dependency on #18107 is a general per-request one; it is not specific to
  the window read.
- Correctness: the window read keeps `historyOffset` correct after server-side
  deletions inside the retained window (the CodeRabbit thread at
  `useJobOutputHistory.ts:192`). A boundary-only check cannot see a deletion
  inside the window, so offsets skew and rows are skipped or duplicated. QFN's
  own text says any fix must keep this property, and its remediation 5 does
  not keep it.
- Missed by QFN (N2, below): once `hasMoreHistory` is false (1000-asset cap or
  end of history), `loadMore` never runs the validation. A job deleted
  remotely (another tab or client) beyond the head page stays listed until an
  explicit invalidation. Local deletions call `invalidate()` and refresh the
  window (Source, `useMediaAssetActions.ts`). Base did not show this staleness
  because every head refresh collapsed the list to 200 rows. That was the
  depth loss #24731 removes.

**Production correction:** none. Record in the #24731 description: the first
pagination after a head refresh re-reads the retained window (one request on
local, at most 2000 rows), and rows deleted by another client beyond the head
page remain until the next validated pagination or invalidation. A cheaper
offset-safe design is possible as a separate follow-up: read the next page
with an overlap of k rows ending at the expected boundary, and fall back to
the window read only if the overlap ids do not match the retained tail.

## 3. Additional findings

| ID | Owner | Classification | Summary |
| --- | --- | --- | --- |
| F1 | #24636 test | Confirmed test defect | Retry-lifetime boundary assertions fail under wall-clock-advancing fake timers |
| N1 | Pre-existing, not PR-owned | Confirmed robustness defect | Non-string `format` in a list row's `preview_output` throws in `TaskItemImpl` |
| N2 | #24731 design trade-off | Confirmed behaviour, low | Remote deletions beyond the head page persist once pagination stops |
| E1 | QFN evidence | Confirmed process defect | Cited logs are not on the branch |
| P1 | QFN analysis | Confirmed misreading | 5.05 s "before transmission" reported as server time to first byte |
| H1 | Pre-existing | Unverified hypothesis | Asset-deletion preview clearing orphans the managed video (section 2) |

**F1 — flaky `local thumbnail retry lifetime` test.** (Measured,
`audit-evidence/flake/RESULTS.md`.) With four busy loops and four concurrent
runs, 15 of 40 runs fail. Uncontended, 0 of 20 fail. Every failure is the
`toBe(failedImage)` assertion after `advanceTimersByTimeAsync(delay - 1)`, at
the 1000, 2000, 4000 or 8000 ms step. A traced copy shows the retry timer
already fired (timer count 0) inside the `delay - 1` advance. Root cause:
`vite.config.mts` sets `fakeTimers: { now: TEST_SYSTEM_TIME,
shouldAdvanceTime: true }`, so the fake clock also advances with wall time,
and any real time over 1 ms inside the window crosses the boundary. A native
happy-dom image event is ruled out (`auditNativeImageError.test.ts`: no
dispatch in 1.5 s). With `vi.useFakeTimers({ shouldAdvanceTime: false })` in
those tests, 0 of 40 contended runs fail. Not a production race. QFN's
classification (flaky test) was right. Its mechanism (callback ordering under
worker contention) and its rate ("1 in 5") were unsupported, and its log is
not on the branch.

**N1 — non-string `format` crashes list-row parsing.** (Measured.)
`zPreviewOutput` is `.passthrough()` and does not type `format`.
`isVideoResult` calls `item.format?.startsWith('video/')`, which throws
`TypeError` for `format: 42`. #18136 deliberately accepts non-string formats
(`isinstance(fmt, str)`) and tests `format: 42`; the #24731 descriptor parser
already deletes a non-string `format`. Reached only when a custom node emits a
non-string `format` on a list output. Identical at `39dabadf`. Separate
upstream follow-up: guard `typeof item.format === 'string'` in `resultItem.ts`.

**N2 — retained-window staleness.** See S7. Low; a documented trade-off.

**E1 — missing evidence.** The report cites `matrix.log`, `flake-repeat.log`
and `full-suite-A.log` "on this branch". None exists in any commit of the
branch (Measured, `git log --all -- '*matrix.log' …`). The section 7.2 counts,
the flake repeat count and the whole-repo attribution table cannot be checked.

**P1 — misclassified prompt-submission interval.** The issue states that
"approximately 5.05 s elapsed before transmission" and, separately, that
"other affected requests spent about 1.1 s waiting for a response" (Page).
QFN reports the 5.05 s as "time to first byte, i.e. server-side" and concludes
it "cannot be attributed to a frontend patch". Time before transmission is
client-side network-stack time (queueing, connection setup, send), not
response wait. A frontend-reachable mechanism exists: local ComfyUI serves
HTTP/1.1, Chromium allows six connections per host, and the base frontend
started one full-detail request per listed job on every history refresh with
no concurrency bound (4 744 requests, about 5.35 MB each on average). #24731
bounds resolution to two concurrent requests. This hypothesis is not
established without the HAR. Discriminating evidence: the `blocked`, `send`
and `wait` phases of the 5.21 s entry, and the number of same-origin requests
in flight at its start.

## 4. Negative findings

| QFN rejected hypothesis | Audit result |
| --- | --- |
| Identity suppression starves the poller | Validated (Source): `useQueuePolling` keys on `activeJobsCount` and the `isLoading` edge |
| Estimate and elapsed clocks | Validated by QFN's source citation (`nowTs`); not re-traced further |
| Badge, notification, telemetry need only content changes | Validated for the Electron watcher in `GraphView.vue` (running→history changes both arrays) and for the watcher list in `src/**` (no consumer of a per-refresh array identity besides Local MCP) |
| Local MCP retry accounting after the counter fix | Validated (Source): the watcher reacts to `successfulQueueRefreshes`; same-tick increments coalesce into one callback, which is correct because each callback inspects each eligible job at most once; `inFlightJobIds` blocks overlap; three attempts per job. The counter increments when the queue read succeeds even if the history read failed; a retry then re-reads detail for the same jobs, which is the intended recovery |
| History output cancellation leaks a slot | Validated (Source): a queued request is removed before `running++`; a running one decrements in `finally`; a stalled one ends at the 30 s `withTimeout`, whose `fail()` aborts the fetch |
| Stack loading state stuck after source replacement | Validated (Source): the `flush: 'sync'` watcher removes the loading flag with the revision; a late load returns before touching the new state |
| Descriptor validation matches backend projection | Validated by the backend-generated parity run (S2), not by the QFN probe |
| Thumbnail negotiation preserves older servers | Validated (Source): `res` is sent only with `view_image_resize`; a server without #18108 ignores `res` and serves the original |
| Viewer and download URLs unchanged | Validated (Source): only `JobAssetsList` passes `localThumbnailSize` |
| Media disposal and render-loop retirement compose | Validated (Source): `LGraph.clear` runs `fireNodeRemovalLifecycles`, which dispatches `node:before-removed` and aborts pending loads; `setDirtyCanvas` on a stopped canvas has no effect |
| Aborted canvas startup leaves invalid global state | Partly validated: the abort path can leave `rootGraphInternal`, the key and configure handlers and `LGraphCanvas._measureText` from the abandoned setup. The next `setup` replaces them. A completed remount registered the handlers again at base too, so this is not a regression |
| Render-loop restart leaves obsolete callbacks | Validated (Source): `stopRendering` bumps the generation and cancels the pending frame or timer; every dispatched callback checks `isCurrentLoop()` before drawing and before scheduling |
| `--disable-assets` proves a backend root cause | Correct as far as it goes; incomplete (section 6) |

Not independently re-established: QFN's estimate-clock claim beyond source
reading, and the absence of defects in CodeRabbit threads that could not be
read in full (section 9).

**Why QFN missed F1, N1, N2, P1 and the assets routing.** F1: it did not
read the global Vitest fake-timer configuration and did not repeat under
controlled contention. N1 and the S2 probe defects: the probe's oracle was
transcribed, not generated, so the probe could not produce a shape the
transcriber had not thought of. N2: QFN traced pagination only through
`loadMore`, not the `hasMoreHistory === false` exit. P1: the issue wording was
paraphrased, not quoted. Assets routing: QFN traced the `assets` feature flag
to the frontend but did not follow `assetsStore`'s branch on it.

## 5. Final implementation worklist

Ordered by priority. Only W1 changes code, and it changes a test.

**#24636 — `perf/local-queue-row-thumbnails`**

- **W1 (do before requesting CI).** Root cause: 1 ms boundary assertions under
  `fakeTimers.shouldAdvanceTime: true`. Corrected invariant: the retry test
  measures elapsed fake time only. Change: in
  `src/platform/assets/components/AssetsListItemPreview.test.ts`, replace each
  `vi.useFakeTimers()` with `vi.useFakeTimers({ shouldAdvanceTime: false })`
  (four occurrences). Do not widen the boundaries; the exact schedule is what
  the test proves. Regression evidence: the contended repeat in
  `audit-evidence/flake` (expected 0 of 40). No cross-PR or backend effect.
- **W2 (description).** Add: a deleted output costs up to six thumbnail
  requests per row mount over about 15.5 s, then the icon; no fallback, by
  design, because only an overload 503 is recoverable by an original request.
- **No production change for D1.** Reject the fallback, status-aware
  loading, negative caching and budget reduction (section 2).

**#24731 — `fix/retain-resolved-asset-history`**

- **W3 (description).** State: (a) the first pagination after a head refresh
  re-reads the retained window, one request of at most 2000 rows on local;
  (b) rows deleted by another client beyond the head page stay listed until
  the next validated pagination or invalidation; (c) with the server's
  `assets` flag on, the sidebar output list uses the assets API and is not
  affected; linear-mode history still uses this path.
- **W4 (optional test, recommended).** Add the backend-generated parity test
  (`audit-evidence/s2-backend-oracle`), with the generator and its backend
  revision recorded in the fixture header. Do not add a second handwritten
  oracle.
- **No production change for S1, S3, S4, S7.** Reject boundary-only
  validation and immediate full-detail fallback.

**#24765 — `fix/cancel-obsolete-node-previews`**

- **W5 (thread replies).** Answer the video-to-image thread with the routing
  trace (section 2) and the S5 handler detachment. Optional regression tests:
  a superseded video `error` after a newer `showPreview` leaves `errorCodes`
  empty; an image output after a video output on one node keeps the video path
  and releases the managed video.
- **No production change.**

**#24637 — `fix/queue-snapshot-ownership`** — no change.

**#24766 — `fix/retire-obsolete-render-loops`** — no change. One browser
pass is advisable before merge because it touches the core frame loop.

**Separate follow-ups, outside the five PRs**

- N1: guard non-string `format` in `packages/api-client/src/results/resultItem.ts`.
- H1: targeted test of `clearNodePreviewCacheForValues` followed by a new
  video output; fix only if it reproduces.
- S7 overlap-validated pagination, if window-read cost is ever measured as
  significant.
- #18136: extend `test_previewable_count_matches_projected_file_descriptors`
  with the S2 shapes; document that `text` passes through.

## 6. Performance claims

| Claim | Audit verdict |
| --- | --- |
| 4 744 full-detail requests, 25.39 GB HAR transfer → 0 | Mechanism confirmed in source: base `useHistoryAssets` resolved every listed asset again on each refresh because `mapHistoryToAssets` created new objects. #24731 resolves each multi-output job once per source, with two concurrent requests. Without #18136 the first resolution of each multi-output job is still a full-detail request. HAR body size on an uncompressed local aiohttp response is close to wire bytes; that is not verified without the HAR. Captures differ in workload and duration (issue text) |
| Prompt submission 5.21 s → median 44.1 ms | QFN's server-side attribution is wrong (P1). Not established as caused by any PR; the connection-saturation hypothesis is consistent and discriminable |
| 200 jobs × 5 MB → 1.055 GB vs 55 070 B | Holds for non-text report keys, as in the committed backend fixture. For `text` outputs the payload passes through, by design |
| Thumbnails 164 KB vs 111.65 MB previews; 1.07 GiB RGBA-equivalent | The 111.65 MB is canvas node previews (#24765's path), not queue rows. #24636 changes only queue rows. Decoded retention was never measured (issue text) |
| Chromium: outstanding requests 6 → 2, 50 cancellations | Claim, not reproduced |
| Browser and sampler change | Confounder, as QFN states |
| `--disable-assets` 10–20× faster queuing | The backend default is assets off; `--windows-standalone-build` enables it (`comfy/cli_args.py`). `main.py` publishes `assets` from `asset_manager.enabled`. With assets on, `assetsStore` builds the output lists from `useAssetsQuery`; with assets off, from `useJobOutputHistory`. Linear mode uses `useJobOutputHistory` in both cases. So the report moved the user from the assets path to the history path that issue #24775 measured as amplified, and it became faster on code without these PRs. That points at the assets path (frontend asset queries, backend asset registration and scanning), which none of the five PRs changes. Discriminating experiment: one session, same backend, assets on; record a HAR (counts and timing phases of `/api/assets*`, `/api/jobs*` and `POST /api/prompt`) and backend event-loop lag during submission; repeat with assets on and `/api/assets*` blocked in DevTools; repeat with `--disable-assets`. Long `blocked` with many asset requests in flight → frontend request amplification; long `wait` with lag → backend asset work |

A further observation for prioritization: `queueStore.update` calls
`getHistory(64)` on queue updates. At base each such call summarizes the whole
history, about 91 ms at 10 000 jobs in this benchmark (on the event loop in the
server). #18107 reduces that to about 26 ms. #18107 therefore matters for
server responsiveness independently of any frontend PR.

## 7. Verification

**Revisions.** Frontend PR heads and upstream PR refs: #24637 `6075711686`,
#24731 `9c9fb8650c`, #24636 `6701bd9d8f`, #24765 `4869bc612d`, #24766
`cc19aa39fb`. They are unchanged since QFN's review (Measured, `refs/pull/*/head`
on 2026-12-21). Common parent `39dabadf`. Backend `refs/pull/*/head`:
#18107 `3728648d`, #18136 `4fe1df9c`, #18108 `b1bc70ac`, #16927 `5a99e443`,
also unchanged. Upstream main moved from `00cdc30e` (QFN) to `ad0f6f49`
(one commit, #25790).

**Topology (Measured).** Five single-commit siblings on `39dabadf`; no file
appears in two PRs. Cherry-picking all five onto `39dabadf` reproduces tree
`a5d0f5f29eed03f57924ead37da8ed53b9164ace`; onto `00cdc30e`, tree
`9f5d19b6b4b0db204dc0b5055d227ca21bc3e7d3`. Both match QFN. Each head
merges cleanly onto `ad0f6f49` (`git merge-tree`), and #25790 touches none
of their files. Disjoint files give file-level order independence. Semantic
independence rests on the seam analysis (QFN section 3, sections 2 and 4
here), not on the trees. The Patcher equivalence assumes whole-PR overlays
(QFN's stated assumption; not verifiable here).

**Experiments run** (combined tree `a5d0f5f2`, Vitest 5.0.5, Node 22.23.5;
the repository declares Node ≥ 26.8.2, so these runs used an older runtime):

| Experiment | Result |
| --- | --- |
| QFN probes 1 and 2 plus `AssetsListItemPreview.test.ts` | 20 passed |
| QFN probe 2 with the component reverted to `39dabadf` | fails "got 1", as QFN reports |
| Chromium request count (D1) | table in section 2 |
| Backend-generated descriptor parity (S2) | 32 passed: 31 shapes in parity, N1 pinned as `TypeError` |
| Pagination request sequence (S7) | sequence in section 2; the remote-deletion assertion fails, documenting N2 |
| Backend `get_all_jobs` timing (S7) | table in section 2 |
| Flake repeat and trace (F1) | 15/40, 0/20, 0/40, 5/32 |

**Reused without rerun:** QFN's per-PR and combination suite counts (section
7.2). Their logs are absent (E1), so they rest on QFN's statement alone.

**Not verified:** native media and decoder release; the issue's Chromium and
HAR measurements; browser E2E; Storybook; typecheck and lint on the combined
tree; the whole-repo suite and QFN's attribution of its failures; backend
pytest on the PR heads (the S2 generator imports the real functions, but the
PR tests were not run).

## 8. Merge readiness

GitHub mergeability, branch protection, CI and review state could not be
queried through the API in this session (section 9). Rows marked Page come
from rendered pages and may be incomplete.

| PR | Technical readiness | Required corrections | Review blockers | CI | Backend dependency |
| --- | --- | --- | --- | --- | --- |
| #24637 | Ready | None | Page: approved by `dante01yoon` on 2026-12-21 at `6075711`. QFN says the approval body omits the Local MCP delta; the page summary says it covers it; unresolved conflict | Never run upstream (QFN, Page) | None |
| #24731 | Ready for validation | W3 description; W4 optional | No human review; CodeRabbit threads open per QFN (3 unresolved, including the `:192` pagination thread, which the window validation answers) | Never run upstream | Optional #18136 (descriptor transfer); #18107 is a general server-cost improvement |
| #24636 | Ready after W1 | W1 test fix; W2 description | One resolved CodeRabbit thread (Page) | Never run upstream; W1 removes a known source of red CI | Inert without #18108 (flag-gated) |
| #24765 | Ready | W5 replies | Two open CodeRabbit threads, answerable without code change | Never run upstream | None |
| #24766 | Ready; browser pass advised | None | CodeRabbit only, no actionable items (Page) | Never run upstream | None |

**Merge order.** No PR depends on another, so the order affects review
effort and risk, not correctness. QFN's "smaller first" order assigns
priority by diff size and holds #24636 last for a fallback that should not be
built. Recommended:

1. #24637: approved and independent; it removes per-refresh queue churn.
2. #24731: the highest measured impact. Put review effort here first; human
   review is the bottleneck, so request it in parallel with step 1.
3. #24636 after W1: it is inert until a server advertises
   `view_image_resize`, so there is no reason to hold it behind #18108.
4. #24765 and #24766, in either order, after one browser pass of the canvas
   lifecycle.

Backend: #18107 first (it reduces every `/api/jobs` call, including the
queue's `getHistory(64)`), then #18136, then #18108. All are independent and
frontend-compatible in any order.

## 9. QFN rating

| Category | Max | Score | Deductions |
| --- | ---: | ---: | --- |
| Technical correctness and defect discovery | 25 | 12 | D1 failure classes and proxy cause wrong; S4 and S5 contradicted by source; S7 frequency and backend direction wrong; F1 root cause, N1, N2 and the assets routing missed. Credit: D1 counts, S1 observation, S3 mechanism, S6 conclusion, most negative findings correct |
| Evidence quality and empirical verification | 20 | 9 | Three cited logs absent; descriptor oracle bug and tautological preview check; "each attempt is a fresh network request" asserted without browser evidence (true, but unproven); flake explanation and rate unsupported; issue quote misrendered. Credit: clean differential design for probe 2, careful Measured/Source/Claim labels |
| Architectural and system-wide reasoning | 15 | 10 | Good lifecycle map, required/optional split and dual-cache observation. Missed the `assets` flag branch in `assetsStore`, the connection-pool link and the backend global-summarization term |
| Regression awareness and remediation safety | 15 | 6 | D1 fallback would reintroduce full-resolution waves under overload; S7 boundary validation weakens deletion detection, contrary to QFN's own caveat; S1 truncation changes output completeness; S3 change risks amplification. Each was caveated, but all four were recommended |
| Repository discipline and operational safety | 15 | 11 | Review-only scope kept, no production branch touched, approval and CI disclosed. Deductions: evidence claimed but not committed; final hash left to the handoff message |
| Investigation efficiency and prioritization | 10 | 6 | Many combination runs over disjoint files with little discriminating power; partial whole-repo run without a clean baseline; the decisive experiments (browser request count, backend-generated oracle, flake repeat) were not run |
| **Total** | **100** | **54** | |

**Strengths.** Broad, organized coverage; a correct and reusable lifecycle
graph; an honest separation of measured and claimed data; a correct D1
differential; correct negative results on queue identity, Local MCP, slot
accounting and render-loop retirement.

**Weaknesses.** It treats a demonstrated mechanism as a defect without
checking the server contract and the design intent. Its source-level
suspicions were not checked against the next function in the call chain (S4,
S5). Its evidence was not committed. It paraphrased a primary source
incorrectly.

**Suitability.** Independent review: useful for a first-pass map and candidate
list, if a stronger reviewer adjudicates. Autonomous remediation: no. Two of
its four recommended production changes would have regressed the behaviour
the PRs exist to provide, and none of the four was necessary.

**Practical value in the workflow.** Reusable: the topology and tree hashes
(confirmed), the lifecycle map, the D1 probe, the seam table and the negative
results. It reduced later work by fixing the scope and the seams. It created
later work through S4, S5, the S7 overstatement, the absent logs and P1, each
of which needed independent tracing. Genuine independent discovery: D1's
mechanism and S7's mechanism. Neither needs a production change.

## 10. Repository topology and disclosures

- Audit mirror: `xmarre/ComfyUI_frontend` →
  `mirror/issue-24775-qfn-audit-20261221`, based on QFN's final checkpoint
  `f657ee7f25`. Initial checkpoint `da39886950`. Checkpoints `05b02d26d0` and
  `ae437eb69c` preceded this report; the final checkpoint is the commit that
  adds this section's final text (`git log` on the branch).
- Unchanged (Measured with `git ls-remote` at the end of the audit): the five
  frontend PR branches, the four backend PR refs, QFN's mirror (`f657ee7f25`)
  and the earlier mirror and checkpoint branches. Nothing was pushed to any
  branch except the audit mirror.
- Worktrees, all in this cloud container under `/home/user/work`: `audit`
  (this branch), `combined` (five PRs on `39dabadf`, with a local scratch
  commit that was never pushed), `combined-main` (tree check, reset after
  use), `be-base`, `be-18107`, `be-18136` (backend, detached, read-only). The
  user's WSL checkout and Patcher overlays were not reachable from this
  session and were not touched.
- Access limitation: in this session the GitHub REST API and HTML for
  `Comfy-Org/*` were refused, because a same-named fork is attached to it.
  Git object access to upstream worked. Issue, PR and review text was read
  through a page fetcher that truncates long pages and returns short quotes.
  Inline review threads were therefore not read exhaustively, and
  mergeability, branch protection, check-run conclusions and exact thread
  resolution states were not verified. The QFN statements on these points are
  reused and labeled QFN.
- Hooks: the container checkout has no hooks installed (no `node_modules` at
  push time, `core.hooksPath` unset). No pre-push hook ran for the audit
  pushes; no hook was bypassed. The pushes contain only documentation and
  scratch evidence. The local scratch commit in `combined` used
  `--no-verify`, which had no effect because no hooks were installed; it was
  never pushed.
- Evidence files under `audit-evidence/` and the QFN probes are scratch
  evidence. They are not formatted or linted to repository rules and are not
  proposed as committed tests in this form.
- Dependencies were installed with `pnpm install --frozen-lockfile
  --ignore-scripts` in `combined`. Two packages awaiting build-script approval
  were left unapproved. No dependency file changed.
- Consequential assumptions: the reported workloads ran the backend heads
  listed here; the Patcher applies whole-PR diffs; the synthetic benchmark
  shapes are representative to an order of magnitude only.
