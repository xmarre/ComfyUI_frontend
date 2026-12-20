# PR 14897 finalization check at aace5f9bce6f (audit only, not for merge)

Toolchain: Node v26.15.1, pnpm 12.23.0, Chromium 158.0.8127.88.

## Topology

- `refs/pull/14897/head` = `aace5f9bce6f`: a single commit on `39dabadfd7f0` with the co-author trailer retained. Its tree `4c1e6b124c2e` equals `mirror/14897-scope-20261220-a5f2`.
- `refs/pull/14897/merge` = `2cb452c60114` against main `c487998a26f5`.
- Rebuilding main + PR + overlays 10841, 24637, 24636, 24731, 24765, 24766, 25020 in order gives tree `4e4b302b118b`.

## Verification

| Check                                                                        | Result                                  |
| ---------------------------------------------------------------------------- | --------------------------------------- |
| Audit probes R1 to R9                                                        | 9/9 pass                                |
| `typecheck:app`, `typecheck:browser` (PR head)                               | pass                                    |
| `typecheck:app` (stack)                                                      | pass                                    |
| stack: `src/platform/workflow/{persistence,management/stores,core/services}` | 974/974                                 |
| Fallow pre-push and CI-equivalent (base `39dabadfd`)                         | exit 0; 0 introduced; 3 worsened (warn) |
| Upstream CI                                                                  | not observable from this environment    |

## Slot-repair review

1. R11 (`audit14897.insecure.probe.test.ts`). `verifyNewSlot` returns early when `navigator.locks` is undefined. Chromium exposes Web Locks only in secure contexts: on `http://<non-loopback-host>` it reports `isSecureContext: false` and `navigator.locks` undefined, while localStorage, IndexedDB and BroadcastChannel stay available. A displaced new slot is repaired with locks (R11a) and stays unindexed without them (R11b). `cleanLocalIndex` keeps the valid payload, but no path re-indexes or reclaims it.
2. R10 (`audit14897.rename.probe.test.ts`). `displacedEntries` only reports removed keys. A concurrent stale insert that reverts a surviving entry (rename, name, `isTemporary`) is not detected. The rename reverts to the old path, and the next autosave of the new path allocates a second slot. Reclamation cannot remove the old-path draft because no saved file matches it. A reverted `protectedFromEviction` is self-healing: the storage event clears `lastLocalWrite`, so the next save reads the payload flag.
3. Delayed deletion. If a displaced slot is removed before repair, `pruneCurrentScopeDraft` finds no entry and does not delete the payload. The lock callback then restores the slot when `payload.updatedAt` matches, so the deletion is undone. The window is one lock acquisition.
4. Auth transitions. `setAuthSubject` clears `pendingSlots`. A queued batch for the previous subject scope is dropped, and no later pass repairs that scope.
5. IndexedDB mirrors. A non-owning tab whose mirror has not received the payload skips the repair. The owning tab repairs from its own mirror. The repair depends on the owning tab staying open.
