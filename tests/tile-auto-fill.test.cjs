const {test} = require("node:test");
const assert = require("node:assert/strict");
const {canAutoFill,createTileAutoFill} = require("../functions/tableClockAutoBots");

function setup(type = "rami") {
  let clock = 1000;
  const tablePath = "tables/game";
  const values = new Map([
    ["clubs/main",{botsActive:true}],
    [tablePath,{type,phase:"waiting",maxPlayers:3,minBuyIn:10,clubId:"main",players:{a:{username:"A"}},bank:{a:10}}],
  ]);
  const lookup = ref => ({exists:values.has(ref.path),data:()=>values.get(ref.path)});
  const db = {
    doc:path=>({path,id:path.split("/").at(-1),update:async fields=>values.set(path,{...values.get(path),...fields})}),
    runTransaction:async work=>work({
      get:async ref=>lookup(ref),
      set:(ref, fields)=>values.set(ref.path,fields),
      update:(ref, fields)=>values.set(ref.path,{...values.get(ref.path),...fields}),
    }),
  };
  const dealt = players => ({players,phase:"playing"});
  class HttpsError extends Error {
    constructor(code,message){super(message);this.code=code;}
  }
  const fill = createTileAutoFill({
    db, now:()=>clock, random:()=>0, round2:n=>n, HttpsError,
    canSet:auth=>auth.token.email_verified && ["owner-a","owner-b"].includes(auth.token.email),
    ramiDeal:dealt, dealFields:dealt, dealSplit:(_tx,_id,fields)=>fields,
  });
  return {
    table:()=>values.get(tablePath),
    settings:()=>values.get("clubs/main"),
    at:ms=>{clock=ms;},
    set:(email,enabled,email_verified=true)=>fill.setEnabled({auth:{uid:email,token:{email,email_verified}},data:{enabled}}),
    fill:()=>fill.fill(db.doc(tablePath),async()=>[{id:"bot-one",username:"B"},{id:"bot-two",username:"C"}]),
  };
}

test("the switch checks the owner and OFF stops a queued automatic seating",async()=>{
  const s=setup();
  await assert.rejects(s.set("manager",false),{code:"permission-denied"});
  await assert.rejects(s.set("owner-a",false,false),{code:"permission-denied"});
  await assert.rejects(s.set("owner-a","false"),{code:"invalid-argument"});
  assert.equal(await s.fill(),false);
  await s.set("owner-a",false);
  assert.equal(s.settings().botsActive,false);
  s.at(22_000);
  assert.equal(await s.fill(),false);
  assert.equal(Object.keys(s.table().players).length,1);
  await s.set("owner-b",true);
  assert.equal(await s.fill(),"auto-fill-seated");
  assert.equal(Object.keys(s.table().players).length,2);
  assert.equal(s.table().bank.a,10);
  await s.set("owner-a",false);
  s.at(28_000);
  assert.equal(await s.fill(),false);
  assert.equal(Object.keys(s.table().players).length,2);
});

for (const type of ["rami","rummikub"]) test(`fills waiting ${type} seats one at a time and deals exactly when full`,async()=>{
  const s=setup(type);
  await s.fill();
  s.at(20_999);
  assert.equal(await s.fill(),false);
  s.at(21_000);
  assert.equal(await s.fill(),"auto-fill-seated");
  assert.equal(await s.fill(),false);
  s.at(26_000);
  assert.equal(await s.fill(),"auto-fill-started");
  assert.equal(s.table().phase,"playing");
  assert.equal(s.table().autoFilledAt,26_000);
  assert.equal(await s.fill(),false);
  assert.deepEqual(Object.keys(s.table().players).sort(),["a","bot-one","bot-two"]);
});

test("empty tables, full tables and tournaments do not get automatic players",()=>{
  const table=setup().table();
  assert.equal(canAutoFill({...table,players:{},bank:{}}),false);
  assert.equal(canAutoFill({...table,tournamentId:"tour"}),false);
  assert.equal(canAutoFill({...table,players:{a:{},b:{},c:{}}}),false);
});
