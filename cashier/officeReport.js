'use strict';

function officeRows(members,summary,games,commissions,tables) {
  const byUid = new Map(summary.rows.map(r=>[r.uid,r]));
  const accounts = new Map();
  const cents = n => Math.round((n??0)*100);
  for (const member of members) {
    const uid=member.uid, game=byUid.get(uid);
    if (!uid || member.isBot || uid==='bot_bank' || uid.startsWith('bot_') || (member.mergedInto && !game)) continue;
    const role=member.role||'player';
    accounts.set(uid,{uid,id:member.playerId||uid,name:member.username||member.playerId||uid,role,
      agent:member.agentUid||(role==='agent'?uid:''),cash:game?.net??0,rake:game?game.rake:0,
      balance:cents(member.balance),deposits:0,withdrawals:0,onTables:0,tournament:0,adjust:0,commission:0});
  }
  for (const g of games) {
    const row=accounts.get(g.uid);
    if (!row) continue;
    const n=cents(g.profit);
    if (g.game==='cashier') {if(n>=0) row.deposits+=n; else row.withdrawals-=n;}
    else if (g.game==='tournament') row.tournament+=n;
    else if (g.game==='adjust') row.adjust+=n;
  }
  for (const c of commissions) {
    const a=accounts.get(c.agentUid);
    if (a && c.agentUid!=='club') a.commission+=cents(c.amount);
  }
  for (const t of tables) {
    if (!t.tournamentId) for (const [uid,n] of Object.entries(t.bank||{})) {
      const row=accounts.get(uid);
      if (row) row.onTables+=cents(n);
    }
  }
  return [...accounts.values()].map(r=>{
    r.result=r.cash+r.tournament+r.adjust;
    for(const k of ['result','cash','tournament','adjust','deposits','withdrawals','onTables','balance','commission','rake'])
      if(r[k]!==null) r[k]/=100;
    return r;
  });
}
function scopeReport(rows,owner,member,actor) {
  const level=owner||['club_owner','manager','super_admin'].includes(member?.role)?'manager':member?.role==='agent'?'agent':'player';
  const visible=rows.filter(r=>level==='manager'||r.uid===actor||(level==='agent'&&r.agent===actor));
  return {level,canSeeRake:owner,rows:owner?visible:visible.map(({rake,...r})=>r)};
}
module.exports={officeRows,scopeReport};
