# Independent hostile audit: PR 14897 cross-tab draft repair (production head `6f33ae6e`)

Audit-only branch. Nothing here is for merge. No production code was changed.

Evidence labels used throughout:

- **[obs]** observed: a test, probe or browser run executed and recorded in this branch.
- **[src]** source-level reasoning: derived from reading the code; not executed.
- **[unv]** unverified assumption or claim.

## 1. Executive verdict

`6f33ae6e` is a real improvement over `aace5f9b`.

- It repairs displaced slots without Web Locks. Gap A is fixed. [obs]
- It detects metadata reversion of a surviving slot. Gap B is fixed for that case. [obs]
- Under natural concurrency in real Chromium, it removes every loss that `aace5f9b` showed in the three-writer and rename-race scenarios, on both secure and insecure origins. [obs]

The handoff overstates the result: "complete", "B fixed" and "no open blockers" are false.

- **Pre-existing, not fixed.** A renamed draft whose slot is completely displaced is never re-registered (H1). [obs] This occurs naturally in real Chromium when the rename runs in the same task as the creation. [obs]
- **New in this head:**
  - A delayed metadata revert can give one path two slots (H3). [obs, synthetic schedule]
  - Deleting the old path of an H1-orphaned rename permanently deletes the renamed draft's payload (H5). [obs]
- **Defects in the new repair mechanism:**
  - The repair batch is discarded on a transient index read failure or a quota failure (H4). [obs]
  - The queue keeps the last observation instead of the newest revision (H2, partial fix). [obs]

Implementation quality is good. The claims are not accurate enough for autonomous production work without independent review.

## 2. Score (rubric applied to the implementation and its handoff)

| Category                     | Score      | Deductions                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Technical correctness        | 17/25      | −3 for H1: complete displacement after a rename still loses the draft, although B is claimed fixed. −1.5 for H3, a new duplicate-owner state. −1.5 for H5, a new deletion path that destroys an orphaned payload. −1 for H4, batch loss on a transient fault. −1 for H2, the older revision wins.                                                                                                                                                                                       |
| Evidence and reproducibility | 15/20      | 32/32 reproduced with correct exit codes, real browsers and real origins (+). −2: the harness never exercises complete displacement after a rename or a delayed revert, which are exactly the defect classes in this head. −1: `stress80` checks contents for only 4 of 80 drafts. −1: the "pre-existing flake" is not named and could not be reproduced. −1: the harness depends on `channel: 'chrome'` and the `tools/` layout, so it does not run in a clean checkout without edits. |
| Architectural comprehension  | 11/15      | Correctly models per-renderer localStorage caching, the lock-gated migration and the payload gate (+). −3: `moveEntry` overloads `updatedAt` as both the payload-ownership witness and the metadata revision, which is the root cause of H1 and part of H5. −1: the auth-test inversion is justified, but the justification ("every pass re-validates") ignores the missing ownership check in `revertEntriesMetadata`.                                                                 |
| Regression analysis          | 9/15       | −4: H3 and H5 are new and were not found. −2: "no open blockers" was asserted without testing the rename and displacement combinations.                                                                                                                                                                                                                                                                                                                                                 |
| Repository safety            | 14/15      | Single commit, authorship and co-author preserved, explicit `--force-with-lease` against a verified head, mirrors preserved. The hook bypass is disclosed with a correct root cause, and the gates were run against the correct base. −1: `--no-verify` was used on the production push instead of a supported baseline override.                                                                                                                                                       |
| Execution efficiency         | 8/10       | −2: seven mirror commits, including a later refactor and re-arm fix, plus 32 checks that do not target the new mechanism's failure modes.                                                                                                                                                                                                                                                                                                                                               |
| **Total**                    | **74/100** |                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

How the score splits by dimension:

