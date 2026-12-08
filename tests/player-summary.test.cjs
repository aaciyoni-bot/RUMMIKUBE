const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buildSummary,bounds,createSummary}=require('../cashier/playerSummary');
test('settled outcomes, partial credits, historical receipts and active agent scope',()=>{
  const roster=[{uid:'a',role:'agent',username:'Agent'},{uid:'x',agentUid:'a'},{uid:'y'},{uid:'bot_x',isBot:true}];
  const row=(uid,game,profit,more={})=>({uid,game,profit,...more});
  const result=buildSummary(roster,[
    row('x','rami',26,{entryJournal:true}),row('x','rami',-10,{rake:1,stamp:'s'}),
    row('x','cashier',500),row('x','rami-share',1.25),row('x','adjust',150),
    row('y','rami',-50,{rake:0}),row('bot_x','rami',75)
  ],[{x:1}],new Set(['x@s']));
  assert.deepEqual(result.rows,[{uid:'x',name:'x',agent:'a',wins:1,losses:1,won:2725,lost:1000,net:1725,rake:200},
    {uid:'y',name:'y',agent:'',wins:0,losses:1,won:0,lost:5000,net:-5000,rake:null}]);
  assert.deepEqual(result.agents,[{uid:'a',name:'Agent'}]);
});
test('Jerusalem cycle and inclusive calendar dates across DST',()=>{
 const now=Date.parse('2026-12-08T10:00Z');
 assert.equal(bounds({},now).start,Date.parse('2026-12-07T22:01Z'));
 assert.equal(bounds({from:'2026-03-27',to:'2026-03-27'},now).end-bounds({from:'2026-03-27',to:'2026-03-27'},now).start,23*3600000);
 assert.throws(()=>bounds({from:'2026-02-30',to:'2026-03-01'},now));
});
test('an unverified owner or another account cannot read the summary',async()=>{
 const read=createSummary({},Error,e=>e==='owner');
 for(const token of [{email:'owner'},{email:'member',email_verified:true}])
  await assert.rejects(read({auth:{uid:'x',token}}),/permission-denied/);
});
