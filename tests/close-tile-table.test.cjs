const test = require('node:test');
const assert = require('node:assert/strict');
const createClose = require('../functions/closeTileTable');
function fixture(table={type:'rami',clubId:'main',phase:'playing',bank:{owner:24,h:85,bot:100},players:{owner:{stack:1},h:{},bot:{isBot:true}}}) {
  const docs = new Map(Object.entries({'tables/test':table,'memberships/owner_main':{balance:100},'memberships/h_main':{balance:15},'users/bot':{isBot:true}}));
  const db = {collection:n=>({doc:u=>n+'/'+u}),runTransaction:async cb=>{
    const writes=[];
    const answer=await cb({get:async ref=>({exists:docs.has(ref),data:()=>docs.get(ref)}),
      update:(ref,patch)=>writes.push(()=>Object.assign(docs.get(ref),patch)),delete:ref=>writes.push(()=>docs.delete(ref))});
    writes.forEach(commit=>commit());return answer;
  }};
  const close=createClose(db,Error,a=>a.uid==='owner'||a.uid==='primary');
  return {docs,run:(uid='owner',type=table.type)=>close({auth:uid&&{uid},data:{tableId:'test',type}})};
}
for(const type of ['rami','rummikub']) test(type+' owner can close a funded table including their own seat; repeating is harmless',async()=>{
  const f=fixture();f.docs.get('tables/test').type=type;
  for (const uid of ['owner','primary']) assert.equal((await f.run(uid,type)).closed,true);
  assert.equal(f.docs.get('memberships/owner_main').balance,124);assert.equal(f.docs.get('memberships/h_main').balance,100);assert.equal(f.docs.has('tables/test'),false);
});
test('denies unprivileged caller, tournaments and other clubs, leaves every wallet intact',async()=>{
  const f=fixture();await assert.rejects(f.run('player'));await assert.rejects(f.run(null));
  const t=f.docs.get('tables/test');t.tournamentId='tour';await assert.rejects(f.run());
  delete t.tournamentId;t.clubId='elsewhere';await assert.rejects(f.run());
  assert.equal(f.docs.get('memberships/owner_main').balance,100);
});
test('unverified balances or missing human wallets abort every refund',async()=>{
  const f=fixture();delete f.docs.get('tables/test').bank.owner;await assert.rejects(f.run());
  f.docs.get('tables/test').bank.owner=24;f.docs.delete('memberships/h_main');await assert.rejects(f.run());
  assert.equal(f.docs.get('memberships/owner_main').balance,100);assert.ok(f.docs.has('tables/test'));
});
