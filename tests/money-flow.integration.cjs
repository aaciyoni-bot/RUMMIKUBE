'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fromServer = require('node:module').createRequire(require.resolve('../functions/index.js'));
const source = fs.readFileSync(require.resolve('../functions/index.js'), 'utf8');
function section(start, end) {
  const i = source.indexOf(start), j = source.indexOf(end, i + start.length);
  assert.ok(i >= 0 && j > i, start);
  return source.slice(i, j);
}
const kernel = [
  section('function validateGroup(', 'const rackPenalty'),
  section('const tileValR =', 'function ramiDeal('),
  section('function conserveSplit(', '// ──'),
  section('async function settleRummyTx(', '// חלוקה שווה'),
  section('async function settleRamiTx(', 'async function logRamiSettle'),
  section('async function ramiPayoutSrv(', 'async function ramiSeedSrv('),
  section('function cycleStartIL(', 'exports.spinDailyBonus'),
].join('\n');
const units = n => Math.round(n * 100);
const round2 = n => units(n) / 100;
const entryRake = fromServer('./entryRake');
function fixture() {
  let data = {}, serial = 0;
  const db = {doc: key=>key, collection: key=>({doc:()=>key+'/'+ ++serial})};
  const fixture = {retry:false};
  db.runTransaction = async cb => {
    for (;;) {
      const pending = structuredClone(data);
      let writing = false;
      const tx = {
        get:async key => {assert.ok(!writing, 'read after write'); return {ref:key, exists:key in data, data:()=>structuredClone(data[key])};},
        set:(key,v) => {writing=true;pending[key]=structuredClone(v);},
        update:(key,v) => {
          writing=true; assert.ok(key in pending);
          for (const [path,value] of Object.entries(v)) {
            const parts=path.split('.'), last=parts.pop();
            let obj=pending[key];
            for(const field of parts) obj=obj[field]??={};
            obj[last]=value?.operand!==undefined?(obj[last]||0)+value.operand:structuredClone(value);
          }
        },
      };
      const out=await cb(tx);
      if (fixture.retry) {fixture.retry=false; continue;}
      data=pending; return out;
    }
  };
  const ctx = {assertParticipant:()=>{},exports:{},onCall:fn=>fn,verifiedEmail:()=>'',callerMem:async()=>({}),assertStaff:()=>{},db,round2,entryRake,require:fromServer,DEFAULT_RAKE_PCT:6,RAMI_FRESH_CAP:8,
    RUMMY_COLORS:fromServer('./ramiEngine').COLORS,HttpsError:Error};
  vm.runInNewContext(section('const rackPenalty =','\n')+ '\n'+kernel,ctx);
  vm.runInNewContext(section('exports.rummyKick =', 'exports.rummyNewRound =') + section('exports.walletAdjust =','// ══') + section('const BONUS_COOLDOWN_MS', 'const round2') +
    section('exports.spinDailyBonus =','Object.defineProperty(module.exports'),ctx);
  return Object.assign(fixture,{ctx,db,reset:rows=>{data=structuredClone(rows);},rows:()=>data});
}
test('cash games conserve chips across seat mixes, winners, rake rates, fresh units and short stacks', async t=>{
  const f=fixture();
  const rack=f.ctx.RUMMY_COLORS.slice(0,2).flatMap(color=>Array.from({length:7},(_,i)=>({color,val:i+1})));
  let count=0;
  for (const n of [2,3,4]) for(let mask=0;mask<2**n;mask++) for(let win=0;win<n;win++)
  for(const rate of [0,10]) for(const mult of [1,2,3,8]) for(const limited of [false,true]) for(const closed of [true,false]){
    const ids=Array.from({length:n},(_,i)=>'p'+i),winner=ids[win];
    const rows={'clubs/main':{ownerUid:'house',rakePct:rate},'memberships/house_main':{balance:1000},'memberships/bot_bank_main':{balance:0}};
    const bank={},players={};
    for(const [i,u] of ids.entries()){
      bank[u]=limited?[0,27.35,73.21,505.55][i]:800;
      players[u]={username:u,isBot:!!(mask&(1<<i)),cards:i===win?rack:[]};
      if(!closed && i!==win) players[u].cards=[{val:7,color:'red'},{val:'☻'}];
      if(!players[u].isBot) rows['memberships/'+u+'_main']={balance:100,agentUid:'house',agentPct:50};
    }
    const ref={id:'test',toString:()=>'tables/test'}, table={clubId:'main',minBuyIn:50,freshMult:mult,stakes:0.31,players,bank};rows[ref]=table;
    f.reset(rows);
    await f.db.runTransaction(tx=>closed?f.ctx.settleRamiTx(tx,ref,table,winner,{level:'test'}):f.ctx.settleRummyTx(tx,ref,table,winner));
    const current=f.rows(), final=current[ref], results=final.lastResults;
    const delta=u=>units(final.bank[u])-units(bank[u]);
    let pot=0,fee=0,botDelta=0, humanLoss=0;
    for(const u of ids){
      const effective=Math.min(units(bank[u]),5000*mult);
      if(closed) fee+=Math.round(effective*rate/100);
      if(u!==winner){
        const loss=closed?effective:Math.min(units(bank[u]),37*31);
        pot+=loss; if(!players[u].isBot) humanLoss+=loss;
        assert.equal(delta(u)+loss,0);
      }
      assert.ok(final.bank[u]>=0);assert.equal(final.players[u].stack,final.bank[u]);
      if(players[u].isBot) botDelta+=delta(u);
    }
    if(!closed) fee=Math.round(humanLoss*rate/100);
    assert.equal(units(results.rake),fee);assert.equal(delta(winner),pot-fee);
    assert.equal(ids.reduce((sum,u)=>sum+delta(u),fee),0);
    // Owner and agent can be the same account.
    assert.equal(units(current['memberships/house_main'].balance)-100000, fee+(closed?botDelta:0));
    if(closed && ids.some(u=>!players[u].isBot)) {
      const journal=Object.entries(current).find(([k])=>k.startsWith('admin/entryRake/hands/'))[1];
      for(const u of ids) assert.equal(units(journal.results[u])+0,delta(u)+0);
    }
    count++;
  }
  t.diagnostic(count+' actual game settlements');
});
test('a tournament pays exactly one pot and one fee and commits logs once on retry',async ()=>{
  const f=fixture(), ref='tournaments/test';
  for (const botChamp of [false,true]) {
    const players={a:{uid:'a',rank:1,name:'a',isBot:botChamp,paid:10},b:{uid:'b',rank:2,name:'b',isBot:!botChamp,paid:10},c:{uid:'c',rank:3,name:'c',paid:10}};
    const rows={[ref]:{game:'rami',players,prizePool:90.01,feeTotal:9.99,status:'running'},'clubs/main':{ownerUid:'house'}};
    for(const u of ['a','b','c','house'])rows['memberships/'+u+'_main']={balance:0};
    f.reset(rows);f.retry=true;await f.ctx.ramiPayoutSrv('test','a');
    const current=f.rows(),results=current[ref].results;
    assert.equal(results[botChamp?0:1].prize,0);
    for(const r of results) assert.equal(r.prize,current['memberships/'+r.name+'_main'].balance);
    assert.equal(Object.entries(current).filter(([k])=>k.startsWith('memberships/')).reduce((sum,[,d])=>sum+units(d.balance),0),10000);
    assert.equal(Object.keys(current).filter(k=>k.startsWith('gameLog/')).length,3);
    assert.equal(await f.ctx.ramiPayoutSrv('test','a'),false);
    delete rows['memberships/house_main'];f.reset(rows);
    await assert.rejects(f.ctx.ramiPayoutSrv('test','a'),/Missing payout/);assert.deepEqual(f.rows(),rows);
    rows[ref].payouts=[95,30];f.reset(rows);
    await assert.rejects(f.ctx.ramiPayoutSrv('test','a'),/Invalid tournament/);assert.deepEqual(f.rows(),rows);
  }
});
test('weekly bonus retains its Monday boundary and cent splits conserve even tiny amounts',()=>{
  const {ctx}=fixture();
  assert.equal(ctx.cycleStartIL(0,new Date('2026-09-06T21:00:30Z')),Date.parse('2026-08-30T21:01:00Z'));
  assert.equal(ctx.cycleStartIL(1,new Date('2026-03-31T12:00:00Z')),Date.parse('2026-03-22T22:01:00Z'));
  for(let c=-50;c<=50;c++)for(const n of [1,2,3,4]){
    const ids=Array.from({length:n},(_,i)=>'p'+i);
    const parts=Object.values(ctx.conserveSplit(c/100,ids,{}).per).map(units);
    assert.equal(parts.reduce((a,b)=>a+b,0),c);assert.ok(Math.max(...parts)-Math.min(...parts)<=1);
  }
});