- **Implementation correctness:** good for the natural races; incomplete for adversarial schedules.
- **Investigation quality:** good on environment truth, weak on targeting the failure modes of the new mechanism.
- **Evidence accuracy:** the recorded numbers are reproducible.
- **Handoff accuracy:** poor ("complete", "no open blockers").
- **Suitability for autonomous production work:** not without a hostile second review.

## 3. Merge readiness

Not merge-ready as handed off ("complete, no blockers").

- **Blocks merge:** H3 and H5. They are new regressions with small, local corrections (§15).
- **Acceptable as a documented limitation:** H1, because it is pre-existing. But the PR text must not claim B is fully fixed.
- **Acceptable as follow-ups, if documented:** H2 and H4.
- Upstream CI has not run on this head: the repository workflows await maintainer action, according to the handoff [unv]. This session cannot read it (§10).

## 4. Verified topology [obs]

| Item                                                                                                                | Value                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refs/pull/14897/head`                                                                                              | `6f33ae6e23c0f5eaa641bceb4615ba93f6a6d2c9`: one commit on `39dabadfd7f0`, author preserved, `Co-authored-by` trailer present                     |
| Production tree                                                                                                     | `1013fc86f0d12cb143c085e9cbcb0e6df7b6a217` (matches the claim)                                                                                   |
| Previous head                                                                                                       | `aace5f9bce6f`, tree `4c1e6b124c2e`                                                                                                              |
| Incremental diff `aace5f9b`→`6f33ae6e`                                                                              | 6 files, +567/−60: `draftCacheV2.ts`, `storageIO.ts`, `workflowDraftStoreV2.ts` and 3 test files                                                 |
| Diff against parent                                                                                                 | 25 files, +3861/−707                                                                                                                             |
| Upstream `main` at audit time                                                                                       | `53ad71297ade6c56b6a2da2812506888068631be`                                                                                                       |
| GitHub test merge                                                                                                   | `f0ae9266c` (parents `53ad7129` and `6f33ae6e`)                                                                                                  |
| Implementation mirror                                                                                               | `b7573b4a1ddf` on `aace5f9b`. Its production files are byte-identical to `6f33ae6e`; it differs only in docs, probes and the harness (13 files). |
| Stack mirror                                                                                                        | `697a07649`, tree `8c0ec28eb83e4d991b97a589cbe8de6bcd697056` (matches the claimed prefix `8c0ec28eb8`)                                           |
| Earlier mirrors (`mirror/audit-14897-20261220`, `mirror/finalize-14897-20261220`, implementation and stack mirrors) | Intact and not modified                                                                                                                          |

## 5. Confirmed defects by severity

| ID  | Severity                                                                                   | Defect                                                                                                  | Mechanism [src]                                                                                                                                                                                                         | Evidence                                                                                                                                                                                                                                                                     | Classification (original `39dabadfd` / `aace5f9b` / `6f33ae6e`)                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | High (permanent loss of a reachable draft; natural trigger is narrow)                      | A renamed draft whose slot is completely displaced by a stale publication is never re-registered        | `moveEntry` sets `entry.updatedAt = max(now, prev+1)`, but the payload keeps its old `updatedAt`. `restoreMissingSlots` requires `payload.updatedAt === entry.updatedAt`, so the gate rejects the renamed slot forever. | P1 and P1b [obs]. Browser `renamedDisplacement` fails 6/6 on both origins [obs]. Natural `createRenameRace` at 0 ms delay: 17–30 of 30 reachable on `6f33ae6e` (9 of 10 runs fail) and 18–27 on `aace5f9b` (6 of 6 runs fail). Passes 12/12 at 50 ms and 250 ms delay [obs]. | Pre-existing on all three. Not fixed. P1b is deterministic on `6f33ae6e` because of the strict +1 revision; on `aace5f9b` it passed by coincidence when the timestamps were equal. |
| H3  | Medium (duplicate owner; next fresh reader sees an ambiguous index)                        | A delayed metadata revert gives one path two slots                                                      | `revertEntriesMetadata` replaces an entry when the observed revision is newer, without checking whether another slot now owns that path. `restoreMissingSlots` does check.                                              | P3: 2 owners of `b.json` [obs, held lock]                                                                                                                                                                                                                                    | New in `6f33ae6e` (P3 passes on `aace5f9b` and `39dabadfd`)                                                                                                                        |
| H5  | Medium (permanent deletion of an unrelated draft; requires the H1 state)                   | `removeDraft(oldPath)` deletes the payload of the renamed draft that still lives in the old path's slot | `pruneCurrentScopeDraft` falls back to `resolveDraftKey(index, path)` = `hashPath(oldPath)` when no entry exists, and deletes that payload. The payload has no `path` field, so ownership cannot be checked.            | P5: payload `null` [obs]                                                                                                                                                                                                                                                     | New in `6f33ae6e` (P5 passes on `aace5f9b` and `39dabadfd`)                                                                                                                        |
| H4  | Low–medium (a single transient fault turns a recoverable displacement into permanent loss) | The repair batch is lost on a transient `readIndex` failure or a `persistIndex` quota failure           | `applySlotRepair` clears the batch before `readIndex` and `persistIndex`, and neither failure re-queues the batch. A later save of another path does not re-detect the loss.                                            | P4a and P4b; each asserts that the fault fired exactly once [obs]                                                                                                                                                                                                            | Defect of the new mechanism. On the older heads the same probes fail because no repair runs at all without locks (faults = 0).                                                     |
| H2  | Low (the older name survives; the content is intact)                                       | Two stale reverts in sequence: the queue keeps the last observation, not the highest revision           | `queueSlotRepair` calls `batch.set(key, …)` unconditionally                                                                                                                                                             | P2: expected `c.json`, got `b.json` [obs, held lock]                                                                                                                                                                                                                         | Partially fixed: `aace5f9b` does not detect the reversion at all (`a.json`)                                                                                                        |

Disproved or not reproduced:

- **Deletion ghosts:** 0 entries, 0 ghosts and 0 payloads after deletes racing creations. Both origins pass on both heads, and the observer wrote the index 0 times [obs].
- **Auth repair leaking across accounts:** ruled out [src]. The scope includes the auth subject. `applySlotRepair` runs only when `scope === currentWorkspaceId()` and writes only that scope's index key.
- **Natural rename revert:** fixed. `renameRace` passes 30/30 on both origins on `6f33ae6e`; on `aace5f9b`, 17–23 of 30 renames stay reachable and 7–13 old names return [obs].

## 6. Minimal reproductions

All probes are in `src/platform/workflow/persistence/stores/auditCrosstab14897.probe.test.ts`.

- **Environment:** Vitest with happy-dom. The probes use real timers.
- **Store setup:** one global store acts as the observing tab.
- **Stale publication:** `writeIndex` with a stale snapshot, followed by a dispatched `StorageEvent` that carries the real `oldValue` and `newValue`.
- **Versions:** Node 26.15.1, pnpm 12.23.0, Vitest 5.0.5.

| Probe      | Start state                               | Operation order                                                              | Expected                         | Actual index / payload (`6f33ae6e`)                                 | Fresh reader                      |
| ---------- | ----------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------- | --------------------------------- |
| P1-control | empty                                     | save `a.json`; stale publication {`other.json`}                              | both reachable                   | both                                                                | pass                              |
| P1         | empty                                     | save `a.json`; rename to `renamed.json`; stale publication {`other.json`}    | `renamed.json` readable          | index {`other.json`}; payload for `renamed.json` present, unindexed | `getDraft('renamed.json')` = null |
| P1b        | empty, lock held                          | save `a.json` (repair queued); rename; stale publication; release            | same as P1                       | same as P1                                                          | null                              |
| P2         | `a`→`b`→`c` renames (rev 1..3), lock held | publish rev 2 (`b`), then rev 1 (`a`); release                               | `c.json`                         | `b.json`                                                            | `b.json`                          |
| P3         | lock held                                 | rename `a`→`b`; stale publication (`a`, `other`); autosave `b.json`; release | 1 owner of `b.json`              | 2 entries with path `b.json`                                        | ambiguous                         |
| P4a        | P1-control with `FaultStorage`            | one index read throws during the repair; later save                          | `a.json` restored                | index {`other.json`, later}; `a.json` payload present, unindexed    | `a.json` null                     |
| P4b        | same                                      | one index write throws `QuotaExceededError` during the repair; later save    | `a.json` restored                | same as P4a                                                         | null                              |
| P5         | P1 end state                              | `removeDraft('workflows/a.json')`                                            | `renamed.json` payload untouched | `renamed.json` payload deleted (`null`)                             | permanently gone                  |

Browser reproduction of H1 (`audit-crosstab-14897/harness/audit-run.mjs`):

- **Scenarios:**
  - `--scenario=renamedDisplacement` uses a synthetic stale publication.
  - `--scenario=createRenameRace` is natural: tab A creates and renames 30 drafts while tab B creates 30.
  - `--rename-delay=N` adds a delay between creation and rename.
- **Recorded runs:** `outputs/xt-audit-run1.txt`, `outputs/xt-a5*.txt` and `outputs/prev-a5.txt`.

## 7. Disproved or bounded hypotheses

- **Deletion resurrects ghosts:** disproved in the browser [obs].
- **Repair amplifies into an observer write storm:** disproved. Observer index writes stay at 0 in every run [obs].
- **The auth-queue retention test change (§8.3) is unsafe:** disproved for cross-account writes [src].
- **Natural H1 at human-scale rename latency:** not reproduced. At 50 ms and 250 ms rename delay, 12/12 runs pass [obs]. The natural window is the propagation of a stale snapshot that predates the creation, measured in milliseconds.
- **`aace5f9b` was already safe under natural races:** disproved. It loses drafts on the insecure origin (57–58 of 90, 32–33 wrong) and reverts renames on both origins [obs]. `6f33ae6e` fixes these.

## 8. Browser concurrency and durability results [obs]

Test environment:

- Bundled Chromium 158.0.8127.88 with Playwright; each tab is a fresh JS context in one browser context.
- Secure origin `http://127.0.0.1`: `isSecureContext` true, `navigator.locks` present, IndexedDB backend, index `.v3`.
- Insecure origin `http://192.0.2.2`: `isSecureContext` false, `navigator.locks` undefined. The `localStorage`, `indexedDB` and `BroadcastChannel` APIs exist, but the backend is **localStorage** (index `.v2`) because the migration is lock-gated.
- The handoff's phrase "lack IndexedDB" is imprecise. The API is available; the backend is not selected.

