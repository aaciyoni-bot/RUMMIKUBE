const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createRedealHistory} = require('../cashier/redealHistory');
test('accepted redeals join only the requested hand and fees remain owner-only', async () => {
  const record = {clubId:'main',tableId:'table',results:{p:805},freshRequestIds:['request'],base:50,units:2,total:35,perSeat:{p:5}};
  const vote = {tableId:'table',status:'accepted',by:'p',endedAt:10,before:1,after:2,voters:{p:{name:'Player'}},votes:{b:{source:'automatic'}}};
  const db = {doc:path=>path, collection:()=>({where:()=>({get:async()=>({docs:[{data:()=>record}]})})}),
    getAll:async (...paths)=>paths.map(path=>({data:()=>path.startsWith('admin/')?vote:undefined}))};
  const handler = createRedealHistory(db,Error,email=>email==='owner');
  const query = (uid, token={},tableId='table')=>handler({auth:{uid,token},data:{targetUid:'p',tableId,at:123}});
  const result = await query('o',{email:'owner',email_verified:true});
  assert.equal(result.count,1);
  assert.equal(result.playerRake,5);
  assert.equal(result.tableRake,35);
  assert.deepEqual(result.deals,[{at:10,proposer:'Player',before:1,after:2,automatic:1}]);
  const own = await query('p');
  assert.equal(own.playerRake,undefined);
  assert.equal(own.deals[0].automatic,undefined);
  await assert.rejects(query('stranger'),/permission-denied/);
  assert.deepEqual(await query('p',{},'another'),{recorded:false});
  record.freshRequestIds = [];
  assert.equal((await query('p')).count,0);
  delete record.freshRequestIds;
  assert.deepEqual(await query('p'),{recorded:false});
});
