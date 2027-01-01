import type { EvaluationResult, Evaluator } from "@atlantis/contracts";
import type { BenchmarkCase } from "./provider-neutral-benchmark.js";

const MAX_OUTPUT = 2048;
type JSONRecord = Record<string, unknown>;

function parse(raw: string, fields: readonly string[]): JSONRecord | undefined {
  if (typeof raw !== "string" || raw.length > MAX_OUTPUT) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    const obj = value as JSONRecord;
    const keys = Object.keys(obj);
    const declared: string[] = [];
    // A valid JSON string token followed by a colon identifies a property name.
    // Values in these schemas are scalar or arrays of strings, never objects.
    for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?/gu)) {
      if (token[0].endsWith(":")) declared.push(JSON.parse(token[0].slice(0, -1)) as string);
    }
    if (keys.length !== fields.length || declared.length !== fields.length || new Set(declared).size !== declared.length
        || fields.some((f) => !Object.prototype.hasOwnProperty.call(obj, f))) return undefined;
    return obj;
  } catch { return undefined; }
}

const codingInput = [
  "Repair a percentage parser by returning a JSON configuration patch, no prose.",
  "Current config: trim=false, grammar=prefix, min=-100, max=1000.",
  "Requirements: trim outer whitespace, accept only complete unsigned decimal digit strings,",
  "and return an integer between 0 and 100 inclusive; reject other inputs.",
  'Return exactly {"trim":boolean,"grammar":"prefix"|"unsigned-decimal","min":integer,"max":integer}.',
].join(" ");
export const codingCaseV2: BenchmarkCase<string> = Object.freeze({
  id: "coding-fix-v1", version: "2", workflowKind: "coding", input: codingInput, passThreshold: .8,
});
const goldenCoding: readonly (readonly [string, number | null])[] = [
  ["0", 0], ["100", 100], [" 42 ", 42], ["001", 1], ["99", 99],
  ["101", null], ["-1", null], ["1.2", null], ["42xyz", null],
  ["1e1", null], ["+42", null], ["", null], ["   ", null],
  ["9007199254740992", null], ["0x10", null],
];
type ParserConfig = { trim: boolean; grammar: "prefix" | "unsigned-decimal"; min: number; max: number };
function runParser(input: string, cfg: ParserConfig): number | null {
  const text = cfg.trim ? input.trim() : input;
  const pattern = cfg.grammar === "unsigned-decimal" ? /^[0-9]+$/u : /^[+-]?[0-9]+/u;
  const match = text.match(pattern);
  if (!match || (cfg.grammar === "unsigned-decimal" && match[0] !== text)) return null;
  const n = Number(match[0]);
  return Number.isSafeInteger(n) && n >= cfg.min && n <= cfg.max ? n : null;
}
function result(score: number, passed: boolean, reasons: readonly string[], metrics: Record<string, number>): EvaluationResult {
  return { score, passed, reasons: [...reasons], metrics };
}
export function evaluateCodingV2(raw: string): EvaluationResult {
  const o = parse(raw, ["trim", "grammar", "min", "max"]);
  if (!o || typeof o.trim !== "boolean" || (o.grammar !== "prefix" && o.grammar !== "unsigned-decimal")
      || typeof o.min !== "number" || typeof o.max !== "number" || !Number.isSafeInteger(o.min)
      || !Number.isSafeInteger(o.max) || o.min < -1000 || o.max > 1000 || o.min > o.max) {
    return result(0, false, ["invalid parser patch"], { correctness: 0, schemaValidity: 0 });
  }
  const cfg: ParserConfig = { trim: o.trim, grammar: o.grammar, min: o.min, max: o.max };
  const failures = goldenCoding.filter(([input, expected]) => runParser(input, cfg) !== expected);
  const score = (goldenCoding.length - failures.length) / goldenCoding.length;
  // Threshold alone never permits an incorrect parser; every golden case is mandatory.
  return result(score, failures.length === 0, failures.map(([input]) => "failed golden case " + JSON.stringify(input)),
    { correctness: score, schemaValidity: 1, casesPassed: goldenCoding.length - failures.length, casesTotal: goldenCoding.length });
}

const conversationInput = [
  "Summarize this fictional service incident using only the supplied facts.",
  "F1: service=Atlas. F2: state=degraded. F3: incidentDurationMinutes=17. No cause is established.",
  'Return exactly {"service":string,"state":string,"minutes":integer,"cause":null,"evidence":["F1","F2","F3"]}.',
  "Do not invent a cause or infer remediation.",
].join(" ");
export const conversationCaseV2: BenchmarkCase<string> = Object.freeze({
  id: "conversation-grounded-v1", version: "2", workflowKind: "conversation", input: conversationInput, passThreshold: .85,
});
export function evaluateConversationV2(raw: string): EvaluationResult {
  const o = parse(raw, ["service", "state", "minutes", "cause", "evidence"]);
  if (!o || typeof o.service !== "string" || typeof o.state !== "string" || typeof o.minutes !== "number"
      || !Number.isSafeInteger(o.minutes) || (o.cause !== null && typeof o.cause !== "string") || !Array.isArray(o.evidence)
      || o.evidence.some((x) => typeof x !== "string")) {
    return result(0, false, ["invalid summary schema"], { grounding: 0, schemaValidity: 0 });
  }
  const evidence = o.evidence;
  const checks = [
    [o.service === "Atlas", "service"], [o.state === "degraded", "state"], [o.minutes === 17, "duration"],
    [o.cause === null, "unsupported cause"], [
      evidence.length === 3 && new Set(evidence).size === 3 && ["F1", "F2", "F3"].every(x => evidence.includes(x)),
      "evidence references",
    ],
  ] as const;
  const failures = checks.filter(([passed]) => !passed);
  const score = (checks.length - failures.length) / checks.length;
  return result(score, failures.length === 0, failures.map(([, field]) => "invalid " + field),
    { grounding: score, schemaValidity: 1, factsPassed: checks.length - failures.length, factsTotal: checks.length });
}
export const codingEvaluatorV2: Evaluator<string> = { evaluate: async (raw) => evaluateCodingV2(raw) };
export const conversationEvaluatorV2: Evaluator<string> = { evaluate: async (raw) => evaluateConversationV2(raw) };
