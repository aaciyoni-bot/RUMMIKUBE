const {test} = require('node:test');
const assert = require('node:assert/strict');
const {calculate,record,reportHandler,surrender} = require('../functions/entryRake');
const seats = {one:{},two:{isBot:true},three:{isBot:true},four:{isBot:true}};
const bank = {one:100,two:100,three:100,four:100};

test('four entries, human or bot winner, and actual house result',()=>{
  for(const winner of Object.keys(seats)){
    const fees=calculate({minBuyIn:100},{rakePct:10},seats,bank);
    assert.deepEqual([fees.total,fees.human,fees.bots],[40,10,30]);
    const won=300-fees.total;
    const botDelta=winner==='one'?-300:won-200;
    assert.equal(won,260);
    assert.equal(botDelta+fees.bots,winner==='one'?-270:90);
    assert.equal(botDelta+fees.total,winner==='one'?-260:100);
  }
});
test('per-entry amount respects mixed seats, limited funds, zero override and fresh multiplier',()=>{
  const mixed={...seats,two:{}};
  assert.deepEqual(calculate({minBuyIn:100,freshMult:3},{rakePct:10},mixed,{...bank,two:40.75}),
    {perSeat:{one:10,two:4.08,three:10,four:10},human:14.08,bots:20,total:34.08});
  assert.equal(calculate({minBuyIn:100,rakePct:0},{rakePct:10},mixed,bank).total,0);
  assert.equal(calculate({minBuyIn:100},{},Object.fromEntries(Object.keys(seats).map(u=>[u,{isBot:true}])),bank).human,0);
});
test('same transaction posts per-human rake, player result and human-only club rake',()=>{
  const writes=[], db={collection:path=>({doc:()=>path})},tx={set:(ref,data)=>writes.push([ref,data])};
  const fees=calculate({minBuyIn:100},{},seats,bank);
  record(db,tx,'table','main',seats,fees,{one:-100,three:-100,four:-100},'bot',[],{});
  assert.deepEqual(writes.find(([path])=>path.includes('admin/'))[1].entries,{one:10});
  assert.equal(writes.find(([path])=>path==='agentLog')[1].amount,10);
  assert.equal(writes.find(([path])=>path==='gameLog')[1].profit,-100);
});
test('private report merges exact correction rows once, excludes cashier entries and flags unattributed old rows',async()=>{
  const ts={seconds:111,nanoseconds:100},other={...ts,nanoseconds:99};
  const doc=(data,at=ts)=>({get:k=>data[k],data:()=>data,createTime:at,updateTime:at});
  const row={uid:'p',rake:5,game:'rami',clubId:'main'};
  const data={'admin/rake-adjustments/receipts':[doc(row)],'admin/entryRake/hands':[doc({clubId:'main',entries:{p:10}})],
    gameLog:[doc(row),doc({...row,uid:'other',rake:99},other),doc({...row,entryJournal:true}),doc({...row,game:'cashier',rake:99})]};
  const db={collection:path=>{const q={where:()=>q,select:()=>q,get:async()=>({docs:data[path]})};return q;}};
  const handler=reportHandler(db,Error,a=>a.uid==='owner');
  const request={auth:{uid:'owner'},data:{start:Date.now()-10000}};
  assert.deepEqual(await handler(request),{byUid:{p:15},incomplete:['other']});
  await assert.rejects(handler({...request,auth:{uid:'member'}}),/permission-denied/);
  await assert.rejects(handler({...request,auth:null}),/unauthenticated/);
});
test('surrender debits only a funded entry; the last human and departing human each get a fee entry',async()=>{
  const p={a:{},b:{}},t={players:p,minBuyIn:100,bank:{a:300,b:100},clubId:'main'};
  const writes=[],db={doc:x=>x,collection:x=>({doc:()=>x})},tx={get:async()=>({exists:true,data:()=>({})}),set:(r,v)=>writes.push([r,v]),update:(r,v)=>writes.push([r,v])};
  await surrender({db,tx,tRef:{id:'table'},t,uid:'a',club:{ownerUid:'house'},memRef:'a',mem:{},newP:{b:{}},bank:{b:100},freshCap:3,increment:n=>n,
    split:n=>({botDelta:0,per:{b:n}})});
  assert.equal(writes.find(([k])=>k==='a')[1].balance,200);
  assert.equal(writes.find(([k])=>k==='memberships/b_main')[1]['stats.totalProfit'],80);
  assert.deepEqual(writes.find(([k])=>String(k).includes('admin/'))[1].entries,{a:10,b:10});
});
