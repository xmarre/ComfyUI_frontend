# Independent audit of the QFN system-wide review — issue #24775

Status: in progress. Audit base: QFN final checkpoint
`f657ee7f2513ae2721ff34550c6747dd46fb650d`.

Initial finding recorded at checkpoint: the QFN branch contains the report
and the two probe files only. `matrix.log`, `flake-repeat.log` and
`full-suite-A.log`, which the report cites as evidence on the branch, are not
present in any commit of the branch.

## Interim notes (checkpoint 2)

- D1: Chromium 158 experiment (`audit-evidence/d1-chromium`) confirms six real
  HTTP requests per mount for 404 and for 503 `no-store`, and six more after a
  remount. A successful image re-mounted in the same document issues no
  request; after reload it issues one conditional request (304).
- D1: #18108 serves the original itself when thumbnail generation declines or
  `res` is not eligible. Only the 503 admission path returns an error that an
  original request could avoid.
- S7: without #18107, every `/api/jobs` request summarises the whole history
  before slicing, so the window size changes only per-row serialisation.
- `--disable-assets`: the backend default is assets off (except
  `--windows-standalone-build`). With assets on, the sidebar output list uses
  `useAssetsQuery`, not `useJobOutputHistory`.
- Issue text: "approximately 5.05 s elapsed before transmission". QFN wrote
  "time to first byte, i.e. server-side".
