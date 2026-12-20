# Hostile review — PR #14897 (review only)

Head: e019fd016e980afd4f6fffc7bca7825bb65ef7fb (single commit, parent = base)
Base: 39dabadfd7f069c86f4f06b9ac6d36d02c6ad8ab
Merge-base: 39dabadfd7f069c86f4f06b9ac6d36d02c6ad8ab
Current main at review: 5fe1ef7c1b737073382e97ec6cd41fff95cc7f25
Merge head -> main: clean, no overlapping files.

## Confirmed finding

### P2 — Negative lineage / protection cache drops payload-only metadata on overwrite

`workflowDraftStoreV2.ts:189-210` (`payloadFor`): when `lineageByDraft` already
has a key (including the negative `null` set by `readDraftInCurrentScope`) and
`storedEntry.protectedFromEviction` is a boolean, `readPayload` is skipped.
`lineage` and payload-only `protectedFromEviction` written externally (other
tab, legacy payload-only writer, `setLineage` bypassed by direct payload write)
are therefore discarded on the next overwrite. Base code always read
`previousPayload`. Reproducible with focused Vitest probes (payload edited
directly after a first save, then `saveDraft`): lineage `wf-1/3` became
`undefined`; index `protectedFromEviction: true` became `false`.
Impact: CRDT reset lineage loss (#21945 consumer); sticky checkpoint may become
reclaimable (mitigated by `isModified` / saved-identical / closed filters).
Fix direction: read payload when cached lineage is `null` and index protection
is `false` (or track payload provenance), or invalidate cache on external
index/payload change. Regression risk: one extra payload read per cold overwrite.

## Rejected / non-defects

- IndexedDB sync tests `keeps a draft another tab writes...` and
  `recovers the accepted remote edit...`: fail in full-file runs on both base
  and head (pre-existing / ordering-sensitive), pass individually on base.
- Non-string / missing legacy ids in validated restore: handled by
  `ensureWorkflowId` / `getLegacyWorkflowId`; covered by new tests.
- `initialState` change in `workflowService.persistActiveWorkflowDraft`:
  getter delegates to `changeTracker.initialState`; equivalent.
- `saveIndexedOverwrite` / `savePayloadBeforeIndex` rollback: fault-injection
  tests pass; `safeLocalStorage.write` returns failed outcome (not throw).

## Tests

- `pnpm vitest run` new rollback/view-state/persistenceControl/workflowStore.persistence/storageIO: 93 passed.
- `pnpm vitest run src/platform/workflow/persistence/ ...`: 509 passed, 2 failed (above).
- `workflowService.test.ts`, `useWorkflowPersistenceV2.test.ts`,
  `comfyWorkflow.test.ts`, `workflowRecovery.test.ts`: 384 passed.
- `pnpm typecheck:app`: pass. `oxfmt --check` (8 changed src files): pass.
  `oxlint --type-aware` (8 changed src files): pass.
- Merged head into current main: clean; rollback + view-state suites 21 passed.
- Browser tests: not run (no ComfyUI backend in this environment).