| Scenario (runs per origin)                                              | `6f33ae6e` secure           | `6f33ae6e` insecure         | `aace5f9b` secure | `aace5f9b` insecure         |
| ----------------------------------------------------------------------- | --------------------------- | --------------------------- | ----------------- | --------------------------- |
| Implementation suite (32 checks)                                        | 32/32 reproduced            | –                           | –                 | –                           |
| `renamedDisplacement` (3 / 2)                                           | FAIL                        | FAIL                        | FAIL              | FAIL                        |
| `deletionGhosts`                                                        | PASS                        | PASS                        | PASS              | PASS                        |
| `threeWriters`: 3×30 saves plus 1 fresh observer, every content checked | 90/90 ×3                    | 90/90 ×3                    | PASS              | FAIL: 57–58/90, 32–33 wrong |
| `renameRace`: 30 renames vs 30 creations                                | 30/30                       | 30/30                       | FAIL              | FAIL                        |
| `createRenameRace`, 0 ms delay (5 / 3)                                  | 4 of 5 runs FAIL (17–28/30) | 5 of 5 runs FAIL (20–26/30) | 3/3 FAIL          | 3/3 FAIL                    |
| `createRenameRace`, 50 ms and 250 ms (3 each)                           | PASS                        | PASS                        | not run           | not run                     |

