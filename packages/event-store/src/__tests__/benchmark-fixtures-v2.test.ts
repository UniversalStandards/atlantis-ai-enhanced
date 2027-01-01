import { describe, expect, it } from "vitest";
import type { WorkflowContext } from "@atlantis/contracts";
import { runBoundedBenchmark } from "../provider-neutral-benchmark.js";
import { codingCaseV2, codingEvaluatorV2, conversationCaseV2, conversationEvaluatorV2, evaluateCodingV2, evaluateConversationV2 } from "../benchmark-fixtures-v2.js";

const codingGood = '{"trim":true,"grammar":"unsigned-decimal","min":0,"max":100}';
const codingBad = '{"trim":false,"grammar":"prefix","min":-100,"max":1000}';
const conversationGood = '{"service":"Atlas","state":"degraded","minutes":17,"cause":null,"evidence":["F1","F2","F3"]}';
function context(maxIterations: number): WorkflowContext {
  return { executionId: "fixture-v2", workflowId: "benchmark-workflow", workflowVersion: "2.0.0", userId: "synthetic", mode: "workflow", budget: { maxToolCalls: 0, maxRetries: 0, maxIterations, maxTokens: 10000, maxDurationMs: 60000, maxCostUsd: 0 }, usage: { toolCalls: 0, retries: 0, iterations: 0, inputTokens: 0, outputTokens: 0, durationMs: 0, costUsd: 0 }, metadata: {} };
}
describe("benchmark fixtures version 2", () => {
  it("scores actual corrected parser behavior, rejecting the existing defective configuration", () => {
    expect(evaluateCodingV2(codingGood)).toMatchObject({ score: 1, passed: true, metrics: { casesPassed: 15, casesTotal: 15 } });
    expect(evaluateCodingV2(codingBad).passed).toBe(false);
    expect(evaluateCodingV2(codingGood.replace('"max":100','"max":99')).passed).toBe(false);
  });
  it("rejects noncanonical output rather than executing it", () => {
    for (const raw of [codingGood+' prose', codingGood.replace('"min":0','"min":10,"min":0'), codingGood.replace('"min":0','"mi\\u006e":10,"min":0'), 'x'.repeat(2049), '{}', codingGood.replace('true','"true"'), codingGood.replace('"min":0','"min":0,"extra":1')]) {
      expect(evaluateCodingV2(raw)).toMatchObject({ score: 0, passed: false });
    }
  });
  it("checks facts, explicit uncertainty and citations rather than scripted scores", () => {
    expect(evaluateConversationV2(conversationGood)).toMatchObject({ score: 1, passed: true, metrics: { factsPassed: 5, factsTotal: 5 } });
    for (const raw of [conversationGood.replace('null','"power loss"'), conversationGood.replace('F3','F1'), conversationGood.replace('17','18'), conversationGood.replace('Atlas','Wrong'), conversationGood+' prose', 'x'.repeat(2049)]) {
      expect(evaluateConversationV2(raw).passed).toBe(false);
    }
  });
  it("uses existing bounded refinement with the same evaluator for every output", async () => {
    const r = await runBoundedBenchmark(codingCaseV2, context(2), { generate: async () => codingBad }, codingEvaluatorV2, { refine: async () => codingGood });
    expect(r).toMatchObject({ caseVersion: "2", passed: true, exhausted: false });
    expect(r.attempts).toHaveLength(2);
    expect(r.attempts[0]?.scorecard.passed).toBe(false);
    expect(r.final.scorecard.passed).toBe(true);
  });
  it("exhausts bounded refinement on invented conversation evidence", async () => {
    const wrong = conversationGood.replace('null','"invented cause"');
    const r = await runBoundedBenchmark(conversationCaseV2, context(2), { generate: async () => wrong }, conversationEvaluatorV2, { refine: async () => wrong });
    expect(r).toMatchObject({ caseVersion: "2", passed: false, exhausted: true });
    expect(r.attempts).toHaveLength(2);
  });
});
