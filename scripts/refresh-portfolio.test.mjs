import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {paginate,replaceSnapshot,reconcileGroups,toRecord,refresh} from './refresh-portfolio.mjs';
const canonicalId = 101;
const relatedId = 202;
const record=n=>({number:n,title:'Task '+n,state:'open',html_url:'https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/'+n,user:{login:'example'},body:'</script><script>bad</script>'});
const html=replaceSnapshot('<script type="application/json" id="data">{}</script>',{rows:[toRecord(record(1),true)],groups:[['old',[1]]],connected:[],critical:[]});
test('paginate across full page',async()=>{const rows=await paginate(async p=>p.endsWith('page=1')?Array.from({length:100},(_,i)=>record(i+1)):[record(101)],'/issues');assert.equal(rows.length,101)});
test('reject duplicate pages',async()=>{await assert.rejects(paginate(async()=>Array.from({length:100},(_,i)=>record(i+1)),'/issues'),/Duplicate/)});
test('new records never lost',()=>{assert.deepEqual(reconcileGroups([['a',[1]]],[{number:1},{number:2}]),[['a',[1]],['Newly discovered — classify before acceptance',[2]]])});
test('snapshot safely embeds hostile text',()=>{const out=replaceSnapshot(html,{body:'</script><script>bad</script>'});assert.equal((out.match(/<\/script>/g)||[]).length,1);assert.ok(out.includes('\\u003c'))});
test('refresh keeps unavailable issue numbers and the exact tree',async()=>{const data=await refresh(html,async p=>{if(p.endsWith('/atlantis-ai-enhanced'))return {id:canonicalId,visibility:'public',private:false};if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};if(p.includes('/git/trees/'))return {tree:[{type:'blob',path:'README.md'}],truncated:false};if(p.includes('/issues?'))return [record(2)];throw Error(p)});assert.equal(data.rows.length,2);assert.deepEqual(data.rows.find(x=>x.number===1),{number:1,unavailable:true});assert.equal(data.head,'a'.repeat(40));assert.deepEqual(data.files,['README.md'])});
test('private canonical repository rejected',async()=>{await assert.rejects(refresh(html,async()=>({id:canonicalId,visibility:'private',private:true})),/non-public/)});

test('successive refreshes preserve manually classified tasks and reuse the discovery group', () => {
  const classified = [['Release qualification', [8]]];
  const first = reconcileGroups(classified, [{number: 8}, {number: 69}]);
  const second = reconcileGroups(first, [{number: 8}, {number: 69}, {number: 70}]);
  assert.deepEqual(second, [
    ['Release qualification', [8]],
    ['Newly discovered — classify before acceptance', [69, 70]]
  ]);
  assert.deepEqual(reconcileGroups(second, [{number: 8}, {number: 69}, {number: 70}]), second);
});

test('issue pagination order does not change the serialized snapshot', async () => {
  const discovery = 'Newly discovered — classify before acceptance';
  const previous = replaceSnapshot(html, {
    rows: [record(9), record(3), record(8), record(4)].map(row => toRecord(row, true)),
    groups: [['Curated', [9, 3]], [discovery, [8, 4]]],
    connected: [{name: 'related'}]
  });
  const read = (canonical, related) => async path => {
    if (path.endsWith('/related')) return {id: relatedId, visibility: 'public', default_branch: 'main'};
    if (path.includes('/related/issues?')) return related.map(record);
    if (path.includes('/issues?')) return canonical.map(record);
    return readForChecks(async () => ({total_count: 0, check_runs: []}))(path);
  };
  const first = await refresh(previous, read([9, 7, 3, 6, 8], [5, 2]));
  const second = await refresh(previous, read([6, 8, 3, 7, 9], [2, 5]));
  assert.deepEqual(first.rows.map(row => row.number), [3, 4, 6, 7, 8, 9]);
  assert.deepEqual(first.groups, [['Curated', [9, 3]], [discovery, [4, 6, 7, 8]]]);
  assert.deepEqual(first.connected[0].issues.map(row => row.number), [5, 2]);
  assert.equal(replaceSnapshot(previous, first), replaceSnapshot(previous, second));
});

test('assignee and tree response order does not change the serialized snapshot', async () => {
  const previous = replaceSnapshot(html, {
    rows: [], groups: [], connected: [{name: 'related'}], critical: []
  });
  const tree = [
    {type: 'blob', path: 'z.md'},
    {type: 'tree', path: 'docs'},
    {type: 'blob', path: 'docs/guide.md'},
    {type: 'blob', path: 'README.md'}
  ];
  const read = (logins, entries) => async path => {
    if (path.endsWith('/related')) return {id: relatedId, visibility: 'public', default_branch: 'main'};
    if (path.includes('/issues?')) {
      return [{...record(1), assignees: logins.map(login => ({login}))}];
    }
    if (path.includes('/git/trees/')) return {sha: relatedTree, tree: entries, truncated: false};
    return readForChecks(async () => ({total_count: 0, check_runs: []}))(path);
  };
  const logins = ['zoe', 'Alex', 'ada'];
  const first = await refresh(previous, read(logins, tree));
  const second = await refresh(previous, read([...logins].reverse(), [...tree].reverse()));
  assert.deepEqual(first.rows[0].assigned, ['Alex', 'ada', 'zoe']);
  assert.deepEqual(first.connected[0].issues[0].assigned, ['Alex', 'ada', 'zoe']);
  assert.deepEqual(first.files, ['README.md', 'docs/guide.md', 'z.md']);
  assert.deepEqual(first.connected[0].roots, ['README.md', 'docs', 'z.md']);
  assert.equal(first.connected[0].entries, 4);
  assert.equal(replaceSnapshot(previous, first), replaceSnapshot(previous, second));
});

test('canonical head movement aborts snapshot',async()=>{
  let reads=0;
  await assert.rejects(refresh(html,async p=>{
    if(p.endsWith('/atlantis-ai-enhanced'))return {id:canonicalId,visibility:'public',private:false};
    if(p.includes('/branches/'))return {commit:{sha:(++reads===1?'a':'b').repeat(40)}};
    if(p.includes('/git/trees/'))return {tree:[],truncated:false};
    if(p.includes('/issues?'))return [record(2)];
    throw Error(p);
  }),/Canonical head changed/);
});
test('unknown canonical tree completeness aborts snapshot',async()=>{
  await assert.rejects(refresh(html,async p=>{
    if(p.endsWith('/atlantis-ai-enhanced'))return {id:canonicalId,visibility:'public',private:false};
    if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};
    if(p.includes('/git/trees/'))return {tree:[]};
    throw Error(p);
  }),/Incomplete canonical tree/);
});
test('malformed connected tree remains unverified without exposing stale inventory',async()=>{
  const withConnected=replaceSnapshot(html,{rows:[],groups:[],connected:[{name:'related',roots:['old-private-file']}],critical:[]});
  const data=await refresh(withConnected,async p=>{
    if(p.endsWith('/atlantis-ai-enhanced'))return {id:canonicalId,visibility:'public',private:false};
    if(p.endsWith('/related'))return {id:relatedId,visibility:'public',private:false,default_branch:'main'};
    if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};
    if(p.includes('/related/git/trees/'))return {sha:'b'.repeat(40),truncated:false,tree:[{}]};
    if(p.includes('/git/trees/'))return {tree:[],truncated:false};
    if(p.includes('/issues?'))return [];
    throw Error(p);
  });
  assert.equal(data.connected[0].errors,true);
  assert.equal(data.connected[0].roots,undefined);
});

