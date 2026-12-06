const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const TableClock = require('../functions/tableClock');
const {createTableClock} = require('../functions/tableClockRunner');
const RUMMY_ENGINE = require('../functions/rummyEngine');
const RAMI_ENGINE = require('../functions/ramiEngine');
const {validateGroup} = require('../functions/ramiBrain');

const options = {validateGroup, groupPoints:tiles => tiles.reduce((sum,t) => sum + t.val,0), firstMeldMin:30};
const source = fs.readFileSync(require('node:path').join(__dirname,'../functions/index.js'),'utf8');
const now = Date.now();
const deck = () => RAMI_ENGINE.newDeck();
const tiles = (n, offset = 0) => deck().slice(offset, offset+n);

function openTable(overrides = {}) {
  return {type:'rummikub', clubId:'main', phase:'playing', currentTurn:'human', turnStartedAt:now-90000,
    board:[], deck:tiles(20,60), players:{human:{username:'Human',cards:tiles(14)},bot:{isBot:true,cards:tiles(14,30)}},
    ...overrides};
}

test('clock waits for humans, honors shortened turns and time bank, and leaves tournaments alone', () => {
  const t = openTable();
  assert.equal(TableClock.deadline(t,now),t.turnStartedAt+66000);
  t.players.human.missed = 2;
  assert.equal(TableClock.deadline(t,now),t.turnStartedAt+16000);
  t.currentTurn = 'bot';
  assert.equal(TableClock.deadline(t,now),require('../functions/botPace').due(t,'pass'));
  assert.equal(TableClock.deadline({...t,tournamentId:'live-event'},now),null);
  const closed = {...t,type:'rami',currentTurn:'human',players:{...t.players,human:{tbBonus:20,tbBonusAt:t.turnStartedAt}}};
  assert.equal(TableClock.deadline(closed,now),closed.turnStartedAt+65000);
  assert.equal(TableClock.deadline({...closed,freshReq:{at:now-1000}},now),null);
});

test('open timeout restores an unfinished legacy draft, but commits a legal draft', () => {
  const hand = tiles(14);
  const base = openTable({turnSnapBoard:[],turnSnapRack:hand});
  const invalid = TableClock.planOpenTurn({...base,board:[{id:'draft',tiles:[hand[0]]}]}, hand.slice(1),options);
  assert.equal(invalid.kind,'pass');
  assert.deepEqual(invalid.board,[]);
  assert.equal(invalid.rack.length,15);
  const wrong = TableClock.planOpenTurn({...base,board:[]},hand.slice(1),options);
  assert.equal(wrong,null,'a missing stone is never invented');
  const set = deck().filter(t => t.val === 11 && t.id.startsWith('t_0')).slice(0,3);
  const legalHand = [...set,...tiles(11)];
  const legal = TableClock.planOpenTurn({...base,turnSnapRack:legalHand,board:[{id:'group',tiles:set}]},tiles(11),options);
  assert.equal(legal.kind,'move');
  assert.equal(legal.rack.length,11);
});

test('stock exhaustion requires a full cycle of passes before a draw', () => {
  const t = openTable({deck:[]});
  const p = TableClock.planOpenTurn(t,t.players.human.cards,options);
  assert.equal(p.kind,'pass');
  const single = tiles(1,26);
  const q = TableClock.planOpenTurn({...t,currentTurn:'bot',clockEmptyPasses:p.emptyPasses},single,options);
  assert.equal(q.kind,'draw');
});

test('overdue computer turns use the regular Rami search configuration', () => {
  const settings = [];
  const decisionBudgets = [];
  const brain = require('../functions/ramiBrain');
  const context = {module:{exports:{}},require:name => {
    if (name === './ramiBrain') return {
      ...brain,
      create: options => {
        settings.push(options);
        return {
          decideDraw: ctx => { decisionBudgets.push(ctx.budgetMs); return {take:'deck'}; },
          decideDiscard: (ctx, hand) => { decisionBudgets.push(ctx.budgetMs); return {drop:hand.at(-1)}; }
        };
      }
    };
    return require(name.startsWith('./') ? '../functions/'+name.slice(2) : name);
  }};
  vm.runInNewContext(fs.readFileSync(require.resolve('../functions/tableClock'),'utf8'),context);
  const layout = RAMI_ENGINE.deal(['bot','human'],()=>0.2);
  const table = {...layout,type:'rami',clubId:'main',currentTurn:'bot',players:{...layout.players,bot:{...layout.players.bot,isBot:true}}};
  const outcome = context.module.exports.planClosedTurn(table,table.players.bot.cards);
  assert.equal(Object.keys(settings[0]).length,0,'the scheduled clock uses the same full search defaults');
  assert.deepEqual(decisionBudgets,[650,650]);
  assert.equal(outcome.state.players.bot.cards.length,14);
  assert.equal(RAMI_ENGINE.tileCensus(outcome.state).total,106);
});

test('closed expiry still draws and discards under the regular rules', () => {
  const layout = RAMI_ENGINE.deal(['human','bot'],()=>0.2);
  const t = {...layout,type:'rami',clubId:'main',turnStartedAt:now-90000,currentTurn:'human',
    players:{...layout.players,bot:{...layout.players.bot,isBot:true}}};
  const {state,plays} = TableClock.planClosedTurn(t,t.players.human.cards);
  assert.equal(state.currentTurn,'bot');
  assert.equal(state.players.human.cards.length,14);
  assert.equal(state.deck.length,layout.deck.length-1);
  assert.equal(state.discard.at(-1).id,plays.dropped.id);
  assert.equal(RAMI_ENGINE.tileCensus(state).total,106);
});

