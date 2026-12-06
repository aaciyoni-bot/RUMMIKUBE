const {test}=require('node:test');
const assert=require('node:assert/strict');
const {vote}=require('../functions/ramiFresh');
const {calculate}=require('../functions/entryRake');
function table(mixed=false) {
  const store=new Map(),ref={id:'T'},t={minBuyIn:50,freshMult:1,phase:'playing',turnStartedAt:1,
    players:{a:{},b:{isBot:!mixed},c:{isBot:true},d:{isBot:true}}};
  const tx={get:async key=>({data:()=>store.get(key)}),set:(key,v)=>store.set(key,v),update:(key,v)=>Object.assign(t,v)};
  const run=(action,id,uid='a',now=100)=>vote({db:{doc:k=>k},tx,ref,t,uid,now,deal:()=>({}),HttpsError:Error,
    data:{requestId:id,action,turnStartedAt:1}});
  return {t,run,store};
}
test('two additive fresh requests at 50 collect 15 from each seat and pay 390; retries do not deal twice',async()=>{
  const {t,run,store}=table();
  const first='request-first',second='request-second';
  await run('propose',first);await run('propose',first);assert.equal(t.freshMult,2);
  await run('propose',second);assert.equal(t.freshMult,3);
  assert.deepEqual(t.freshRequestIds,[first,second]);assert.equal(store.size,2);
  const audit=[...store.values()][1];assert.equal(audit.votes.a.source,'player');assert.equal(audit.votes.b.source,'automatic');
  assert.equal(audit.status,'accepted');assert.equal(audit.after,3);
  const bank={a:600,b:200,c:200,d:200};
  const fees=calculate(t,{rakePct:10},t.players,bank);
  assert.deepEqual(fees,{perSeat:{a:15,b:15,c:15,d:15},total:60,human:15,bots:45});
  assert.equal(3*150-fees.total,390);
  assert.equal(calculate(t,{rakePct:10},t.players,{...bank,b:55}).perSeat.b,5.5);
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
