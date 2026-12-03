const {test} = require("node:test");
const assert = require("node:assert/strict");
const {createRamiRematch, VOTE_MS} = require("../functions/tableClockRematch");

const round = Date.UTC(2026, 11, 4);
const tablePath = "tables/example";
const privatePath = tablePath + "/server/rematch";

function setup(seats, {table = {}, wallet = {}} = {}) {
  let timestamp = round;
  let deals = 0;
  const playerEntries = Object.entries(seats);
  const values = new Map([
    [tablePath, {
      type:"rami", phase:"showdown", clubId:"main", minBuyIn:10, lastResults:{endedAt:round},
      players:Object.fromEntries(playerEntries.map(([uid, seat]) => [uid, {isBot:!!seat.bot}])),
      bank:Object.fromEntries(playerEntries.map(([uid, seat]) => [uid, seat.stack])),
      ...table,
    }],
    ...playerEntries.map(([uid, seat]) => ["users/"+uid, {isBot:!!seat.bot}]),
    ...playerEntries.filter(([,seat]) => !seat.bot).map(([uid]) => ["memberships/"+uid+"_main", {balance:wallet[uid] ?? 100}]),
  ]);
  let pending = Promise.resolve();
  const db = {
    doc: path => ({path, id:path.split("/").at(-1)}),
    runTransaction(work) {
      const next = pending.then(async () => {
        const writes = [];
        const result = await work({
          get:async ref => {
            assert.equal(writes.length,0,"all reads precede writes");
            return {exists:values.has(ref.path),data:()=>structuredClone(values.get(ref.path))};
          },
          set:(ref, data) => writes.push(() => values.set(ref.path,data)),
          update:(ref, data) => writes.push(() => values.set(ref.path,{...values.get(ref.path),...data})),
        });
        writes.forEach(write => write());
        return result;
      });
      pending = next.catch(() => {});
      return next;
    },
  };
  class HttpsError extends Error {
    constructor(code,message) {super(message);this.code=code;}
  }
  const api = createRamiRematch({
    db, HttpsError, now:()=>timestamp, random:()=>0.5,
    round2:n=>Math.round(n*100)/100,
    ramiDeal:players=>{deals++;return {players,phase:"playing",lastResults:null};},
    dealSplit:(_tx,_id,fields)=>fields,
  });
  return {
    values, at:ms=>{timestamp=round+ms;}, deals:()=>deals,
    table:()=>values.get(tablePath), balance:uid=>values.get("memberships/"+uid+"_main").balance,
    vote:(uid,decision,endedAt=round)=>api.vote({auth:uid?{uid}:null,data:{tableId:"example",decision,round:endedAt}}),
    sweep:()=>api.advance(db.doc(tablePath),{lastResults:{endedAt:round}}),
  };
}

test("one human starts a new game after each bot approves at a distinct time", async () => {
  const s=setup({a:{stack:0},b:{bot:true,stack:5},c:{bot:true,stack:40},d:{bot:true,stack:25}});
  await assert.rejects(s.vote("b","yes"),{code:"permission-denied"});
  await assert.rejects(s.vote("viewer","yes"),{code:"permission-denied"});
  s.at(2000);
  assert.equal((await s.vote("a","yes")).voted,true);
  const {botTimes}=s.values.get(privatePath);
  assert.equal(botTimes.length,3);
  assert.ok(botTimes[0]>round+2000 && botTimes[0]<botTimes[1] && botTimes[1]<botTimes[2] && botTimes[2]<round+VOTE_MS);
  assert.equal(s.table().ramiRematch.approved,1);
  assert.equal(s.balance("a"),100);
  assert.equal((await s.vote("a","sync")).voted,true);
  s.at(Math.ceil(botTimes[0]-round));
  await s.sweep();
  assert.equal(s.table().ramiRematch.approved,2);
  assert.equal(s.table().phase,"showdown");
  s.at(Math.ceil(botTimes[2]-round));
  await Promise.all([s.sweep(),s.vote("a","yes")]);
  assert.equal(s.table().phase,"playing");
  assert.equal(s.deals(),1);
  assert.equal(s.balance("a"),90);
  assert.equal(s.table().bank.a,10);
});

test("one no ends immediately, timeout does not supply missing human votes, and refunds happen once", async () => {
  const seats={a:{stack:12.25},b:{stack:6.75},c:{bot:true,stack:20}};
  for (const mode of ["no","timeout"]) {
    const s=setup(seats);
    await s.vote("a","yes");
    if (mode==="no") await s.vote("b","no");
    else {s.at(VOTE_MS); await s.sweep();}
    assert.equal(s.table().phase,"closed");
    assert.deepEqual(s.table().bank,{});
    assert.equal(s.balance("a"),112.25);
    assert.equal(s.balance("b"),106.75);
    assert.equal((await s.vote("b","yes")).state,"inactive");
    await s.sweep();
    assert.equal(s.balance("a"),112.25);
    assert.equal(s.deals(),0);
  }
});

test("only the current round can be voted on, and all humans must approve before the deadline", async () => {
  const s=setup({a:{stack:10},b:{stack:10}});
  assert.equal((await s.vote("a","yes",round-1)).state,"inactive");
  await s.vote("a","yes");
  assert.equal(s.table().phase,"showdown");
  s.at(VOTE_MS-1);
  assert.equal((await s.vote("b","yes")).state,"started");
  assert.equal(s.deals(),1);
});

test("a late yes and a player unable to continue leave the funds in the correct wallets", async () => {
  const late=setup({a:{stack:10},b:{stack:10}});
  await late.vote("a","yes");
  late.at(VOTE_MS);
  assert.equal((await late.vote("b","yes")).state,"closed");
  const unfunded=setup({a:{stack:0},b:{stack:15}}, {wallet:{a:0}});
  await unfunded.vote("a","yes");
  assert.equal((await unfunded.vote("b","yes")).state,"closed");
  assert.equal(unfunded.balance("a"),0);
  assert.equal(unfunded.balance("b"),115);
});

test("a pure bot game and tournaments are not moved by the rematch",async()=>{
  const bots=setup({a:{bot:true,stack:10},b:{bot:true,stack:20}});
  assert.equal(await bots.sweep(),undefined);
  const tournament=setup({a:{stack:10},b:{stack:20}}, {table:{tournamentId:"event"}});
  assert.equal((await tournament.vote("a","yes")).state,"inactive");
});
