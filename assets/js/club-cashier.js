/* Club counter: existing server ledger, explicit review, receipt-safe batch transfers. */
(function(root){
  'use strict';
  const money=n=>Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const round=n=>Math.round(n*100)/100;
  const bonus=m=>round(Math.max(0,Math.min(Number(m.balance)||0,Number(m.bonusOpen??m.bonusTotal)||0)));
  const available=m=>round(Math.max(0,(Number(m.balance)||0)-bonus(m)));
  const role=m=>['club_owner','manager'].includes(m.role)?'manager':m.role==='super_admin'?'sa':m.role==='agent'?'agent':'player';
  const human=m=>!m.isBot&&!String(m.uid).startsWith('bot_');
  const definitive=e=>/^(?:functions\/)?(?:invalid-argument|failed-precondition|permission-denied|unauthenticated|not-found|resource-exhausted)$/.test(e.code||'');
  function Cashier({members=[],treasury,accounting,loading,error,onRefresh,onBack,onSettlement,onManage,onWallet,onMember,avatarUrl,canTransfer=false,showRake=false,entryFees=null,feesFailed=false,clubId,viewerId='',initialTab='trade',call}){
    const {createElement:h,useState,useRef,useEffect}=root.React;
    const [tab,setTab]=useState(initialTab),[search,setSearch]=useState(''),[sort,setSort]=useState('balance'),[filter,setFilter]=useState('all'),[applicants,setApplicants]=useState(false);
    const [selected,setSelected]=useState([]),[expanded,setExpanded]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[notice,setNotice]=useState(null);
    const [history,setHistory]=useState(null),[historyError,setHistoryError]=useState(''),[historyVersion,setHistoryVersion]=useState(0),[batch,setBatch]=useState(null);
    const lock=useRef(false),queue=useRef(null),dialog=useRef(null);
    const storageKey='rk-counter:'+viewerId+':'+clubId;
    const icon=(name,cls='')=>h('i',{className:'fa-solid fa-'+name+' '+cls,'aria-hidden':true});
    const chip=(blue=false)=>icon('life-ring',blue?'cashier-chip blue':'cashier-chip');
    const label=m=>m.username||m.playerId||'שחקן';
    const people=members.filter(human).filter(m=>m.uid!==treasury?.uid&&['approved','banned'].includes(m.status));
    const memberList=members.filter(human).filter(m=>applicants?m.status==='pending':['approved','banned'].includes(m.status));
    const rows=(tab==='members'?memberList:people).filter(m=>filter==='all'||role(m)===filter)
      .filter(m=>[m.username,m.playerId,m.uid,m.alias,m.phone,members.find(a=>a.uid===m.agentUid)?.username].some(v=>String(v||'').toLowerCase().includes(search.trim().toLowerCase())))
      .sort((a,b)=>sort==='name'?label(a).localeCompare(label(b)):sort==='result'?(accounting?.players?.[b.uid]?.result??-Infinity)-(accounting?.players?.[a.uid]?.result??-Infinity):Number(b.balance||0)-Number(a.balance||0));
    const picked=people.filter(m=>selected.includes(m.uid));
    const changeTab=next=>{if(!draft&&!queue.current){setTab(next);setSearch('');setFilter('all');setSelected([]);setExpanded(null);}};
    const persist=q=>{root.sessionStorage.setItem(storageKey,JSON.stringify(q));queue.current=q;setBatch({...q,items:[...q.items]});};
    useEffect(()=>{try{const saved=JSON.parse(root.sessionStorage.getItem(storageKey)||'null');if(saved?.items?.length&&saved.clubId===clubId&&saved.viewerId===viewerId){queue.current=saved;setBatch(saved);setDraft({direction:saved.direction,entries:[]});setNotice({ok:false,text:'נמצאה העברה שטרם הושלמה. בדוק את מצבה לפני המשך.'});}}catch(_){}},[storageKey]);
    useEffect(()=>{
      if(!draft)return;
      const before=root.document.activeElement,d=dialog.current;
      if(d?.showModal&&!d.open)d.showModal();
      d?.querySelector('input,button')?.focus();
      return()=>{if(d?.open&&d.close)d.close();if(before?.isConnected)before.focus();};
    },[!!draft]);
    useEffect(()=>{
      if(tab!=='history'||!canTransfer)return;let alive=true;setHistory(null);setHistoryError('');
      (async()=>{const records=[],seen=new Set();let cursor;
        for(;;){const page=await call('pkClubDirectory',{clubId,reportSection:'cashierHistory',pageSize:200,...(cursor?{cursor}:{})});
          if(!Array.isArray(page?.records)||typeof page.hasMore!=='boolean')throw Error('ההיסטוריה טרם זמינה.');
          records.push(...page.records);if(!page.hasMore)break;
          if(!page.nextCursor||seen.has(page.nextCursor))throw Error('טעינת ההיסטוריה נקטעה.');seen.add(page.nextCursor);cursor=page.nextCursor;
        }
        if(alive)setHistory(records.sort((a,b)=>b.at-a.at));
      })().catch(()=>{if(alive)setHistoryError('טעינת ההעברות נכשלה. נסה שוב.');});return()=>{alive=false;};
    },[tab,historyVersion,canTransfer,clubId]);
    const open=direction=>{if(lock.current||queue.current||!canTransfer||loading||!picked.length)return;setNotice(null);setDraft({direction,entries:picked.map(m=>({uid:m.uid,name:label(m)+(m.playerId?' · '+m.playerId:''),amount:''})),same:''});};
    const entries=draft?.entries||[],claim=draft?.direction==='claim';
    const amounts=entries.map(e=>{const m=people.find(p=>p.uid===e.uid),n=Number(e.amount);return{...e,member:m,value:n,valid:!!m&&e.amount.trim()!==''&&Number.isFinite(n)&&n>0&&n<=10000000&&Math.abs(round(n)-n)<1e-7&&(claim?n<=available(m):m.status==='approved')};});
    const total=round(amounts.reduce((s,e)=>s+(Number.isFinite(e.value)?e.value:0),0));
    const valid=amounts.length>0&&amounts.every(e=>e.valid)&&!!treasury&&(claim||total<=Number(treasury.balance));
    const unresolved=batch?.items.some(e=>e.status==='unknown'||e.status==='sending');
    const complete=batch&&batch.items.every(e=>e.status==='done');
    const close=()=>{if(busy||unresolved)return;root.sessionStorage.removeItem(storageKey);queue.current=null;setBatch(null);setDraft(null);setSelected([]);onRefresh?.();};
    const submit=async e=>{
      e.preventDefault();if(lock.current||!canTransfer||(!queue.current&&(!valid||loading)))return;
      lock.current=true;setBusy(true);setNotice(null);
      try{
        let q=queue.current;
        if(!q){q={clubId,viewerId,direction:draft.direction,items:amounts.map(e=>({uid:e.uid,name:e.name,amount:claim?-e.value:e.value,requestId:'cash-'+root.crypto.randomUUID(),status:'ready'}))};persist(q);}
        for(const item of q.items){
          if(item.status==='done')continue;
          // Persist the exact receipt before any network mutation. Retry never invents a new ID.
          item.status='sending';persist(q);
          try{await call('pkClubMember',{clubId,targetUid:item.uid,op:'cashier-transfer',amount:item.amount,requestId:item.requestId});item.status='done';persist(q);}
          catch(err){item.status=definitive(err)?'rejected':'unknown';persist(q);setNotice({ok:false,text:definitive(err)?(err.message||'ההעברה נדחתה. בדוק את מצב השורות.'):'האישור נקטע. נסה שוב כדי לבדוק את הקבלות ולהמשיך מהשורה האחרונה.'});break;}
        }
        if(q.items.every(i=>i.status==='done')){setNotice({ok:true,text:(q.direction==='claim'?'משיכת צ׳יפים':'טעינת צ׳יפים')+' הושלמה עבור '+q.items.length+' חברים'+'.'});setHistoryVersion(n=>n+1);onRefresh?.();}
      }catch(err){setNotice({ok:false,text:'שמירת מצב ההעברה נכשלה. השאר את המסך פתוח ונסה שוב.'});}
      finally{lock.current=false;setBusy(false);}
    };
    const value=(name,n,signed=false)=>h('div',{className:'cashier-number'},h('span',null,name),h('strong',{className:signed&&Number.isFinite(n)?(n<0?'negative':'positive'):''},Number.isFinite(n)?(signed&&n>0?'+':'')+money(n):'—'));
    const memberCard=m=>{const a=accounting?.players?.[m.uid],agent=members.find(p=>p.uid===m.agentUid),isOpen=expanded===m.uid;return h('article',{key:m.uid,className:'cashier-member'+(selected.includes(m.uid)?' is-selected':''),'data-player-id':m.uid},
      h('div',{className:'cashier-member-main'},tab==='trade'&&canTransfer&&h('label',{className:'cashier-select'},h('input',{type:'checkbox','aria-label':'בחר '+label(m),checked:selected.includes(m.uid),disabled:!!draft||loading,onChange:e=>setSelected(ids=>e.target.checked?[...ids,m.uid]:ids.filter(id=>id!==m.uid))}),icon('circle-check')),
        h('button',{type:'button',className:'cashier-person','aria-expanded':isOpen,onClick:()=>setExpanded(isOpen?null:m.uid)},h('img',{src:avatarUrl?avatarUrl(m):m.photo||'assets/avatars/av-bussinesman.webp',alt:'',loading:'lazy',decoding:'async',className:'cashier-avatar'}),h('span',null,h('strong',null,label(m)),h('small',null,'(מזהה '+(m.playerId||'—')+')'))),
        h('div',{className:'cashier-wallet',title:'צ׳יפים בארנק'},chip(),h('span',null,money(m.balance)))),
      h('div',{className:'cashier-member-meta'},agent&&h('span',{className:'cashier-agent'},h('b',null,'סוכן'),label(agent)),h('span',null,'כינוי',h('b',null,m.alias||'—')),m.status==='banned'&&h('small',null,'חסום')),
      showRake&&h('div',{className:'cashier-rake'},h('span',null,'רייק מדווח במחזור'),h('b',{dir:'ltr'},feesFailed?'טעינה נכשלה':!entryFees?'טוען…':entryFees.incomplete.includes(m.uid)?(Number.isFinite(entryFees.byUid[m.uid])?money(entryFees.byUid[m.uid])+' · חלקי':'חסר שיוך היסטורי'):money(entryFees.byUid[m.uid]??0))),
      isOpen&&h('div',{className:'cashier-expanded'},h('div',{className:'cashier-numbers'},value('יתרה זמינה',available(m)),value('בונוס בארנק',bonus(m)),value('בשולחנות',error?null:a?.onTables),value('תוצאת המחזור',error?null:a?.result,true)),Number(m.promoBalance)>0&&h('small',null,'ארנק בונוס קודם '+money(m.promoBalance)),onMember&&h('button',{type:'button',onClick:()=>onMember(m)},'תיק שחקן'),m.status==='pending'&&onManage&&h('button',{type:'button',onClick:onManage},'טיפול בבקשה')));};
    const tabs=[['trade','העברות'],['members','חברים'],...(canTransfer?[['history','היסטוריה'],['wallet','בקשות קופה'],['requests','בקשות הצטרפות']]:[]),...(onSettlement?[['results','התחשבנות']]:[])];
    return h('section',{className:'club-cashier'+(tab==='members'?' is-members':''),dir:'rtl','aria-label':'קופת המועדון'},
      h('header',{className:'cashier-heading'},h('button',{type:'button','aria-label':tab==='members'?'חזרה לקופה':'חזרה לניהול',onClick:()=>tab==='members'&&initialTab!=='members'?changeTab('trade'):onBack?.(),disabled:!!draft},icon('chevron-left')),h('h2',null,tab==='members'?'חברי המועדון':'קופת המועדון'),h('button',{type:'button','aria-label':'רענון הקופה',onClick:()=>{onRefresh?.();setHistoryVersion(n=>n+1);},disabled:busy||loading},icon('rotate-right'))),
      tab!=='members'&&h('nav',{className:'cashier-tabs','aria-label':'אזורי הקופה'},tabs.map(([id,title])=>h('button',{key:id,type:'button','aria-current':tab===id?'page':undefined,disabled:!!draft,onClick:()=>id==='wallet'?onWallet():id==='requests'?onManage():id==='results'?onSettlement():changeTab(id)},title))),
      h('div',{className:'cashier-content'},
        tab==='trade'&&h('div',{className:'cashier-treasury'},h('div',{className:'cashier-club-balance'},h('span',null,'יתרת הקופה'),h('strong',null,chip(true),canTransfer&&treasury?money(treasury.balance):'—')),h('div',{className:'cashier-totals'},h('div',null,h('span',null,'צ׳יפים אצל סוכנים'),h('strong',null,chip(true),money(people.filter(m=>role(m)==='agent').reduce((s,m)=>s+Number(m.balance||0),0)))),h('div',null,h('span',null,'צ׳יפים אצל שחקנים'),h('strong',null,chip(),money(people.filter(m=>role(m)!=='agent').reduce((s,m)=>s+Number(m.balance||0),0)))))),
        !canTransfer&&h('p',{className:'cashier-help'},'השחקנים המשויכים אליך. מנהל מועדון יכול להעביר צ׳יפים.'),
        tab==='members'&&h('nav',{className:'cashier-tabs sub','aria-label':'רשימות חברים'},h('button',{'aria-current':!applicants?'page':undefined,onClick:()=>setApplicants(false)},'חברי מועדון'),h('button',{'aria-current':applicants?'page':undefined,onClick:()=>onManage()},'בקשות הצטרפות')),
        error&&h('p',{role:'alert',className:'cashier-warning'},error),
        !draft&&notice&&h('p',{role:'status',className:notice.ok?'cashier-success':'cashier-warning'},notice.text),
        tab==='requests'&&canTransfer&&root.WalletRequests&&h(root.WalletRequests,{key:storageKey,clubId,uid:viewerId,call,queue:true,refreshBalance:onRefresh}),
        tab!=='requests'&&tab!=='history'&&h(root.React.Fragment,null,
          h('div',{className:'cashier-role-tabs','aria-label':'סינון לפי תפקיד'},[['all','הכול'],['manager','מנהלים'],['sa','מנהלי מערכת'],['agent','סוכן'],['player','שחקן']].map(([id,title])=>h('button',{key:id,type:'button','aria-pressed':filter===id,onClick:()=>{setFilter(id);setSelected([]);}},title))),
          h('div',{className:'cashier-tools'},h('label',{className:'cashier-search'},icon('magnifying-glass'),h('input',{'aria-label':'חיפוש שחקן',placeholder:tab==='members'?'חיפוש לפי שם, טלפון או מזהה':'חיפוש לפי שם, טלפון או מזהה',value:search,onChange:e=>{setSearch(e.target.value);setSelected([]);}})),h('label',{className:'cashier-sort'},icon('arrow-down-wide-short'),h('select',{'aria-label':'מיון שחקנים',value:sort,onChange:e=>setSort(e.target.value)},h('option',{value:'balance'},'יתרת צ׳יפים'),h('option',{value:'name'},'שם'),h('option',{value:'result'},'תוצאת המחזור')))),
          h('div',{className:'cashier-list-summary'},h('span',null,tab==='members'?'סה״כ חברים ':'חברים ',h('b',null,rows.length)),tab==='trade'&&canTransfer&&h('label',null,h('input',{type:'checkbox','aria-label':'בחר את כל המוצגים',checked:rows.length>0&&rows.every(m=>selected.includes(m.uid)),disabled:!!draft||loading,onChange:e=>setSelected(e.target.checked?rows.map(m=>m.uid):[])}),picked.length?picked.length+' נבחרו':'בחר הכול')),
          h('div',{className:'cashier-members'},rows.map(memberCard)),!rows.length&&h('p',{className:'cashier-empty'},loading?'טוען חברים…':'לא נמצאו חברים בחיפוש.')),
        tab==='history'&&h('section',{className:'cashier-history','aria-label':'היסטוריית העברות'},historyError?h('div',{role:'alert'},historyError,h('button',{onClick:()=>setHistoryVersion(n=>n+1)},'לטעון שוב')):history===null?h('p',{role:'status'},'טוען העברות…'):history.length?history.map(r=>h('article',{key:r.id},h('div',null,h('strong',null,label(members.find(m=>m.uid===r.targetUid)||{username:r.targetUid})),h('small',null,new Date(r.at).toLocaleString('en-GB',{timeZone:'Asia/Jerusalem'}))),h('div',null,h('b',{className:r.amount>0?'positive':'negative'},(r.amount>0?'+':'')+money(r.amount)),h('small',null,r.amount>0?'טעינת צ׳יפים':'משיכת צ׳יפים')))):h('p',{className:'cashier-empty'},'אין העברות רשומות.'))),
      tab==='trade'&&canTransfer&&h('footer',{className:'cashier-footer'},h('button',{type:'button',className:'cashier-claim',disabled:!picked.length||loading||!!draft||!treasury,onClick:()=>open('claim')},'משיכת צ׳יפים'),h('button',{type:'button',className:'cashier-send',disabled:!picked.length||loading||!!draft||!treasury,onClick:()=>open('send')},'טעינת צ׳יפים')),
      draft&&h('dialog',{ref:dialog,open:typeof root.HTMLDialogElement?.prototype.showModal!=='function'?true:undefined,className:'cashier-dialog','aria-label':claim?'משיכת צ׳יפים':'טעינת צ׳יפים',onCancel:e=>{e.preventDefault();close();}},h('form',{onSubmit:submit},
        h('h2',null,claim?'משיכת צ׳יפים':'טעינת צ׳יפים'),h('p',null,batch?'מצב ההעברה':entries.length+' חברים נבחרו'),
        h('p',{className:'cashier-help'},'ההעברה מתבצעת בין קופת המועדון לארנק השחקן בצ׳יפים רגילים.'),
        !batch&&entries.length>1&&h('label',{className:'cashier-same'},'סכום זהה לכולם',h('input',{type:'number',inputMode:'decimal',min:'.01',step:'.01','aria-label':'סכום זהה לכולם',value:draft.same,onChange:e=>setDraft(d=>({...d,same:e.target.value,entries:d.entries.map(v=>({...v,amount:e.target.value}))}))})),
        !batch&&claim&&h('button',{type:'button',className:'cashier-all-available',onClick:()=>setDraft(d=>({...d,entries:d.entries.map(e=>({...e,amount:String(available(people.find(m=>m.uid===e.uid)))}))}))},'משוך את היתרה הזמינה'),
        h('div',{className:'cashier-review'},batch?batch.items.map(e=>h('div',{key:e.uid,className:'cashier-review-row'},h('span',null,e.name,h('small',null,({done:'הושלם',ready:'טרם נשלח',sending:'בבדיקה…',unknown:'ממתין לאישור',rejected:'נדחה'})[e.status])),h('strong',null,money(Math.abs(e.amount))))):amounts.map(e=>h('label',{key:e.uid,className:'cashier-review-row'},h('span',null,e.name,h('small',null,'זמין '+money(available(e.member||{})))),h('input',{type:'number',inputMode:'decimal',min:'.01',step:'.01','aria-label':'סכום עבור '+e.name,value:e.amount,onChange:ev=>setDraft(d=>({...d,entries:d.entries.map(v=>v.uid===e.uid?{...v,amount:ev.target.value}:v)})),'aria-invalid':e.amount!==''&&!e.valid})))),
        !batch&&h('div',{className:'cashier-transfer-total'},h('span',null,'סה״כ'),h('strong',null,money(total))),
        !batch&&valid&&h('p',{className:'cashier-preview'},'יתרת הקופה '+money(treasury.balance)+' → '+money(Number(treasury.balance)+(claim?total:-total))),
        !batch&&!valid&&amounts.some(e=>e.amount!=='')&&h('p',{role:'alert',className:'cashier-warning'},'הזן סכום חיובי עד שתי ספרות אחרי הנקודה ובגובה היתרה הזמינה.'),
        notice&&h('p',{role:notice.ok?'status':'alert',className:notice.ok?'cashier-success':'cashier-warning'},notice.text),
        h('div',{className:'cashier-dialog-actions'},!complete&&h('button',{type:'submit',className:claim?'cashier-claim':'cashier-send',disabled:busy||!canTransfer||(batch?batch.items.some(e=>e.status==='rejected'):!valid||loading)},busy?'מעבד…':batch?'בדיקה חוזרת של ההעברות':'אישור '+(claim?'משיכת צ׳יפים':'טעינת צ׳יפים')),h('button',{type:'button',disabled:busy||unresolved,onClick:close},complete?'סיום':batch?'סגירה ורענון':'ביטול')))));
  }
  root.ClubCashier={Cashier,available,bonus};
})(window);
