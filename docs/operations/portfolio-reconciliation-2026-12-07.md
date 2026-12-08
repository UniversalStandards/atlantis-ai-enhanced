# Portfolio reconciliation — 2026-12-07

## 1.0 Baseline and authority
Canonical sprint: `68cd0a80eec956cfdb6ed5c3643840fa027b88e9`. Release PR #10 remains open; PR base `b1cdcbf1b5e44f7e61a603b1d710c4d1fe2004b6`, head `68cd0a80eec956cfdb6ed5c3643840fa027b88e9`. This work packet is a projection of source records, not certification. The [dashboard](portfolio-control-center.html) contains 65 canonical engineering records, 359 tracked file paths and 12 connected repository inventories. 26 source records open, 17 merged PRs, 22 closed without merge evidence (including closed issues). Source status is not delivery acceptance. The original modernization plan and original issue/PR bodies are retained as drill-down context. No new test run is claimed.

## 2.0 Release-first execution order
| Order | Canonical work packet | Qualification |
|---|---|---|
| 1 | #13 | Prove effective release-gate enforcement and bypass restrictions, without weakening controls. |
| 2 | #7 | Use existing proposal generator, actual isolated nonproduction patch workspace, evidence, independent review stop. |
| 3 | #6 | Use existing provider-neutral benchmark harness; authorized real provider evidence only. |
| 4 | #2, #3 | Reconcile every acceptance criterion against actual integrated code and evidence, including identity, data redaction and durable reference app. |
| 5 | #44–#51 | Reconcile harness and tracker slices against actual integration; preserve source-of-truth and readback. |
| 6 | #8 | Prove external persistence, artifact provenance, same-run trace, deployment and rollback rehearsal, continuous non-vacuous burn-in. |
| 7 | #36 | Resolve dependency advisories in separate reviewed compatible work packet. |
| 8 | #67 | UIBL after duplicate/gap audit; independently decouple from mandatory release gates. |
| 9 | #64 | Continue full portfolio reconciliation and Projects v2 projection; no evidence-free closure. |

Historical evidence: #8 reports clean frozen install/typecheck, 1,081 Vitest tests and 2 actual Chromium tests, Contracts, Conformance, CodeQL and Socket passing at the above SHA on 2026-12-03. These checks were not rerun in this work packet. #42 is integrated; do not duplicate. Source discrepancy: issue collection shows PR #39 open whereas #8 says closed unmerged; verify directly. #63 targets a competing kernel; review overlap with existing sprint before transplanting only proven deltas; ADR 0004 numbering is reserved in that PR and is not reused here. #59 supersedes #57; #60 replaces #56. #66 licensing is separate from technical acceptance.

## 3.0 Connected surfaces (discovery, not certification)
| Repository | Tree entries | Observed SHA | Issue/PR records |
|---|---:|---|---:|
| HITMAN | 16 | f4a1cd212b95c8d96bcb00d6c78885fec3f9a60b | 1 |
| HIT-MAN | unknown | unavailable | 0 |
| SWARM | 310 | cfd33482db482c9caa45aa72a0b9e3c4e3d96f9a | 25 |
| PROJECT-SWARM | 229 | eadda5bdb75af4cc5f50003325bec8583f6995a0 | 18 |
| CAROMAR | 70 | b449c59747544070512c62a5618160e5ea34872e | 5 |
| UniversalStandards | 24 | 8d309029ee94ba82f1eb72aa78c6d34965bbf1c1 | 4 |
| Atlantis.ai | 23 | 5b809ba8458b76a35d289f101acacf1145f1e24f | 3 |
| ATLANTIS-AI---GOOGLE-AI-STUDIO-VERSION | 65 | 3f7a358c00e41cd9a64af41cb30176f75c4fe8eb | 0 |
| openclaw | 11777 | 5a759ea04c9d33c8157877452a31d4a26aca3f44 | 0 |
| mcp | unknown | unavailable | 100+ (page full) |
| github-mcp-server | 337 | 5ca232e45b7281a91b3061b3dfbbdc24941f8303 | 0 |
| browser-mcp | 73 | b9044247ed97caf3228eb6630559dbf17ad18571 | 1 |
SWARM #22 and #24 remain open; reconcile PROJECT-SWARM duplicate lineage rather than merging blindly. UniversalStandards #1–#4 remain open, including identity/trust and upstream portfolio controls. HIT-MAN tree reports empty; no automatic deletion. CAROMAR's SWARM consolidation packet needs review. OPENCLAW and MCP candidates are independent components, not assumed integrated. UAIP and Universal Standard MCP Server exact canonical repository mapping remains to be established. Future audit must inspect source, dependency graphs, branch/PR history, all pages, CI and deployment evidence, including private repositories only in authorized contexts (do not expose private data in public reports).