test('invalid canonical entry type and empty connected paths are never accepted',async()=>{
  const read=async p=>{
    if(p.endsWith('/atlantis-ai-enhanced'))return {id:canonicalId,visibility:'public',private:false};
    if(p.endsWith('/related'))return {id:relatedId,visibility:'public',private:false,default_branch:'main'};
    if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};
    if(p.includes('/git/trees/'))return {sha:'b'.repeat(40),tree:[{path:'README.md',type:'invalid'}],truncated:false};
    throw Error(p);
  };
  await assert.rejects(refresh(html,read),/Incomplete canonical tree/);
  const withConnected=replaceSnapshot(html,{rows:[],groups:[],connected:[{name:'related'}],critical:[]});
  const data=await refresh(withConnected,async p=>{
    if(p.includes('/related/git/trees/'))return {sha:'b'.repeat(40),tree:[{path:'',type:'blob'}],truncated:false};
    if(p.includes('/git/trees/'))return {tree:[],truncated:false};
    if(p.includes('/issues?'))return [];
    return read(p);
  });
  assert.equal(data.connected[0].errors,true);
});

const checkHead = 'b'.repeat(40);
const relatedHead = 'c'.repeat(40);
const relatedTree = 'd'.repeat(40);
const relatedPath = '/repos/UniversalStandards/related';
const relatedDefault = 'release/public';
const relatedRefPath = `${relatedPath}/branches/${encodeURIComponent(relatedDefault)}`;
const relatedTreePath = `${relatedPath}/git/trees/${relatedHead}?recursive=1`;
const relatedChecksPath = `${relatedPath}/commits/${relatedHead}/check-runs?filter=latest&per_page=100&page=`;
const checkRun = (id, head = checkHead) => ({
  id, head_sha: head, name: 'Check ' + id, status: 'completed',
  conclusion: 'success', details_url: 'https://internal.example/sensitive', output: {text: 'sensitive'}
});
const withOldChecks = replaceSnapshot(html, {
  rows: [], groups: [], connected: [], critical: [],
  checkRuns: {head: 'a'.repeat(40), complete: true, runs: [{name: 'Old check'}]}
});
const readForChecks = readChecks => async path => {
  if (path.endsWith('/atlantis-ai-enhanced')) return {id: canonicalId, visibility: 'public', private: false};
  if (path.includes('/branches/')) return {commit: {sha: checkHead}};
  if (path.includes('/git/trees/')) return {tree: [], truncated: false};
  if (path.includes('/issues?')) return [];
  if (path.includes('/issues/comments?')) return [];
  return readChecks(path);
};

test('connected inventory reads its exact tree and paginated check runs at the default branch commit', async () => {
  const paths = [];
  const snapshot = replaceSnapshot(html, {rows: [], groups: [], connected: [{name: 'related'}]});
  const data = await refresh(snapshot, async path => {
    if (!path.startsWith(relatedPath)) return readForChecks(() => { throw Error(path); })(path);
    paths.push(path);
    if (path === relatedPath) return {id: relatedId, visibility: 'public', default_branch: relatedDefault};
    if (path === relatedRefPath) return {commit: {sha: relatedHead}};
    if (path === relatedTreePath) return {
      sha: relatedTree, truncated: false, tree: [{path: 'README.md', type: 'blob'}]
    };
    if (path === relatedChecksPath + '1') return {
      total_count: 101, check_runs: Array.from({length: 100}, (_, i) => checkRun(101 - i, relatedHead))
    };
    if (path === relatedChecksPath + '2') return {total_count: 101, check_runs: [checkRun(1, relatedHead)]};
    if (path.includes('/issues?')) return [];
    throw Error(path);
  });
  assert.deepEqual(paths.filter(path => path.includes('/branches/')), [relatedRefPath, relatedRefPath]);
  assert.deepEqual(paths.filter(path => path.includes('/git/trees/')), [relatedTreePath]);
  assert.ok(paths.indexOf(relatedRefPath) < paths.indexOf(relatedTreePath));
  assert.ok(paths.indexOf(relatedTreePath) < paths.lastIndexOf(relatedRefPath));
  const checkPaths = paths.filter(path => path.includes('/check-runs?'));
  assert.deepEqual(checkPaths, [relatedChecksPath + '1', relatedChecksPath + '2']);
  assert.ok(paths.indexOf(relatedRefPath) < paths.indexOf(checkPaths[0]));
  assert.ok(paths.indexOf(checkPaths[1]) < paths.lastIndexOf(relatedRefPath));
  assert.deepEqual(data.connected, [{name: 'related', issues: [], issuePageFull: false,
    defaultBranch: relatedDefault, head: relatedHead, sha: relatedTree,
    checkRuns: {
      head: relatedHead, complete: true,
      runs: Array.from({length: 101}, (_, i) => ({
        id: i + 1, name: 'Check ' + (i + 1), status: 'completed', conclusion: 'success',
        url: `https://github.com/UniversalStandards/related/runs/${i + 1}`
      }))
    },
    entries: 1, roots: ['README.md'], errors: false}]);
});