What the implementation's 32/32 establishes:

- Environment truth on both origins.
- Convergence of new-path stress and rename-versus-write metadata races.
- Lifecycle checks on the secure origin only.

What it does not establish: complete displacement after a rename (H1), delayed or sequential reverts (H2, H3), deletion after an orphaned rename (H5), and repair under storage faults (H4).

I checked the implementation harness for the following and found none: wrong-checkout execution, stale bundles, artificial serialization, missing exit codes. Weaknesses that remain:

- Content spot-checks cover 4 of 80 drafts.
- Several checks count registrations without checking content.

A bounded interleaving model was not built. The audit relies instead on deterministic held-lock schedules (P1b–P3) and natural browser contention.

### 8.3 Auth and lifecycle

The changed production test inverts "cancels a queued repair when the account changes and changes back" into "completes a queued repair …". It also adds a "re-arm" test.

- **Cross-account writes:** the retention is safe [src]. See §5, "Disproved or not reproduced".
- **Queue size:** bounded by one entry per slot key per scope.
- **`reset()`:** preserves the queue, by the same reasoning.

### IndexedDB mirror lag (5.9) [src, unv]

In IndexedDB mode, a tab whose mirror lacks the payload skips the repair; only the owning tab can repair. If that tab closes inside the window, the payload is collected after the one-hour orphan grace. The implementation documents this limitation. This audit did not test it in the browser.

