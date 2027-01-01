import { createHash, randomUUID } from "node:crypto";
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

const FIXTURE = "issue-7-offline-draft-recovery-v1";
const syntheticPatch = "trim then lowercase";
const revision = digest(syntheticPatch);

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function readRecord(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

// Publish a complete record exactly once and never overwrite existing evidence.
function publish(directory, name, record) {
  const pending = join(directory, `.pending-${randomUUID()}`);
  const target = join(directory, name);
  const fd = openSync(pending, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, JSON.stringify(record) + "\n");
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      linkSync(pending, target);
    } catch (error) {
      if (error.code === "EEXIST") return false;
      throw error;
    }
    const directoryFd = openSync(directory, "r");
    try {
      fsyncSync(directoryFd);
    } finally {
      closeSync(directoryFd);
    }
    return true;
  } finally {
    unlinkSync(pending);
  }
}

function execute(mode, options) {
  const { directory, "run-id": runId } = options;
  if (!directory || !runId || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(runId)) {
    throw new Error("Provide --directory and a lowercase --run-id of 1–63 characters");
  }
  if (mode !== "start" && mode !== "resume") throw new Error("Use start or resume");
  if (mode === "start" && options["stale-revision"]) {
    throw new Error("The stale revision fixture applies only to resume");
  }
  if (mode === "resume" && options["lose-acknowledgement"]) {
    throw new Error("The lost acknowledgement fixture applies only to start");
  }

  const effectId = digest(JSON.stringify([FIXTURE, runId, revision]));
  const intent = { fixture: FIXTURE, runId, revision, effectId };
  const testEvidence = {
    evidenceId: digest(JSON.stringify([FIXTURE, runId, revision, "synthetic-test"])),
    runId,
    revision,
    check: "normalizes fixture input",
    outcome: "passed",
  };
  const draft = { effectId, runId, revision, testEvidenceId: testEvidence.evidenceId, state: "draft" };
  const result = { mode: "offline-synthetic", ...intent };
  const intentName = `run-${runId}.json`;
  const draftName = `draft-${effectId}.json`;
  const testName = `test-${runId}.json`;
  const review = { ...result, status: "awaiting-human-review", draft, testEvidence };

  if (mode === "start") {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (publish(directory, intentName, intent)) {
      // Exercise one deterministic fixture check before the synthetic draft effect.
      const input = "  Example  ";
      if (input.trim().toLowerCase() !== "example") throw new Error("Synthetic test failed");
      if (!publish(directory, testName, testEvidence)) throw new Error("Synthetic test evidence already exists");
      // The local provider ledger stands in for a remote draft that commits before returning.
      if (!publish(directory, draftName, draft)) throw new Error("Synthetic draft already exists");
      if (options["lose-acknowledgement"]) {
        return { ...result, status: "acknowledgement-unknown" };
      }
    }
  }

  const persistedIntent = readRecord(join(directory, intentName));
  if (JSON.stringify(persistedIntent) !== JSON.stringify(intent)) {
    throw new Error("Durable run identity is missing or does not match the fixture");
  }
  const actualDraft = readRecord(join(directory, draftName));
  const persistedTest = readRecord(join(directory, testName));
  if (persistedTest === null && actualDraft === null) {
    return { ...result, status: "reconciliation-required" };
  }
  if (JSON.stringify(persistedTest) !== JSON.stringify(testEvidence)) {
    throw new Error("Synthetic test evidence does not match the durable run identity");
  }
  const observedRevision = options["stale-revision"] ? digest("lowercase without trimming") : revision;
  if (observedRevision !== persistedIntent.revision) {
    const priorApprovalFixture = {
      approvalId: digest(JSON.stringify([FIXTURE, runId, persistedTest.evidenceId, "synthetic-approval"])),
      runId,
      revision: persistedTest.revision,
      testEvidenceId: persistedTest.evidenceId,
    };
    return {
      ...result,
      status: "stale-revision",
      observedRevision,
      testEvidence: persistedTest,
      approval: { ...priorApprovalFixture, status: "refused", reason: "revision-mismatch" },
    };
  }
  if (actualDraft === null) return { ...result, status: "reconciliation-required" };
  if (JSON.stringify(actualDraft) !== JSON.stringify(draft)) {
    throw new Error("Synthetic draft does not match the durable run identity");
  }

  const reviewName = `review-${runId}.json`;
  if (!publish(directory, reviewName, review) &&
    JSON.stringify(readRecord(join(directory, reviewName))) !== JSON.stringify(review)) {
    throw new Error("Existing review evidence does not match the durable run identity");
  }
  return review;
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      directory: { type: "string" },
      "run-id": { type: "string" },
      "lose-acknowledgement": { type: "boolean" },
      "stale-revision": { type: "boolean" },
    },
  });
  if (positionals.length !== 1) throw new Error("Provide one command, start or resume");
  const result = execute(positionals[0], values);
  process.stdout.write(JSON.stringify(result) + "\n");
  if (result.status !== "awaiting-human-review") process.exitCode = 2;
} catch (error) {
  process.stderr.write(`Issue #7 recovery pilot: ${error.message}\n`);
  process.exitCode = 1;
}