for (const [outcome, reason] of [
  ['missing final repository identity', 'Not verified in this refresh'],
  ['changed repository identity', 'Repository identity changed during refresh'],
  ['changed default branch', 'Default branch changed during refresh'],
  ['changed commit', 'Default branch head changed during refresh'],
  ['unavailable initial ref', 'Not verified in this refresh'],
  ['unavailable final ref', 'Not verified in this refresh'],
  ['invalid initial commit', 'Not verified in this refresh'],
  ['missing default branch', 'Not verified in this refresh']
]) {
  test(`connected inventory is withheld for ${outcome}`, async () => {
    let metadataReads = 0;
    let refReads = 0;
    const paths = [];
    const snapshot = replaceSnapshot(html, {rows: [], groups: [], connected: [{
      name: 'related', head: 'e'.repeat(40), sha: 'f'.repeat(40), roots: ['stale-path'],
      checkRuns: {head: 'e'.repeat(40), complete: true, runs: [{name: 'stale-check'}]}
    }]});
    const data = await refresh(snapshot, async path => {
      if (!path.startsWith(relatedPath)) return readForChecks(() => { throw Error(path); })(path);
      paths.push(path);
      if (path === relatedPath) {
        metadataReads++;
        if (outcome === 'missing default branch') return {id: relatedId, visibility: 'public'};
        const default_branch = outcome === 'changed default branch' && metadataReads === 2
          ? 'different-branch' : relatedDefault;
        if (outcome === 'missing final repository identity' && metadataReads === 2) {
          return {visibility: 'public', default_branch};
        }
        const id = outcome === 'changed repository identity' && metadataReads === 2 ? relatedId + 1 : relatedId;
        return {id, visibility: 'public', default_branch};
      }
      if (path === relatedRefPath) {
        refReads++;
        if (outcome === 'unavailable initial ref' || (outcome === 'unavailable final ref' && refReads === 2)) {
          throw Error('unavailable-branch');
        }
        if (outcome === 'invalid initial commit') return {commit: {sha: relatedTree.slice(1)}};
        return {commit: {sha: outcome === 'changed commit' && refReads === 2 ? 'a'.repeat(40) : relatedHead}};
      }
      if (path === relatedTreePath) return {
        sha: relatedTree, truncated: false, tree: [{path: 'collected-path', type: 'blob'}]
      };
      if (path === relatedChecksPath + '1') return {
        total_count: 1, check_runs: [{...checkRun(1, relatedHead), name: 'collected-check'}]
      };
      if (path.includes('/issues?')) return [{...record(1), title: 'collected-issue'}];
      throw Error(path);
    });
    assert.deepEqual(data.connected, [{name: 'related', errors: true, issues: null, reason}]);
    assert.doesNotMatch(replaceSnapshot(snapshot, data), /(?:stale-path|collected-path|collected-issue|stale-check|collected-check|unavailable-branch)/);
    if (outcome === 'unavailable initial ref' || outcome === 'invalid initial commit') {
      assert.deepEqual(paths, [relatedPath, relatedRefPath]);
    } else if (outcome === 'missing default branch') {
      assert.deepEqual(paths, [relatedPath]);
    } else {
      assert.ok(paths.includes(relatedTreePath));
      assert.ok(paths.includes(relatedChecksPath + '1'));
      assert.equal(metadataReads, 2);
      assert.equal(refReads, ['missing final repository identity', 'changed repository identity', 'changed default branch'].includes(outcome) ? 1 : 2);
    }
  });
}

test('collects latest check runs for the exact sprint commit across pages', async () => {
  const paths = [];
  const data = await refresh(withOldChecks, readForChecks(async path => {
    paths.push(path);
    const page = new URL(path, 'https://api.github.com').searchParams.get('page');
    return {
      total_count: 101,
      check_runs: page === '1' ? Array.from({length: 100}, (_, i) => checkRun(101 - i)) : [checkRun(1)]
    };
  }));
  const endpoint = '/repos/UniversalStandards/atlantis-ai-enhanced/commits/' + checkHead + '/check-runs';
  assert.deepEqual(paths, [1, 2].map(page => endpoint + '?filter=latest&per_page=100&page=' + page));
  assert.equal(data.checkRuns.head, data.head);
  assert.equal(data.checkRuns.complete, true);
  assert.equal(data.checkRuns.runs.length, 101);
  assert.deepEqual(data.checkRuns.runs[0], {
    id: 1, name: 'Check 1', status: 'completed', conclusion: 'success',
    url: 'https://github.com/UniversalStandards/atlantis-ai-enhanced/runs/1'
  });
});

test('distinguishes zero check runs from an unavailable or invalid read', async () => {
  const empty = await refresh(withOldChecks, readForChecks(async () => ({total_count: 0, check_runs: []})));
  assert.deepEqual(empty.checkRuns, {head: checkHead, complete: true, runs: []});

  const badReads = [
    async () => { throw new Error('GitHub read failed: HTTP 403'); },
    async () => ({total_count: 2, check_runs: [checkRun(1)]}),
    async () => ({total_count: 1, check_runs: [{...checkRun(1), head_sha: 'a'.repeat(40)}]}),
    async () => ({total_count: 2, check_runs: [checkRun(1), checkRun(1)]}),
    async path => {
      if (path.endsWith('page=2')) throw new Error('GitHub read failed: HTTP 502');
      return {total_count: 101, check_runs: Array.from({length: 100}, (_, i) => checkRun(i + 1))};
    }
  ];
  for (const readChecks of badReads) {
    const data = await refresh(withOldChecks, readForChecks(readChecks));
    assert.deepEqual(data.checkRuns, {head: checkHead, complete: false, runs: []});
  }
});

test('connected check runs distinguish empty results from invalid or unavailable data', async () => {
  const snapshot = replaceSnapshot(html, {rows: [], groups: [], critical: [], connected: [{
    name: 'related',
    checkRuns: {head: relatedHead, complete: true, runs: [{name: 'stale-check'}]}
  }]});
  const collect = readRelatedChecks => refresh(snapshot, async path => {
    if (path === relatedPath) return {id: relatedId, visibility: 'public', default_branch: relatedDefault};
    if (path === relatedRefPath) return {commit: {sha: relatedHead}};
    if (path === relatedTreePath) return {sha: relatedTree, truncated: false, tree: []};
    if (path.startsWith(relatedChecksPath)) return readRelatedChecks(path);
    return readForChecks(() => ({total_count: 0, check_runs: []}))(path);
  });
  const empty = await collect(() => ({total_count: 0, check_runs: []}));
  assert.deepEqual(empty.connected[0].checkRuns, {head: relatedHead, complete: true, runs: []});

  const badReads = [
    () => { throw Error('GitHub read failed: HTTP 403'); },
    () => ({total_count: 2, check_runs: [checkRun(1, relatedHead)]}),
    () => ({total_count: 1, check_runs: [checkRun(1)]}),
    () => ({total_count: 2, check_runs: [checkRun(1, relatedHead), checkRun(1, relatedHead)]}),
    path => {
      if (path.endsWith('page=2')) throw Error('GitHub read failed: HTTP 502');
      return {total_count: 101, check_runs: Array.from({length: 100}, (_, i) => checkRun(i + 1, relatedHead))};
    }
  ];
  for (const readRelatedChecks of badReads) {
    const data = await collect(readRelatedChecks);
    assert.equal(data.connected[0].errors, false);
    assert.deepEqual(data.connected[0].checkRuns, {head: relatedHead, complete: false, runs: []});
    assert.doesNotMatch(replaceSnapshot(snapshot, data), /stale-check/);
  }
});

test('absent rows discard stale content across refreshes and return with current metadata', async () => {
  const sentinel = 'WITHDRAWN_CANONICAL_METADATA';
  const previous = {
    rows: [
      {...toRecord(record(1), true), title: sentinel, body: sentinel, source: sentinel,
        accepted: true, extra: {sensitive: sentinel}},
      {number: 2, unavailable: true}
    ],
    groups: [['Curated', [1, 2]]],
    connected: []
  };
  let live = [];
  const read = async path => {
    if (path.includes('/issues?')) return live;
    return readForChecks(async () => ({total_count: 0, check_runs: []}))(path);
  };

  const first = await refresh(replaceSnapshot(html, previous), read);
  const firstHtml = replaceSnapshot(html, first);
  assert.deepEqual(first.rows, [{number: 1, unavailable: true}, {number: 2, unavailable: true}]);
  assert.deepEqual(first.groups, previous.groups);
  assert.ok(!firstHtml.includes(sentinel));

  const second = await refresh(firstHtml, read);
  assert.deepEqual(second.rows, first.rows);
  assert.deepEqual(second.groups, first.groups);

  live = [{...record(1), title: 'Current issue', body: 'Generated by [Claude Code]'}];
  const returned = await refresh(replaceSnapshot(html, second), read);
  assert.deepEqual(returned.rows, [toRecord(live[0], true), {number: 2, unavailable: true}]);
  assert.deepEqual(returned.groups, first.groups);
  assert.ok(!replaceSnapshot(html, returned).includes(sentinel));
});