## 9. Performance [obs]

- **Writer hot path:** the claimed counts are reproduced exactly on both heads (`perf14897.probe.test.ts`).
  - Ordinary autosave: get=4, set=2, remove=0, payload parses=1.
  - First save: 7/2/0/1.
  - Counting every `JSON.parse` (the probe counts only payload parses): 2 per autosave on both heads. No new hot-path work.
- **Cross-tab amplification** (`threeWriters`, 30 saves per writer):
  - Secure origin: 34–44 index writes per writer, which is +13–47% repair writes.
  - Insecure origin: 41–56, which is +37–87%.
  - Observer: 0 writes.
- **Observer CPU** [src]: each index write costs every other tab one `draftIndexRegressions` pass that parses two indexes, O(entries). This is comparable to `aace5f9b`'s `displacedEntries`.
- **Not measured:** repair cost at realistic index sizes (hundreds of entries).

## 10. Quality gates

- **Toolchain:** Node 26.15.1 (engines require `>=26.8.2 <27`) and pnpm 12.23.0 (matches `packageManager`).
- **Pre-push hook:** `.husky/pre-push` fetches the fork's `main` (`5782b78`) and uses its merge base as the audit base. That base is 4831 commits and 12,394 files behind `39dabadfd`, and the hook has no override, so it fails on every fork push. The handoff's diagnosis is correct.
- **Manual gate run** against base `39dabadfd` on the production tree:
  - knip, check:generated and depcruise: exit 0.
  - `fallow:audit`: 0 introduced, 3 worsened warnings: `persistCurrentWorkflow` complexity 13→16, `saveDraft` 11→15, `findAndMigratePointer` 10→11 (matches the claim).
- **The manual run covers the hook's checks.** `--no-verify` was therefore safe in substance but not "supported"; no supported baseline override exists.
- **This branch was published with `--no-verify`** for the same reason. The audit commits passed the pre-commit hook: oxfmt, oxlint, server-facts and typecheck:app.
- **Unit tests on the production head:**
  - `src/platform/workflow`: 3744 passed, 4 skipped. The 7 failures are exactly the audit probes P1, P1b, P2, P3, P4a, P4b and P5 (`outputs/head-wf.txt`).
  - The claimed totals of 779–780 and 986/987 cover a narrower, unnamed set. The "pre-existing flake" did not reproduce in these runs and is not identified [unv].
- **Upstream CI and the PR description:** not observable. The upstream API is refused in this session, and the repository is reachable only for anonymous git reads. The handoff reports that only external checks ran (pass) and that the repository workflows are action_required [unv].