test('legacy cashier commits both balances and the journal together and rejects insufficient funds',async()=>{
  const f=fixture();
  const rows={'memberships/cashier_main':{balance:100.25},'memberships/person_main':{balance:7.37}};
  f.reset(rows);
  const change=(dir,amount)=>f.ctx.exports.walletAdjust({auth:{uid:'cashier'},data:{clubId:'main',targetUid:'person',dir,amount}});
  f.retry=true;
  await change('in',19.99);
  await change('out',3.28);
  const final=f.rows();
  assert.equal(final['memberships/person_main'].balance,24.08);
  assert.equal(final['memberships/cashier_main'].balance,83.54);
  assert.deepEqual(Object.entries(final).filter(([k])=>k.startsWith('gameLog/')).map(([,v])=>v.profit),[19.99,-3.28]);
  await assert.rejects(change('out',100));await assert.rejects(change('in',Infinity));
  assert.deepEqual(f.rows(),final);
});
test('daily and weekly prizes transfer from the club and reject a repeat claim',async()=>{
  for(const method of ['spinDailyBonus','claimWeeklyScratch']){
    const f=fixture(),req={auth:{uid:'person'},data:{clubId:'main'}};
    f.reset({'clubs/main':{ownerUid:'house'},'memberships/person_main':{balance:9.67},'memberships/house_main':{balance:2000}});
    const out=await f.ctx.exports[method](req);
    assert.equal(units(f.rows()['memberships/person_main'].balance),967+units(out.prize));
    assert.equal(units(f.rows()['memberships/house_main'].balance),200000-units(out.prize));
    const before=structuredClone(f.rows());
    await assert.rejects(f.ctx.exports[method](req));assert.deepEqual(f.rows(),before);
  }
});
test('an unbalanced closed hand fails before writing any receipt',()=>{
  const fees={perSeat:{a:5,b:5},human:5,bots:5,total:10};
  const invalid=results=>entryRake.record(null,null,'table','main',{},fees,{},'winner',[],{},{},results);
  assert.throws(()=>invalid({a:41,b:-50}),/Unbalanced/);
  assert.throws(()=>invalid({a:Infinity,b:-50}),/Invalid chip amount/);
});