const commentRepo = 'UniversalStandards/atlantis-ai-enhanced';
const discussionComment = (id, number = 1, type = 'issues') => ({
  id,
  issue_url: 'https://api.github.com/repos/' + commentRepo + '/issues/' + number,
  html_url: 'https://github.com/' + commentRepo + '/' + type + '/' + number + '#issuecomment-' + id,
  user: {login: 'service[bot]', email: 'private@example.test'},
  created_at: id === 101 ? '2026-11-30T10:00:00Z' : '2026-12-01T10:00:00Z',
  updated_at: '2026-12-02T10:00:00Z',
  body: 'Sensitive raw discussion'
});
const readForDiscussion = (issues, readComments) => async path => {
  if (path.includes('/issues?')) return issues;
  if (path.includes('/issues/comments?')) return readComments(path);
  return readForChecks(async () => ({total_count: 0, check_runs: []}))(path);
};
const oldDiscussion = replaceSnapshot(html, {
  rows: [], groups: [], connected: [],
  issueComments: {complete: true, comments: [{id: 999, actor: 'Old actor'}]}
});

test('canonical comment pages export only chronological issue and PR discussion metadata', async () => {
  const paths = [];
  const issues = [{...record(1), comments: 100},
    {...record(2), pull_request: {}, comments: 1}];
  const data = await refresh(oldDiscussion, readForDiscussion(issues, path => {
    paths.push(path);
    return path.endsWith('page=1')
      ? Array.from({length: 100}, (_, i) => discussionComment(100 - i))
      : [{...discussionComment(101, 2, 'pull'), user: null}];
  }));
  const endpoint = '/repos/' + commentRepo + '/issues/comments?sort=created&direction=asc&per_page=100&page=';
  assert.deepEqual(paths, [endpoint + '1', endpoint + '2']);
  assert.equal(data.issueComments.complete, true);
  assert.equal(data.issueComments.comments.length, 101);
  assert.deepEqual(data.issueComments.comments.slice(0, 3).map(comment => comment.id), [101, 1, 2]);
  assert.deepEqual(data.issueComments.comments[0], {
    id: 101, number: 2, actor: null, created: '2026-11-30T10:00:00Z',
    updated: '2026-12-02T10:00:00Z',
    url: 'https://github.com/' + commentRepo + '/pull/2#issuecomment-101'
  });
  assert.equal(data.issueComments.comments[1].actor, 'service[bot]');
  assert.doesNotMatch(JSON.stringify(data), /Sensitive raw discussion|private@example|Old actor/);
});

test('comment read failures replace stale metadata and are distinct from verified zero', async () => {
  const empty = await refresh(oldDiscussion, readForDiscussion([{...record(1), comments: 0}], () => []));
  assert.deepEqual(empty.issueComments, {complete: true, comments: []});

  const badReads = [
    () => [],
    () => [{...discussionComment(1), html_url: 'https://github.com/other/repo/issues/1#issuecomment-1'}],
    () => [{...discussionComment(1), html_url: discussionComment(2).html_url}],
    () => [{...discussionComment(1), issue_url: 'https://api.github.com/repos/other/repo/issues/1'}],
    () => [discussionComment(1, 2)],
    () => [{...discussionComment(1), created_at: '2026-11-31T10:00:00Z'}],
    () => [{...discussionComment(1), user: {login: '<script>'}}],
    () => [discussionComment(1), discussionComment(1)],
    path => {
      if (path.endsWith('page=2')) throw new Error('Network failure');
      return Array.from({length: 100}, (_, i) => discussionComment(i + 1));
    }
  ];
  for (const read of badReads) {
    const data = await refresh(oldDiscussion, readForDiscussion([{...record(1), comments: 1}], read));
    assert.deepEqual(data.issueComments, {complete: false, comments: []});
    assert.equal(data.checkRuns.complete, true);
  }
});

test('comment pagination stops at the bound and withholds the incomplete collection', async () => {
  let pages = 0;
  const data = await refresh(oldDiscussion, readForDiscussion([{...record(1), comments: 2100}], () => {
    const offset = pages++ * 100;
    return Array.from({length: 100}, (_, i) => discussionComment(offset + i + 1));
  }));
  assert.equal(pages, 20);
  assert.deepEqual(data.issueComments, {complete: false, comments: []});
});

const reviewPull = number => ({
  ...record(number),
  html_url: 'https://github.com/' + commentRepo + '/pull/' + number,
  pull_request: {},
  comments: 0
});
const submittedReview = (id, number = 2) => ({
  id,
  html_url: reviewPull(number).html_url + '#pullrequestreview-' + id,
  user: {login: 'reviewer[bot]', email: 'hidden@example.test'},
  submitted_at: id === 101 ? '2026-11-30T10:00:00Z' : '2026-12-01T10:00:00Z',
  state: 'COMMENTED',
  body: 'Excluded review text'
});
const withOldReviews = replaceSnapshot(html, {
  rows: [toRecord(reviewPull(9), true)], groups: [], connected: [],
  pullReviews: [{number: 9, status: 'complete', reviews: [{id: 999, actor: 'Stale reviewer'}]}]
});
const readForReviews = (issues, readReviews) => async path => {
  if (path.includes('/issues?')) return issues;
  return readForChecks(p => p.includes('/check-runs?')
    ? {total_count: 0, check_runs: []}
    : p.includes('/timeline?') ? [] : readReviews(p))(path);
};

test('submitted reviews use canonical pull endpoints and export only chronological metadata', async () => {
  const paths = [];
  const data = await refresh(withOldReviews, readForReviews([record(1), reviewPull(2), reviewPull(3)], path => {
    paths.push(path);
    if (path.includes('/pulls/3/')) return [{...submittedReview(102, 3), state: 'PENDING', submitted_at: null}];
    return path.endsWith('page=1')
      ? Array.from({length: 100}, (_, i) => submittedReview(100 - i))
      : [{...submittedReview(101), user: null, state: 'APPROVED'}];
  }));
  const root = '/repos/' + commentRepo + '/pulls/';
  assert.deepEqual(paths, [root + '3/reviews?per_page=100&page=1',
    root + '2/reviews?per_page=100&page=1', root + '2/reviews?per_page=100&page=2']);
  const [populated, empty] = data.pullReviews;
  assert.equal(populated.number, 2);
  assert.equal(populated.status, 'complete');
  assert.equal(populated.reviews.length, 101);
  assert.deepEqual(populated.reviews.slice(0, 3).map(review => review.id), [101, 1, 2]);
  assert.deepEqual(populated.reviews[0], {
    id: 101, actor: null, state: 'APPROVED', submitted: '2026-11-30T10:00:00Z',
    url: reviewPull(2).html_url + '#pullrequestreview-101'
  });
  assert.deepEqual(empty, {number: 3, status: 'complete', reviews: []});
  assert.doesNotMatch(JSON.stringify(data), /Stale reviewer|Excluded review text|hidden@example/);
});

