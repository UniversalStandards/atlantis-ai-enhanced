# Issue #7 offline draft recovery pilot

The pilot exercises durable recovery at the draft pull request boundary using synthetic identities and a local file-backed draft ledger. It runs with Node.js and filesystem access to a fresh scratch directory. It has no GitHub client, network calls, credentials, or merge, deployment, or production operations. The operational gate still requires the authorized run described in the [adapter acceptance criteria](../architecture/SELF_IMPROVEMENT_OPERATIONAL_ADAPTER_ACCEPTANCE.md).

Run these commands from the repository root. Each command launches a new process.

```sh
pilot_dir=$(mktemp -d)
node scripts/issue7-recovery-pilot.mjs start --directory "$pilot_dir" --run-id example --lose-acknowledgement
node scripts/issue7-recovery-pilot.mjs resume --directory "$pilot_dir" --run-id example --stale-revision
node scripts/issue7-recovery-pilot.mjs resume --directory "$pilot_dir" --run-id example
node --test scripts/issue7-recovery-pilot.test.mjs
```

| Command | Exit | Expected outcome |
| --- | --- | --- |
| Start with lost acknowledgement | 2 | Records the run intent and revision-bound synthetic test evidence, then creates one synthetic draft. Reports `acknowledgement-unknown` before saving review evidence. |
| Resume with a stale revision | 2 | Reports `stale-revision`, refuses the simulated prior approval tied to the old tested revision, and leaves the existing draft and test evidence unchanged. |
| Resume with the pinned revision | 0 | Looks up the draft using the effect identity derived from the durable run ID and pinned revision. Verifies the persisted draft and test evidence and stops at `awaiting-human-review`. |
| Repeat a successful resume | 0 | Returns the same review evidence and leaves one draft. |

A durable intent without a corresponding draft reports `reconciliation-required` with exit 2. The pilot preserves that ambiguity and does not submit another draft. Missing run identity or mismatched evidence exits 1. Records are published with exclusive filesystem operations and store only fixture identities and dispositions. Use a local filesystem supporting hard links and directory sync.
