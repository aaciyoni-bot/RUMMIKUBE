const test = require('node:test');
const assert = require('node:assert/strict');
const {createMembershipDecision} = require('../cashier/membership');

function setup(role = 'manager', target = {}, actor = {}) {
  const mem = {clubId:'main',role:'player',status:'pending',balance:40,agentUid:'',...target};
  const map = new Map(Object.entries({
    'memberships/by_main':{clubId:'main',role,status:'approved',...actor},
    'memberships/new_main':mem, 'users/new':{role:'player',status:'pending',balance:0},
    'memberships/ref_main':{clubId:'main',role:'agent',status:'approved',agentSharePct:0}
  }));
  const snap = key => ({exists:map.has(key),data:()=>map.get(key)});
  const writes = [];
  const db = {doc:p=>p, collection:()=>({where:()=>({limit:()=>({empty:true})})}),
    runTransaction:async f=>f({
      getAll:async (...keys)=>keys.map(snap), get:async k=>typeof k === 'string' ? snap(k) : k,
      create:(k,v)=>{assert.ok(!map.has(k));writes.push(k);map.set(k,v);},
      update:(k,v)=>{writes.push(k);map.set(k,{...map.get(k),...v});}
    })};
  class FnError extends Error { constructor(code,msg){super(msg);this.code=code;} }
  const fn = createMembershipDecision(db, FnError, email => email === 'primary@example.org');
  const call = (data={},auth={uid:'by',token:{}})=>fn({auth,data:{targetUid:'new',decision:'approve',...data}});
  return {map,writes,call};
}
test('manager can approve without God, allocate one ID, preserve balance and role, and retry',async()=>{
  const {map,writes,call} = setup();
  const first = await call({agentUid:'ref'}); const count = writes.length;
  assert.match(first.playerId,/^[A-HJ-NP-Z2-9]{6}$/);
  assert.deepEqual(await call({agentUid:'ref'}),first); assert.equal(writes.length,count);
  const m=map.get('memberships/new_main');
  assert.deepEqual([m.balance,m.role,m.agentUid,m.agentPct],[40,'player','ref',0]);
  assert.equal(map.get('users/new').playerId,first.playerId);
});
test('verified primary can approve even with no club staff role',async()=>{
  const {call}=setup('player'); const token={email:'primary@example.org',email_verified:true};
  await assert.rejects(call({},{uid:'by',token:{...token,email_verified:false}}),{code:'permission-denied'});
  assert.equal((await call({},{uid:'by',token})).status,'approved');
});
test('ordinary players, unrelated agents, self approvals and former staff cannot act',async()=>{
  for (const [role,actor,auth] of [['player',{}],['agent',{}],['manager',{status:'suspended'}],['manager',{}, {uid:'new'}]]) {
    const {call,writes}=setup(role,{},actor);
    await assert.rejects(call({},auth),{code:'permission-denied'});assert.equal(writes.length,0);
  }
});
test('suspended, banned, merged and privileged accounts cannot be approved',async()=>{
  for (const m of [{status:'suspended'},{status:'banned'},{mergedInto:'another'},{role:'manager'}]) {
    const {call,writes}=setup('manager',m);await assert.rejects(call(),{code:'failed-precondition'});assert.equal(writes.length,0);
  }
  const {map,call,writes}=setup('manager',{phone:'+972 50 1111111'});
  map.set('clubBans/main__0501111111',{banned:true});
  await assert.rejects(call(),{code:'failed-precondition'});assert.equal(writes.length,0);
});
test('referred agent may reject once and cannot move the referral',async()=>{
  const {call,writes}=setup('agent',{agentUid:'by'});
  await assert.rejects(call({agentUid:'ref'}),{code:'failed-precondition'});
  await call({decision:'reject'});await call({decision:'reject'});
  assert.deepEqual(writes,['memberships/new_main']);
  await assert.rejects(call(),{code:'failed-precondition'});
});
