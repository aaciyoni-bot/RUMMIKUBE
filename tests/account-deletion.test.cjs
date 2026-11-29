const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(require.resolve('../functions/index.js'),'utf8');
const handlers=src.slice(src.indexOf('exports.requestAccountDeletion ='),src.indexOf('exports.getClubStandings ='));
function fixture(){
  const requests=new Map();
  const db={
    collection(name){
      assert.equal(name,'accountDeletionRequests');
      return {doc:uid=>uid,where:(field,op,value)=>({limit:n=>({get:async()=>({docs:[...requests.entries()].filter(([,row])=>row[field]===value).slice(0,n).map(([id,row])=>({id,get:k=>row[k]}))})})})};
    },
    runTransaction:async run=>run({get:async uid=>({exists:requests.has(uid),get:k=>requests.get(uid)[k]}),create:(uid,row)=>{assert.ok(!requests.has(uid));requests.set(uid,row);}})
  };
  const ctx={exports:{},db,onCall:fn=>fn,HttpsError:class extends Error{constructor(code,msg){super(msg);this.code=code;}},verifiedEmail:a=>a.token?.email_verified?a.token.email:'',isGodEmail:e=>e==='support@example.test'};
  vm.runInNewContext(handlers,ctx);return {api:ctx.exports,requests};
}
test('deletion requests are confirmed, identity-bound and idempotent',async()=>{
  const {api,requests}=fixture(),auth={uid:'player'};
  await assert.rejects(api.requestAccountDeletion({data:{confirmed:true}}),{code:'unauthenticated'});
  for(const data of [{},{confirmed:false},{confirmed:true,uid:'another'}])
    await assert.rejects(api.requestAccountDeletion({auth,data}),{code:'invalid-argument'});
  const input={auth,data:{confirmed:true}};
  const receipt=await api.requestAccountDeletion(input);
  assert.ok(receipt.receivedAt>0);
  assert.equal((await api.requestAccountDeletion(input)).receivedAt,receipt.receivedAt);
  assert.deepEqual([...requests.keys()],['player']);
});
test('pending requests are visible only to verified platform support',async()=>{
  const {api}=fixture(),token={email:'support@example.test',email_verified:false};
  await api.requestAccountDeletion({auth:{uid:'player'},data:{confirmed:true}});
  for(const auth of [null,{uid:'player',token:{}},{uid:'admin',token}])
    await assert.rejects(api.listAccountDeletionRequests({auth}),{code:'permission-denied'});
  const items=await api.listAccountDeletionRequests({auth:{uid:'admin',token:{...token,email_verified:true}}});
  assert.equal(items.length,1);assert.equal(items[0].uid,'player');
});
