const fs=require('fs'),{JSDOM}=require('jsdom'),babel=require('@babel/core');
const React=require('react');const assert=require('node:assert/strict');
const html=fs.readFileSync(require('node:path').join(__dirname,'../../index.html'),'utf8');
const dom=new JSDOM('<html><body><div id="root"></div></body></html>',{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;global.window=w;global.document=w.document;Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;
w.React=React;w.ReactDOM={...require('react-dom'),...require('react-dom/client')};w.matchMedia=()=>({matches:false,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){}});
w.eval(fs.readFileSync(require('node:path').join(__dirname,'../../assets/js/table-orientation.js'),'utf8'));
w.screen.orientation={lock:async()=>{},unlock(){}};w.HTMLElement.prototype.scrollIntoView=function(){};
let writes=0;const subs=[];w.fb={db:{},doc:(_, ...parts)=>parts.join('/'),collection:(_, ...parts)=>parts.join('/'),where:()=>({}),query:x=>x,
 onSnapshot:(path,ok,err)=>{const sub={path,ok,err};subs.push(sub);if(path==='memberships')queueMicrotask(()=>ok({docs:[]}));return()=>subs.splice(subs.indexOf(sub),1);},
 updateDoc:async()=>{writes++;},runTransaction:async()=>{writes++;},getDoc:async()=>({exists:()=>false}),httpsCallable:()=>async()=>({data:{}})};
const jsx=html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/const root = ReactDOM.createRoot[\s\S]*$/,'window.testUI = {RamiTable,RummyTable,ErrorBoundary};');
w.eval(fs.readFileSync(require('node:path').join(__dirname,'../../assets/js/meld-layout.js'),'utf8'));
w.eval(babel.transformSync(jsx,{plugins:[[require('@babel/plugin-transform-react-jsx'),{runtime:'classic'}]],compact:false}).code);
const root=w.ReactDOM.createRoot(w.document.getElementById('root'));
const hand=[];for(let v=1;v<=5;v++)for(const c of ['#ef4444','#3b82f6','#f59e0b'])hand.push({id:v+c,val:v,color:c});hand.pop();
const table={phase:'playing',type:'rami',currentTurn:'human',turnPhase:'draw',turnStartedAt:Date.now(),players:{human:{username:'שחקן בדיקה',cards:hand,isBot:false},other:{username:'שחקן שני',cards:[],isBot:false}},deck:[],discard:[],maxPlayers:2,minBuyIn:0};
(async()=>{await React.act(async()=>{root.render(React.createElement(w.testUI.ErrorBoundary,null,React.createElement(w.testUI.RamiTable,{tableDocId:'test',user:{uid:'human',username:'שחקן בדיקה',role:'player'},clubSettings:{},onLeave:()=>{},showToast:()=>{}})));});
assert.match(w.document.body.textContent,/מתחברים לשולחן/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').err({code:'unavailable'});});
assert.match(w.document.body.textContent,/השולחן לא נטען/);
await React.act(async()=>{[...w.document.querySelectorAll('button')].find(b=>b.textContent==='נסה שוב').click();});
assert.match(w.document.body.textContent,/מתחברים לשולחן/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>({...table,phase:'waiting'})});});
assert.doesNotMatch(w.document.body.textContent,/משהו נתקע לרגע|ReferenceError/,'the occupied waiting room must render before play starts');
assert.equal(w.document.querySelectorAll('.tile-opponent-avatar').length,2,'the waiting room renders both seated player avatars');
assert.match(w.document.body.textContent,/שחקן שני/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>table});});
assert.equal(w.document.querySelectorAll('[data-tid]').length,14);
assert.match(w.document.body.textContent,/משוך אבן/);
// The live waiting snapshot can fill while someone is viewing a stale lobby row.
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>({...table,phase:'waiting',maxPlayers:2,players:{x:{},y:{}}})});});
assert.match(w.document.body.textContent,/השולחן אינו זמין/);
assert.doesNotMatch(w.document.body.textContent,/התיישב בשולחן/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>({...table,phase:'showdown',winner:'human',lastResults:{winnerName:'שחקן בדיקה',winnerProfit:40,endedAt:Date.now()}})});});
assert.match(w.document.body.textContent,/שחקן בדיקה ניצח במשחק/);
assert.match(w.document.body.textContent,/סיום וחזרה ללובי/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>({...table,phase:'closed',winner:'human',lastResults:{winnerName:'שחקן בדיקה',winnerProfit:40}})});});
assert.match(w.document.body.textContent,/הצ׳יפים שנותרו חזרו לארנק/);
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>table});});
const exposed={id:'exposed',val:6,color:'#ef4444'};
await React.act(async()=>{subs.find(s=>s.path==='tables/test').ok({id:'test',exists:()=>true,data:()=>({...table,discard:[exposed],turnPhase:'discard'})});});
assert.equal(w.document.querySelector('[aria-label="משוך מהזריקה האחרונה"]').disabled,true);
const element=w.document.querySelector('[data-tid]');
await React.act(async()=>{for(const type of ['pointerdown','pointercancel']){const e=new w.Event(type,{bubbles:true});Object.assign(e,{clientX:10,clientY:10,button:0,isPrimary:true,pointerId:1});element.dispatchEvent(e);}});
assert.equal(writes,0,'a cancelled gesture must not write a discard');
assert.equal(w.document.querySelectorAll('[data-tid]').length,14);
assert.doesNotMatch(w.document.body.textContent,/משהו נתקע לרגע/);
await React.act(async()=>{[...w.document.querySelectorAll('button')].find(b=>b.textContent.includes('סדר לי')).click();});
assert.equal(w.document.querySelectorAll('[data-tid]').length,14,'Rami sort preserves the full hand');
await React.act(async()=>{root.render(React.createElement(w.testUI.ErrorBoundary,null,React.createElement(w.testUI.RummyTable,{tableDocId:'open-test',user:{uid:'human',username:'שחקן בדיקה',role:'player'},clubSettings:{},onLeave:()=>{},showToast:()=>{}})));});
await React.act(async()=>{subs.find(s=>s.path==='tables/open-test').ok({id:'open-test',exists:()=>true,data:()=>({...table,type:'rummikub',board:[],minBuyIn:0,stakes:1})});});
assert.ok(w.document.querySelector('.rummikub-game'));
const arrange=[...w.document.querySelectorAll('button')].find(b=>b.textContent.includes('סדר לי'));assert.ok(arrange,'Rummikub exposes the same arrange action');
const countBefore=w.document.querySelectorAll('.rack-slot .rummy-tile').length;
await React.act(async()=>arrange.click());
assert.equal(w.document.querySelectorAll('.rack-slot .rummy-tile').length,countBefore,'Rummikub sorting preserves every tile');
assert.doesNotMatch(w.document.body.textContent,/משהו נתקע לרגע/);
// Opening the table on our turn can deliver the public document before our rack.
const privateTable = {
  ...table, type:'rummikub', srvAuth:true, minBuyIn:0, stakes:1,
  board:[{id:'existing-run',tiles:[9,10,11].map(val=>({id:`board-${val}`,val,color:'#3b82f6'}))}],
  turnStartedAt:table.turnStartedAt+1000,
  players:{...table.players,human:{...table.players.human,cards:[],handCount:hand.length}}
};
const publicSnapshot = state => subs.find(s=>s.path==='tables/open-test').ok({
  id:'open-test',exists:()=>true,data:()=>state
});
const privateSnapshot = cards => subs.find(s=>s.path==='tables/open-test/priv/human').ok({
  exists:()=>true,data:()=>({cards})
});
const tiles = () => w.document.querySelectorAll('.rack-slot .rummy-tile').length;
await React.act(async()=>publicSnapshot(privateTable));
const felt = w.document.querySelector('#felt-board');
assert.equal(felt.tabIndex,0,'the board remains keyboard-scrollable without a visible scrollbar');
assert.equal(felt.querySelectorAll('.board-tile').length,3,'the public board renders while the private rack loads');
assert.equal(felt.querySelector('.board-empty-hint'),null,'an occupied board never shows the empty-board prompt during entry');
assert.equal(w.document.querySelector('.tile-self-pod small').textContent,`${hand.length} אבנים`,'the tile count uses the public count while the rack loads');
await React.act(async()=>privateSnapshot(hand));
assert.equal(tiles(),hand.length,'a delayed private snapshot populates the active rack');
assert.equal(w.__inLiveGame,true,'version checks must wait while a player is seated in an open game');
await React.act(async()=>arrange.click());
const slots = () => [...w.document.querySelectorAll('.rack-slot')].map(el=>el.textContent);
const arranged = slots();
await React.act(async()=>privateSnapshot(hand.slice()));
await React.act(async()=>publicSnapshot({...privateTable,chat:[]}));
assert.deepEqual(slots(),arranged,'unrelated snapshots preserve a locally arranged turn');
const extra = {id:'drawn',val:13,color:'#ef4444'};
await React.act(async()=>publicSnapshot({...privateTable,currentTurn:'other'}));
await React.act(async()=>privateSnapshot([...hand,extra]));
await React.act(async()=>publicSnapshot({...privateTable,turnStartedAt:privateTable.turnStartedAt+2000,
  players:{...privateTable.players,human:{...privateTable.players.human,handCount:hand.length+1}}}));
