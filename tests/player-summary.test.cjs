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
test('manual cycles persist through Tuesday and date filters retain Jerusalem DST',()=>{
 const now=Date.parse('2026-12-08T10:00Z');
 const start=Date.parse('2026-12-05T09:00Z');
 assert.equal(bounds({},now,start).start,start);
 assert.equal(bounds({},now).start,0);
 assert.equal(bounds({from:'2026-03-27',to:'2026-03-27'},now).end-bounds({from:'2026-03-27',to:'2026-03-27'},now).start,23*3600000);
 assert.throws(()=>bounds({from:'2026-02-30',to:'2026-03-01'},now));
});
test('an unverified owner or another account cannot read the summary',async()=>{
 const read=createSummary({},Error,e=>e==='owner');
 for(const token of [{email:'owner'},{email:'member',email_verified:true}])
  await assert.rejects(read({auth:{uid:'x',token}}),/permission-denied/);
});

test('only explicit close archives a cycle; repeated close and late commits cannot lose or repeat a hand',async()=>{
  let tick=100, id=0;
  const time=(seconds,nanoseconds=0)=>({seconds,nanoseconds,toMillis:()=>seconds*1000+nanoseconds/1e6});
  const docs=new Map();
  const put=(key,data,t=time(1))=>docs.set(key,{data,t});
  function ref(path){return {path,doc:key=>ref(path+'/'+(key||++id)),collection:key=>ref(path+'/'+key),
    where:()=>ref(path),select:()=>ref(path),orderBy:()=>ref(path)};}
  function snap(key){
    const d=docs.get(key);
    return {id:key.split('/').pop(),ref:ref(key),exists:!!d,readTime:time(tick),createTime:d?.t,updateTime:d?.t,get:k=>d?.data[k],data:()=>d?.data};
  }
  const db={doc:ref,collection:ref,runTransaction:async fn=>{
    const writes=[];
    const result=await fn({
    get:async r=>r.path.split('/').length%2===0?snap(r.path):{docs:[...docs.keys()].filter(k=>k.substring(0,k.lastIndexOf('/'))===r.path).map(snap)},
    create:(r,d)=>writes.push(()=>{assert(!docs.has(r.path));put(r.path,d,time(tick));}),
    set:(r,d)=>writes.push(()=>put(r.path,d)),update:(r,d)=>writes.push(()=>put(r.path,{...docs.get(r.path).data,...d}))
    });
    writes.forEach(write=>write());return result;
  }};
  const auth={uid:'owner',token:{email:'owner',email_verified:true}},handler=createSummary(db,Error,()=>true,()=>time(tick));
  const call=data=>handler({auth,data});
  put('clubs/main',{ownerUid:'bank'});
  put('memberships/bank_main',{uid:'bank',clubId:'main',balance:9999400});
  put('memberships/agent_main',{uid:'agent',clubId:'main',balance:66.67,role:'agent'});
  put('memberships/guest_main',{clubId:'main',balance:30});
  put('memberships/bot_bank_main',{clubId:'main',uid:'bot_bank',balance:-25,isBot:true});
  put('memberships/p_main',{uid:'p',clubId:'main',balance:252,bonusOpen:20});
  const game={uid:'p',clubId:'main',game:'rami',profit:-50,at:90000,entryJournal:true};
  put('gameLog/1',game,time(90));put('admin/entryRake/hands/1',{entries:{p:5},at:90000,clubId:'main'},time(90));
  assert.equal((await call({})).rows[0].rake,500);
  assert(!docs.has('admin/manualSettlement'));
  const close=number=>call({op:'closePlayerCycleWithReset',number});
  await assert.rejects(call({op:'closePlayerCycle',number:1}),/failed-precondition/);
  const table={clubId:'main',bank:{p:50,bot_x:2500},players:{p:{stack:50},bot_x:{stack:2500,isBot:true}}};
  put('tables/test',{...table,phase:'playing'});
  await assert.rejects(close(1),/failed-precondition/);
  put('tables/test',{...table,phase:'showdown'});
  put('tournaments/1',{clubId:'main',prizePool:100,players:{p:{}},status:'running'});
  await assert.rejects(close(1),/failed-precondition/);
  put('tournaments/1',{clubId:'main',status:'done'});
  const val=(path,key)=>docs.get(path).data[key];
  put('memberships/bad_main',{uid:'bad',clubId:'main',balance:0.001});
  await assert.rejects(close(1),/failed-precondition/);
  assert(!docs.has('admin/manualSettlement'));assert.equal(val('tables/test','bank').p,50);
  assert.equal(val('memberships/agent_main','balance'),66.67);
  docs.delete('memberships/bad_main');
  await close(1);
  assert.equal(val('memberships/bank_main','balance'),10000000);
  for (const name of ['p','agent','guest','bot_bank']) assert.equal(val('memberships/'+name+'_main','balance'),0);
  assert.equal(val('memberships/p_main','bonusOpen'),0);
  assert.deepEqual(val('tables/test','bank'),{p:0,bot_x:2500});
  assert.equal(val('tables/test','players').p.stack,0);
  const archived='admin/manualSettlement/cycles/1';
  assert.equal(val(archived+'/accounts/p','balance'),252);assert.equal(val(archived+'/accounts/p','onTables'),50);
  assert.equal(val(archived+'/wallets/guest','balance'),30);
  assert.deepEqual(val(archived,'reset'),{ownerUid:'bank',ownerClosing:9999400,returned:373.67,openingTreasury:10000000,capitalAdjustment:226.33});
  put('memberships/p_main',{uid:'p',clubId:'main',balance:15});
  assert.equal((await close(1)).alreadyClosed,true);
  assert.equal(val('memberships/p_main','balance'),15);
  tick++;
  put('gameLog/2',game,time(100,1));put('admin/entryRake/hands/2',{entries:{p:5},at:90000,clubId:'main'},time(100,1));
  const next=await call({}),past=await call({cycle:1});
  assert.equal(next.number,2);assert.equal(next.rows[0].losses,1);assert.equal(next.rows[0].rake,500);
  assert.equal(past.number,1);assert.equal(past.rows[0].losses,1);assert.equal(past.rows[0].rake,500);
  assert.equal(next.periods.length,1);
  await close(2);tick++;
  assert.equal((await call({})).rows.length,0);
  put('memberships/p_main',{uid:'p',clubId:'main',balance:5});
  await close(3);
  assert.equal(val('memberships/p_main','balance'),0);
});

test('office fees match the manual summary, wallet movements are separate and rake is owner-only',()=>{
  const {officeRows,scopeReport}=require('../cashier/officeReport');
  const rows=officeRows([{uid:'p',agentUid:'a',balance:42.5},{uid:'q'},{uid:'a',role:'agent'}],
    {rows:[{uid:'p',net:-5000,rake:500},{uid:'q',net:3000,rake:null}]},
    [{uid:'p',game:'cashier',profit:500},{uid:'p',game:'adjust',profit:2}],
    [{agentUid:'a',amount:1.5}],[{bank:{p:30}}]);
  const p=rows.find(r=>r.uid==='p');
  assert.deepEqual([p.result,p.rake,p.balance,p.onTables,p.deposits],[-48,5,42.5,30,500]);
  assert.equal(rows.find(r=>r.uid==='q').rake,null);
  assert.deepEqual(scopeReport(rows,false,{role:'agent'},'a').rows.map(r=>r.uid),['p','a']);
  assert.deepEqual(scopeReport(rows,false,{role:'player'},'p').rows.map(r=>r.uid),['p']);
  assert(!('rake' in scopeReport(rows,false,{role:'manager'},'m').rows[0]));
});