test('an expired closed table advances after surrender without returning the retired rack to play', async () => {
  const dealt = RAMI_ENGINE.deal(['a','b','c','d'],()=>0.2);
  const {d:retired,...players} = dealt.players;
  const table = {...dealt,type:'rami',clubId:'main',maxPlayers:4,players,currentTurn:'a',turnStartedAt:now-90000};
  const retiredIds = new Set(retired.cards.map(t=>t.id));
  const docs = [];
  const db = {runTransaction: async fn=>fn({
    get:async()=>({exists:true,data:()=>structuredClone(table)}),
    update:(_,change)=>docs.push(change)
  })};
  const {advanceClockTable:advance} = createTableClock({db,histPush:(items,item,max)=>[...(items || []),item].slice(-max)});
  const ref = {id:'closed-after-surrender'};
  const lost = table.deck.splice(-2);
  assert.equal(await advance(ref,table),'invalid-inventory');
  table.deck.push(...lost);
  const first = table.deck[0];
  table.deck[0] = players.a.cards[0];
  assert.equal(await advance(ref,table),'invalid-inventory');
  table.deck[0] = first;
  assert.equal(await advance(ref,{...table,turnStartedAt:table.turnStartedAt-1}),undefined);
  assert.equal(docs.length,0);

  assert.equal(await advance(ref,table),'closed-turn');
  const [change] = docs;
  assert.equal(change.currentTurn,'b');
  assert.equal(change['players.a.cards'].length,14);
  assert.equal(change.deck.length,table.deck.length-1);
  assert.equal(change.discard.length,table.discard.length+1);
  assert.equal(change['players.a.missed'],1);
  assert.ok([...change.deck,...change.discard,...change['players.a.cards']].every(t=>!retiredIds.has(t.id)));
  assert.ok(!('bank' in change),'expiring a turn does not touch the balance');
});

test('worker settles a legal bot win once and refuses a stale turn or invalid inventory', async () => {
  const wRack = deck().filter(t => t.val === 11 && t.id.startsWith('t_0')).slice(0,3);
  const hRack = tiles(14).filter(tile => !wRack.some(w => w.id === tile.id));
  const held = new Set([...wRack,...hRack].map(tile => tile.id));
  const t = openTable({currentTurn:'bot', stakes:0.1, bank:{human:10,bot:10},
    players:{human:{username:'Human',cards:hRack},bot:{username:'Bot',isBot:true,cards:wRack}},
    deck:deck().filter(tile => !held.has(tile.id))});
  const values = new Map([
    ['tables/table',t], ['clubs/main',{rakePct:6}],
    ['memberships/human_main',{stats:{gamesPlayed:0}}], ['memberships/bot_bank_main',{balance:0}]
  ]);
  const doc = path => ({path,id:path.split('/').at(-1)});
  let pending = Promise.resolve();
  const db = {
    doc,collection:path=>({doc:()=>doc(path+'/'+Math.random())}),
    runTransaction(fn) {
      const run = pending.then(async () => {
        const writes = [];
        const tx = {get: async ref => ({exists:values.has(ref.path),data:()=>structuredClone(values.get(ref.path))}),
          set: (ref,updates) => writes.push([ref.path,updates]), update: (ref, updates) => writes.push([ref.path,updates])};
        const result = await fn(tx);
        for(const [path,update] of writes) values.set(path,Object.assign(values.get(path)||{},update));
        return result;
      });
      pending = run.catch(()=>{});
      return run;
    },
  };
  // Exercise the real settlement body already used by the live callable.
  const start=source.indexOf('    const clubId = t.clubId;',source.indexOf('exports.rummySettle = '));
  const deployed = source.includes('async function settleRummyTx(');
  const end = source.indexOf(deployed ? '\n  }\n}\n' : '\n  });', start);
  assert.ok(end > start, 'found complete settlement body');
  const core=source.slice(start,end).replace('tx.update(tRef, {players, bank, phase:', 'tx.update(tRef, {players, bank, board:t.board, phase:');
  const settleRummyTx=vm.runInNewContext('(async (tx,tRef,t,winnerUid)=>{'+core+'})',{
    db,Date,entryRake:require('../functions/entryRake'),
    conserveSplit:vm.runInNewContext('('+source.slice(source.indexOf('function conserveSplit('),source.indexOf('\n}',source.indexOf('function conserveSplit('))+2)+')',{round2:n=>Math.round(n*100)/100}),
    round2:n=>Math.round(n*100)/100,rackPenalty:hand=>hand.reduce((sum,t)=>sum+t.val,0),DEFAULT_RAKE_PCT:6,
  });
  const {advanceClockTable:advance}=createTableClock({
    db,validateGroup,groupPointsSrv:options.groupPoints,RUMMY_FIRST_MELD_MIN:30,
    settleRummyTx,
  });
  const ref=doc('tables/table');
  assert.equal(await advance(ref,{...t,turnStartedAt:t.turnStartedAt-1}),undefined);
  const removed=t.deck.pop();
  assert.equal(await advance(ref,t),'invalid-inventory');
  t.deck.push(removed);
  const outcomes = await Promise.all([advance(ref,t),advance(ref,t)]);
  assert.equal(outcomes.filter(value=>value==='open-won').length,1);
  assert.equal(values.get(ref.path).phase,'showdown');
  assert.equal(values.get(ref.path).winner,'bot');
  assert.equal(values.get(ref.path).board[0].tiles.length,3);
  assert.equal(values.get('memberships/human_main')['stats.gamesPlayed'],1);
  if (source.includes('entryRake.recordOpen(')) assert.equal([...values.keys()].filter(k=>k.startsWith('gameLog/')).length,1);
});
