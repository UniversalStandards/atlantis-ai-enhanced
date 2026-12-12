# Operational alpha acceptance audit · December 11, 2026

PR #10 and the sprint branch both point to `68cd0a80eec956cfdb6ed5c3643840fa027b88e9`. The release remains open. Seven successful checks cover that sprint head. The release record reports a frozen install, typecheck, 1,081 Vitest tests and two Chromium tests. These results establish a regression baseline. Operational acceptance also requires the candidate-specific evidence below. [Sprint tracker](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/8) · [Release record](https://github.com/UniversalStandards/atlantis-ai-enhanced/pull/10) · [Contracts](https://github.com/UniversalStandards/atlantis-ai-enhanced/actions/runs/39531317613/job/118997615771) · [Conformance](https://github.com/UniversalStandards/atlantis-ai-enhanced/actions/runs/39531317616/job/118997615808) · [CodeQL](https://github.com/UniversalStandards/atlantis-ai-enhanced/runs/118997774591)

## Day-7 gates

Gate names follow the [pinned release matrix](https://github.com/UniversalStandards/atlantis-ai-enhanced/blob/68cd0a80eec956cfdb6ed5c3643840fa027b88e9/docs/verification/DAY7_RELEASE_VERIFICATION_MATRIX.md). The tracker and PR supply later evidence where the matrix describes an older state.

| Gate | Evidence and remaining acceptance work |
|---|---|
| Regression suite | Sprint checks passed. Requalify a changed release candidate. |
| Repository release control | The tracker records active main ruleset 22946371, one approval and required check validate from app 15368. Demonstrate effective enforcement against pending or failing checks and verify bypass restrictions under [#13](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/13). |
| Unauthorized protected actions | Approval and policy tests cover components. Verify zero unauthorized protected mutations on the release candidate. |
| Repository-improvement reference workflow | Connect request, authorization, routing, durable execution, tool action, independent verification, evidence and response in one operational run. |
| Self-improvement review gate | Proposal generation exists. Capture an isolated patch, test results, security review and the operational stop at awaiting-human-review under [#7](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/7). |
| Durable release artifacts | Exercise independent clients, restart and acknowledgement loss on an authorized external adapter. |
| Recovery ownership | Verify single ownership, fencing and stale-owner rejection across independent processes and restarts. |
| Provider failover | Exercise real takeover and authoritative settlement on the approved durable adapter. Track the separate real-provider benchmark under [#6](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/6). |
| Ownership / immutable-writer atomicity | Demonstrate reconciliation of uncertain writes without divergent ownership and commit state. |
| Trace completeness | Account for every required causal event and replay the same release execution. |
| Telemetry | Demonstrate downstream delivery and preservation of authoritative evidence during export failure. |
| Browser runtime | Integrated #42 covers the real Chromium reference UI against a deterministic mock. Verify operational launch, lifecycle and text, HTML and accessibility observers on the candidate. The four-case #72 run covers separate, unmerged changes. [Independent #72 review](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/8#issuecomment-7604624682) |
| Deployment reproducibility | Record an authorized rehearsal from immutable inputs through post-deploy checks. |
| Rollback reproducibility | Rehearse restoration of a known-good candidate and verify preserved state and evidence. |
| Burn-in | Record continuous work and recovery across the configured window, with failures and resource use accounted for. [Rehearsal evidence requirements](https://github.com/UniversalStandards/atlantis-ai-enhanced/blob/68cd0a80eec956cfdb6ed5c3643840fa027b88e9/docs/verification/DAY7_DEPLOYMENT_ROLLBACK_BURNIN_EVIDENCE.md) |

## Original work carried forward

The sprint tracks inventory (#1), platform contracts (#2), the governed reference app (#3), workflows (#4), tracing (#5), evaluations (#6) and isolated development (#7). Source closure of #1, #4 and #5 does not supply same-run release evidence. For the next audit packet, trace each [#2 contract requirement](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/2) to integrated code and a test at the sprint SHA, then do the same for [#3](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/3). Keep real-provider and operational proof open wherever the available test uses a mock.

## Governed conversation acceptance (#3)

The [original requirement](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/3) covers the whole sign-in-to-tool scenario after a clean checkout. The table refers to the sprint revision above. The [reference runtime](../../apps/reference-governed-conversation/src/browser-runtime.ts), [conversation service](../../packages/event-store/src/governed-conversation.ts), [integration tests](../../apps/reference-governed-conversation/test/reference-browser.e2e.test.ts) and [Chromium scenarios](../../apps/reference-governed-conversation/test/reference-browser.runtime.playwright.ts) provide the source evidence.

| Requirement | Sprint evidence | Work remaining |
|---|---|---|
| Authentication and tenant context | The reference UI accepts a user and tenant. Ownership checks restrict conversation access. | Bind identity to an authenticated session and verify isolation in that configuration. |
| Persistent conversations and messages | A fresh app instance and a browser reload recover state from the reference stores. The browser uses session storage. | Demonstrate restart recovery on the selected external store. |
| OpenAI and deterministic mock adapters | The service takes an injected streaming provider and includes an echo mock. | Run both adapters through the same application entry point on an authorized candidate. |
| Streaming responses | The service consumes asynchronous chunks. The browser waits for the complete array and joins it before rendering. | Show the first chunk in the UI while the final chunk is still pending. |
| Model-selection metadata | Sprint records a fixed mock label for assistant messages. [PR #74](https://github.com/UniversalStandards/atlantis-ai-enhanced/pull/74) captures adapter-declared metadata and omits unknown metadata. | Review and integrate the fix, then verify actual model provenance during the authorized provider run. |
| Harmless demonstration tool | Chromium exercises the blocked call before approval and successful echo-status call afterward. | Include the same assertions in the full authenticated scenario. |
| Policy, approval UI and audit | Tests exercise policy denial, bound approval, rejection of replayed approvals and audit readback. | Verify the decision and its audit record belong to the same full-scenario execution. |
| User-controlled deletion | Supported local-store redaction is tested. An unsupported store can acknowledge deletion while retaining the text on sprint. [PR #60](https://github.com/UniversalStandards/atlantis-ai-enhanced/pull/60) corrects that path. | Integrate through review and verify stored content directly after deletion. |
| Clean checkout and evaluation | [Sprint verification](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/3#issuecomment-7625288134) records 19 service, nine reference integration and two Chromium tests. The benchmark fixture uses a supplied generator and evaluator. | Run a scenario-specific evaluation alongside unit, integration and browser tests from a clean checkout. |

In a local integration rehearsal, sprint plus #60 and #74 produced tree `0bbe3802c25d8fc1e0ac0a85ee84bec90bcc6fe1`. All 586 event-store tests across 98 files and the event-store TypeScript check passed. Both PRs still require repository review.

For #2, the [contract-by-contract matrix in PR #71](https://github.com/UniversalStandards/atlantis-ai-enhanced/blob/00ccb668f0fc3d6d31a2fd5f2afb1422df507ce4/docs/verification/ISSUE_2_CONTRACT_ACCEPTANCE.md) tracks implementation and public-interface gaps. The [provider reconciliation](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/2#issuecomment-7496855226) requires mock and real adapters to run through unchanged application code. #74 addresses recorded provenance only.

## Execution tracing, budgets and replay (#5)

The [issue closure](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/5#issuecomment-5450855054) records platform acceptance at `c49ac47b`. The evidence below is present at sprint `68cd0a80`. Operational trace completeness and downstream telemetry remain Day-7 gates.

| Original scope | Sprint evidence | Remaining verification |
|---|---|---|
| Canonical event envelope and event coverage | The [event sink tests](../../packages/event-store/test/execution-event-sink.test.ts) cover appending and reading events. The [event catalog](../../packages/contracts/src/execution-event-types.ts) includes workflow attempts, tools, evaluation, approvals and supervisor escalation. | Trace agent, model and policy decisions to their actual records on the same candidate run. Catalog membership alone cannot establish producer coverage. |
| Trace and topology API | [Topology tests](../../packages/event-store/test/execution-topology.test.ts) exercise causal edges. The [reference workflow](../../packages/event-store/test/day7-reference-workflow.acceptance.test.ts) publishes a complete fixture trace and withholds the artifact while approval is pending. | Capture the displayed conversation graph for the operational run and reconcile its nodes to recorded events. |
| Tool, retry, iteration, token, time and cost limits | [Execution summary tests](../../packages/event-store/test/execution-summary.test.ts) exercise elapsed time, usage totals, headroom and an exceeded token limit. | Distinguish reporting an excess from enforcing each configured limit during execution. |
| Circuit breakers and escalation records | [Workflow tests](../../packages/contracts/test/workflow-orchestration.test.ts) assert supervisor escalation. | Demonstrate the configured breaker transition and its escalation record under the same failure. |
| Deterministic fixture replay | [Replay evidence tests](../../packages/event-store/test/execution-replay-evidence.test.ts) compare repeated canonical projections and reject divergence and fixture substitution. | Replay the recorded candidate trace and compare its evidence. |
| OpenTelemetry export | [Exporter tests](../../packages/event-store/test/opentelemetry-release-exporter.test.ts) exercise span projection, adapter delivery and sink failure. | Verify downstream receipt on an authorized collector and evidence retention through an export failure. |

## Provider evaluation and bounded refinement (#6)

[Issue #6](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/6) requires coding and conversation scorecards plus a benchmark report comparing a mock with a real provider. [PR #24](https://github.com/UniversalStandards/atlantis-ai-enhanced/pull/24) supplies the bounded benchmark harness.

| Requirement | Evidence at sprint `68cd0a80` | Remaining acceptance work |
|---|---|---|
| Coding and conversation regression fixtures | The [benchmark tests](../../packages/event-store/src/__tests__/provider-neutral-benchmark.test.ts) exercise bounded coding refinement, deterministic conversation scoring, evaluator failure and exhausted budgets. | Establish versioned golden datasets and representative correctness, safety, grounding and tool-use evaluations for both workflows. |
| Model comparison and measurements | The [benchmark contract](../../packages/event-store/src/provider-neutral-benchmark.ts) records measurements and validates supplied metrics. Tests reject fabricated measurements for gated real-provider evidence. | Run the same authorized benchmark with a real provider and mock, then retain the report with latency, cost and configuration provenance. |
| Promotion, tool loops and coordination failures | The harness enforces a refinement budget and a score threshold. | Trace these results to workflow, prompt and model promotion decisions. Exercise tool-loop detection and worker coordination failures separately. |

## Issue #7 — review-gated improvement proposals

| Original requirement | Source evidence | Outstanding acceptance |
| --- | --- | --- |
| Runtime and development permissions, isolated patch, prohibited production mutation | The [patch generator](../../packages/event-store/src/self-improvement-patch-generator.ts) delegates patch work to an injected isolated workspace. The [operational authorization contract](../../packages/contracts/src/self-improvement-operational-candidate-authorization.ts) defines candidate admission. | Demonstrate scoped permissions on an admitted development workspace and preserve the runtime boundary throughout the run. |
| Failed evaluation, proposal provenance, benefit, risk and rollback | The [generator tests](../../packages/event-store/src/self-improvement-patch-generator.test.ts) exercise failure-triggered generation, evidence identity and review gates. | Trace one real isolated patch from its triggering evaluation to its immutable proposal, including expected benefit, risk and rollback. |
| Tests, follow-up evaluation, security review and human approval | [Issue #7](https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/7) records the integrated generator stopping at human review. [PR #73](https://github.com/UniversalStandards/atlantis-ai-enhanced/pull/73) exercises restart and corrupt-evidence handling with synthetic adapters. | Attach the test, evaluation and security evidence from the same operational run and demonstrate that it stops at human review without production mutation. Keep #7 open pending this evidence. |