assert.equal(tiles(),hand.length+1,'a private snapshot can also precede the next public turn');
await React.act(async()=>publicSnapshot({...privateTable,phase:'showdown'}));
assert.equal(w.__inLiveGame,true,'the result stays open while the player decides');
await React.act(async()=>publicSnapshot({...privateTable,phase:'closed'}));
assert.equal(w.__inLiveGame,false);
// The private hand and public pile are independent subscriptions.
await React.act(async()=>root.render(React.createElement(w.testUI.RamiTable,{tableDocId:'closed-lag',user:{uid:'human',username:'בדיקה'},clubSettings:{},onLeave:()=>{},showToast:()=>{}})));
const path='tables/closed-lag';
const publish=async(key,data)=>React.act(async()=>subs.find(s=>s.path===key).ok({id:'closed-lag',exists:()=>true,data:()=>data}));
const lagTable={...table,srvAuth:true,discard:[exposed],players:{...table.players,human:{username:'בדיקה',handCount:14}}};
await publish(path,lagTable);
await publish(path+'/priv/human',{cards:hand});
let moves=0;
w.fb.httpsCallable=()=>async()=>{moves++;return {data:{}};};
await React.act(async()=>{const b=w.document.querySelector('.closed-discard'); b.click(); b.click();});
assert.equal(moves,1);
await publish(path+'/priv/human',{cards:[...hand,exposed]});
assert.equal(w.document.querySelectorAll('[data-tid]').length,15,'private hand arrives first without a duplicate');
assert.equal(w.document.querySelectorAll('[data-discard-id]').length,0,'the exposed tile has left the pile');
await publish(path,{...lagTable,turnPhase:'discard',drawnThisTurn:true,discard:[]});
assert.equal(w.document.querySelectorAll('[data-tid]').length,14,'the winning discard is automatic');
assert.equal(moves,2,'draw and go out without pressing Finish');
console.log('PASS: actual Rami and Rummikub mount, working shared sorting, load retry, tile conservation and pointer cancellation');
await React.act(async()=>root.unmount());w.close();})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
