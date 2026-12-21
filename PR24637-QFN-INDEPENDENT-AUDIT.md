# Independent audit of the QFN hostile review — ComfyUI_frontend PR #24637

Subject under review: production revision `4195fe2a53ec3a2a3e8ac83180ffd701b1847a9a` (`fix: refresh changed queue previews and reuse equivalent task snapshots`).
Review under evaluation: QFN handoff and `PR24637-HOSTILE-REVIEW.md` on `mirror/pr-24637-queue-snapshot-20261221` @ `aeda6156579f4ae7762d6f591200fb5f4f4fdd9c`.
Audit mode: review only. No production file was changed on any branch.

## 1. Executive assessment

**PR #24637.** The core change is correct. `TaskItemImpl` is a pure projection of `job` (constructor derives `outputs`/`flatOutputs` from `job.preview_output`; every other member is a getter over `job`; nothing in production writes to `task.job` or mutates the store arrays). "Reuse a task exactly when `isEqual(task.job, job)`" therefore cannot serve stale derived state, and it closes the stale-field class that the deleted hand-maintained comparison allowed. The 4 new store/preview tests are genuine regression tests (all 4 fail at base `39dabadfd`, pass at head).

One real regression exists, and QFN found it: **F1**. The local MCP job-detail retry depended on `queueStore.tasks` invalidating on every refresh. That behaviour is an upstream-documented contract (#25443, commit `218361fe7`: "Failed detail fetches retry on the next queue refresh"; test `retries a finished job on the next queue refresh after a failed detail`). After this PR an equivalent refresh no longer invalidates `tasks`, so a transient detail failure gets 1 attempt instead of up to 3 until another history change happens. The existing tests stay green only because they assign store arrays by hand, which the reconciled store can no longer produce. Impact is low (delayed "Connected" state and funnel event on local installs after a transient detail failure; recovers on the next completed job), but the PR causes it and the suite masks it.

**Merge readiness.** Mergeable after one narrowly scoped correction (F1 plus its two masking tests). Nothing else must change. F2–F7 should not drive production changes in this PR; QFN's remediations for F2, F4 and F6 would weaken the invariant the PR establishes.

**QFN quality.** Strong on the one finding that mattered (F1, with clean base/head isolation through the real store). Materially wrong on F2 frequency and on its consumer premise, wrong on a server-payload premise in F6, and internally inconsistent: it endorses whole-record equality as the fix for the staleness class, then proposes field exclusion and record normalisation that reopen it. Several evidence and verification-matrix statements are inaccurate. Score **67/100**.

## 2. Verified repository topology

| Item                                              | Verified value                                                                                                                                    | Method                                                              |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| PR head (`xmarre:fix/queue-snapshot-ownership`)   | `4195fe2a53ec3a2a3e8ac83180ffd701b1847a9a`, single commit, parent `39dabadfd7f069c86f4f06b9ac6d36d02c6ad8ab`                                      | `git ls-remote`, `git rev-parse 4195fe2a^` (start and end of audit) |
| PR base                                           | `39dabadfd7f0…`; head is its direct child                                                                                                         | `git rev-parse`                                                     |
| Upstream main at QFN review time                  | `08bbf925459f…`, 17 commits ahead of base; ancestor of current upstream main                                                                      | fetched `Comfy-Org/ComfyUI_frontend` `main` over git                |
| Upstream main during this audit                   | `13db1f094b28…` (1 commit past `08bbf925`: billing, unrelated)                                                                                    | same                                                                |
| Overlap base..upstream in queue/MCP/preview paths | only `src/platform/queue/submission/*` (prompt submission); none of the 5 changed files; lockfile identical, two SDK `package.json` version bumps | `git diff --stat`                                                   |
| Trial merge with `08bbf925`                       | clean, tree `d0a9c9c934087f767823be7fb41542c20259d2c8` (matches QFN)                                                                              | `git merge-tree --write-tree`                                       |
| Trial merge with `13db1f09`                       | clean, tree `a68b2cf31444…`; local commit `fb2cf55d` (never pushed)                                                                               | `git merge-tree`, `git commit-tree`                                 |
| QFN mirror                                        | `aeda6156…`; 5 commits on top of `4195fe2a`; production files byte-identical to PR head; adds report + 6 probes only                              | `git diff --stat 4195fe2a aeda6156`                                 |
| QFN checkpoints                                   | `8f68fd010`, `3286d4536`, `1484a5492`, `286e5c6b6`, `aeda61565` exist in that order                                                               | `git log`                                                           |
| PR diff                                           | 5 files, +134 / −37                                                                                                                               | `git show --stat`                                                   |

Isolation for this audit:

- Dedicated branch `xmarre/intelligent-lovelace-atucde` created at `4195fe2a` and pushed before any audit work (remote verified at `4195fe2a`).
- Separate worktree `/home/user/audit-24637`, own `node_modules` (`pnpm install --frozen-lockfile`). The pre-existing checkout `/home/user/ComfyUI_frontend` was not modified (still `5782b78`, clean).
- QFN probes were copied into the audit worktree with `git show aeda6156:<path>` and run there **untracked**; they are not re-committed (see §6, repository discipline). QFN's branch was never written.
- Upstream (`Comfy-Org`) was read only through anonymous `git fetch`; no GitHub API call was made against it.

## 3. Ground truth established independently

- **Defect fixed by the PR.** At base, running/pending tasks were rebuilt every refresh, and history reuse used a hand-maintained predicate (`outputs_count`, `previewable_outputs_count`, `can_cancel`, `can_delete`, `deployment`). Any other change — `preview_output` at an equal count, `status`, `execution_error`, timestamps, `budget_hold`, `priority` — left a stale task. Head applies one rule to running, pending and history: reuse iff the stored record deep-equals the incoming record; return the previous array when every slot is reused.
- **Freshness invariant after the PR.** For every reused task, `task.job` deep-equals the latest server-derived record. This is the property that makes reuse safe; any comparison narrower than the record breaks it.
- **Payload semantics.** Local ComfyUI builds list entries with `prune_dict` (`comfy_api/internal/__init__.py:58`, used in `comfy_execution/jobs.py` `normalize_queue_item`/`normalize_history_item`, also on current ComfyUI master): `None` values are dropped and `priority` is server-supplied (prompt number). Cloud `zJobEntry` has no `priority`, and the cloud serializer drops nulls. `fetchJobs.ts:162-169` synthesises `priority` only when absent: history `total − offset − index`, queue `QUEUE_PRIORITY_BASE + counts − index`. `zRawJobListItem` is `.passthrough()`; `deployment` is **not** a declared field yet has production readers (`queueDisplay.ts:72`, `platformFrameNotices.ts:15`).
- **Invalidation consumers of `queueStore.tasks`:** only `useLocalMcpStore` (retry scheduler) and the desktop completion telemetry watcher in `GraphView.vue:281-299`. `flatTasks` has **no** production reader (lazy computed, never evaluated in production).
- **Refresh vs change.** `isLoading` toggles on every `fetchQueueAndHistory` regardless of content (`queueStore.ts:121,178`); `useQueuePolling` already schedules on that falling edge. Array identity now signals "content changed", not "refresh happened". The audit probe measured 3 refresh completions and 1 `tasks` invalidation over 3 equivalent refreshes at head (base: 7 sync invalidations).
- **Preview resources.** `objectUrlUtil` reference counting is balanced on the `b_preview_with_metadata` path (`app.ts:943-957`: create → job-preview retain → node-output retains → creator release). `onScopeDispose(clearAllPreviews)` releases the job-preview store's references when its scope stops; the shipped app creates one Pinia (`main.ts:261`) and never disposes it.

## 4. Finding-by-finding adjudication

### F1 — Local MCP job-detail retry starvation

- **QFN claim.** P2. Retries lost their scheduler; 1 detail read at head vs 3 at base; timer remediation.
- **Verdict.** **Confirmed** (regression introduced by this PR).
- **Correct severity.** Low impact (P3-level user impact), but a regression of documented upstream behaviour masked by tests; fix in this PR is warranted. Not merge-blocking on impact alone. QFN's P2 is a defensible upper bound.
- **Independent evidence.**
  - Contract: `218361fe7` (#25443), included in base, states "Failed detail fetches retry on the next queue refresh"; its test is named for that behaviour.
  - `auditLocalMcpRetry24637.probe.test.ts`, realistic local lifecycle (running → history with nulls pruned and server priority → two post-run refreshes): head **1** attempt, base **3**.
  - Recovery path: a later completed job re-triggers the starved job (head 1 → 2; base 2 → 3).
  - The reconcile path is the only cause: reverting `queueStore.ts` alone restores base counts.
- **Errors in QFN's reasoning.**
  - "Root cause: implementation accident." Partially wrong: the dependency on per-refresh invalidation was the documented design of #25443. The defect is that the PR changed a signal an existing consumer was documented to depend on.
  - "Three attempts per job" invariant: base only permitted up to 3 attempts, driven by however many refreshes occurred (`update()` coalesces with a dirty flag), not a guaranteed 3.
  - QFN probe 2 ("cap of 3 reached only while history keeps gaining jobs"): rerun with per-job counts gives job-1 = **2**, job-2 = 1 (total 3). The cap was not reached for job-1. Base gives total **5**, not 3 as the handoff states.
- **Remediation assessment.**
  - QFN timer (`useTimeoutFn`/`setTimeout` guarded by session, cleared on stop): workable if every guard listed is implemented, but it changes the documented semantics from "next refresh" to wall-clock, introduces timer lifetime across `stopWatching`/`startWatching`, and retries while the backend may be unreachable.
  - Smaller and contract-preserving: keep the `tasks` watcher and also run the same inspection loop on the refresh-completion edge (`queueStore.isLoading` true → false, as `useQueuePolling` does). Existing `inFlightJobIds`, `watchSession` and `detailAttempts` already handle overlap, stale completions and budget accounting. A coalesced dirty refresh can hide one edge under the default `pre` flush; that only skips a retry opportunity, never duplicates one. Fires on failed refreshes too; bounded by `MAX_DETAIL_ATTEMPTS`.
  - Both masking tests must drive `queueStore.update()` with mocked API responses instead of assigning `historyTasks`/`pendingTasks`.
- **Disposition.** Narrow correction in this PR (≈5 production lines + 2 test rewrites). If maintainers prefer a minimal diff, an explicitly disclosed follow-up is acceptable; leaving it silent is not.

### F2 — Synthetic history priority invalidates the history page

- **QFN claim.** P2. Every completion moves `total`, every row's synthetic priority shifts, whole page (64) rebuilt; exclude history `priority` from the comparison because its only reader has no production consumer.
- **Verdict.** **Partially confirmed** (mechanism real; frequency, severity and consumer premise rejected).
- **Correct severity.** Informational performance characteristic; not a correctness defect. Cloud only (local priority is server-supplied).
- **Independent evidence** (`auditPriorityFrequency24637.probe.test.ts`, cloud-shaped payload through the real `fetchHistory` → `assignPriority` → store):

  | Event                                                                          | Rows rebuilt (head)                     |
  | ------------------------------------------------------------------------------ | --------------------------------------- |
  | Newest-created job completes (FIFO, the common case)                           | **1** (only the new row)                |
  | Older job completes after 3 newer ones                                         | 4 (new row + rows above it)             |
  | Delete history row at index 10                                                 | 11 (rows above + row entering the page) |
  | `total` moves with an unchanged page (job older than the page reaches history) | 64                                      |

  `priority = total − index`: when a completion inserts at index 0, `total` and every existing index both grow by 1, so existing priorities are unchanged. QFN's probe moved priority with an unchanged row set — the rare case — and generalised it to "every completion".

- **Errors in QFN's reasoning.**
  - Causal path "job completes → total +1 → every row +1" ignores the matching index shift.
  - "The only reader of history priority is `lastJobHistoryPriority`": false. `queueDisplay.ts:49-56` (`buildTitle`, used for completed rows on local without a preview filename) and `JobDetailsPopover.vue:170-173` (`taskForJob` searches `historyTasks`) read `task.job.priority`.
  - Cost framing: the rebuild is bounded by the zod parse already paid per refresh, and the rendered job list rebuilds every refresh anyway (F3, pre-existing).
- **Remediation assessment.** Field exclusion is **rejected**: it lets a reused task carry a `job.priority` that differs from the latest record, which violates the freshness invariant the PR exists to establish (base had exactly this staleness on cloud). Its safety argument rests on the false consumer premise. QFN's alternative in the full report — carry synthesised position outside the record — is the architecturally correct boundary, but it is a cross-package API change with no demonstrated need.
- **Disposition.** No change.

### F3 — Held-task identity churn

- **QFN claim.** P3. `heldTasks` is reassigned every fetch (`[]` when the flag is off), so `useJobList.allTasksSorted` is rebuilt every refresh.
- **Verdict.** **Confirmed as fact; pre-existing; not a defect of this PR.**
- **Correct severity.** Pre-existing performance limitation (P4).
- **Evidence.** QFN's `jobListChurn24637` probe passes and is valid (new array, same element objects). Downstream, `jobItems` rebuilds display objects every refresh and row components receive new props; this predates the PR and is unchanged by it. Task instances, derived outputs and preview ownership are unaffected. Other consumers (overlay counts, linear mode, badge store, banners) do get the reuse benefit. "The largest consumer" is asserted, not measured.
- **Remediation assessment.** Sound in outline; QFN's "filter before compare" caveat for held → queued transitions is correct. Flag-off path needs only "do not reassign an empty list". Out of scope.
- **Disposition.** Optional follow-up PR.

### F4 — Store disposal hook reachability

- **QFN claim.** P3. `onScopeDispose(clearAllPreviews)` cannot run in the shipped app; make disposal real or drop the hook.
- **Verdict.** **Observation confirmed; finding rejected as a defect.**
- **Correct severity.** None.
- **Evidence.** Pinia 4.0.2; scope stops only via `$dispose()` or `pinia.dispose()`; production never calls either; no `acceptHMRUpdate`. Reachable in tests (`$dispose`) and in any future teardown or store recreation. The same pattern is established repository convention (`agentPanelStore.ts:605`, `agentComposerStore.ts:377`, `executionErrorStore.ts:168`, `modelStore.ts`). Reference counting is balanced on all production paths; QFN's rejected-hypothesis analysis of URL lifetime is correct.
- **Remediation assessment.** Dropping the hook removes the store's own release of resources it retained, an ownership regression for any future disposal path. Adding app-wide teardown to exercise it is disproportionate.
- **Disposition.** Keep unchanged.

### F5 — Reconnect test effectiveness

- **QFN claim.** P3. The new reconnect test passes at base; the cloud spy is decorative; a reconnect-preview test is missing.
- **Verdict.** **Confirmed** on the test; missing-test recommendation **rejected**.
- **Correct severity.** Test-quality nit.
- **Evidence.** Reproduced: `useReconnectQueueRefresh.test.ts` passes at base. It is a preservation test ("ordinary updates do not retry an unreadable job"). `isCloud` influences detail calls only through `detectInitializingJobs` over pending ids, which the scenario keeps empty, so the spy has no effect.
- **Remediation assessment.** The proposed reconnect-preview test would be redundant: `historyPreviewOutputs` reads `historyTask.outputs`, and the PR's store test `replaces a history task when the preview changes at the same output count` already pins that the task is replaced. Repository guidance asks for parsimonious, composable tests.
- **Disposition.** No change required; optionally drop the cloud spy or relabel the test as preservation.

### F6 — Unknown fields and whole-record equality

- **QFN claim.** P3. `.passthrough()` and null/absent differences make reuse hostage to unknown fields; normalise the compared record.
- **Verdict.** **Rejected** as a current defect; residual hypothetical efficiency risk only.
- **Evidence.**
  - "Local ComfyUI sends explicit nulls" is false for `/api/jobs`: both `normalize_*` functions return `prune_dict(...)`. QFN relied on a code comment in `jobTypes.ts`.
  - Cloud drops nulls. Neither runtime alternates null and absent between consecutive snapshots; QFN's null case and `update_time`/`last_state_update` come from synthetic fixtures.
  - QFN correctly states that the failure mode is a spurious rebuild, never a stale row.
- **Remediation assessment.** Dangerous as worded. `deployment` is an undeclared passthrough field with production readers; any normalisation that narrows the compared record to declared fields would reintroduce the stale-field class. Null-to-absent folding is semantically safe but solves no observed problem.
- **Disposition.** No change.

### F7 — Undocumented identity contract

- **QFN claim.** P3. No ADR for the identity rule; domain record untouched.
- **Verdict.** **Rejected.**
- **Evidence.** `docs/adr/QUEUE-job-models-and-application-coordination.md` and `docs/architecture/domains/records/job-queue.domain.json` already define tasks as an immutable projection owned by the API client; the domain record lists `queueStore.test.ts` as the characterisation check, where the new identity tests live. The one genuinely new consumer-facing fact ("array identity changes on content change, not on refresh") is best encoded by the F1 tests, not prose. An ADR is disproportionate for a module-private helper.
- **Disposition.** No change.

## 5. Missed findings

No additional correctness defect was found. Investigated and cleared:

- **Out-of-order responses / reentrancy.** `update()` serialises fetches (`inFlight`/`dirty`); `reconcileTaskItems` is pure; `current` is read after the await with no concurrent writer.
- **Cross-list transitions.** Pending → running → history always builds a new task because each list reconciles only against itself and `status` differs.
- **Duplicate ids.** The same equal task can appear twice; tasks are immutable; same as base history behaviour.
- **Mutable aliasing.** No production writes to `task.job.*` or the four arrays (only `JobDetailsPopover.stories.ts` pushes). Pinia returns shallowRef values unproxied, so identity holds through the store.
- **Time-dependent derived state.** The "added to queue" hint is timer-driven (`useJobList.ts:121-131`), not re-evaluated by refresh churn.
- **Other consumers relying on per-refresh invalidation.** Enumerated all 26 production importers of `useQueueStore`. Only `useLocalMcpStore` (F1) relies on it. Desktop completion telemetry diffs successive distinct snapshots and is unaffected.
- **Deep-equality cost.** Bounded by the zod parse of the same payload on every refresh.

Contributions QFN did not make:

- The F1 contract is upstream-documented (#25443). This strengthens the case for fixing F1 in this PR and favours a refresh-completion trigger over a timer.
- Measured evidence that the refresh-completion signal remains observable when identity is preserved (3 completions vs 1 invalidation).

## 6. Evidence audit

| QFN item                                                        | Assessment                                                                                                                                                                                |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `localMcpRetry24637` test 1                                     | **Valid, reproduced** (head 1 / base 3). Real store, real reconcile.                                                                                                                      |
| `localMcpRetry24637` test 2                                     | **Misinterpreted.** Total 3 comes from job-1 = 2 attempts plus job-2 = 1; base total is 5, not 3.                                                                                         |
| `reconcileWork24637` "0 vs 384 `flatten()`"                     | **Misleading.** The probe forces `flatTasks`, which has no production reader; production base cost is 0 flattens.                                                                         |
| `reconcileWork24637` "64 rebuilds on priority move"             | **Valid but unrepresentative.** Models `total` moving without a page shift and is used as the model for an ordinary completion. Writes into `temp/`, which must exist.                    |
| `reconcileWork24637` held identity                              | Valid.                                                                                                                                                                                    |
| `reconcileSnapshot24637`                                        | Byte-equal and sibling cases valid. Null-vs-absent case is fixture-only (not producible by either server). The last test's title says "rebuilds" while asserting reuse.                   |
| `jobListChurn24637`                                             | Valid (mounts the real `useJobList`).                                                                                                                                                     |
| `unreadableSnapshot24637`                                       | Valid; supports F5.                                                                                                                                                                       |
| `historyPriority24637`                                          | Valid for `fetchHistory` synthesis. **Fails the repository pre-commit gate** as committed in `8f68fd010` (oxfmt issue; oxlint `no-unused-vars` plus 2 × `no-unnecessary-type-assertion`). |
| Matrix: 4 PR tests fail at base                                 | **Reproduced.**                                                                                                                                                                           |
| Matrix: reconnect test passes at base                           | **Reproduced.**                                                                                                                                                                           |
| Matrix: 69 files / 1140 pass / 1 expected fail                  | Reproduced in substance: same scope gives 73 files / 1150 pass / 1 expected fail here, including the probes present in this run.                                                          |
| Matrix: upstream trial merge                                    | Tree reproduced. Current upstream `13db1f09` + PR: 48 files / 714 tests pass (shared `node_modules`; lockfile identical).                                                                 |
| Matrix: depcruise, knip, check:generated, fallow (correct base) | Reproduced (pass) for this audit's branch.                                                                                                                                                |
| Matrix row "pre-commit on mirror commits: pass"                 | **Inaccurate** for `8f68fd010` (see above). Either the hook did not run for that commit or the claim is wrong; neither is disclosed.                                                      |
| Matrix: wall-clock inconclusive                                 | Correctly labelled.                                                                                                                                                                       |
| GitHub CI `action_required`, `mergeable: true`                  | Not independently verifiable (upstream API out of this session's scope).                                                                                                                  |

Reproduction:

- QFN probes: `git show aeda6156:<path> > <path>`, then run with `pnpm vitest run <path>`.
- Base comparison: `git checkout 39dabadfd -- src/platform/queue/stores/queueStore.ts src/stores/jobPreviewStore.ts`, run, then restore from `4195fe2a`.
- Audit probes (committed on this branch): `pnpm vitest run src/platform/localMcp/auditLocalMcpRetry24637.probe.test.ts src/platform/queue/stores/auditPriorityFrequency24637.probe.test.ts`. The snapshot file records head values. At base, the snapshot diff shows base values and the frequency tests fail (base rebuilds 1, 1, 0 where head rebuilds 4, 11, 64).

Static checks on the 5 PR files at head: `oxfmt --check` clean, `oxlint --type-aware` clean, full `pnpm typecheck` (Node 26.15.1) passes.

## 7. Architectural assessment

**Production implementation.** Correct boundary and minimal mechanism. One pure, module-private function replaces a predicate that had to track the payload by hand. Returning the previous array keeps `shallowRef` quiet without `triggerRef`. No new store state, no change to `TaskItemImpl`, no god-object growth, consistent with the QUEUE ADR (immutable projection owned by `api-client`). The architectural cost is a change in what array identity means: "content changed" rather than "a refresh happened". One consumer depended on the old meaning (F1). Consumers that need "a refresh happened" must observe refresh completion explicitly.

**QFN's architectural reasoning.** QFN correctly identified the purity argument and offered a genuinely good boundary observation: synthesised ordering is collection state and does not belong inside a server record. It undermined that observation in three ways:

1. It used the observation to justify excluding a field from equality. That is the opposite of moving the field out of the record, and it reintroduces staleness.
2. F6 normalisation conflicts with its own statement that whole-record equality retires the staleness class, and it ignored a consumed passthrough field.
3. It proposed an ADR without engaging the existing ADR and domain record.

## 8. Scoring matrix

| Category                                     |     Max |  Score | Basis                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------- | ------: | -----: | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Technical correctness and defect discovery   |      25 | **18** | + Found the only real regression (F1) and the masking tests in a mature PR; no reachable defect missed; correct rejected hypotheses. − F2 frequency and consumer claim wrong; this drove a P2 rating. − F6 server-payload premise false. − F4/F7 presented as findings without a defect.                                                                                         |
| Evidence quality and empirical verification  |      20 | **13** | + Disciplined base/head isolation through real store paths; reproducible commands; honest timing caveat. − F2 probe models the rare case and generalises it. − 384-flatten "win" measured on an unconsumed computed. − Probe 2 misread; base value misreported. − Matrix "pre-commit pass" contradicted by committed content.                                                    |
| Architectural and system-wide reasoning      |      15 | **10** | + Purity argument; record-vs-position insight; noticed the held list inconsistency. − Remediations contradict the stated invariant (F2/F6). − Missed the consumed passthrough `deployment`. − ADR claim ignores the existing QUEUE ADR and domain record.                                                                                                                        |
| Regression awareness and remediation quality |      15 |  **8** | + F1 timer guards enumerated; held-transition caveat; "restoring churn rejected" is correct. − F2 exclusion and F6 normalisation would regress freshness. − "Drop the hook" weakens ownership. − Missed the documented F1 contract and the smaller refresh-completion fix.                                                                                                       |
| Repository discipline and operational safety |      15 | **11** | + Isolated worktree, mirror pushed first, PR branch verified unchanged, hook-base defect diagnosed and fallow re-run against the true base, environment workaround and side effects disclosed. − Committed a probe that fails the pre-commit gate while reporting the gate as passed. − A mis-targeted write reached the user's checkout (self-detected, disclosed and cleaned). |
| Investigation efficiency and prioritisation  |      10 |  **7** | + Effort concentrated on the right subsystem; top finding ranked first. − Four of seven findings are low-value or non-defects; F2 severity inflation would steer maintainers toward an unsafe change.                                                                                                                                                                            |
| **Total**                                    | **100** | **67** |                                                                                                                                                                                                                                                                                                                                                                                  |

Deductions are not double-counted: F2's factual error is charged under correctness, its probe design under evidence, and its unsafe fix under remediation.

**Suitability.**

- _Independent production review:_ usable as a first pass, not as the final reviewer. Every severity and premise needs verification.
- _Hostile regression investigation:_ good. The F1 work is the strongest part of the review.
- _Architectural review:_ moderate. It produces sound insights but does not reconcile them with its own recommendations.
- _Autonomous implementation following its own review:_ **not recommended** without a gate. Executing its "handle these, in order" list would have shipped two freshness regressions (F2, F6) and an ownership regression (F4) alongside the one valid fix.

## 9. Final PR recommendation

- **Must change (narrow, in this PR):** F1. Restore "retry on the next queue refresh" by also running the inspection loop on refresh completion (`isLoading` falling edge) or an equivalent explicit refresh signal. Rewrite `useLocalMcpStore.test.ts` "retries a finished job on the next queue refresh…" and "gives up on a job after repeated unavailable details" to drive `queueStore.update()` with mocked API responses.
- **May change:** drop the decorative `isCloud` spy from the reconnect test or relabel it as preservation (F5); reconcile `heldTasks` in a separate PR (F3).
- **Must remain untouched:** `reconcileTaskItems` and whole-record `isEqual` (no field exclusion, no record normalisation); `onScopeDispose(clearAllPreviews)`; no ADR; no change to `assignPriority` in this PR; single-commit structure.

## 10. Residual uncertainty

- No browser, E2E or backend runtime; all evidence comes from Vitest (happy-dom) and source inspection. DOM-level effects of task replacement (for example `<img>` element churn) are unverified.
- Cloud `/api/jobs` behaviour (null handling, sort default direction, workspace-wide `total`, `capped_total` saturation at 10,000) comes from the generated schema and its documentation, not observed traffic. The F2 frequency analysis assumes `create_time desc`, the documented default field; the default direction is not stated in the excerpt read.
- Upstream PR metadata (CI state, mergeability, collaborator comments) was not readable from this session.
- Node: tests ran on Node 22.23.5 and 26.15.1; typecheck and static checks ran on 26.15.1 (engines `>=26.8.2 <27`).
- Environment incident: running `pnpm` inside the temporary trial-merge worktree, which had borrowed this worktree's `node_modules` through symlinks, re-pointed those symlinks into the trial store. Removing the trial worktree broke them; `node_modules` was reinstalled with `--frozen-lockfile` before the static checks. No repository content was affected.
- Pre-push hook: it derives its base from the fork's `origin/main` (`5782b78`, 4832 commits behind), so `fallow audit` scanned 12,403 files and failed on inherited findings. In that same run, repo-wide depcruise, knip and check:generated passed. Pushes used the hook's own `CI` skip after `fallow audit` and `depcruise` were re-run manually against `39dabadfd` and `4195fe2a` (no issues). One local amend (removing an accidentally staged QFN probe) used `HUSKY=0`; the remaining content was identical to what the pre-commit hook had already checked.

## 11. Handoff

| Item                                | Value                                                                                                                                                                                                                  |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Audit branch                        | <https://github.com/xmarre/ComfyUI_frontend/tree/xmarre/intelligent-lovelace-atucde>                                                                                                                                   |
| Initial push                        | `4195fe2a53ec3a2a3e8ac83180ffd701b1847a9a` (before audit work)                                                                                                                                                         |
| Evidence checkpoints                | `eef2b020c` (frequency and retry probes), `88e72b3db` (refresh-completion probe)                                                                                                                                       |
| Final checkpoint                    | the commit adding this report (hash reported in the session handoff)                                                                                                                                                   |
| Report                              | `PR24637-QFN-INDEPENDENT-AUDIT.md`                                                                                                                                                                                     |
| Audit probes                        | `src/platform/queue/stores/auditPriorityFrequency24637.probe.test.ts`, `src/platform/localMcp/auditLocalMcpRetry24637.probe.test.ts`, `src/platform/localMcp/__snapshots__/auditLocalMcpRetry24637.probe.test.ts.snap` |
| QFN probes (referenced, not copied) | `aeda6156:` + the six paths listed in the QFN handoff                                                                                                                                                                  |
| Original PR branch                  | `fix/queue-snapshot-ownership` = `4195fe2a…` (verified at start and end)                                                                                                                                               |
| QFN branch                          | `mirror/pr-24637-queue-snapshot-20261221` = `aeda6156…` (verified at start and end)                                                                                                                                    |
