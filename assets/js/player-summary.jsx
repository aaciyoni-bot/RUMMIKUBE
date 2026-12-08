(function(){
  const format = new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
  const date = at=>new Intl.DateTimeFormat('he-IL',{timeZone:'Asia/Jerusalem'}).format(at);
  const columns = ['שחקן','מספר ניצחונות','מספר הפסדים','סכום הזכיות','סכום ההפסדים','תוצאה נטו בצ׳יפים','רייק מחושב'];
  const heading = [['שחקן'],['מספר','ניצחונות'],['מספר','הפסדים'],['סכום','הזכיות'],['סכום','ההפסדים'],['תוצאה נטו','בצ׳יפים'],['רייק','מחושב']];
  const amount = n=>n===null?'—':format.format(n/100).replace('-','−');
  function Summary({standalone=false}){
    const {useState,useEffect}=React;
    const [data,D]=useState(null),[error,E]=useState(''),[agent,A]=useState('*');
    const [range,R]=useState(null),[from,F]=useState(''),[to,T]=useState(''),[retry,B]=useState(0);
    const [busy,setBusy]=useState(false),[closeError,setCloseError]=useState('');
    useEffect(()=>{
      let active=true, running=false, dirty=false, unsub;
      D(null);E('');
      const fb=window.fb, read=fb.httpsCallable(fb.functions,'rkCashierTransfer');
      async function refresh(){
        if (!active || document.hidden) return;
        if (running) {dirty=true;return;}
        running=true;
        try {
          const result=await read({op:'playerSummary',...range});
          if (!active) return;
          D(result.data);E('');
          if (!unsub && fb.onSnapshot) {
            const query=fb.query(fb.collection(fb.db,'gameLog'),fb.orderBy('at','desc'),fb.limit(1));
            let initialized=false;
            unsub=fb.onSnapshot(query,()=>{if (initialized) refresh(); initialized=true;},()=>{});
          }
        } catch(e){if(active){D(null);E(e.code==='functions/permission-denied'?'הסיכום זמין לבעלי המועדון':'טעינת הסיכום נכשלה');}}
        finally {running=false;if (dirty && active) {dirty=false;refresh();}}
      }
      refresh();
      const timer=setInterval(refresh,60000);
      window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
      return ()=>{active=false;unsub?.();clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
    },[range,retry]);
    async function closeCycle(){
      if (busy || range || !data || !window.confirm('לסגור את מחזור '+data.number+' לכל המועדון? הסיכום והרייק יישמרו. כל יתרות השחקנים יוחזרו לקופה. במחזור החדש כל השחקנים יתחילו עם 0 צ׳יפים ובקופת בעל הקלאב יהיו בדיוק 10,000,000 צ׳יפים.')) return;
      setBusy(true);setCloseError('');
      try {
        await window.fb.httpsCallable(window.fb.functions,'rkCashierTransfer')({op:'closePlayerCycleWithReset',number:data.number});
        B(n=>n+1);
      } catch(e){setCloseError(e.message||'סגירת המחזור נכשלה');}
      finally{setBusy(false);}
    }
    const rows=(data?.rows||[]).filter(r=>agent==='*'||r.agent===agent);
    const net=rows.reduce((s,r)=>s+r.net,0),fee=rows.some(r=>r.rake===null)?null:rows.reduce((s,r)=>s+r.rake,0);
    return <section className="rk-summary" dir="rtl">
      <div className="rk-summary-tools">
        {standalone&&<a href="/">חזרה ללובי</a>}
        <label>מחזור <select value={range?.cycle|| (range?'dates':'current')} onChange={e=>{R(e.target.value==='current'?null:{cycle:Number(e.target.value)});F('');T('');}}>
          <option value="current">המחזור הפתוח</option>{range&&!range.cycle&&<option value="dates">טווח תאריכים</option>}
          {(data?.periods||[]).map(p=><option key={p.number} value={p.number}>מחזור {p.number} · {date(p.start)}–{date(p.end-1)}</option>)}</select></label>
        {!range&&data?.number&&<button type="button" disabled={busy} onClick={closeCycle}>סגירת מחזור {data.number}</button>}
        <label>סוכן <select value={agent} onChange={e=>A(e.target.value)}><option value="*">כל השחקנים</option><option value="">ללא סוכן</option>{data?.agents.map(a=><option key={a.uid} value={a.uid}>{a.name}</option>)}</select></label>
        <form onSubmit={e=>{e.preventDefault();R({from,to});}}>
          <label>מתאריך <input type="date" required value={from} max={to||undefined} onChange={e=>F(e.target.value)}/></label>
          <label>עד תאריך <input type="date" required min={from||undefined} value={to} onChange={e=>T(e.target.value)}/></label>
          <button>הצג</button>{range&&<button type="button" onClick={()=>{R(null);F('');T('');}}>מחזור נוכחי</button>}
        </form>
      </div>
      {error?<p role="alert">{error} <button onClick={()=>B(n=>n+1)}>נסה שוב</button></p>:!data?<p role="status">טוען סיכום…</p>:
      <><div className="rk-summary-sheet"><div className="rk-summary-title"><h2>התחשבנות שחקנים</h2>
          <span dir="ltr">{date(data.start)}–{date(data.end-1)}</span></div>
        <div className="rk-summary-scroll" tabIndex="0" aria-label="טבלת התחשבנות שחקנים"><table>
          <colgroup>{[18,12,12,14,14,16,14].map((v,i)=><col key={i} style={{width:v+'%'}}/>)}</colgroup>
          <thead><tr>{heading.map((parts,i)=><th scope="col" key={i} aria-label={columns[i]}>{parts.map(p=><span key={p}>{p}</span>)}</th>)}</tr></thead>
          <tbody>{rows.map(r=><tr key={r.uid}><th scope="row">{r.name}</th>{[r.wins,r.losses,amount(r.won),amount(r.lost),amount(r.net),amount(r.rake)].map((v,i)=><td key={i}><bdi dir="ltr">{v}</bdi></td>)}</tr>)}</tbody>
          <tfoot><tr><th scope="row">סה״כ</th><td colSpan={4}></td><td><bdi dir="ltr">{amount(net)}</bdi></td><td><bdi dir="ltr">{amount(fee)}</bdi></td></tr></tfoot>
        </table></div></div>

        {closeError&&<p role="alert">{closeError}</p>}
        {!rows.length&&<p role="status">אין תוצאות בטווח ובשיוך שנבחרו.</p>}
        {fee===null&&<p>— מציין שחסרה אסמכתה לרייק אישי בתקופה שנבחרה.</p>}</>}
    </section>;
  }
  window.RkPlayerSummary=Summary;
})();