test('failed or untrusted review pages preserve only previously validated pages', async () => {
  const invalidPages = [
    () => { throw new Error('Unavailable endpoint'); },
    () => ({unexpected: true}),
    () => [submittedReview(101), submittedReview(1)],
    () => [{...submittedReview(101), html_url: submittedReview(101, 4).html_url}],
    () => [{...submittedReview(101), user: {login: '<script>'}}],
    () => [{...submittedReview(101), submitted_at: '2026-11-31T10:00:00Z'}],
    () => [{...submittedReview(101), state: 'PENDING'}]
  ];
  for (const badPage of invalidPages) {
    const data = await refresh(withOldReviews, readForReviews([reviewPull(2), reviewPull(3)], path => {
      if (path.includes('/pulls/3/') || path.endsWith('page=2')) return badPage();
      return Array.from({length: 100}, (_, i) => submittedReview(i + 1));
    }));
    const [partial, unavailable] = data.pullReviews;
    assert.equal(partial.status, 'partial');
    assert.deepEqual(partial.reviews.map(review => review.id), Array.from({length: 100}, (_, i) => i + 1));
    assert.deepEqual(unavailable, {number: 3, status: 'unavailable', reviews: []});
  }
});

test('review collection bounds requests and keeps output stable across response order', async () => {
  const calls = [];
  const pulls = Array.from({length: 51}, (_, i) => reviewPull(i + 1));
  const read = (issues, reversed) => readForReviews(issues, path => {
    calls.push(path);
    if (!path.includes('/pulls/51/')) return [];
    const page = Number(new URL(path, 'https://api.github.com').searchParams.get('page'));
    const records = Array.from({length: 100}, (_, i) => submittedReview((page - 1) * 100 + i + 1, 51));
    return reversed ? records.reverse() : records;
  });
  const first = await refresh(withOldReviews, read(pulls, false));
  assert.equal(calls.length, 54);
  assert.ok(calls.every(path => !path.includes('/pulls/1/')));
  assert.deepEqual(first.pullReviews[0], {number: 1, status: 'unavailable', reviews: []});
  assert.equal(first.pullReviews.at(-1).status, 'partial');
  assert.equal(first.pullReviews.at(-1).reviews.length, 500);
  const second = await refresh(withOldReviews, read([...pulls].reverse(), true));
  assert.equal(replaceSnapshot(withOldReviews, first), replaceSnapshot(withOldReviews, second));
});

const descendants = node => [node, ...node.children.flatMap(descendants)];

function renderDashboard(data) {
  const template = readFileSync(new URL('../docs/operations/portfolio-control-center.html', import.meta.url), 'utf8');
  const page = replaceSnapshot(template, data);
  const nodes = new Map();
  const matchesClass = (node, selector) => node.className?.split(' ').includes(selector.slice(1));
  const createNode = tag => ({
    tagName: tag?.toUpperCase(), dataset: {}, value: '', children: [],
    hrefWrites: [],
    set href(value) { this.hrefWrites.push(value); this.linkUrl = new URL(value); },
    get href() { return this.linkUrl?.href; },
    set pathname(value) { this.linkUrl.pathname = value; },
    set search(value) { this.linkUrl.search = value; },
    set hash(value) { this.linkUrl.hash = value; },
    append(child) { this.children.push(child); },
    addEventListener() {},
    querySelectorAll(selector) {
      return this.children.flatMap(descendants).filter(node => matchesClass(node, selector));
    },
    get childElementCount() { return this.children.length; },
    get text() { return this.children.map(child => child.text).join(' ') + (this.textContent ?? ''); }
  });
  const document = {
    getElementById(id) {
      assert.ok(page.includes('id="' + id + '"'));
      if (!nodes.has(id)) nodes.set(id, createNode());
      return nodes.get(id);
    },
    createElement: createNode,
    querySelectorAll(selector) {
      return [...nodes.values()].flatMap(node => node.querySelectorAll(selector));
    }
  };
  document.getElementById('data').textContent = page.match(/id="data">([\s\S]*?)<\/script>/)[1];
  runInNewContext(page.match(/<\/script><script>([\s\S]*?)<\/script>/)[1], {document, URL});
  return nodes;
}

test('connected check-run rendering keeps branch commits, trees, and repository links distinct', () => {
  const sprintUrl = 'https://github.com/UniversalStandards/atlantis-ai-enhanced/runs/1';
  const relatedUrl = 'https://github.com/UniversalStandards/related/runs/1';
  const nodes = renderDashboard({
    head: checkHead, rows: [], groups: [], critical: [], files: [], original: '',
    checkRuns: {head: checkHead, complete: true, runs: [
      {id: 1, name: 'Sprint verification', status: 'completed', conclusion: 'success', url: sprintUrl}
    ]},
    connected: [{
      name: 'related', issues: [], defaultBranch: relatedDefault,
      head: relatedHead, sha: relatedTree, entries: 1, roots: ['README.md'],
      checkRuns: {head: relatedHead, complete: true, runs: [
        {id: 1, name: 'Connected verification', status: 'completed', conclusion: 'success', url: relatedUrl},
        {id: 2, name: 'Connected queued run', status: 'queued', conclusion: null, url: sprintUrl}
      ]}
    }]
  });
  const [related] = nodes.get('connected').children;
  assert.ok(related.text.includes('Default branch: ' + relatedDefault + ' · Commit SHA: ' + relatedHead));
  assert.ok(related.text.includes('Tree SHA: ' + relatedTree));
  assert.match(related.text, /GitHub check runs for the default-branch commit/);
  assert.match(related.text, /Connected verification.*completed.*success/);
  assert.match(related.text, /Connected queued run.*queued/);
  assert.match(related.text, /README\.md/);
  assert.doesNotMatch(related.text, /Sprint verification/);
  assert.deepEqual(descendants(related).filter(node => node.href).map(node => node.href), [relatedUrl]);
  const sprint = nodes.get('checks');
  assert.match(sprint.text, /Sprint verification/);
  assert.doesNotMatch(sprint.text, /Connected verification|Connected queued run/);
  assert.deepEqual(descendants(sprint).filter(node => node.href).map(node => node.href), [sprintUrl]);
});