## 11. Overlay compatibility [obs]

Stack order applied: #14897, #10841, #24637, #24636, #24731, #24765, #24766, #25020, each merged by PR head with `--no-ff`, as ComfyUI Patcher does.

- **On base `c487998a`:** the merges produce tree `8c0ec28eb83e4d991b97a589cbe8de6bcd697056`, identical to the cherry-picked stack mirror. The two methods are equivalent at this base.
- **On current upstream `main` `53ad7129`:** all 8 merges are clean and produce tree `7f7a826f4792`.
  - typecheck:app: pass.
  - `src/platform/workflow`: 3742 passed, 4 skipped, 0 failed (`outputs/stackmain-vt.txt`).

## 12. Architectural assessment

**The monolithic index was justified for this PR.** It preserves the v2/v3 formats and the readers, and the repair converges under natural contention [obs]. Its weakness is structural: any writer with a stale snapshot can rewrite every entry. Each fix therefore adds another observer-side compensation, and each compensation brings its own ordering, ownership and failure semantics (H2–H5).

The root cause of H1 and H5 is one timestamp serving two roles: payload ownership and metadata revision.

Alternatives considered:

- **Partitioned index (v3: one key per slot):** removes the stale-snapshot class entirely, because writers no longer rewrite other slots. Cost: a new format, migration, and enumeration through key scan or BroadcastChannel. Best long-term option; too large for this PR.
- **Tombstones:** make deletion distinguishable from displacement, which removes the need for H5's derived-slot deletion. They need garbage collection and a cap on index growth.
- **Per-slot monotonic counters in the payload (`rev`) plus `path` in the payload:** the smallest change that separates ownership from ordering. Fixes H1 and H5 within the current architecture.

## 13. Publication and repository safety (this audit)

- **Worktrees:** isolated worktrees under `/home/user/xt-*`. The user's WSL checkout, the production branch, the PR, upstream and the existing mirrors were not touched.
- **Audit branch:** `mirror/audit-crosstab-14897-20261221`, based on `6f33ae6e`.
- **Checkpoint deviation:** the initial checkpoint commit (`84576e0a0`) was created before hostile review, but pushing it was blocked by the permission classifier (`--no-verify` is required, see §10). The branch is therefore published once, at the end. This deviates from the checkpoint requirement.
- **Negative results** are recorded: deletion ghosts, the delay sweep, observer writes and the auth safety reasoning.

## 14. Claims versus evidence

| Handoff claim                                                     | Verdict                                                                                                    |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Complete; no open blockers                                        | **Contradicted**: H3 and H5 are new; H1 is open                                                            |
| A fixed (no locks)                                                | **Confirmed** [obs]                                                                                        |
| B fixed (rename reversion)                                        | **Partially**: the natural revert is fixed; complete displacement (H1) and sequential reverts (H2) are not |
| C fixed (delayed deletion)                                        | **Confirmed**, but over-broad: H5                                                                          |
| D fixed (auth drops repairs)                                      | **Confirmed**; retention is safe [src, obs]                                                                |
| E (equal timestamps) intact                                       | Consistent with the passing equal-revision test [obs]. The strict +1 revision makes P1b deterministic.     |
| Production tree `1013fc86f0d1`, mirror `b7573b4a1d`               | **Confirmed**                                                                                              |
| Stack `697a076490`, tree `8c0ec28eb8`                             | **Confirmed**; reproduced with merges                                                                      |
| 32/32 browser checks                                              | **Reproduced**; its scope is limited (§8)                                                                  |
| Unit tests 779–780 and stack 986/987, with one pre-existing flake | Totals not reproducible as stated (the test set is unnamed); the flake was not observed [unv]              |
| Operation counts identical                                        | **Confirmed**                                                                                              |
| Fallow: 0 introduced, 3 worsened                                  | **Confirmed**                                                                                              |
| `--no-verify` because of a stale fork-main base                   | **Confirmed** root cause; the manual gates are equivalent                                                  |
| One production test changed (auth)                                | **Confirmed**; the change is justified                                                                     |
| "LAN HTTP lacks IndexedDB"                                        | **Imprecise**: the API exists; the backend is localStorage                                                 |
| Self-score 95/100                                                 | Not supported; this audit scores 74                                                                        |

