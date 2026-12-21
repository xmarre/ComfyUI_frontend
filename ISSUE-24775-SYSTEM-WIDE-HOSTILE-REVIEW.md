
# System-wide hostile review — issue #24775 (long-session performance)

Status: checkpoint 1 of N. Topology verified; architecture reconstruction and
cross-PR review in progress.

Review-only assignment. No production PR, PR description or collaborator
contact was modified.

## 1. Verified repository and PR topology

Measured 2026-12-21 against `github.com` with `git` 2.52.0 and `gh` 2.82.0.

| Item | Value |
| --- | --- |
| Upstream repository | `Comfy-Org/ComfyUI_frontend` |
| Upstream `main` head | `00cdc30e9917305e983cc1c964818aedfe0abdac` — `fix: only focus SearchInput when the input rendered an element (#25816)`, 2026-12-21 16:58 +0000 |
| Shared parent of all five PRs | `39dabadfd7f069c86f4f06b9ac6d36d02c6ad8ab` — `[chore] Update Ingest API types from cloud@e3f0fb8a (#25798)`, 2026-12-20 07:57 +0000 |
| Fork | `xmarre/ComfyUI_frontend` |
| Review mirror branch | `xmarre/ComfyUI_frontend` → `mirror/issue-24775-system-review-20261221` |

Frontend PR heads, all single-commit, all parented on `39dabadf`:

| PR | Branch | Head | Parent | Files | +/− |
| --- | --- | --- | --- | ---: | --- |
| #24637 | `fix/queue-snapshot-ownership` | `6075711686ef4cb8619fce6a7c77c498048ad66b` | `39dabadf` | 7 | +231 / −72 |
| #24731 | `fix/retain-resolved-asset-history` | `9c9fb8650cb1b51f64fc437d967ba07356fdfb25` | `39dabadf` | 22 | +2334 / −189 |
| #24636 | `perf/local-queue-row-thumbnails` | `6701bd9d8fc0f68233cbd71663c0b4549bf89a9f` | `39dabadf` | 6 | +203 / −7 |
| #24765 | `fix/cancel-obsolete-node-previews` | `4869bc612d5b82500c2888e61fb29a45e0df269b` | `39dabadf` | 2 | +205 / −57 |
| #24766 | `fix/retire-obsolete-render-loops` | `cc19aa39fbc29abfddfd49cd5b7bd22c9275c79e` | `39dabadf` | 5 | +110 / −28 |

No PR is stacked on another: the five heads are siblings that share one parent.
GitHub reports every PR `MERGEABLE` against `main`. Independent verification
with `git merge-tree --write-tree upstream/main <head>` reports a clean merge
for all five heads on `00cdc30e99`.

Main moved 138 files since the shared parent. Three of those files are also
touched by the reviewed PRs, so a clean textual merge does not by itself show
semantic compatibility:

- `packages/api-client/src/ComfyApi.ts` — #24731
- `src/components/graph/GraphCanvas.vue` — #24766
- `src/lib/litegraph/src/LGraphCanvas.ts` — #24766

Review state (upstream):

| PR | Human review | Merge state |
| --- | --- | --- |
| #24637 | `dante01yoon` APPROVED 2026-12-21 17:22 +0000 after one `CHANGES_REQUESTED` cycle | `BLOCKED` |
| #24731 | CodeRabbit only | `BLOCKED` |
| #24636 | CodeRabbit only | `BLOCKED` |
| #24765 | CodeRabbit only | `BLOCKED` |
| #24766 | CodeRabbit only | `BLOCKED` |

CI state (upstream): every `pull_request` workflow run on all five heads is
`completed/action_required`. Upstream CI has never executed on any reviewed
head; the only checks that ran are `cla-assistant`, Socket Security and
CodeRabbit. See section 10.

Backend dependencies (Comfy-Org/ComfyUI, all OPEN, single commit unless noted):

| Item | Type | Head |
| --- | --- | --- |
| #18107 Reduce work for paginated job history requests | PR (dependency of #24637 semantics) | `3728648d9110c19b8f4ffddf294fe449d2cc1c62` |
| #18136 Add lightweight stored job output descriptors | PR (optional capability for #24731) | `4fe1df9c4640c7641a9de9310be6a3025e367ae6` |
| #18108 Serve bounded local image thumbnails from `/view` | PR (optional capability for #24636) | `b1bc70acf90f220f2f088ddaba7a66a16ef16292` |
| #16927 downscaled JPEG previews from `/view` with `res=` | PR, 11 commits (related implementation proposal) | `5a99e4439e5d5125c607ca13d7ac30727dc59b2d` |
| #18142 Long-session API performance tracking | Issue | — |
| #18143 Wan VAE model-residency tracking | Issue (independent workstream) | — |

## 2. Architectural dependency graph

Pending.

## 3. Cross-PR compatibility matrix

Pending.

## 4. Confirmed defects

Pending.

## 5. Suspected defects

Pending.

## 6. Rejected hypotheses

Pending.

## 7. Differential tests and exact results

Pending.

## 8. Performance claims

Pending.

## 9. Proposed minimal remediations

Pending.

## 10. Merge conflicts, review blockers, CI limitations

Upstream CI has not run on any reviewed head (section 1). All local test
evidence in this review therefore comes from Vitest runs in the review
worktrees, not from upstream CI.

## 11. Recommended merge/dependency order

Pending.

## 12. Independent merge readiness

Pending.

## 13. Operational disclosures and unverified assumptions

- Work performed in `D:/temp/review-24775-system` on
  `mirror/issue-24775-system-review-20261221` (branched from `upstream/main`
  `00cdc30e99`). Original PR branches, earlier mirror branches and the WSL
  checkout were not written to.
- Network access to GitHub used for read-only API queries.