test('connected check-run rendering distinguishes a verified empty list from unavailable evidence', () => {
  const repo = {name: 'related', issues: [], defaultBranch: relatedDefault, head: relatedHead, sha: relatedTree};
  const run = {
    id: 1, name: 'Stale verification', status: 'completed', conclusion: 'success',
    url: 'https://github.com/UniversalStandards/related/runs/1'
  };
  const valid = {head: relatedHead, complete: true, runs: [run]};
  const render = connected => renderDashboard({
    head: checkHead, rows: [], groups: [], critical: [], files: [], original: '', connected: [connected]
  }).get('connected');
  const empty = render({...repo, checkRuns: {...valid, runs: []}});
  assert.match(empty.text, /GitHub returned no check runs for this snapshot commit/);
  assert.doesNotMatch(empty.text, /Check runs unavailable/);

  for (const [scenario, connected] of [
    ['legacy snapshot', {name: repo.name, issues: []}],
    ['missing check collection', repo],
    ['checks for another commit', {...repo, checkRuns: {...valid, head: checkHead}}],
    ['incomplete collection', {...repo, checkRuns: {...valid, complete: false}}],
    ['malformed run list', {...repo, checkRuns: {...valid, runs: {0: run, length: 1}}}],
    ['unverified repository', {name: repo.name, errors: true, issues: null, checkRuns: valid}]
  ]) {
    const unavailable = render(connected);
    assert.match(unavailable.text, /Check runs unavailable for this snapshot commit/, scenario);
    assert.doesNotMatch(unavailable.text, /GitHub returned no check runs|Stale verification/, scenario);
    assert.ok(descendants(unavailable).every(node => node.href !== run.url), scenario);
  }
});

