# PR 14897 cross-tab persistence: findings and architecture analysis

Baseline: production head `aace5f9bce6f` on base `39dabadfd7f0` (PR #14897, one commit,
co-author trailer intact). Toolchain: Node v26.15.1, pnpm 12.23.0 (matches `engines`
`>=26.8.2 <27` and `packageManager` pnpm@12.23.0). Chromium tests recorded separately.

## Reproduction against the unmodified production head

| Probe group                                             | Result                   | Evidence                                                                |
| ------------------------------------------------------- | ------------------------ | ----------------------------------------------------------------------- |
| R1–R9 (`mirror/audit-14897-20261220`)                   | 9/9 pass                 | `vitest run audit14897.probe.test.ts audit14897.r9.probe.test.ts`       |
| R10 rename reversion (`mirror/finalize-14897-20261220`) | fails (confirmed defect) | stale concurrent insert reverts a rename; index keeps only the old path |
| R11a Web Locks present                                  | passes                   | displaced slot repaired                                                 |
| R11b Web Locks absent                                   | fails (confirmed defect) | displaced slot stays unindexed                                          |

## Confirmed root cause (shared by findings A, B, C, D)

The draft index is a single shared document per scope. Every tab mutates it by a
synchronous read–modify–replace of the whole document. Two event loops interleave, so
one tab's replacement can carry stale state for slots it did not touch. The platform
gives no synchronous cross-tab compare-and-set for `localStorage`, so this cannot be
made atomic at write time in the synchronous save path.

The current architecture restores correctness after the fact:
`storage` events + `displacedEntries` (removed keys only) + async repair under Web
Locks. Four independent weaknesses in that recovery layer produce all reported
defects:

1. **Repair availability.** `verifyNewSlot` returns early when `navigator.locks` is
   undefined. Chromium exposes Web Locks only in secure contexts, so every
   `http://<non-loopback>` deployment (LAN installs) has no repair at all. The same
   condition also refuses the IndexedDB migration (`!hadIndex && !draftLocks()`), so
   insecure origins run localStorage payloads with no repair — the worst combination.
2. **Detection completeness.** `displacedEntries` reports only keys present in
   `oldValue` and absent in `newValue`. A stale write that reverts a _surviving_
   entry's metadata (rename, name, `isTemporary`, protection flag) is invisible.
   It also gates all reporting on "the writer added a slot", which misses losses
   caused by stale delete/rename/touch writes that add nothing.
3. **Deletion intent.** Repair restores a removed slot when its payload survives with
   a matching `updatedAt`. A deletion that finds no index entry (already displaced by
   a stale write) leaves the payload alive, so repair resurrects an intentionally
   deleted draft.
4. **Queue lifetime.** `setAuthSubject` and `reset()` clear `pendingSlots`, dropping
   queued repairs for a scope that may become current again. The repair pass also
   discards its batch when the scope is not current, losing work with no re-arm.

## Invariants the model must guarantee

1. Reachability: a committed registration whose payload exists is eventually indexed
   in every tab's observable storage state (convergent repair).
