'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname,'../functions/index.js'),'utf8');
const start = source.indexOf('function requireBotManagement(');
const guard = source.slice(start,source.indexOf('\n}',start)+2);
const endpoints = ['ramiAddBot','rummyAddBot','ramiOpenBotTable'];
const ctx = {
  exports:{}, SITE_OWNER_EMAILS_SRV:[], verifiedEmail:auth=>auth?.token?.email_verified === true ? auth.token.email : "", onCall:f=>f, isGodEmail:email=>email==='approved@example.test',
  HttpsError:class extends Error { constructor(code,message){ super(message); this.code=code; } },
};
for (const name of endpoints) {
  const at=source.indexOf('exports.'+name+' = onCall(');
  const body=source.slice(at,source.indexOf('\n});',at)+4);
  vm.runInNewContext(guard+'\n'+body,ctx);
}
for (const name of endpoints) {
  test(name+' rejects unauthorized roles before reading table or club data',async()=>{
    for (const auth of [null,{uid:'user',token:{}},
      {uid:'manager',token:{role:'manager',email_verified:true,email:'manager@example.test'}},
      {uid:'owner',token:{role:'club_owner',email_verified:true,email:'owner@example.test'}},
      {uid:'unverified',token:{email_verified:false,email:'approved@example.test'}}]) {
      await assert.rejects(ctx.exports[name]({auth,data:{}}),err=>err.code===(auth?'permission-denied':'unauthenticated'));
    }
  });
}
test('verified approved account can enter a management operation',()=>{
  assert.doesNotThrow(()=>ctx.requireBotManagement({uid:'approved',token:{email_verified:true,email:'approved@example.test'}}));
});
