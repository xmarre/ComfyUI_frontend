# Independent audit of PR 14897 cross-tab persistence (audit only, not for merge)

- Production head under audit: `6f33ae6e23c0` (single commit on `39dabadfd7f0`); previous production head: `aace5f9bce6f`.
- Implementation evidence: `mirror/crosstab-14897-20261220` @ `b7573b4a1ddf`. Integration evidence: `mirror/stack-crosstab-20261220` @ `697a07649`.
- This branch starts at the production head. Audit probes, harnesses and findings live under `audit-crosstab-14897/` and `src/**/audit*.probe.test.ts`.

Status: final. See `AUDIT.md` for the findings, score and evidence index.
