const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const babel = require('@babel/core');
const w = new JSDOM('<div id="root"></div>', {url:'http://localhost/', runScripts:'outside-only', pretendToBeVisual:true}).window;
global.window = w;
global.document = w.document;
Object.defineProperty(global, 'navigator', {value:w.navigator, configurable:true});
global.IS_REACT_ACT_ENVIRONMENT = true;
const React = w.React = require('react');
const {Simulate} = require('react-dom/test-utils');
const h = React.createElement;
w.ReactDOM = {...require('react-dom'), ...require('react-dom/client')};
w.matchMedia = () => ({matches:false, addEventListener(){}, removeEventListener(){}});
const subscriptions = new Set();
const empty = {docs:[], size:0, forEach(){}};
w.fb = {
    db:{}, auth:{currentUser:null}, doc:(_, ...p)=>p.join('/'), collection:(_,p)=>p,
    where:(key)=>key, query:(...parts)=>parts.join(':'), orderBy:()=>'', limit:()=>'', getDocs:async()=>empty,
    getDoc:async()=>({exists:()=>false}), httpsCallable:()=>async()=>({data:{}}),
    onSnapshot:(key, next)=>{subscriptions.add(key);next(empty);return ()=>subscriptions.delete(key);}
};
const dir = path.join(__dirname,'../..');
w.eval(fs.readFileSync(require('node:path').join(__dirname,'../../assets/js/table-orientation.js'),'utf8'));
for(const js of ['club-cashier','club-report'])w.eval(fs.readFileSync(path.join(dir,'assets/js/'+js+'.js'),'utf8'));
const html = fs.readFileSync(path.join(dir,'index.html'),'utf8');
const source = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/const root = ReactDOM.createRoot[\s\S]*$/, `window.screens={GuidedTable,lessonPosition,guidedOpen,guidedClosed,LobbyView, BackofficeView, PlayerFileModal, inReportDates, useTableOrientation, canOpenManagement, setAccess:value=>{currentTableAccess=value;}};`);
w.eval(babel.transformSync(source,{plugins:[require('@babel/plugin-transform-react-jsx')]}).code);
const root = w.ReactDOM.createRoot(w.document.getElementById('root'));
const btn = label => [...w.document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||b.textContent.trim())===label);
const body = () => w.document.body.textContent;
const tables = [{docId:'x',type:'rami',phase:'playing',players:{me:{},p1:{},p2:{},p3:{}},minBuyIn:50,maxPlayers:4},
    {docId:'empty-rami',type:'rami',phase:'waiting',players:{},minBuyIn:75,maxPlayers:4},
    {docId:'y',type:'rummikub',phase:'waiting',players:{},minBuyIn:25,maxPlayers:4},
    {docId:'full-rami',type:'rami',phase:'waiting',players:{a:{},b:{}},minBuyIn:91,maxPlayers:2},
    {docId:'full-open',type:'rummikub',phase:'waiting',players:{a:{},b:{}},minBuyIn:92,maxPlayers:2},
    {docId:'closed',type:'rummikub',phase:'closed',players:{a:{}},minBuyIn:93,maxPlayers:4}];