test('dashboard renders an unavailable parent and counts its live nested child', () => {
  const child = toRecord(record(10), true);
  const nodes = renderDashboard({
    head: checkHead,
    rows: [{number: 8, unavailable: true}, child],
    groups: [['Canonical', [8, 10]]],
    critical: [], files: [], original: '', connected: []
  });
  const [group] = nodes.get('groups').children;
  const [placeholder, liveRecord] = group.querySelectorAll('.record');
  assert.equal(group.querySelectorAll('.record').length, 2);
  assert.match(group.children[0].text, /Canonical · 1 records/);
  assert.equal(placeholder.text, 'Record #8 · Unavailable');
  assert.equal(placeholder.dataset.unavailable, 'true');
  assert.equal(placeholder.hidden, false);
  assert.equal(placeholder.children.length, 0);
  assert.equal(liveRecord.hidden, false);
  assert.match(liveRecord.text, /#10.*Task 10/);
  assert.ok(descendants(liveRecord).some(node => node.href === child.url));
  assert.match(nodes.get('count').text, /^1 matching engineering records/);
});

test('dashboard renders a grouped pull request once when its parent is absent', () => {
  const pull = toRecord(reviewPull(39), true);
  const nodes = renderDashboard({
    head: checkHead, rows: [pull], groups: [['Canonical', [39]]],
    critical: [], files: [], original: '', connected: []
  });
  const [group] = nodes.get('groups').children;
  const records = group.querySelectorAll('.record');
  assert.deepEqual(records.map(node => node.children[0].text), ['PR #39 · Task 39']);
  assert.ok(descendants(records[0]).some(node => node.href === pull.url));
  assert.match(nodes.get('count').text, /^1 matching engineering records/);
});

test('dashboard renders a grouped child once under its parent when its grandparent is absent', () => {
  const nodes = renderDashboard({
    head: checkHead,
    rows: [31, 32].map(number => toRecord(record(number), true)),
    groups: [['Canonical', [32, 31]]],
    critical: [], files: [], original: '', connected: []
  });
  const [group] = nodes.get('groups').children;
  const records = group.querySelectorAll('.record');
  assert.deepEqual(records.map(node => node.children[0].text), ['Issue #31 · Task 31', 'Issue #32 · Task 32']);
  assert.deepEqual(records[0].querySelectorAll('.record'), [records[1]]);
  assert.match(nodes.get('count').text, /^2 matching engineering records/);
});

test('refresh and render preserve a pull request reassigned away from its live parent', async () => {
  const pull = reviewPull(39);
  const issues = [pull, record(31), record(8), record(3)];
  const read = readForReviews(issues, () => []);
  const originalGroups = [['Engineering', [3, 39, 31]], ['Release', [8]]];
  const original = replaceSnapshot(html, {
    rows: [], groups: originalGroups, connected: [], critical: [], original: ''
  });
  const before = await refresh(original, read);
  const [engineeringBefore] = renderDashboard(before).get('groups').children;
  const [parentBefore] = engineeringBefore.querySelectorAll('.record');
  assert.ok(parentBefore.querySelectorAll('.record').some(node =>
    node.children[0].text === 'PR #39 · Task 39'));

  const reassignedGroups = [['Engineering', [3, 31]], ['Release', [8, 39]]];
  const reassigned = replaceSnapshot(original, {...before, groups: reassignedGroups});
  const after = await refresh(reassigned, read);
  assert.deepEqual(after.groups, reassignedGroups);

  const nodes = renderDashboard(after);
  const [engineering, release] = nodes.get('groups').children;
  const recordTitles = node => node.querySelectorAll('.record').map(record => record.children[0].text);
  assert.deepEqual(recordTitles(engineering), ['Issue #3 · Task 3', 'Issue #31 · Task 31']);
  assert.deepEqual(recordTitles(release), ['Issue #8 · Task 8', 'PR #39 · Task 39']);
  const [parent] = engineering.querySelectorAll('.record');
  const [releaseIssue, movedPull] = release.querySelectorAll('.record');
  assert.deepEqual(recordTitles(parent), ['Issue #31 · Task 31']);
  assert.deepEqual(recordTitles(releaseIssue), []);
  assert.ok(descendants(movedPull).some(node => node.href === pull.html_url));
  assert.match(engineering.children[0].text, /Engineering · 2 records/);
  assert.match(release.children[0].text, /Release · 2 records/);
  assert.match(nodes.get('count').text, /^4 matching engineering records/);
});

test('dashboard renders review coverage and keeps matching external pull numbers separate', () => {
  const rows = [71, 72, 73].map(number => toRecord(reviewPull(number), true));
  const eventUrl = 'https://api.github.com/repos/' + commentRepo + '/issues/events/101';
  const url = reviewPull(71).html_url + '#pullrequestreview-1';
  const snapshot = {
    head: checkHead, rows, groups: [['Canonical', [71, 72, 73]]], critical: [], files: [], original: '',
    connected: [{name: 'other', issues: [{
      ...rows[0], url: 'https://github.com/UniversalStandards/other/pull/71'
    }]}],
    issueTimelines: [
      {number: 71, status: 'partial', events: [{id: 101, actor: 'Canonical actor', created: '2026-12-01T10:00:00Z', event: 'review_requested', url: eventUrl},
        {id: 102, actor: null, created: '2026-12-01T10:00:01Z', event: 'closed', url: 'https://api.github.com/repos/other/repo/issues/events/102'}]},
      {number: 72, status: 'complete', events: []},
      {number: 73, status: 'unavailable', events: []}
    ],
    pullReviews: [
      {number: 71, status: 'partial', reviews: [{actor: 'Canonical reviewer', url, state: 'DISMISSED', submitted: '2026-12-01T10:00:00Z'}]},
      {number: 72, status: 'complete', reviews: []},
      {number: 73, status: 'unavailable', reviews: []}
    ]
  };
  const active = renderDashboard(snapshot);
  assert.match(active.get('review-coverage').text, /1 of 3 pull requests/);
  assert.match(active.get('groups').text, /Partial review history/);
  assert.match(active.get('groups').text, /Canonical reviewer.*DISMISSED/);
  assert.match(active.get('groups').text, /GitHub returned no submitted reviews/);
  assert.match(active.get('groups').text, /Review metadata unavailable/);
  assert.doesNotMatch(active.get('connected').text, /Canonical reviewer|Submitted GitHub reviews/);
  assert.match(active.get('timeline-coverage').text, /1 of 3 records/);
  const group = active.get('groups');
  assert.match(group.text, /Partial lifecycle history/);
  assert.match(group.text, /review requested/);
  assert.match(group.text, /Canonical actor/);
  assert.match(group.text, /GitHub returned no lifecycle events in the selected categories/);
  assert.match(group.text, /Lifecycle metadata unavailable/);
  assert.ok(descendants(group).some(node => node.href === eventUrl));
  assert.ok(descendants(group).every(node => !node.href?.includes('/other/repo/issues/events/102')));
  assert.doesNotMatch(active.get('connected').text, /Canonical actor|GitHub lifecycle events/);
  const legacy = renderDashboard({...snapshot, pullReviews: undefined, issueTimelines: undefined});
  assert.match(legacy.get('timeline-coverage').text, /unavailable for this snapshot/);
  assert.match(legacy.get('review-coverage').text, /unavailable for this snapshot/);
});


test('dashboard footer links only to available pinned records', () => {
  const roadmap = toRecord(record(64), true);
  const program = toRecord(record(8), true);
  const release = toRecord(reviewPull(10), true);
  const snapshot = {head: checkHead, groups: [], critical: [], files: [], original: '', connected: []};
  const footer = rows => renderDashboard({...snapshot, rows}).get('sources');
  const links = node => node.children.filter(child => child.href).map(child => [child.textContent, child.href]);

  const allLive = footer([program, release, roadmap]);
  assert.equal(allLive.hidden, false);
  assert.deepEqual(links(allLive), [
    ['Roadmap #64', roadmap.url],
    ['Program #8', program.url],
    ['Release PR #10', release.url]
  ]);

  const someUnavailable = footer([
    {...roadmap, unavailable: true},
    program,
    {number: release.number, unavailable: true},
    toRecord(record(1), true)
  ]);
  assert.equal(someUnavailable.hidden, false);
  assert.deepEqual(links(someUnavailable), [['Program #8', program.url]]);
  assert.deepEqual(someUnavailable.children.map(child => child.textContent), ['Source: ', 'Program #8']);

  const noneAvailable = footer([{...release, unavailable: true}, {number: program.number, unavailable: true}]);
  assert.equal(noneAvailable.hidden, true);
  assert.deepEqual(noneAvailable.children, []);
});


const lifecycleEvent = (id, event = 'closed') => ({
  id,
  event,
  url: 'https://api.github.com/repos/' + commentRepo + '/issues/events/' + id,
  html_url: 'https://github.com/other/private/issues/1',
  created_at: id === 101 ? '2026-11-30T10:00:00Z' : '2026-12-01T10:00:00Z',
  actor: {login: 'service[bot]', email: 'private-timeline@example.test'},
  subject: {body: 'Sensitive raw timeline'}
});
const oldTimeline = replaceSnapshot(html, {
  rows: [toRecord(record(9), true)], groups: [], connected: [],
  issueTimelines: [{number: 9, status: 'complete', events: [{actor: 'Stale timeline actor'}]}]
});
const readForTimelines = (rows, timeline) => path => {
  if (path.includes('/timeline?')) return timeline(path);
  return readForReviews(rows, () => [])(path);
};

test('canonical issue and PR timeline reads project only allowlisted chronological metadata', async () => {
  const calls = [];
  const untrusted = {event: 'cross-referenced', source: {issue: {body: 'Sensitive raw timeline'}}};
  const data = await refresh(oldTimeline, readForTimelines([record(1), reviewPull(2)], path => {
    calls.push(path);
    if (path.includes('/issues/2/')) return [untrusted, {event: 'reviewed', body: 'Sensitive raw timeline'}];
    if (path.endsWith('page=2')) return [{...lifecycleEvent(101, 'reopened'), actor: null}];
    return [untrusted, ...Array.from({length: 99}, (_, i) => lifecycleEvent(99 - i))];
  }));
  const endpoint = '/repos/' + commentRepo + '/issues/';
  assert.deepEqual(calls, [
    endpoint + '2/timeline?per_page=100&page=1', endpoint + '1/timeline?per_page=100&page=1',
    endpoint + '1/timeline?per_page=100&page=2'
  ]);
  const [populated, empty] = data.issueTimelines;
  assert.equal(populated.status, 'complete');
  assert.deepEqual(populated.events.map(event => event.id), [101, ...Array.from({length: 99}, (_, i) => i + 1)]);
  assert.deepEqual(populated.events[0], {
    id: 101, event: 'reopened', actor: null, created: '2026-11-30T10:00:00Z', url: lifecycleEvent(101).url
  });
  assert.equal(populated.events[1].actor, 'service[bot]');
  assert.deepEqual(empty, {number: 2, status: 'complete', events: []});
  assert.doesNotMatch(JSON.stringify(data), /Sensitive raw timeline|private-timeline@example|other\/private|Stale timeline actor/);
});

test('timeline failures distinguish unavailable from partial without publishing a rejected page', async () => {
  const badPages = [
    () => { throw Error('HTTP 403'); },
    () => ({unexpected: true}),
    () => [lifecycleEvent(102), lifecycleEvent(1)],
    () => [lifecycleEvent(102), {...lifecycleEvent(103), url: 'https://api.github.com/repos/other/repo/issues/events/103'}],
    () => [lifecycleEvent(102), {...lifecycleEvent(103), actor: {login: '<b>'}}],
    () => [lifecycleEvent(102), {...lifecycleEvent(103), created_at: '2026-11-31T10:00:00Z'}]
  ];
  for (const badPage of badPages) {
    const data = await refresh(oldTimeline, readForTimelines([record(1), record(2)], path => {
      if (path.includes('/issues/2/')) throw Error('HTTP 403');
      if (path.endsWith('page=2')) return badPage();
      return Array.from({length: 100}, (_, i) => lifecycleEvent(i + 1));
    }));
    const [partial, unavailable] = data.issueTimelines;
    assert.equal(partial.status, 'partial');
    assert.deepEqual(partial.events.map(event => event.id), Array.from({length: 100}, (_, i) => i + 1));
    assert.deepEqual(unavailable, {number: 2, status: 'unavailable', events: []});
    assert.equal(data.issueTimelines.some(entry => entry.number === 9), false);
  }
});

test('timeline bounds record and page reads and never requests noncanonical rows', async () => {
  const calls = [];
  const rows = Array.from({length: 101}, (_, i) => record(i + 1));
  rows[99].html_url = 'https://github.com/other/repo/issues/100';
  const data = await refresh(oldTimeline, path => {
    if (path.includes('/issues?')) return path.endsWith('page=1') ? rows.slice(0, 100) : rows.slice(100);
    return readForTimelines(rows, path => {
      calls.push(path);
      if (!path.includes('/issues/101/')) return [];
      // Out-of-scope events still consume the page budget.
      return Array.from({length: 100}, () => ({event: 'commented'}));
    })(path);
  });
  assert.equal(calls.length, 103);
  assert.ok(calls.every(path => !/\/issues\/(1|100)\/timeline/.test(path)));
  for (const number of [1, 100]) {
    assert.deepEqual(data.issueTimelines.find(entry => entry.number === number),
      {number, status: 'unavailable', events: []});
  }
  assert.deepEqual(data.issueTimelines.at(-1), {number: 101, status: 'partial', events: []});
});

for (const [outcome, finalId, error] of [
  ['changes', canonicalId + 1, /Canonical repository identity changed during refresh/],
  ['is missing', undefined, /Cannot establish canonical repository identity/]
]) {
  test(`refresh rejects when the final canonical repository ID ${outcome} with the same slug and head`, async () => {
    let metadataReads = 0;
    let branchReads = 0;
    const read = readForChecks(async () => ({total_count: 0, check_runs: []}));
    await assert.rejects(refresh(html, async path => {
      if (path.endsWith('/atlantis-ai-enhanced')) {
        return {id: ++metadataReads === 1 ? canonicalId : finalId, visibility: 'public'};
      }
      if (path.includes('/branches/')) branchReads++;
      return read(path);
    }), error);
    assert.equal(metadataReads, 2);
    assert.equal(branchReads, 2);
  });
}

test('canonical and connected repositories require positive safe integer IDs', async () => {
  const snapshot = replaceSnapshot(html, {rows: [], groups: [], connected: [{name: 'related', roots: ['stale-path']}]});
  const read = readForChecks(async () => ({total_count: 0, check_runs: []}));
  for (const id of [undefined, null, 0, -1, 1.5, '202', Number.MAX_SAFE_INTEGER + 1]) {
    const canonicalPaths = [];
    await assert.rejects(refresh(html, async path => {
      canonicalPaths.push(path);
      return {id, visibility: 'public'};
    }), /Cannot establish canonical repository identity/);
    assert.deepEqual(canonicalPaths, ['/repos/UniversalStandards/atlantis-ai-enhanced']);

    const relatedPaths = [];
    const data = await refresh(snapshot, async path => {
      if (!path.startsWith(relatedPath)) return read(path);
      relatedPaths.push(path);
      return {id, visibility: 'public', default_branch: relatedDefault};
    });
    assert.deepEqual(relatedPaths, [relatedPath]);
    assert.deepEqual(data.connected, [{name: 'related', errors: true, issues: null,
      reason: 'Not verified in this refresh'}]);
    assert.doesNotMatch(replaceSnapshot(snapshot, data), /stale-path/);
  }
});

test('refresh rejects a repository that becomes private with unchanged branch head', async () => {
  let visibilityReads = 0;
  const read = async path => {
    if (path.endsWith('/atlantis-ai-enhanced')) {
      visibilityReads++;
      return {id: canonicalId, visibility: visibilityReads === 1 ? 'public' : 'private'};
    }
    if (path.includes('/branches/')) return {commit: {sha: 'a'.repeat(40)}};
    if (path.includes('/git/trees/')) return {tree: [], truncated: false};
    if (path.includes('/issues?')) return [];
    if (path.includes('/check-runs?')) return {total_count: 0, check_runs: []};
    throw Error(path);
  };
  await assert.rejects(refresh(html, read), /non-public canonical repository/);
  assert.equal(visibilityReads, 2);
});

for (const outcome of ['private', 'read failure']) {
  test(`connected inventory is withheld after final visibility check: ${outcome}`, async () => {
    let visibilityReads = 0;
    let refReads = 0;
    let treeReads = 0;
    let checkReads = 0;
    const snapshot = replaceSnapshot(html, {rows: [], groups: [], connected: [{name: 'related'}]});
    const data = await refresh(snapshot, async path => {
      if (path.endsWith('/related')) {
        visibilityReads++;
        if (visibilityReads === 1) return {id: relatedId, visibility: 'public', default_branch: relatedDefault};
        if (outcome === 'read failure') throw Error('synthetic-private-error');
        return {id: relatedId, visibility: 'private'};
      }
      if (path.endsWith('/atlantis-ai-enhanced')) return {id: canonicalId, visibility: 'public'};
      if (path === relatedRefPath) {
        refReads++;
        return {commit: {sha: relatedHead}};
      }
      if (path.includes('/branches/')) return {commit: {sha: 'a'.repeat(40)}};
      if (path === relatedTreePath) {
        treeReads++;
        return {sha: relatedTree, truncated: false, tree: [{path: 'synthetic-private-file', type: 'blob'}]};
      }
      if (path.includes('/git/trees/')) return {truncated: false, tree: []};
      if (path === relatedChecksPath + '1') {
        checkReads++;
        return {total_count: 1, check_runs: [{...checkRun(1, relatedHead), name: 'synthetic-private-check'}]};
      }
      if (path.includes('/related/issues?')) return [{...record(1), title: 'synthetic-private-title'}];
      if (path.includes('/issues?')) return [];
      throw Error(path);
    });
    assert.equal(visibilityReads, 2);
    assert.equal(refReads, 1);
    assert.equal(treeReads, 1);
    assert.equal(checkReads, 1);
    assert.deepEqual(data.connected, [{name: 'related', errors: true, issues: null,
      reason: outcome === 'private' ? 'Not a public repository' : 'Not verified in this refresh'}]);
    assert.doesNotMatch(replaceSnapshot(snapshot, data), /synthetic-private-/);
  });
}

test('rendered close and reopen events preserve chronological source links after refresh', async () => {
  const closed = lifecycleEvent(101, 'closed');
  const reopened = lifecycleEvent(102, 'reopened');
  const data = await refresh(oldTimeline, readForTimelines([record(3), reviewPull(39)], path => path.includes("/issues/39/") ? [reopened, closed] : []));
  const nodes = renderDashboard({...data, critical: [], original: ''});
  const group = nodes.get('groups');
  const links = descendants(group).map(node => node.href).filter(url => url?.includes('/issues/events/'));
  assert.deepEqual(links, [closed.url, reopened.url]);
  assert.match(group.text, /closed.*reopened/s);
});


test('dashboard constructs links from a fixed trusted origin without raw DOM URL assignment', () => {
  const snapshot = {head: checkHead, groups: [], critical: [], files: [], original: '', connected: []};
  const valid = 'https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/8?tab=activity#issuecomment-1';
  const rows = [
    {...toRecord(record(64), true), url: 'https://github.com.evil.invalid/path'},
    {...toRecord(record(8), true), url: valid},
    {...toRecord(reviewPull(10), true), url: 'javascript:alert(1)'}
  ];
  const footer = renderDashboard({...snapshot, rows}).get('sources');
  const links = descendants(footer).filter(node => node.href);
  assert.deepEqual(links.map(node => node.href), [valid]);
  assert.deepEqual(links[0].hrefWrites, ['https://github.com/']);
  assert.equal(links[0].rel, 'noopener noreferrer');
});
