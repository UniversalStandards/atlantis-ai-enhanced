import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

function installOfflineFixture() {
  const root = '/repos/UniversalStandards/atlantis-ai-enhanced';
  let reads = 0;
  globalThis.fetch = async url => {
    const {pathname} = new URL(url);
    let data;
    if (pathname === root) {
      reads++;
      const replaced = reads === 2 && process.env.REPLACE_REPOSITORY === 'yes';
      data = {id: replaced ? 2 : 1, visibility: 'public', private: false};
    } else if (pathname.startsWith(root + '/branches/')) {
      data = {commit: {sha: (process.env.FIXTURE_HEAD ?? 'a').repeat(40)}};
    } else if (pathname.startsWith(root + '/git/trees/')) {
      data = {tree: [], truncated: false};
    } else if (pathname === root + '/issues') {
      data = [];
    } else if (pathname.endsWith('/check-runs')) {
      data = {total_count: 0, check_runs: []};
    } else {
      throw Error('Unexpected fixture route: ' + pathname);
    }
    return Response.json(data);
  };
}

async function pauseBeforePublication() {
  const {default: fs} = await import('node:fs/promises');
  const {syncBuiltinESMExports} = await import('node:module');
  const rename = fs.rename;
  fs.rename = async (source, destination) => {
    const resume = new Promise(resolve => process.once('message', resolve));
    process.send(source);
    await resume;
    process.disconnect();
    await rename(source, destination);
  };
  syncBuiltinESMExports();
}

function createDashboardFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'dashboard-cli-'));
  t.after(() => rmSync(directory, {recursive: true, force: true}));
  const dashboard = join(directory, 'dashboard.html');
  const original = '<script type="application/json" id="data">{"rows":[],"groups":[],"connected":[]}</script>';
  writeFileSync(dashboard, original);
  const preload = join(directory, 'offline.mjs');
  writeFileSync(preload, '(' + installOfflineFixture.toString() + ')();\n' +
    'if (process.send) await (' + pauseBeforePublication.toString() + ')();');
  const cli = fileURLToPath(new URL('./refresh-portfolio.mjs', import.meta.url));
  return {directory, dashboard, original, args: ['--import', preload, cli, dashboard]};
}

function readSnapshot(path) {
  return JSON.parse(readFileSync(path, 'utf8').match(/>(.*)</s)[1]);
}

for (const replacement of [false, true]) {
  test(replacement ? 'CLI preserves previous dashboard on repository replacement' :
    'CLI installs the refreshed dashboard on stable repository identity', t => {
    const {directory, dashboard, original, args} = createDashboardFixture(t);
    const result = spawnSync(process.execPath, args, {
      env: {REPLACE_REPOSITORY: replacement ? 'yes' : 'no'}, encoding: 'utf8', timeout: 10000
    });
    assert.ifError(result.error);
    assert.deepEqual(readdirSync(directory).sort(), ['dashboard.html', 'offline.mjs']);
    const contents = readFileSync(dashboard, 'utf8');
    if (replacement) {
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Canonical repository identity changed during refresh/);
      assert.equal(contents, original);
    } else {
      assert.equal(result.status, 0, result.stderr);
      const snapshot = readSnapshot(dashboard);
      assert.equal(snapshot.head, 'a'.repeat(40));
      assert.deepEqual(snapshot.checkRuns, {head: snapshot.head, complete: true, runs: []});
    }
  });
}

test('CLI retries with an abandoned legacy staging file intact', t => {
  const {directory, dashboard, args} = createDashboardFixture(t);
  const abandoned = dashboard + '.refresh.tmp';
  const previousStaging = 'Abandoned staging file from an interrupted refresh';
  writeFileSync(abandoned, previousStaging);

  const result = spawnSync(process.execPath, args, {env: {}, encoding: 'utf8', timeout: 10000});
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const snapshot = readSnapshot(dashboard);
  assert.equal(snapshot.head, 'a'.repeat(40));
  assert.deepEqual(snapshot.checkRuns, {head: snapshot.head, complete: true, runs: []});
  assert.equal(readFileSync(abandoned, 'utf8'), previousStaging);
  assert.deepEqual(readdirSync(directory).sort(), ['dashboard.html', 'dashboard.html.refresh.tmp', 'offline.mjs']);
});

function startPausedWriter(t, args, head) {
  const child = spawn(process.execPath, args, {
    env: {FIXTURE_HEAD: head}, stdio: ['ignore', 'ignore', 'pipe', 'ipc'], signal: t.signal
  });
  t.after(() => child.kill());
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exit = once(child, 'close');
  const staged = Promise.race([
    once(child, 'message').then(([path]) => path),
    exit.then(([status]) => { throw Error(`Writer ${head} exited before publication (${status})\n${stderr}`); })
  ]);
  return {
    staged,
    async publish() {
      child.send('publish');
      const [status] = await exit;
      assert.equal(status, 0, stderr);
    }
  };
}

test('Concurrent CLI writers stage isolated dashboard snapshots', {timeout: 10000}, async t => {
  const {directory, dashboard, original, args} = createDashboardFixture(t);
  const first = startPausedWriter(t, args, 'a');
  const firstStage = await first.staged;
  const second = startPausedWriter(t, args, 'b');
  const secondStage = await second.staged;

  assert.notEqual(firstStage, secondStage);
  assert.equal(readFileSync(dashboard, 'utf8'), original);
  assert.equal(readSnapshot(firstStage).head, 'a'.repeat(40));
  assert.equal(readSnapshot(secondStage).head, 'b'.repeat(40));

  await first.publish();
  assert.equal(readSnapshot(dashboard).head, 'a'.repeat(40));
  assert.equal(readSnapshot(secondStage).head, 'b'.repeat(40));

  await second.publish();
  assert.equal(readSnapshot(dashboard).head, 'b'.repeat(40));
  assert.deepEqual(readdirSync(directory).sort(), ['dashboard.html', 'offline.mjs']);
});
