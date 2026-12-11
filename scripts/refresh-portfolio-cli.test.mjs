import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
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
      data = {commit: {sha: 'a'.repeat(40)}};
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

for (const replacement of [false, true]) {
  test(replacement ? 'CLI preserves previous dashboard on repository replacement' :
    'CLI installs the refreshed dashboard on stable repository identity', t => {
    const directory = mkdtempSync(join(tmpdir(), 'dashboard-cli-'));
    t.after(() => rmSync(directory, {recursive: true, force: true}));
    const dashboard = join(directory, 'dashboard.html');
    const original = '<script type="application/json" id="data">{"rows":[],"groups":[],"connected":[]}</script>';
    writeFileSync(dashboard, original);
    const preload = join(directory, 'offline.mjs');
    writeFileSync(preload, '(' + installOfflineFixture.toString() + ')()');
    const cli = fileURLToPath(new URL('./refresh-portfolio.mjs', import.meta.url));
    const result = spawnSync(process.execPath, ['--import', preload, cli, dashboard], {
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
      const snapshot = JSON.parse(contents.match(/>(.*)</s)[1]);
      assert.equal(snapshot.head, 'a'.repeat(40));
      assert.deepEqual(snapshot.checkRuns, {head: snapshot.head, complete: true, runs: []});
    }
  });
}