## 4.0 Dashboard data contract
Every record requires stable repository+issue ID, parent and dependency links, type, status, priority, owner, created/updated/closed dates, actor and agent attribution with evidence, exact head, implementation summary, acceptance tests, evidence references, independent reviewer, outstanding action and history. Separate actor identity from assigned identity and self-reported attribution; never invent who did the work. Preserve source discussion and events. Keep historical source and derived delivery state separate. A completed parent cannot imply its children are complete. Record manual ownership and reconcile projects via #46–#51 with dry run/idempotency/readback. Dashboard is an offline point-in-time snapshot; follow original links for full historical discussion. #8 and #10 have 807 and 702 comments respectively at snapshot, not individually reconciled here. No Projects v2 board write verified. Implement automated read-only refresh and paginated historical ingestion as a bounded packet under #64; validate source freshness before showing Done.

Lifecycle history comes from the public canonical repository’s issue timeline endpoint, which serves both issues and pull requests. A refresh checks up to 100 live records in descending issue-number order and five pages of 100 items per record. It retains only the event ID, type, actor login and timestamp for supported state, assignment, label, milestone, rename, lock and review-request changes. Links point to the exact event in the canonical GitHub API. Events from previously verified pages remain visible after a partial read, with an explicit partial label. The empty state means a complete read found no events in the selected categories. Inline review threads, cross-reference payloads and historical records absent from the live issue inventory are outside this timeline collection.

## 5.0 Controlled workflow evolution and executive emergency governance (proposal)
Reuse #7 and ADR 0002; every change to workflow, tool scopes, model routing, adapters, policies or approval rules must receive risk classification, versioned diff, independent evaluations, adversarial/security tests, signed evidence, staged promotion and explicit rollback. Runtime agents may propose but cannot approve their own changes, alter their own authority, or rewrite the independent control plane. Continuous checks and drift detection trigger non-destructive containment and requalification; preserve existing permission boundaries.

Executive emergency authority is implemented as a documented, independently administered, strongly authenticated emergency control plane, not an undocumented bypass or secret shared credential. The emergency service may suspend or isolate only explicitly scoped managed workloads. Require authorization, protected audit evidence, and independent recovery verification; keep operations usable during agent failure. Factory recovery is restoration from verified trusted configuration and releases through a separately approved human-run process, never silent modification of records or broad shared infrastructure. Terminal decommissioning is an independently authorized human-run disposition process with scope validation, retention/legal obligations and evidence preservation; no runtime-triggered wipe, destructive automation, or deletion of independent audit/recovery records. The emergency identifiers are policy labels, not passwords. Do not publish credential material or operational access procedures. Tests use synthetic workloads and simulation; no real destructive operation is included.

## 6.0 Standing work discipline
Resolve ordinary blockers autonomously by using permitted alternate connectors, isolating work packets, using safe test doubles, reconciling conflicts and preserving proof. If a production permission or safety boundary is genuinely unavailable, continue independent work and record the exact residual gate in the dashboard instead of bypassing it. Do not stop an entire program for a single unrelated dependency. No self-approval, unreviewed release, fabricated tests, forced merges, or change to release/security controls for expediency.
