const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname,"../functions/index.js"),"utf8");
const handler = source.slice(source.indexOf("exports.rkOwnerRakeSummary = "),source.indexOf("exports.godClubStats = "));
test("owner summary is private, read-only, and excludes non-club ledger entries",async()=>{
  const reads=[];
  const rows=[
    {kind:"club",agentUid:"club",amount:6.67},
    {kind:"club",agentUid:"club",amount:10},
    {kind:"club",agentUid:"another",amount:100},
    {kind:"other",agentUid:"club",amount:900},
    {kind:"club",agentUid:"club",amount:-10},
    {kind:"club",agentUid:"club",amount:"bad"}
  ];
  const db = {
    collection(name){assert.equal(name,"agentLog");return{where(field,op,value){assert.deepEqual([field,op,value],["clubId","==","main"]);return{async get(){reads.push("ledger");return{forEach(fn){rows.forEach(row=>fn({data:()=>row}));}};}};}};},
    doc(name){return {async get(){reads.push(name);return {data:()=>name==="clubs/main"?{ownerUid:"owner"}:{botVsHumanNet:-12.34}};}};}
  };
  class HttpsError extends Error {constructor(code,message){super(message);this.code=code;}}
  const context={exports:{},db,HttpsError,onCall:fn=>fn,verifiedEmail:auth=>auth?.token?.email_verified?auth.token.email:"",GOD_EMAILS:["primary@example.test","other@example.test"],SITE_OWNER_EMAILS_SRV:["owner@example.test"],round2:n=>Math.round(n*100)/100};
  vm.runInNewContext(handler,context);
  const invoke=(email,verified=true)=>context.exports.rkOwnerRakeSummary({auth:{uid:"uid",token:{email,email_verified:verified}}});
  await assert.rejects(invoke("other@example.test"),{code:"permission-denied"});
  await assert.rejects(invoke("owner@example.test",false),{code:"permission-denied"});
  await assert.rejects(context.exports.rkOwnerRakeSummary({}),{code:"unauthenticated"});
  assert.deepEqual(reads,[]);
  for(const who of ["owner@example.test","primary@example.test"]){
    const result=await invoke(who);
    assert.equal(result.recordedRake,16.67);
    assert.equal(result.mixedComputerResult,-12.34);
  }
});