test('an open table departure journals every funded seat once, including partial shares and a sole-seat refund',async()=>{
  for(const op of ['rummyLeave','rummyKick']) for(const count of [1,2,3,4]){
    const f=fixture(),ref='tables/t',ids=Array.from({length:count},(_,i)=>'p'+i);
    const rows={'clubs/main':{ownerUid:'house',rakePct:10},'memberships/house_main':{balance:100}};
    const players={},bank={};
    for(const u of ids){players[u]={username:u,missed:2,stack:50.01};bank[u]=50.01;rows['memberships/'+u+'_main']={balance:25,stats:{}};}
    rows[ref]={type:'rummikub',clubId:'main',phase:'playing',bank,players};
    f.reset(rows);f.retry=true;
    const req={auth:{uid:'p0'},data:{tableId:'t',kickUid:'p0'}};
    await f.ctx.exports[op](req);const final=f.rows();
    const logs=Object.entries(final).filter(([k])=>k.startsWith('gameLog/')).map(([,v])=>v);
    if(count===1){assert.equal(final['memberships/p0_main'].balance,75.01);assert.equal(logs.length,0);}
    else {
      assert.equal(logs.length,count);
      const rake=count===2?500:0;
      assert.equal(logs.reduce((sum,l)=>sum+units(l.profit),rake),0);
      assert.equal(final['memberships/house_main'].balance,100+rake/100);
      for(const u of ids.slice(1)){
        const row=logs.find(l=>l.uid===u);
        assert.equal(row.profit,final['memberships/'+u+'_main'].stats.totalProfit);
        assert.equal(row.game,count===2?'rummikub':'rami-share');
        assert.equal(row.baseGame,'rummikub');
      }
    }
    await f.ctx.exports[op](req);assert.deepEqual(f.rows(),final);
  }
});

