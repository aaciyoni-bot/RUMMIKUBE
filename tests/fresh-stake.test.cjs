const {test}=require('node:test');
const assert=require('node:assert/strict');
const {vote}=require('../functions/ramiFresh');
const {calculate}=require('../functions/entryRake');
function table(mixed=false) {
  const cards=[8,9,11,13].map(val=>({val,color:'red'}));
  const store=new Map(),ref={id:'T'},t={minBuyIn:50,freshMult:1,phase:'playing',turnStartedAt:1,
    players:{a:{},b:{isBot:!mixed,cards},c:{isBot:true,cards},d:{isBot:true,cards}}};
  const tx={get:async key=>({data:()=>store.get(key)}),set:(key,v)=>store.set(key,v),update:(key,v)=>Object.assign(t,v)};
  const run=(action,id,uid='a',now=100)=>vote({db:{doc:k=>k},tx,ref,t,uid,now,deal:()=>({}),HttpsError:Error,
    data:{requestId:id,action,turnStartedAt:1}});
  return {t,run,store};
}
test('one accepted redeal per game, with hand-based votes and idempotent retries',async()=>{
  const {t,run,store}=table();
  await run('propose','request-first');await run('propose','request-first');
  assert.equal(t.freshMult,2);
  await assert.rejects(run('propose','request-second'));
  assert.deepEqual(t.freshRequestIds,['request-first']);assert.equal(store.size,1);
  assert.equal([...store.values()][0].votes.b.source,'botDecision');
  assert.equal([...store.values()][0].status,'accepted');
  const fees=calculate(t,{rakePct:10},t.players,{a:50,b:300,c:300,d:300});
  assert.equal(fees.human,5);assert.equal(fees.bots,30);
  t.freshRequestIds=[];t.freshMult=1;
  await run('propose','request-nextgame'); assert.equal(t.freshMult,2);
});
test('a strong bot vetoes a solo human proposal; a refusal preserves the redeal',async()=>{
  const {t,run,store}=table();
  t.players.b.cards=[1,2,3].map(val=>({color:'red',val}));
  await run('propose','request-strong');
  assert.equal(t.freshMult,1);assert.equal([...store.values()][0].status,'declined');
  assert.equal([...store.values()][0].votes.b.choice,false);
  t.players.b.cards=t.players.c.cards;await run('propose','request-retry');assert.equal(t.freshMult,2);
});
test('old pending second redeal is closed without changing its historical stake',async()=>{
  const {t,run,store}=table(true); await run('propose','mixed-request');
  t.freshMult=6; await run('approve','mixed-request','b');
  assert.equal(t.freshMult,6);assert.equal(t.freshReq,null);assert.equal([...store.values()][0].status,'limitReached');
  assert.equal(calculate(t,{rakePct:10},t.players,{a:50,b:300,c:300,d:300}).total,95);
});
test('mixed table persists requests, cancellations, rejections and timeout without raising the stake',async()=>{
  for(const [action,who,now,status] of [['decline','a',101,'cancelled'],['decline','b',101,'declined'],['expire','b',40101,'expired'],['approve','b',101,'accepted']]){
    const {t,run,store}=table(true);await run('propose','mixed-request');
    assert.equal(t.freshMult,1);assert.ok(t.freshReq);
    await run(action,'mixed-request',who,now);
    const log=[...store.values()][0];assert.equal(log.status,status);assert.equal(log.by,'a');
    assert.equal(t.freshMult,status==='accepted'?2:1);assert.equal(t.freshReq,null);
  }
});