2. Metadata order: a later committed metadata mutation is never permanently reverted
   by an earlier snapshot (per-entry `updatedAt` is a valid Lamport clock because
   `localStorage` is shared only within one machine's clock domain).
3. Deletion: an explicitly completed deletion wins against delayed repair
   (repair is payload-gated; deletion must therefore always clear the payload).
4. Scope isolation: a repair only ever reads and writes the document of its own
   fully-scoped key; late application must remain safe.

## Chosen architecture (minimal correct repair model)

- Detect both loss classes per storage event: **removed** slots (payload-gated
  re-registration, as today) and **reverted** entries (restored only when the observed
  `before` revision is strictly newer than what storage holds at apply time).
- Keep repair scheduling behind Web Locks when present; when absent, run the same
  synchronous read–merge–write pass on a microtask. Convergence does not depend on
  the lock: every repair write is itself visible as a storage event, and detection
  re-queues any regression it re-introduces. The lock removes churn, not correctness.
- Deletion removes the payload for a path even when the index carries no entry
  (including keys recorded in the pending repair batch), making deletion durable
  against delayed repair without tombstones.
- Repair queues survive auth changes, workspace switches and scope-not-current runs;
  they drain when the scope is next touched (`loadIndex`) or when a scoped storage
  event arrives while the scope is current. All queued work re-validates against live
  storage and the payload gate at apply time, so late application cannot corrupt a
  scope.

## Rejected alternatives

- **Per-slot partitioned index (independently addressable registrations).** Removes
  document-level lost updates for cross-slot writers at the root. Rejected for this
  PR: requires a storage format generation (v3 index), LRU derivation or a second
  shared document, a new migration, and rewrites of every read/repair path. The
  monolithic model with complete detection satisfies the invariants above at far
  lower migration and regression risk. Recorded for upstream consideration if
  event-driven convergence ever proves insufficient in production data.
- **Tombstones for deletion intent.** Unbounded growth or a second GC policy. The
  payload gate plus unconditional payload removal on delete achieves the same for the
  reachable sequences (see residuals).
- **Per-entry mutation counters.** Cross-tab counters need coordination the platform
  does not provide synchronously. Wall-clock `updatedAt` is sound for one-machine
  writers and already recorded per entry.
- **Synchronous cross-tab mutex.** No such primitive exists on the web platform
  (Web Locks are async, `SharedArrayBuffer` is not shared across same-origin tabs).

## Residual limits (documented, not hidden)

- Same-millisecond concurrent writes to the same entry resolve in commit-arrival
  order (equal `updatedAt`: the later committed document wins; repair does not revert
  equal revisions).
- A stale write can re-materialize an index entry whose payload was deleted after the
  snapshot (entry without payload). Existing read paths (`pruneMissingPayload`) and
  cold init (`cleanLocalIndex`) remove it; it cannot resurrect content.
- Crash between index commit and payload removal in a delete leaves an unindexed valid
  payload. Cold readers keep it (existing `preserveValid` contract); it cannot be
  re-indexed safely because a crash mid-create is indistinguishable without
  tombstones. Re-deleting the path removes it.
- IndexedDB mode: a tab whose mirror lacks the payload yet skips the repair; the
  owning tab repairs from its mirror. If the owning tab closes inside that window,
  the payload is garbage-collected after the existing one-hour orphan grace.
- Clock rollback on the machine can invert per-entry ordering. Same-domain as the
  existing `updatedAt` freshness checks throughout this subsystem.

## Evidence branches

- Probes R1–R9 from `mirror/audit-14897-20261220`, R10/R11 from
  `mirror/finalize-14897-20261220`, preserved unmodified in this tree.
- `FINALIZE-14897.md` retained from the finalize review.

## Publication record

- Production PR head: `6f33ae6e23c0f5eaa641bceb4615ba93f6a6d2c9`
  (tree `1013fc86f0d12cb143c085e9cbcb0e6df7b6a217`, one commit on
  `39dabadfd7f0`, original author and co-author trailer intact), published
  2026-12-20 with an explicit `--force-with-lease` against the verified old
  head `aace5f9bce6f`.
- Mirror evidence chain: `341a03aad6` (reproduction + findings),
  `95ec31c85d` (fix + regression tests), `ca97889295` (browser harness,
  evidence, perf probe), `a5b1b86eb9` (complexity refactor),
  `9c6e47eafe` (re-arm regression), `097ddea2fe` (hostile review),
  final handoff commit = branch tip.
- Overlay stack pointer: `mirror/stack-crosstab-20261220` (main `c487998a` +
  production head + overlays #10841, #24637, #24636, #24731, #24765, #24766,
  #25020 cherry-picked in order): tree `8c0ec28eb83e4d991b97a589cbe8de6bcd697056`,
  clean picks, stack typecheck pass, 986/987 on the integrated workflow sets
  (one pre-existing environment flake also failing on the untouched baseline).
  The method reproduces the previously verified tree `4e4b302b118b` when the
  original head is substituted, confirming comparability.
- Upstream CI on the new head shows only the automatically triggered external
  checks (Socket Security, cla-assistant: pass; CodeRabbit: skipping). The
  repository CI workflows have not executed; they require upstream
  maintainer action before running on this fork PR.

Gate note: the repository `pre-push` hook computes its audit base from the
fork's stale `main` (`5782b78ab72f`), which audits thousands of unrelated
files. The gate was therefore executed manually against the correct base
(`39dabadfd7f0`) in both configurations (plain and `--diff-file`), all exit 0,
with depcruise, knip, ESLint, oxfmt, `check:generated` and both typechecks run
against the exact published tree.

## Real-browser concurrency results (Chromium 158, system Chrome, Playwright)

Harness: `tools/crosstab-harness/` (mirror-branch test tool). Two origins, one
browser context each; real `isSecureContext` and Web Lock availability verified
per page (no lock manager mocked). `http://127.0.0.1` → secure, locks present,
IndexedDB payloads; `http://<LAN-IPv4>` → insecure, no locks, localStorage
payloads (the migration is lock-gated, so LAN installs run localStorage).

| Scenario                                           | Production head (insecure)                                                        | Production head (secure)                                         | Candidate (both origins)                                 |
| -------------------------------------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| env truth                                          | locks absent                                                                      | locks present                                                    | asserted                                                 |
| 80 concurrent drafts, 2 live tabs                  | 40/80 reachable; 80 payloads vs 40 entries                                        | 80/80                                                            | 80/80, no duplicates, payload parity, cold reader agrees |
| rename vs stale concurrent insert                  | rename reverted, old path resurrected, next autosave added a third duplicate slot | repaired                                                         | rename survives, no resurrection, no duplicate slot      |
| delete vs delayed repair, held repair lock         | deleted draft resurrected (`workflows/held.json`)                                 | same failure                                                     | deleted stays deleted                                    |
| delete vs 5 racing stale writes                    | survived (repair disabled hid the race)                                           | survived                                                         | survived                                                 |
| author tab dies mid-queue, surviving warm observer | n/a                                                                               | observer repairs (needs a surviving tab that observed the event) | 3/3 checks                                               |
| auth round trip with queued repair                 | queue dropped                                                                     | queue dropped                                                    | repair completes                                         |

Final candidate run: 32/32 checks (`tools/crosstab-harness/candidate-browser-run.txt`).

Residual limit found and confirmed while building this harness: a page never
receives its own storage events, and a cold tab that has not yet initialized a
scope ignores that scope's events by design. If the only tab that observed a
regression closes before its queued repair drains, recovery falls back to
payload survival: IndexedDB garbage-collects after the existing one-hour grace,
and a localStorage payload stays until the path is deleted again or a future
live observer of that scope's writes repairs or reclaims it. No entry is ever
left pointing at a missing payload by this window.

## Performance evidence (deterministic op counts, `perf14897.probe.test.ts`)

LocalStorage operations and payload parses, identical on production head and
candidate: first save of a new draft `{getItem: 7, setItem: 2, removeItem: 0,
payload parses: 1}`; per ordinary autosave overwrite `{4, 2, 0, 1}`. The parse
is the pre-existing `writePayload` write-validation, not new work. New async
repair scheduling costs one microtask per queued batch (no lock round-trip on
insecure origins, same lock path on secure ones) and detection adds an O(entries)
field comparison per cross-tab index event — off the hot path entirely.

## Hostile review record

Attempted falsifications of the consistency model and outcomes:

- Same-task reentrancy: `queueMicrotask`/lock callbacks cannot interleave with
  the synchronous prune/claim/apply blocks they race (single event loop per tab);
  verified by the held-lock browser scenario and unit interleavings.
- Stale application after scope change: every pass re-checks
  `scope === currentWorkspaceId()`, storage availability, payload presence with
  equal `updatedAt`, and per-entry revision before writing; the re-arm unit test
  proves batches keep but never apply to an away scope.
- Queue growth: batches are keyed per slot and merge; a locked-forever tab
  bounds growth at one record per slot (no unbounded queue).
- Quota failure inside a repair pass: the claimed batch is consumed and the
  write is lost; the next observed regression re-detects and re-queues, and
  saves themselves are failing and reported under the same condition, so the
  state is recoverable, not silently diverged.
- **New residual (pre-existing class, slightly more often triggered):**
  `saveIndexedOverwrite` rolls back its index write only while the index still
  equals its `newIndex`. A concurrent repair write can legitimately invalidate
  that read-back, so the rollback is skipped and the entry revision can exceed
  the committed payload revision by one save. This is the same pre-existing
  behavior any concurrent legitimate index write already produced (repairs are
  one more writer in a category, not a new category). The failed save returns
  false, the caller retries on backoff, and the next successful save rewrites
  both sides atomically.
- Deletion under hash-collision suffixes: `forgetPendingRepairs` matches by
  recorded path and deletes every recorded slot key plus the resolved slot,
  so deletion remains durable even when slot resolution would miss a
  displaced suffix key.
- `revertEntriesMetadata` never invents entries, never reorders, and never
  replaces equal or newer revisions; unit-tested against all three.
