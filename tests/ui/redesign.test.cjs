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
const html = fs.readFileSync(path.join(dir,'index.html'),'utf8');
const source = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/const root = ReactDOM.createRoot[\s\S]*$/, `window.screens={LobbyView, BackofficeView, OrientationNudge, canOpenManagement, setAccess:value=>{currentTableAccess=value;}};`);
w.eval(babel.transformSync(source,{plugins:[require('@babel/plugin-transform-react-jsx')]}).code);
const root = w.ReactDOM.createRoot(w.document.getElementById('root'));
const btn = label => [...w.document.querySelectorAll('button')].find(b=>b.textContent.trim()===label);
const body = () => w.document.body.textContent;
const tables = [{docId:'x',type:'rami',players:{me:{}},minBuyIn:50,maxPlayers:4},{docId:'y',type:'rummikub',players:{},minBuyIn:25,maxPlayers:4}];
const noop = ()=>{};
let resume;
function Lobby({user}) {
    const [tab,setTab]=React.useState('rami');
    return h(w.screens.LobbyView,{user, tab,setTab,tables,tournaments:[],clubSettings:{rakePct:6},onJoinRummy:t=>resume=t.docId,onJoinRami:t=>resume=t.docId,showToast:noop});
}
async function render(node){await React.act(async()=>root.render(node));}
async function click(el){assert.ok(el);await React.act(async()=>el.click());}
(async()=>{
    const me = {uid:'me',username:'Alex',playerId:'ABC123',balance:73.5,role:'player'};
    w.fb.auth.currentUser={uid:'me'};
    await render(h(Lobby,{user:me}));
    assert.match(body(),/Welcome, Alex/);assert.match(body(),/73.50/);assert.match(body(),/ABC123/);
    await click([...w.document.querySelectorAll('button')].find(b=>b.textContent.includes('Return to my table')));assert.equal(resume,'x');
    await click(btn('Rummy'));assert.match(body(),/Closed Rummy/);assert.doesNotMatch(body(),/Bot Tables|New Table/);
    await click(btn('‹ Home'));await click(btn('Rummikub'));assert.match(body(),/Open Rummikub/);
    assert.equal(w.screens.canOpenManagement(me),false);
    for(const [role,god,expectsNew] of [['manager',false,true],['super_admin',false,true],['player',true,false]]){
        await render(null);
        w.screens.setAccess({uid:'me',god});
        const user={...me,role,managedGames:['rami']};
        assert.equal(w.screens.canOpenManagement(user),true);
        await render(h(Lobby,{user}));await click(btn('Rummy'));
        assert.equal(body().includes('New Table'),expectsNew);assert.equal(body().includes('Bot Tables'),god);
        await render(h(w.screens.BackofficeView,{user,clubSettings:{rakePct:6,ownerUid:'another'},showToast:noop}));
        assert.equal(body().includes('Bot Controls'),god);assert.equal(subscriptions.has('users:isBot'),god);
        assert.equal(body().includes('Block Phone'),god);
    }
    w.screens.setAccess({uid:'old-identity',god:true});
    await render(h(w.screens.BackofficeView,{user:{...me,role:'manager'},clubSettings:{rakePct:6},showToast:noop}));
    assert.equal(body().includes('Bot Controls'),false);assert.equal(subscriptions.has('users:isBot'),false);
    w.innerWidth=390;w.innerHeight=820;
    await render(h(w.screens.OrientationNudge,{view:'rummy-table'}));
    assert.equal(w.document.querySelector('[role=dialog]'),null,'A narrow desktop browser uses its normal game layout');
    await render(null);
    Object.defineProperty(w.navigator,'maxTouchPoints',{value:5,configurable:true});
    const sideways=()=>w.document.documentElement.hasAttribute('data-rk-sideways');
    await render(h(w.screens.OrientationNudge,{view:'rami-table'}));
    assert.equal(sideways(),true);assert.equal(w.RKTable.width(),820);
    assert.equal(w.document.querySelector('[role=dialog]'),null);
    await React.act(async()=>w.dispatchEvent(new w.Event('rk-choose-orientation')));
    await click(btn('Continue in portrait'));assert.equal(sideways(),false);
    await React.act(async()=>w.dispatchEvent(new w.Event('rk-choose-orientation')));
    await click(btn('Play in landscape'));assert.equal(sideways(),true);
    await React.act(async()=>{w.innerWidth=820;w.innerHeight=390;w.dispatchEvent(new w.Event('resize'));});
    assert.equal(sideways(),false);assert.equal(w.RKTable.width(),820);
    await React.act(async()=>{w.innerWidth=390;w.innerHeight=820;w.dispatchEvent(new w.Event('resize'));});
    assert.equal(sideways(),true);
    await render(h(w.screens.OrientationNudge,{view:'lobby'}));assert.equal(sideways(),false);
    await React.act(async()=>root.unmount());w.close();
    console.log('PASS: lobby navigation, actual wallet and seats, management role boundaries and orientation');
})().catch(error=>{console.error(error);w.close();process.exitCode=1;});
