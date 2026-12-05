const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const fromFunctions = require('node:module').createRequire(require.resolve('../functions/index.js'));
const source = fs.readFileSync(require.resolve('../functions/index.js'),'utf8');
const engine = fromFunctions('./ramiEngine');
const clock = fromFunctions('./tableClock');
const pace = fromFunctions('./botPace');
const extract = (from,to) => source.slice(source.indexOf(from),source.indexOf(to,source.indexOf(from)));
const dealSource = extract('const rid =','function validateGroup') + extract('function ramiDeal(','// נתח-סוכן');
const stepSource = extract('async function botStepTx(','async function botRedealTx');
const seats = {a:{isBot:true,username:'A'},b:{username:'B'}};
function fixture(){
  let now=1800000000000;
  const store=new Map(), db={doc:id=>id,runTransaction:async callback=>callback({
    get:async id=>({exists:store.has(id),data:()=>structuredClone(store.get(id))}),
    set:(id,v)=>store.set(id,structuredClone(v)),update:(id,patch)=>{
      const data=store.get(id);
      for(const [path,value] of Object.entries(patch)){
        const keys=path.split('.');const parent=keys.slice(0,-1).reduce((o,k)=>o[k],data);
        parent[keys.at(-1)]=structuredClone(value);
      }
    }
  })};
  const ctx={db,require:fromFunctions,Date:{now:()=>now},RUMMY_COLORS:engine.COLORS,
    histPush:(items,item,max)=>[...(items||[]),item].slice(-max),
    settleRamiTx:async(tx,ref,table,winner)=>{tx.update(ref,{phase:'showdown',winner});return {entryJournal:true};},
    logRamiSettle:async()=>{}};
  vm.runInNewContext(dealSource+stepSource+';this.deal=ramiDeal;this.step=botStepTx;',ctx);
  const start=()=>({...ctx.deal(seats,{a:100,b:100},0,0),clubId:'main',type:'rami',turnSeconds:40});
  return {ctx,db,store,start,tick:t=>{now=t;}};
}
const allTiles=t=>[...t.deck,...t.discard,...Object.values(t.players).flatMap(p=>p.cards)];
test('new deal at the same table replaces all racks, and clears every seat observation and pending state',()=>{
  const {ctx,start} = fixture(), first=start(), tile=first.deck[0];
  for(const seat of Object.values(first.players)) Object.assign(seat,{picked:[tile],passed:[tile],threw:[tile],recentThrows:{tiles:[tile]}});
  const next=ctx.deal(first.players,{a:125,b:75},0,0);
  const oldIds=new Set(allTiles(first).map(t=>t.id));
  assert.equal(allTiles(next).length,106);assert.equal(new Set(allTiles(next).map(t=>t.id)).size,106);
  assert.notEqual(clock.fingerprint(allTiles(next)),clock.fingerprint(allTiles(first)));
  for(const seat of Object.values(next.players)){
    assert.equal(seat.cards.length,14);
    for(const key of ['picked','passed','threw']) assert.equal(seat[key].length,0);
    assert.equal(seat.recentThrows,null);
  }
  assert.ok(next.players.a.cards.some(t=>!oldIds.has(t.id)));
  assert.equal(next.clockClosedStock,null);assert.equal(next.botDrewAt,null);assert.equal(next.settlePending,null);
  assert.equal(next.players.a.stack,125);
});
test('two callers cannot draw twice or discard early, and a stale action cannot cross a rematch',async()=>{
  const {ctx,store,start,tick}=fixture(), table=start(), id='tables/t';store.set(id,table);
  const expected={turn:'a',stamp:table.turnStartedAt,phase:'draw'};
  const drawAt=pace.due(table);
  tick(drawAt-1);await ctx.step('t',expected);assert.equal(table.players.a.cards.length,14);
  tick(drawAt);await ctx.step('t',expected);assert.equal(table.players.a.cards.length,15);assert.equal(table.turnPhase,'discard');
  await ctx.step('t',expected);assert.equal(table.players.a.cards.length,15);
  const planned=store.get('tables/t/server/botMove');
  const second={...expected,phase:'discard'}, dropAt=pace.due(table);
  assert.ok(dropAt>drawAt && dropAt-expected.stamp<=15000);
  tick(dropAt-1);await ctx.step('t',second);assert.equal(table.currentTurn,'a');
  tick(dropAt);await ctx.step('t',second);assert.equal(table.discard.at(-1).id,planned.dropId);
  assert.equal(new Set(allTiles(table).map(t=>t.id)).size,106);
  tick(dropAt+1);const next=start();store.set(id,next);
  await ctx.step('t',second);assert.equal(next.turnPhase,'draw');assert.equal(next.players.a.cards.length,14);
  tick(pace.due(next));await ctx.step('t',{turn:'a',stamp:next.turnStartedAt,phase:'draw'});
  assert.notEqual(store.get('tables/t/server/botMove').deckKey,planned.deckKey);
});
test('whole-turn deadlines average twelve seconds, cap at fifteen and give forced actions two',()=>{
  let elapsed=0;
  for(let i=1;i<=10000;i++){
    const start=1800000000000+i*7919;
    const t={type:'rami',currentTurn:'bot'+(i%3),turnStartedAt:start,turnSeconds:40,discard:[{}],deck:[{}]};
    const drawn=pace.due(t), finish=pace.due({...t,turnPhase:'discard',botDrewAt:drawn});
    const ms=finish-start;
    assert.ok(ms>=9000 && ms<=15000 && drawn<finish);
    assert.equal(pace.due({...t,turnPhase:'discard',botDrewAt:start+16000}),finish);
    assert.equal(pace.due(t,'move'),finish);
    assert.equal(pace.due(t,'pass')-start,2000);
    assert.equal(pace.due({...t,discard:[]})-start,2000);
    assert.ok(pace.due({...t,turnSeconds:10},'discard')<start+10000);
    elapsed+=ms;
  }
  assert.ok(Math.abs(elapsed/10000-12000)<60);
});
test('continue vote starts a clean hand on the same table and preserves its balances',async()=>{
  const {ctx,start} = fixture(), table=start(), ended=1800000000100;
  const ref={id:'t'}, docs=new Map([['users/a',{isBot:true}],['memberships/b_main',{status:'approved',balance:500}]]);
  const tx={get:async r=>({exists:docs.has(r),data:()=>docs.get(r)}),set:(r,v)=>docs.set(r,v),
    update:(r,patch)=>Object.assign(r===ref?table:docs.get(r),patch)};
  const oldKey=clock.fingerprint(allTiles(table));
  Object.assign(table,{phase:'showdown',lastResults:{endedAt:ended},bank:{a:200,b:125},minBuyIn:100,botDrewAt:ended-1000,clockClosedStock:{deckKey:oldKey,reshuffles:2}});
  for(const p of Object.values(table.players)) Object.assign(p,{passed:[table.deck[0]],picked:[table.deck[1]],threw:[table.deck[2]],recentThrows:{tiles:table.discard}});
  let at=ended+1;
  const rematch=fromFunctions('./tableClockRematch').createRamiRematch({db:{doc:r=>r},ramiDeal:ctx.deal,dealSplit:(_tx,_id,v)=>v,round2:n=>n,HttpsError:Error,now:()=>at,random:()=>0.4});
  assert.equal((await rematch.transition(tx,ref,table,{uid:'b',decision:'yes',round:ended})).state,'voting');
  at=ended+14500;
  assert.equal((await rematch.transition(tx,ref,table,{decision:'sync',round:ended})).state,'started');
  assert.deepEqual(table.bank,{a:200,b:125});assert.notEqual(clock.fingerprint(allTiles(table)),oldKey);
  assert.equal(table.clockClosedStock,null);assert.equal(table.botDrewAt,null);
  for(const seat of Object.values(table.players)){
    assert.equal(seat.cards.length,14);assert.equal(seat.picked.length+seat.passed.length+seat.threw.length,0);assert.equal(seat.recentThrows,null);
  }
});
