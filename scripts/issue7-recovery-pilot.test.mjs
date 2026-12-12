import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const executable = fileURLToPath(new URL("./issue7-recovery-pilot.mjs", import.meta.url));

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "issue7-offline-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  function run(command, ...options) {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [executable, command, "--directory", directory, "--run-id", "test-run", ...options],
      { encoding: "utf8" },
    );
    return { status, output: stdout ? JSON.parse(stdout) : null, stderr };
  }

  return {
    directory,
    drafts: () => readdirSync(directory).filter((file) => file.startsWith("draft-")),
    reviews: () => readdirSync(directory).filter((file) => file.startsWith("review-")),
    run,
  };
}

test("restarts by durable run identity and reconciles a committed draft with a lost acknowledgement", (t) => {
  const { directory, drafts, reviews, run } = fixture(t);
  const start = run("start", "--lose-acknowledgement");
  assert.equal(start.status, 2);
  assert.equal(start.output.status, "acknowledgement-unknown");
  const [draftName] = drafts();
  assert.deepEqual(drafts(), [`draft-${start.output.effectId}.json`]);
  const draftBytes = readFileSync(join(directory, draftName), "utf8");
  const testPath = join(directory, "test-test-run.json");
  const testBytes = readFileSync(testPath, "utf8");
  assert.deepEqual(reviews(), []);

  const resumed = run("resume");
  assert.equal(resumed.status, 0);
  assert.equal(resumed.output.status, "awaiting-human-review");
  assert.equal(resumed.output.runId, start.output.runId);
  assert.equal(resumed.output.revision, start.output.revision);
  assert.equal(resumed.output.effectId, start.output.effectId);
  assert.deepEqual(resumed.output.draft, JSON.parse(draftBytes));
  assert.deepEqual(resumed.output.testEvidence, JSON.parse(testBytes));
  assert.equal(resumed.output.testEvidence.outcome, "passed");
  assert.equal(resumed.output.testEvidence.revision, resumed.output.revision);
  assert.equal(resumed.output.testEvidence.evidenceId, resumed.output.draft.testEvidenceId);
  assert.deepEqual(reviews(), ["review-test-run.json"]);

  assert.deepEqual(run("resume"), resumed);
  assert.deepEqual(run("start"), resumed);
  assert.deepEqual(drafts(), [draftName]);
  assert.equal(readFileSync(join(directory, draftName), "utf8"), draftBytes);
  assert.equal(readFileSync(testPath, "utf8"), testBytes);
});

test("a stale observed revision cannot generate review evidence", (t) => {
  const { drafts, reviews, run } = fixture(t);
  const start = run("start", "--lose-acknowledgement");
  const stale = run("resume", "--stale-revision");

  assert.equal(stale.status, 2);
  assert.equal(stale.output.status, "stale-revision");
  assert.equal(stale.output.revision, start.output.revision);
  assert.notEqual(stale.output.observedRevision, stale.output.revision);
  assert.equal(stale.output.approval.status, "refused");
  assert.equal(stale.output.approval.reason, "revision-mismatch");
  assert.equal(stale.output.approval.revision, stale.output.testEvidence.revision);
  assert.equal(stale.output.approval.testEvidenceId, stale.output.testEvidence.evidenceId);
  assert.deepEqual(reviews(), []);
  assert.deepEqual(drafts(), [`draft-${start.output.effectId}.json`]);
  assert.equal(run("resume").output.status, "awaiting-human-review");
  assert.equal(run("resume", "--stale-revision").output.status, "stale-revision");
});

test("missing effect after intent is durably recorded stops without retrying creation", (t) => {
  const { directory, drafts, reviews, run } = fixture(t);
  run("start", "--lose-acknowledgement");
  unlinkSync(join(directory, drafts()[0]));

  assert.equal(run("resume").output.status, "reconciliation-required");
  assert.equal(run("start").output.status, "reconciliation-required");
  assert.deepEqual(drafts(), []);
  assert.deepEqual(reviews(), []);
});

test("unknown run or mismatched effect fails closed", (t) => {
  const { directory, drafts, reviews, run } = fixture(t);
  assert.match(run("resume").stderr, /Durable run identity is missing/);
  assert.deepEqual(readdirSync(directory), []);
  run("start", "--lose-acknowledgement");
  const path = join(directory, drafts()[0]);
  const draft = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...draft, state: "open" }));
  const mismatch = run("resume");

  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /Synthetic draft does not match/);
  assert.deepEqual(reviews(), []);
});

for (const record of ["test", "review"]) {
  test(`corrupt ${record} evidence is preserved and cannot authorize recovery`, (t) => {
    const { directory, drafts, reviews, run } = fixture(t);
    const start = record === "test" ? run("start", "--lose-acknowledgement") : run("start");
    assert.equal(start.status, record === "test" ? 2 : 0);
    const path = join(directory, `${record}-test-run.json`);
    const original = JSON.parse(readFileSync(path, "utf8"));
    const corrupt = JSON.stringify({ ...original, revision: "wrong-revision" });
    writeFileSync(path, corrupt);
    const draftName = `draft-${start.output.effectId}.json`;
    const draftBytes = readFileSync(join(directory, draftName), "utf8");

    for (const command of ["resume", "start"]) {
      const attempt = run(command);
      assert.equal(attempt.status, 1);
      assert.equal(attempt.output, null);
      assert.match(attempt.stderr, /evidence does not match the durable run identity/);
      assert.equal(readFileSync(path, "utf8"), corrupt);
      assert.deepEqual(drafts(), [draftName]);
      assert.equal(readFileSync(join(directory, draftName), "utf8"), draftBytes);
      assert.deepEqual(reviews(), record === "review" ? ["review-test-run.json"] : []);
    }
  });
}

test("interruption before test publication preserves intent and requires reconciliation", (t) => {
  const { directory, run } = fixture(t);
  const hook = `
    const fs = require("node:fs");
    const link = fs.linkSync;
    fs.linkSync = (source, target) => {
      if (require("node:path").basename(target) === "test-test-run.json") process.exit(86);
      return link(source, target);
    };
    require("node:module").syncBuiltinESMExports();
  `;
  const hookDirectory = mkdtempSync(join(tmpdir(), "issue7-interrupt-"));
  t.after(() => rmSync(hookDirectory, { recursive: true, force: true }));
  const hookPath = join(hookDirectory, "interrupt.cjs");
  writeFileSync(hookPath, hook);
  const interrupted = spawnSync(process.execPath, [
    "--require", hookPath, executable, "start", "--directory", directory, "--run-id", "test-run",
  ]);
  assert.equal(interrupted.status, 86);
  const names = readdirSync(directory).sort();
  const intent = readFileSync(join(directory, "run-test-run.json"), "utf8");
  assert.deepEqual(names.filter((name) => name.endsWith(".json")), ["run-test-run.json"]);
  for (const command of ["resume", "start"]) {
    const attempt = run(command);
    assert.equal(attempt.status, 2);
    assert.equal(attempt.output.status, "reconciliation-required");
    assert.equal(attempt.output.effectId, JSON.parse(intent).effectId);
    assert.equal(readFileSync(join(directory, "run-test-run.json"), "utf8"), intent);
    assert.deepEqual(readdirSync(directory).sort(), names);
  }
});