test('successive surrenders return unused funds, charge each departing entry once and balance every receipt',async t=>{
  let runs=0;
  const f=fixture(), ref={id:'test',toString:()=>'tables/test'};
  for(const n of [2,3,4]) for(const botSurvivor of [true,false])
  for(const rate of [0,10]) for(const base of [0.01,50.15,100])
  for(const mult of [1,3,8]) for(const short of [true,false]) {
    const bank={}, players={}, ids=Array.from({length:n},(_,i)=>'p'+i);
    const rows={'clubs/main':{ownerUid:'house',rakePct:rate},'memberships/house_main':{balance:8000}};
    for(const [i,u] of ids.entries()){
      const isBot=botSurvivor && i===n-1;
      bank[u]=short?[0.01,4.73,29.27,120.51][i]:850;
      players[u]={username:u,isBot,stack:bank[u]};
      if(!isBot) rows['memberships/'+u+'_main']={username:u,balance:60,stats:{},agentUid:'house',agentPct:50};
    }
    rows[ref]={clubId:'main',minBuyIn:base,freshMult:mult,phase:'playing',bank,players}; f.reset(rows);
    for(const uid of ids.slice(0,-1)){
      const table=f.rows()[ref], bank={...table.bank}, newP=structuredClone(table.players);
      delete bank[uid]; delete newP[uid];
      const memRef='memberships/'+uid+'_main';
      const before=table.bank[uid];
      const lost=Math.min(units(before),units(base)*mult);
      await f.db.runTransaction(tx=>entryRake.surrender({db:f.db,tx,tRef:ref,t:table,uid,club:rows['clubs/main'],memRef,mem:f.rows()[memRef],
        newP,bank,freshCap:8,split:f.ctx.conserveSplit,increment:fromServer('firebase-admin/firestore').FieldValue.increment}));
      assert.equal(units(f.rows()[memRef].balance)-6000,units(before)-lost);
    }
    const final=f.rows();
    const journals=Object.entries(final).filter(([k])=>k.startsWith('admin/entryRake/hands/')).map(([,j])=>j);
    assert.equal(journals.length,n-1);assert.equal(final[ref].phase,'showdown');
    const charged=Object.keys(Object.assign({},...journals.map(j=>j.perSeat))).sort();
    assert.deepEqual(charged,[...ids].sort());
    assert.equal(journals.reduce((n,j)=>n+Object.keys(j.perSeat).length,0),ids.length);
    for(const j of journals)assert.equal(Object.values(j.results).reduce((sum,v)=>sum+units(v),units(j.total)),0);
    runs++;
  }
  t.diagnostic(runs+' sequential surrender scenarios');
});