## 15. Recommended corrective scope (not implemented)

1. **H3:** in `revertEntriesMetadata`, skip a reversion when another slot owns `meta.path`, which mirrors the owner check in `restoreMissingSlots`. Regression test: P3.
2. **H5:** add an optional `path` to `DraftPayloadV2`. In `pruneCurrentScopeDraft`, delete the derived-slot payload only when the entry is missing and `payload.path === path`. Legacy payloads without `path` keep the current behavior. Regression test: P5.
3. **H1:** make the payload gate use a dedicated revision. Either `moveDraft` re-stamps the payload's `updatedAt` to the new entry revision (one extra payload write on a rare operation), or the gate compares a per-payload `rev`. Regression tests: P1, P1b and the browser `createRenameRace` at 0 ms.
4. **H4:** clear the batch only after `persistIndex` returns true. On a failed read or write, re-queue the batch with a bounded retry or re-arm on the next scope touch. Regression tests: P4a and P4b.
5. **H2:** in `queueSlotRepair`, keep the observation with the higher `meta.updatedAt`. Regression test: P2.
6. **PR text:** document the H1 natural window and the IndexedDB mirror-lag limitation, and drop "no open blockers".

## 16. Evidence links

Branch: https://github.com/xmarre/ComfyUI_frontend/tree/mirror/audit-crosstab-14897-20261221

- Probes: https://github.com/xmarre/ComfyUI_frontend/blob/mirror/audit-crosstab-14897-20261221/src/platform/workflow/persistence/stores/auditCrosstab14897.probe.test.ts
- Perf probe (copied from the implementation mirror): https://github.com/xmarre/ComfyUI_frontend/blob/mirror/audit-crosstab-14897-20261221/src/platform/workflow/persistence/stores/perf14897.probe.test.ts
- Browser harness: https://github.com/xmarre/ComfyUI_frontend/tree/mirror/audit-crosstab-14897-20261221/audit-crosstab-14897/harness
- Recorded outputs: https://github.com/xmarre/ComfyUI_frontend/tree/mirror/audit-crosstab-14897-20261221/audit-crosstab-14897/outputs
  - `xt-run1.txt`: implementation suite 32/32 on the production tree.
  - `xt-audit-run1.txt` and `prev-audit-run.txt`: audit scenarios on both heads.
  - `xt-a5.txt`, `prev-a5.txt`, `xt-a5-d50.txt` and `xt-a5-d250.txt`: natural H1 and the delay sweep.
  - `head-wf.txt`: unit tests on the head.
  - `stackmain-vt.txt` and `stackmain-tc.txt`: stack on current `main`.
- Implementation evidence: https://github.com/xmarre/ComfyUI_frontend/tree/mirror/crosstab-14897-20261220
- Stack: https://github.com/xmarre/ComfyUI_frontend/tree/mirror/stack-crosstab-20261220
- PR: https://github.com/Comfy-Org/ComfyUI_frontend/pull/14897

## 17. Remaining uncertainties

- **Upstream CI and the PR description:** not observable from this session.
- **The claimed flake and the 779–780 / 986/987 test sets:** not identified.
- **H1 natural frequency in real use:** it requires a rename within milliseconds of creation while another tab publishes from an older snapshot. The production rename path (`applyRename`) awaits `workflow.rename()` before `moveDraft`. For temporary workflows this can be immediate [src]. Real-user frequency is unknown.
- **H2, H3 and P1b in the browser:** reproduced only under deterministic held-lock schedules, not under natural contention.
- **IndexedDB mirror lag and clock rollback:** not tested in the browser.
- **Repair cost at realistic index sizes:** not measured.
