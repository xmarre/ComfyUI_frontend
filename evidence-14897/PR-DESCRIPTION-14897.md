## Summary

Workflow drafts survive storage quota failures, keep checkpoint metadata atomic with graph content, and stay recoverable when several tabs write the shared draft index concurrently. Each draft allocation carries a generation and a per-slot ownership registration, so a tab can restore a slot that another tab's stale index write displaced, and can refuse destructive changes without positive ownership evidence.

Behavior:

- A displaced draft is restored from its registration and graph, also after a rename and on origins without Web Locks (plain HTTP on a LAN address).
- Queued repairs keep the newest observed revision, survive transient index read and quota failures (one delayed retry), and are acknowledged only after a successful or definitively obsolete pass.
- A delayed metadata revert never gives one path two slots; a destination occupied by another draft stays with its committed owner.
- Deletion verifies ownership, withdraws the registration and graph before it publishes the index removal, removes unindexed registrations of the same path and drops queued legacy observations of that path. It never deletes another draft's graph through an obsolete path hash.
- Interleaved allocations of one path from two tabs are one logical draft: it stays readable, savable and deletable.
- Drafts and graphs written by clients without generations are treated as legacy writes of the same allocation.
- IndexedDB orphan collection keeps registered graphs; other unindexed graphs are collected after the grace period.

Known limits: concurrent edits of one path are last-writer-wins. An index entry can briefly outlive its payload after racing deletions; readers treat it as absent. Registration adds one small localStorage write on creation and rename; deletion scans registration keys of its scope.

## Verification

- `vitest run src/platform/workflow src/components/dialog`: 3881 passed, 4 skipped.
- New unit coverage in `workflowDraftStoreV2.crossTab.test.ts` (older-client rewrites, queued legacy repair after deletion, same-path supersession and interleaved allocation) and `workflowDraftStoreV2.indexedDb.test.ts` (registered displaced graph past the orphan grace).
- Real Chromium, two or three tabs on one profile, on a secure origin (Web Locks, IndexedDB) and a non-loopback HTTP origin (no Web Locks, localStorage): rename after displacement, deletion while peers repair, three concurrent writers, rename and create races, and same-path saves with deletion. All scenarios pass on both origins in repeated isolated runs. Finite runs do not cover every interleaving.
- `pnpm format:check`, `lint`, `typecheck`, `typecheck:browser`, `knip`, `depcruise`, `check:generated` and `fallow audit` pass against the parent commit.
- Merges cleanly with #10841, #24637, #24636, #24731, #24765, #24766 and #25020 on current main; typecheck and the workflow suites pass on the combined tree.
- Not run: Playwright E2E against a ComfyUI backend.
