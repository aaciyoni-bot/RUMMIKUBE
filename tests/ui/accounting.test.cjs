const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),babel=require('@babel/core');
const html=fs.readFileSync(path.join(__dirname,'../../backoffice.html'),'utf8');const jsx=html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/try \{\s*ReactDOM.createRoot[\s\S]*$/,'window.Board=Board;');
const w=new JSDOM('<div id="root"></div>',{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true}).window;global.window=w;global.document=w.document;Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),{createRoot}=require('react-dom/client'),{Simulate}=require('react-dom/test-utils');w.React=React;w.__TENANT={name:'Test',clubId:'demo',godEmails:[],ownerEmails:[]};w.__TENANT_SLUG='demo';
const mems=[{uid:'owner',username:'מנהל',role:'club_owner',status:'approved'},{uid:'agent',username:'סוכן',role:'agent',status:'approved'},{uid:'p1',username:'איתי',role:'player',status:'approved',balance:1450,agentUid:'agent',agentPct:20},{uid:'p2',username:'מיה',role:'player',status:'approved',balance:620,agentUid:'agent',agentPct:25},{uid:'p3',username:'רועי',role:'player',status:'approved',balance:2100}];
const logs=[{uid:'p1',profit:340,rake:40,game:'rami',at:Date.now()},{uid:'p2',profit:-180,rake:25,game:'rami',at:Date.now()},{uid:'p3',profit:-460,rake:55,game:'rummy',at:Date.now()}];let fail=false;
w.fb={db:{},doc:(_, ...p)=>p.join('/'),collection:(_,p)=>p,where:()=>null,query:x=>x,getDocs:async p=>{if(fail)throw Error('offline');return {docs:(p==='memberships'?mems:logs).map((v,i)=>({id:String(i),data:()=>v}))};},getDoc:async()=>({exists:()=>true,data:()=>({ownerUid:'owner'})})};
w.eval(babel.transformSync(jsx,{plugins:[[require('@babel/plugin-transform-react-jsx'),{runtime:'classic'}]]}).code);const root=createRoot(w.document.getElementById('root'));
const render=uid=>React.act(async()=>root.render(React.createElement(w.Board,{key:uid,authUser:{uid},onLogout:()=>{}})));

async function testRakeInCurrentReport() {
    const reportJs=fs.readFileSync(path.join(__dirname,'../../assets/js/club-report.js'),'utf8');
    w.eval(reportJs);
    const rows=[
        {uid:'p1',name:'איתי',id:'A11',result:2,rake:6},
        {uid:'p2',name:'מיה',id:'B22',result:-1,rake:4.5}
    ];
    let level='manager',sheet;
    w.fb.httpsCallable=(_,name)=>async({op})=>{
        assert.equal(name,'rkCashierTransfer');
        assert.equal(op,'report');
        return {data:{level,canSeeRake:level==='manager',periods:[],start:Date.now(),rows}};
    };
    w.rkWorkbook=({sheets})=>{sheet=sheets[0];return {blob:{}};};
    w.URL.createObjectURL=()=>'/report.xlsx';
    w.HTMLAnchorElement.prototype.click=()=>{};
    const mount=()=>React.act(async()=>root.render(React.createElement(w.RackOffice.Report,{key:level})));
    await mount();
    const total=()=>w.document.querySelector('.office-kpis [data-field="rake"] strong');
    const headings=()=>Array.from(w.document.querySelectorAll('th'),th=>th.textContent);
    assert.equal(total().textContent,'10.50');
    assert.deepEqual(headings().slice(0,4),['שחקן','תוצאת המחזור','רייק','מזהה']);
    assert.equal(w.document.querySelector('td[data-field="rake"]').textContent,'6.00');
    await React.act(()=>Simulate.change(w.document.querySelector('[aria-label="חיפוש בדוח"]'),{target:{value:'איתי'}}));
    assert.equal(total().textContent,'6.00');
    const exportButton=Array.from(w.document.querySelectorAll('button')).find(b=>b.textContent==='ייצוא לאקסל');
    await React.act(()=>exportButton.click());
    assert.deepEqual(Array.from(sheet.totals.slice(0,4)),['סה״כ',2,6,'']);
    level='player';
    await mount();
    assert.equal(total(),null);
    assert.ok(!headings().includes('רייק'));
}

(async()=>{await render('owner');assert.match(w.document.querySelector('.metrics').textContent,/285\.75/);await React.act(()=>[...w.document.querySelectorAll('nav button')].find(b=>b.textContent.includes('שחקנים')).click());assert.equal(w.document.querySelectorAll('.player-card').length,5);await React.act(()=>Simulate.change(w.document.querySelector('.search-field input'),{target:{value:'איתי'}}));assert.equal(w.document.querySelectorAll('.player-card').length,1);assert.match(w.document.querySelector('.metrics').textContent,/285\.75/);await React.act(()=>w.document.querySelector('.player-card').click());assert.match(w.document.querySelector('[role=dialog]').textContent,/איתי/);
await render('agent');assert.doesNotMatch(w.document.body.textContent,/רועי/);await React.act(()=>[...w.document.querySelectorAll('nav button')].find(b=>b.textContent.includes('שחקנים')).click());assert.equal(w.document.querySelectorAll('.player-card').length,3);
fail=true;await render('newowner');assert.ok(w.document.querySelector('[role=alert]'));assert.equal(w.document.querySelector('.metrics'),null);fail=false;await React.act(async()=>[...w.document.querySelectorAll('button')].find(b=>b.textContent==='נסה שוב').click());assert.equal(w.document.querySelector('[role=alert]'),null);await testRakeInCurrentReport();await React.act(()=>root.unmount());w.close();console.log('PASS: accounting totals, rake display and export, filters, player cards, agent scope and error/retry');})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