const noop = ()=>{};
let resume;
function Lobby({user,tableData=tables}) {
    const [tab,setTab]=React.useState('rami');
    return h(w.screens.LobbyView,{user, tab,setTab,tables:tableData,tournaments:[],clubSettings:{rakePct:6},onJoinRummy:t=>resume=t.docId,onJoinRami:t=>resume=t.docId,showToast:noop});
}
async function render(node){await React.act(async()=>root.render(node));}
async function click(el){assert.ok(el);await React.act(async()=>el.click());}
(async()=>{
    const me = {uid:'me',username:'Alex',playerId:'ABC123',balance:73.5,role:'player'};
    w.fb.auth.currentUser={uid:'me'};
    await render(h(Lobby,{user:me}));
    assert.match(body(),/שלום, Alex/);assert.match(body(),/73.50/);assert.match(body(),/ABC123/);
    await click([...w.document.querySelectorAll('button')].find(b=>b.textContent.includes('חזרה לשולחן שלי')));assert.equal(resume,'x');
    assert.match(w.document.querySelector('#salon-playing-rami').textContent,/שולחן פעיל אחד/);
    await click(btn('רמי'));assert.equal(w.document.querySelector('.rk-list-title h1').textContent,'שולחנות רמי');
    assert.equal(w.document.querySelectorAll('button.rk-table-link').length,2);
    assert.equal(btn('סגירת שולחן'),undefined);
    const initialCall=w.fb.httpsCallable,initialConfirm=w.confirm,closeCalls=[];
    w.fb.httpsCallable=(_,name)=>async args=>{closeCalls.push([name,args.tableId,args.type]);return {data:{closed:true}};};
    w.confirm=()=>true;
    w.screens.setAccess({uid:'me',owner:true});
    await render(h(Lobby,{user:{...me}}));
    await click(w.document.querySelector('.rk-active-tables .rk-close-table'));
    assert.deepEqual(closeCalls,[['rkOwnerCloseTileTable','x','rami']]);
    w.screens.setAccess({uid:'me'});w.fb.httpsCallable=initialCall;w.confirm=initialConfirm;
    await render(h(Lobby,{user:me}));
    const watchRow=w.document.querySelector('.rk-active-tables button.rk-table-link');
    assert.ok(watchRow);
    assert.match(w.document.querySelector('.rk-active-tables').textContent,/50.00/);
    assert.doesNotMatch(body(),/91.00|שולחנות אימון|פתיחת שולחנות נוספים|שולחן חדש/);
    resume=undefined;
    await click(watchRow);
    assert.ok(w.document.querySelector('.rk-table-spectator .closed-stage'));
    assert.equal(resume,undefined,'spectating must not invoke the seating action');
    await click(btn('חזרה לשולחנות'));
    await click(w.document.querySelector('.rk-active-tables button.rk-table-link'));
    await render(h(Lobby,{user:me,tableData:tables.map(t=>t.docId==='x'?{...t,phase:'showdown'}:t)}));
    assert.equal(w.document.querySelector('.rk-table-spectator'),null);
    assert.equal(w.document.querySelector('.rk-active-tables'),null);
    await render(h(Lobby,{user:me}));
    await click(btn('חזרה ללובי'));await click(btn('רמי הורדות'));assert.match(body(),/רמי הורדות/);assert.equal(w.document.querySelectorAll('.rk-table-link').length,1);assert.doesNotMatch(body(),/92.00|93.00/);
    for(const closed of [true,false]){
        const script=closed?w.screens.guidedClosed:w.screens.guidedOpen;
        const position=i=>w.screens.lessonPosition(closed,i);
        assert.equal(position(0).rack.length,14);
        for(let i=0;i<=script.length;i++){
            const {rack,groups}=position(i);
            const tiles=[...rack,...Object.values(groups).flat()];
            assert.equal(new Set(tiles).size,tiles.length,'every tile has exactly one location');
        }
        const end=position(script.length);
        if(closed){assert.equal(end.rack.join(''),'jkldefghiyzmon');assert.equal(end.groups.out.join(''),'c');}
        else {assert.equal(end.rack.length,0);assert.equal(end.groups.bridge.join(''),'priw');assert.equal(end.groups.anchor.join(''),'gsh');assert.equal(end.groups.free.join(''),'jkql');}
        await render(h(w.screens.GuidedTable,{key:String(closed),mode:closed?'closed':'open',onExit:noop}));
        const step=w.document.querySelector('.lesson-line span');
        await click(w.document.querySelector('.rk-lesson-stone'));assert.equal(step.textContent,'1 / '+script.length);
        if(!closed)await React.act(async()=>new Promise(resolve=>setTimeout(resolve,1500)));
        else await click(w.document.querySelector('.rk-school footer button:enabled'));
        assert.equal(step.textContent,'2 / '+script.length);
        if(closed){await click(w.document.querySelector('.lesson-stock'));assert.equal(step.textContent,'3 / '+script.length);}
        else {
            await click(w.document.querySelector('.rk-school footer button:enabled'));
            assert.equal(w.document.querySelectorAll('.lesson-preview i').length,3);
            await click(w.document.querySelector('.lesson-target-btn'));assert.equal(step.textContent,'3 / '+script.length);
            await click(w.document.querySelector('.can-pick'));
            await click(w.document.querySelector('.lesson-surface'));assert.equal(step.textContent,'4 / '+script.length);
        }
    }
    await render(null);
    await render(h(Lobby,{user:{...me,uid:'first-visit',stats:{gamesPlayed:0}}}));
    assert.ok(w.document.querySelector('.rk-school'),'first visit can have no joinedAt');
    await click(btn('דלג ללובי'));assert.deepEqual([...w.document.querySelectorAll('.salon-door')].map(b=>b.getAttribute('aria-label')),['רמי','רמי הורדות']);
    assert.equal(w.screens.canOpenManagement(me),false);
    for(const [role,god,expectsNew] of [['manager',false,true],['super_admin',false,true],['player',true,false]]){
        await render(null);
        w.screens.setAccess({uid:'me',god});
        const user={...me,role,managedGames:['rami']};
        assert.equal(w.screens.canOpenManagement(user),true);
        await render(h(Lobby,{user}));await click(btn('רמי'));
        assert.equal(body().includes('שולחן חדש'),expectsNew);
        const trainingControls=w.document.querySelector('.rk-list-head .rk-bot-tables');
        assert.equal(Boolean(trainingControls),god);
        if (god) {
            assert.equal(trainingControls.querySelector('h2').textContent,'פתיחת שולחנות נוספים');
            assert.equal(trainingControls.querySelectorAll('button').length,3);
            assert.ok(trainingControls.querySelector('button').textContent.includes('שולחן לצפייה'));
        }
        await render(h(w.screens.BackofficeView,{user,clubSettings:{rakePct:6,ownerUid:'another'},showToast:noop}));
        assert.equal(!!btn('מילוי שולחנות'),god);
        if(god){
            await click(btn('מילוי שולחנות'));
            assert.ok(btn('הוספת 20 למאגר'));
            assert.equal(w.document.querySelector('[role="switch"]'),null);
        }
        await click(btn('ניהול'));assert.equal(subscriptions.has('users:isBot'),god);
        assert.equal(body().includes('חסימת מספר'),god);
    }
    await render(null);
    w.screens.setAccess({uid:'me',owner:true,god:false});
    const fillChanges=[];
    const baseCallable=w.fb.httpsCallable;
    w.fb.httpsCallable=(functions,name)=>name==='rkSetTileAutoFill'
        ? async data=>{fillChanges.push(data.enabled);return {data};}
        : baseCallable(functions,name);
    const ownerOffice=enabled=>h(w.screens.BackofficeView,{user:{...me,role:'player'},clubSettings:{rakePct:6,botsActive:enabled},showToast:noop});
    await render(ownerOffice(true));
    await click(btn('מילוי שולחנות'));
    assert.ok(btn('הוספת 20 למאגר'));
    let toggle=w.document.querySelector('[role="switch"]');
    assert.equal(toggle.getAttribute('aria-checked'),'true');
    await click(toggle);
    await render(ownerOffice(false));
    toggle=w.document.querySelector('[role="switch"]');
    assert.equal(toggle.getAttribute('aria-checked'),'false');
    await click(toggle);
    assert.deepEqual(fillChanges,[false,true]);
    assert.doesNotMatch(w.document.querySelector('.rk-office-tools').textContent,/\bbot\b/i);
    w.fb.httpsCallable=baseCallable;
    await render(null);
    w.screens.setAccess({uid:'old-identity',god:true});
    await render(h(w.screens.BackofficeView,{user:{...me,role:'manager'},clubSettings:{rakePct:6},showToast:noop}));
    assert.equal(body().includes('מילוי שולחנות'),false);assert.equal(subscriptions.has('users:isBot'),false);
    // Both management sections must keep the game route and the selected club.
    await render(null);
    const player={uid:'p1',username:'Rina',clubId:'main',playerId:'P102',status:'approved',role:'player',agentUid:'me',balance:25,stats:{totalProfit:-800}};
    const manager={...me,role:'manager',balance:600};
    const calls=[],toasts=[];
    let currentResult=0;
    const originalSnapshot=w.fb.onSnapshot;
    w.fb.onSnapshot=(key,next,...rest)=>key==='memberships:clubId'
        ? (next({docs:[{id:'treasury_main',data:()=>({uid:'treasury',balance:600,status:'approved',username:'קופה'})},{id:'p1_main',data:()=>({...player,uid:undefined})}]}),noop)
        : originalSnapshot(key,next,...rest);
    const originalCallable=w.fb.httpsCallable;
    w.fb.httpsCallable=(functions,name)=>{
        if(name==='rkCashierTransfer') return async args=>{
            if(args.op==='report') return {data:{number:2,level:'manager',rows:[{uid:'p1',rake:60,result:currentResult}]}};
            assert.equal(args.op,'transfer');
            calls.push({...args});
            return {data:{ok:true}};
        };
        return originalCallable(functions,name);
    };
    const manage=user=>h(w.screens.BackofficeView,{user,clubSettings:{rakePct:6,ownerUid:'treasury'},showToast:msg=>toasts.push(msg)});
    // The owner sees the ledger's recorded rake beside every member in the cashier.
    w.fb.auth.currentUser={uid:'treasury'};
    w.screens.setAccess({uid:'treasury',owner:true});
    const priorRakeCallable=w.fb.httpsCallable;
    w.fb.httpsCallable=(functions,name)=>name==='rkCashierTransfer'?async data=>data.op==='playerSummary'?{data:{rows:[{uid:'p1',rake:3250}]}}:priorRakeCallable(functions,name)(data):name==='rkOwnerRakeSummary'?async()=>({data:{recordedRake:72.5,mixedComputerResult:-15}}):priorRakeCallable(functions,name);
    await render(manage({...manager,uid:'treasury',role:'club_owner'}));
    assert.match(w.document.querySelector('[aria-label="סיכום רייק לבעלים"]').textContent,/72\.50/);
    assert.match(w.document.querySelector('[aria-label="סיכום רייק לבעלים"]').textContent,/-15\.00/);
    await click(btn('קופה'));
    const rakeRow=()=>w.document.querySelector('[data-player-id="p1"] .cashier-rake');
    assert.ok(rakeRow());
    assert.match(rakeRow().textContent,/רייק מדווח במחזור32\.50/);
    assert.match(w.document.querySelector('[data-player-id="p1"] .cashier-wallet').textContent,/25\.00/);
    const pickPlayer=w.document.querySelector('[aria-label="בחר Rina"]');
    await click(pickPlayer);
    await click(btn('טעינת צ׳יפים'));
    const sumField=w.document.querySelector('dialog input[type="number"]');
    await React.act(()=>Simulate.change(sumField,{target:{value:'500'}}));
    await React.act(()=>Simulate.submit(w.document.querySelector('dialog form')));
    assert.equal(calls.length,1);assert.equal(calls[0].targetUid,'p1');assert.equal(calls[0].amount,500);
    assert.match(calls[0].requestId,/^cash-/);
    await click(btn('סיום'));
    calls.length=0;
    // Managers and players must not see this new field, even if a report supplies it.
    await render(null);
    w.fb.auth.currentUser={uid:'me'};
    w.screens.setAccess({uid:'me',god:false,primary:false});
    await render(manage(manager));
    assert.equal(w.document.querySelector('[aria-label="סיכום רייק לבעלים"]'),null);
    await click(btn('קופה'));
    assert.equal(rakeRow(),null);
    await render(null);

    await render(manage(manager));
    const route=w.location.href;
    await click(btn('שחקנים'));
    assert.equal(w.location.href,route);
    assert.equal(btn('שחקנים').getAttribute('aria-current'),'page');
    assert.match(w.document.querySelector('#bo-players').textContent,/Rina/);
    const currentCard=()=>[...w.document.querySelectorAll('.club-player-card')].find(card=>card.textContent.includes('Rina')).textContent;
    assert.match(currentCard(),/יתרה: 25\.00/);
    assert.match(currentCard(),/תוצאת מחזור 2: 0\.00/);
    assert.doesNotMatch(currentCard(),/800/);
    currentResult=-12.5;
    await React.act(async()=>w.dispatchEvent(new w.Event('focus')));
    assert.match(currentCard(),/תוצאת מחזור 2: -12\.50/);
    assert.equal(w.document.querySelector('#bo-overview'),null);
    await click(btn('+ הטען צ׳יפים'));
    await click(btn('1,000.00'));
    assert.equal(btn('אשר טעינה 1,000.00').disabled,true);
    assert.match(body(),/אין מספיק צ׳יפים/);
    await click(btn('100.00'));await click(btn('אשר טעינה 100.00'));
    assert.equal(calls.length,1);assert.equal(calls[0].op,'transfer');assert.equal(calls[0].targetUid,'p1');assert.equal(calls[0].amount,100);assert.ok(calls[0].requestId);
    assert.match(toasts.at(-1),/100.00.*Rina/);
    await click(btn('בית המועדון'));assert.ok(w.document.querySelector('#bo-overview'));
    assert.equal(w.location.href,route);
    await render(manage({...manager,role:'agent'}));await click(btn('שחקנים'));
    assert.match(w.document.querySelector('#bo-players').textContent,/Rina/);
    assert.equal(btn('+ הטען צ׳יפים'),undefined);
    assert.equal(w.screens.inReportDates(Date.parse('2026-12-06T21:59:59Z'),'2026-12-06','2026-12-06'),true);
    assert.equal(w.screens.inReportDates(Date.parse('2026-12-06T22:00:00Z'),'2026-12-06','2026-12-06'),false);
    assert.equal(w.screens.inReportDates(Date.parse('2026-07-05T21:00:00Z'),'2026-07-06','2026-07-06'),true);
    const beforePlayerLog = w.fb.getDocs;
    const now = Date.now();
    const logs = [
        {game:'rami-share',profit:12.25,at:now},
        {game:'rami-share',baseGame:'rummikub',profit:0.75,at:now},
        ...[300,300,300,-100,-100,-100,-100,-100,-100,-100].map(profit=>({game:'rami',profit,at:now})),
        {game:'cashier',profit:500,at:now},
    ];
    w.fb.getDocs = async () => ({docs:logs.map(l=>({data:()=>l}))});
    await render(h(w.screens.PlayerFileModal,{mem:{uid:'p1',username:'Rina',balance:700,stats:{gamesPlayed:10,gamesWon:3,totalProfit:200}},agentName:()=>'',canEdit:false,onClose:noop,showToast:noop}));
    const current = w.document.querySelector('.rk-player-period');
    assert.equal(current.querySelector('.rk-period-game-profit').textContent,'+213.00');
    assert.match(current.textContent,/רמי הורדות: 0 · \+0\.75/);
    assert.match(current.textContent,/10 משחקים · 3 ברווח/);
    assert.match(current.querySelector('.rk-wallet-summary').textContent,/טעינת צ׳יפים 500.00משיכות 0.00/);
    assert.match(body(),/יתרה נוכחית: 700.00/);
    assert.match(body(),/יומן משחקים \(10\)/);
    assert.match(body(),/יומן תנועות ארנק \(1\)/);
    logs.splice(0, logs.length, {game:'cashier',profit:500,at:now}, {game:'cashier',profit:-100,at:now}, {game:'adjust',profit:50,at:now});
    await render(h(w.screens.PlayerFileModal,{mem:{uid:'p2',username:'Other player',balance:450},agentName:()=>'',canEdit:false,onClose:noop,showToast:noop}));
    const fundedOnly = w.document.querySelector('.rk-player-period');
    assert.equal(fundedOnly.querySelector('.rk-period-game-profit').textContent,'0.00');
    assert.match(fundedOnly.textContent,/0 משחקים · 0 ברווח/);
    assert.match(fundedOnly.querySelector('.rk-wallet-summary').textContent,/טעינת צ׳יפים 500.00משיכות 100.00התאמות וזיכויים 50.00/);
    w.fb.getDocs=async()=>{throw Error('offline');};
    await render(h(w.screens.PlayerFileModal,{mem:{uid:'p3',username:'Offline'},agentName:()=>'',canEdit:false,onClose:noop,showToast:noop}));
    assert.match(w.document.querySelector('[role=alert]').textContent,/טעינת יומן השחקן נכשלה/);
    assert.equal(w.document.querySelector('.rk-player-period'),null);
    w.fb.getDocs = beforePlayerLog;
    const orientation=({phase})=>w.screens.useTableOrientation({phase,id:'seat'},'seat',noop);
    w.innerWidth=390;w.innerHeight=820;
    await render(h(orientation,{phase:'playing'}));
    assert.equal(w.document.querySelector('[role=dialog]'),null,'A narrow desktop browser uses its normal game layout');
    await render(null);
    Object.defineProperty(w.navigator,'maxTouchPoints',{value:5,configurable:true});
    const sideways=()=>w.document.documentElement.hasAttribute('data-rk-sideways');
    await render(h(orientation,{phase:'waiting'}));assert.equal(sideways(),false);
    await render(h(orientation,{phase:'playing'}));
    assert.equal(sideways(),true);assert.equal(w.RKTable.width(),820);
    assert.equal(w.document.querySelector('[role=dialog]'),null);
    await React.act(async()=>w.dispatchEvent(new w.Event('rk-choose-orientation')));
    await click(btn('המשך לאורך'));assert.equal(sideways(),false);
    await React.act(async()=>w.dispatchEvent(new w.Event('rk-choose-orientation')));
    await click(btn('שחקו לרוחב'));assert.equal(sideways(),true);
    await React.act(async()=>{w.innerWidth=820;w.innerHeight=390;w.dispatchEvent(new w.Event('resize'));});
    assert.equal(sideways(),false);assert.equal(w.RKTable.width(),820);
    await React.act(async()=>{w.innerWidth=390;w.innerHeight=820;w.dispatchEvent(new w.Event('resize'));});
    assert.equal(sideways(),true);
    await render(h(orientation,{phase:'waiting'}));assert.equal(sideways(),false);
    await React.act(async()=>root.unmount());w.close();
    console.log('PASS: lobby navigation, actual wallet and seats, management role boundaries and orientation');
})().catch(error=>{console.error(error);w.close();process.exitCode=1;});
