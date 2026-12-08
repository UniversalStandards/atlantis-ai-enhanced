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
