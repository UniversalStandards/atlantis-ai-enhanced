import test from 'node:test';
import assert from 'node:assert/strict';
import {paginate,replaceSnapshot,reconcileGroups,toRecord,refresh} from './refresh-portfolio.mjs';
const record=n=>({number:n,title:'Task '+n,state:'open',html_url:'https://github.com/UniversalStandards/atlantis-ai-enhanced/issues/'+n,user:{login:'example'},body:'</script><script>bad</script>'});
const html=replaceSnapshot('<script type="application/json" id="data">{}</script>',{rows:[toRecord(record(1),true)],groups:[['old',[1]]],connected:[],critical:[]});
test('paginate across full page',async()=>{const rows=await paginate(async p=>p.endsWith('page=1')?Array.from({length:100},(_,i)=>record(i+1)):[record(101)],'/issues');assert.equal(rows.length,101)});
test('reject duplicate pages',async()=>{await assert.rejects(paginate(async()=>Array.from({length:100},(_,i)=>record(i+1)),'/issues'),/Duplicate/)});
test('new records never lost',()=>{assert.deepEqual(reconcileGroups([['a',[1]]],[{number:1},{number:2}]),[['a',[1]],['Newly discovered — classify before acceptance',[2]]])});
test('snapshot safely embeds hostile text',()=>{const out=replaceSnapshot(html,{body:'</script><script>bad</script>'});assert.equal((out.match(/<\/script>/g)||[]).length,1);assert.ok(out.includes('\\u003c'))});
test('refresh preserves historical missing records and exact tree',async()=>{const data=await refresh(html,async p=>{if(p.endsWith('/atlantis-ai-enhanced'))return {visibility:'public',private:false};if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};if(p.includes('/git/trees/'))return {tree:[{type:'blob',path:'README.md'}],truncated:false};if(p.includes('/issues?'))return [record(2)];throw Error(p)});assert.equal(data.rows.length,2);assert.match(data.rows.find(x=>x.number===1).source,/Historical/);assert.equal(data.head,'a'.repeat(40));assert.deepEqual(data.files,['README.md'])});
test('private canonical repository rejected',async()=>{await assert.rejects(refresh(html,async()=>({visibility:'private',private:true})),/non-public/)});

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
    if (path.endsWith('/related')) return {visibility: 'public', default_branch: 'main'};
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
    if (path.endsWith('/related')) return {visibility: 'public', default_branch: 'main'};
    if (path.includes('/issues?')) {
      return [{...record(1), assignees: logins.map(login => ({login}))}];
    }
    if (path.includes('/git/trees/')) return {sha: checkHead, tree: entries, truncated: false};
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
    if(p.endsWith('/atlantis-ai-enhanced'))return {visibility:'public',private:false};
    if(p.includes('/branches/'))return {commit:{sha:(++reads===1?'a':'b').repeat(40)}};
    if(p.includes('/git/trees/'))return {tree:[],truncated:false};
    if(p.includes('/issues?'))return [record(2)];
    throw Error(p);
  }),/Canonical head changed/);
});
test('unknown canonical tree completeness aborts snapshot',async()=>{
  await assert.rejects(refresh(html,async p=>{
    if(p.endsWith('/atlantis-ai-enhanced'))return {visibility:'public',private:false};
    if(p.includes('/branches/'))return {commit:{sha:'a'.repeat(40)}};
    if(p.includes('/git/trees/'))return {tree:[]};
    throw Error(p);
  }),/Incomplete canonical tree/);
});
test('malformed connected tree remains unverified without exposing stale inventory',async()=>{
  const withConnected=replaceSnapshot(html,{rows:[],groups:[],connected:[{name:'related',roots:['old-private-file']}],critical:[]});
  const data=await refresh(withConnected,async p=>{
    if(p.endsWith('/atlantis-ai-enhanced')||p.endsWith('/related'))return {visibility:'public',private:false,default_branch:'main'};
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
    if(p.endsWith('/atlantis-ai-enhanced')||p.endsWith('/related'))return {visibility:'public',private:false,default_branch:'main'};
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
const checkRun = id => ({
  id, head_sha: checkHead, name: 'Check ' + id, status: 'completed',
  conclusion: 'success', details_url: 'https://internal.example/sensitive', output: {text: 'sensitive'}
});
const withOldChecks = replaceSnapshot(html, {
  rows: [], groups: [], connected: [], critical: [],
  checkRuns: {head: 'a'.repeat(40), complete: true, runs: [{name: 'Old check'}]}
});
const readForChecks = readChecks => async path => {
  if (path.endsWith('/atlantis-ai-enhanced')) return {visibility: 'public', private: false};
  if (path.includes('/branches/')) return {commit: {sha: checkHead}};
  if (path.includes('/git/trees/')) return {tree: [], truncated: false};
  if (path.includes('/issues?')) return [];
  return readChecks(path);
};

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

test('repeated absences keep one historical notice and preserve source attribution', async () => {
  const note = 'Historical record absent on refresh; last-known state only, not current acceptance';
  const original = 'Claude Code (self-reported in PR)';
  const previous = {rows: [
    {...toRecord(record(1), true), source: original},
    {...toRecord(record(2), true), source: [original, note, note].join(' · ')},
    {...toRecord(record(3), true), source: [note, note].join(' · ')}
  ], groups: [['old', [1, 2, 3]]], connected: []};
  let live = [];
  const read = async path => {
    if (path.endsWith('/atlantis-ai-enhanced')) return {visibility: 'public'};
    if (path.includes('/branches/')) return {commit: {sha: 'a'.repeat(40)}};
    if (path.includes('/git/trees/')) return {tree: [], truncated: false};
    if (path.includes('/issues?')) return live;
    if (path.includes('/check-runs?')) return {total_count: 0, check_runs: []};
    throw Error(path);
  };
  const first = await refresh(replaceSnapshot(html, previous), read);
  assert.deepEqual(first.rows.map(row => row.source), [original + ' · ' + note, original + ' · ' + note, note]);
  const second = await refresh(replaceSnapshot(html, first), read);
  assert.deepEqual(second.rows, first.rows);

  live = [{...record(1), body: 'Generated by [Claude Code]'}];
  const returned = await refresh(replaceSnapshot(html, second), read);
  assert.equal(returned.rows.find(row => row.number === 1).source, original);
});
