const test = require('node:test');
const assert = require('node:assert/strict');
const {createCashier} = require('../cashier/transfer');
const {randomUUID} = require('node:crypto');

function fixture() {
  let data = new Map();
  let counter = 0, failBeforeCommit = false;
  const ref = path => ({path});
  const db = {doc:ref, collection:path=>({doc:id=>ref(path+'/'+(id || ++counter))})};
  db.runTransaction = async fn => {
    const next = new Map(data);
    const get = async r => ({exists:next.has(r.path), data:()=>next.get(r.path), get:k=>next.get(r.path)?.[k]});
    const tx = {get, getAll:(...refs)=>Promise.all(refs.map(get)),
      update:(r, fields)=>next.set(r.path,{...next.get(r.path), ...fields}),
      create:(r, record)=>{assert.ok(!next.has(r.path)); next.set(r.path,record);}};
    const result = await fn(tx);
    if (failBeforeCommit) throw Error('commit failed');
    data = next;
    return result;
  };
  class HttpsError extends Error { constructor(code,message){super(message); this.code=code;} }
  const run = createCashier(db,HttpsError);
  for (const [uid,balance,role] of [['bank',1000,'club_owner'],['staff',0,'manager'],['player',40,'player']]) {
    data.set('memberships/'+uid+'_main',{uid,balance,role,isBot:false,clubId:'main',status:'approved'});
  }
  data.set('clubs/main',{ownerUid:'bank'});
  const args={op:'transfer',targetUid:'player',requestId:'cash-'+randomUUID(),amount:500};
  return {call:(patch={},uid='staff')=>run({auth:{uid},data:{...args,...patch}}),
    read:k=>data.get(k), write:(k,v)=>data.set(k,v), size:()=>data.size, args, abort:()=>{failBeforeCommit=true;}};
}
test('charge club treasury, credit player and write one receipt and history entry across retries',async()=>{
  const f=fixture(), before=f.size();
  await f.call(); await f.call();
  assert.equal(f.read('memberships/player_main').balance,540);
  assert.equal(f.read('memberships/bank_main').balance,500);
  assert.equal(f.read('memberships/staff_main').balance,0);
  assert.equal(f.size(),before+2);
  assert.deepEqual(f.read('clubOffice/main/receipts/'+f.args.requestId),f.read('gameLog/1'));
  await assert.rejects(f.call({amount:400}),{code:'failed-precondition'});
});
test('check authority, balance, protected bonus and currency precision',async()=>{
  const f=fixture();
  await assert.rejects(f.call({},'player'),{code:'permission-denied'});
  await assert.rejects(f.call({amount:1001}),{code:'failed-precondition'});
  await assert.rejects(f.call({amount:1.001}),{code:'invalid-argument'});
  const p=f.read('memberships/player_main');f.write('memberships/player_main',{...p,bonusOpen:20});
  await assert.rejects(f.call({amount:-21}),{code:'failed-precondition'});
  await f.call({amount:-19.99});
  assert.equal(f.read('memberships/player_main').balance,20.01);
  assert.equal(f.read('memberships/bank_main').balance,1019.99);
});
test('legacy retries may confirm a matching receipt but never issue another transfer',async()=>{
  const f=fixture(),requestId=randomUUID();
  await assert.rejects(f.call({requestId}),{code:'failed-precondition'});
  f.write('clubOffice/main/receipts/'+requestId,{game:'cashier',clubId:'main',by:'staff',uid:'player',profit:500});
  await f.call({requestId});
  assert.equal(f.read('memberships/player_main').balance,40);
});
test('transaction failure leaves both accounts and the journal intact',async()=>{
  const f=fixture(),n=f.size();f.abort();
  await assert.rejects(f.call(),/commit failed/);
  assert.equal(f.size(),n);assert.equal(f.read('memberships/player_main').balance,40);
  assert.equal(f.read('memberships/bank_main').balance,1000);
});
