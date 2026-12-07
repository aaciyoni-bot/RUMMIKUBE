(function(){
  const money=n=>Number(n||0).toLocaleString('he-IL',{minimumFractionDigits:2,maximumFractionDigits:2});
  const signed=n=>(n>0?'+':'')+money(n);
  const date=t=>new Date(t).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'});
  async function office(data) {
    const service = ['transfer', 'history'].includes(data.op) ? 'rkCashierTransfer' : 'rkClubOffice';
    return (await window.fb.httpsCallable(window.fb.functions, service)(data)).data;
  }
  function Report({standalone=false}){
    const {useState,useEffect}=React;
    const [period,setPeriod]=useState(''),[data,setData]=useState(null),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
    const [from,F]=useState(''),[to,T]=useState(''),[range,Range]=useState(null);
    const [q,setQ]=useState(''),[page,setPage]=useState('players'),[agent,setAgent]=useState(''),[busy,setBusy]=useState(false);
    useEffect(()=>{let live=true;setData(null);setError('');office({op:'report',cycle:period,...(range||{})}).then(r=>{if(live)setData(r);}).catch(e=>{if(live)setError(e.message);});return()=>{live=false;};},[period,range,refresh]);
    const rows=data?.rows||[], agents=rows.filter(r=>r.role==='agent');
    const canSeeRake=data?.level!=='player';
    const fields=[['name','שחקן'],['result','תוצאת המחזור'],...(canSeeRake?[['rake','רייק']]:[]),['id','מזהה'],['cash','שולחנות'],['tournament','טורנירים'],['adjust','התאמות'],['deposits','טעינות'],['withdrawals','משיכות'],['onTables','בשולחנות'],['balance','בארנק']];
    const filtered=rows.filter(r=>(!agent||r.agent===agent||r.uid===agent)&&[r.name,r.id].some(s=>String(s).toLowerCase().includes(q.trim().toLowerCase())));
    const sum=(list,k)=>list.reduce((n,r)=>n+Math.round((r[k]||0)*100),0)/100;
    const agentRows=agents.map(a=>{const kids=rows.filter(r=>r.agent===a.uid);return {name:a.name,id:a.id,uid:a.uid,count:kids.length,result:sum(kids,'result'),commission:a.commission||0,total:sum(kids,'result')+(a.commission||0)};});
    const groupFields=[['name','סוכן'],['id','מזהה'],['count','שחקנים'],['result','תוצאת שחקנים'],['commission','עמלת סוכן'],['total','התחשבנות מול המועדון']];
    const col=page==='agents'?groupFields:fields, list=page==='agents'?agentRows.filter(a=>(!agent||a.uid===agent)&&[a.name,a.id].some(s=>String(s).includes(q.trim()))):filtered;
    const title=range?'דוח לפי תאריכים':period?'מחזור '+period:'המחזור הנוכחי';
    const showRakeTotal=canSeeRake&&page==='players';
    const kpis=[
      ['result','תוצאת משחק',signed(sum(filtered,'result'))],
      ...(showRakeTotal?[['rake','סה״כ רייק',money(sum(filtered,'rake'))]]:[]),
      ['balance','בארנק',money(sum(filtered,'balance'))],
      ['onTables','בשולחנות',money(sum(filtered,'onTables'))]
    ];
    function download(){
      const sheet={name:page==='agents'?'סוכנים':'שחקנים',notes:['RUMMIKUBE · התחשבנות מועדון',title,date(data.start)+' – '+date(data.end||Date.now()),'כל הסכומים בצ׳יפים של משחק'],columns:col.map(([k,label])=>({label,width:k==='name'?28:20,money:!['name','id','count'].includes(k)})),rows:list.map(r=>col.map(([k])=>r[k])),totals:col.map(([k])=>k==='name'?'סה״כ':k==='id'?'':sum(list,k))};
      const {blob}=window.rkWorkbook({sheets:[sheet],filename:'report.xlsx'});const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download='RUMMIKUBE-'+sheet.name+'-'+(period||data.number)+'.xlsx';a.click();setTimeout(()=>URL.revokeObjectURL(u),10000);
    }
    async function closeCycle(){
      if(!data||busy||!window.confirm('לסגור את מחזור '+data.number+' ולשמור דוח סופי? המחזור הבא יתחיל מיד.'))return;
      setBusy(true);try{await office({op:'close',number:data.number,start:data.start});setRefresh(n=>n+1);}catch(e){setError(e.message);}finally{setBusy(false);}
    }
    return <section dir="rtl" className="rk-office-report">
      <header><div>{standalone&&<a href="/?v=lobby">חזרה ללובי ←</a>}<h1>התחשבנות המועדון</h1></div><button onClick={()=>setRefresh(n=>n+1)}>רענון</button></header>
      {error&&<p role="alert">{error}</p>}
      {!data&&!error&&<p role="status">טוען דוח…</p>}
      {data&&<><div className="office-filters"><label>מחזור <select value={period} onChange={e=>{setPeriod(e.target.value);Range(null);}}><option value="">המחזור הנוכחי</option>{data.periods.map(p=><option key={p.id} value={p.id}>מחזור {p.number} · {date(p.start)} עד {date(p.end)}</option>)}</select></label><span>{date(data.start)} – {data.end?date(data.end):'היום'}</span></div>
      {!period&&data.level!=='player'&&<form className="office-filters" onSubmit={e=>{e.preventDefault();if(from>to){setError('תאריך ההתחלה מאוחר מתאריך הסיום');return;}Range({from,to});}}><label>מתאריך <input type="date" required value={from} onChange={e=>F(e.target.value)}/></label><label>עד תאריך <input type="date" required min={from} value={to} onChange={e=>T(e.target.value)}/></label><button>הצג טווח</button>{range&&<button type="button" onClick={()=>{F('');T('');Range(null);}}>חזרה למחזור</button>}</form>}
      <div className="office-kpis" data-show-rake={showRakeTotal||undefined}>{kpis.map(([k,label,value])=>
        <div key={k} data-field={k}><small>{label}</small><strong dir="ltr">{value}</strong></div>)}</div>
      <nav className="office-tabs"><button aria-pressed={page==='players'} onClick={()=>setPage('players')}>תוצאות שחקנים</button>{data.level!=='player'&&<button aria-pressed={page==='agents'} onClick={()=>setPage('agents')}>התחשבנות סוכנים</button>}</nav>
      <div className="office-filters"><input aria-label="חיפוש בדוח" placeholder="חיפוש לפי שם או מזהה" value={q} onChange={e=>setQ(e.target.value)}/>{agents.length>0&&<select aria-label="סוכן" value={agent} onChange={e=>setAgent(e.target.value)}><option value="">כל הסוכנים</option>{agents.map(a=><option key={a.uid} value={a.uid}>{a.name}</option>)}</select>}<button onClick={download}>ייצוא לאקסל</button><button onClick={()=>window.print()}>הדפסה</button></div>
      <div className="office-grid"><table data-view={page}><thead><tr>{col.map(([k,l])=><th key={k} data-field={k} scope="col">{l}</th>)}</tr></thead><tbody>{list.map(r=><tr key={r.uid}>{col.map(([k])=><td key={k} data-field={k}>{k==='name'&&page==='agents'?<button onClick={()=>{setAgent(r.uid);setPage('players');setQ('');}}>{r.name}</button>:typeof r[k]==='number'?<bdi>{['result','total','adjust','cash','tournament'].includes(k)?signed(r[k]):k==='count'?r[k]:money(r[k])}</bdi>:r[k]||'—'}</td>)}</tr>)}</tbody></table>{!list.length&&<p>אין רשומות להצגה</p>}</div>
      <footer>{!period&&!range&&data.level==='manager'&&<button disabled={busy} onClick={closeCycle}>סגירת מחזור</button>}<a href="/backoffice.html?legacy=1">ארכיון דוחות שבועיים</a></footer></>}
    </section>;
  }
  window.RackOffice={Report,office};
})();
