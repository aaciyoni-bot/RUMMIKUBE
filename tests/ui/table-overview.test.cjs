'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const babel = require('@babel/core');
const React = require('react');
const {createRoot} = require('react-dom/client');

const html = fs.readFileSync(path.join(__dirname,'../../index.html'),'utf8');
const extract = (start,end) => html.slice(html.indexOf(start),html.indexOf(end));
const view = extract('        const isBotOnlyTable','        function RackHome');
const listView = extract('        function rackAmount','        function RackListHead') + extract('        function RackTableRow','        function canOpenManagement');
const closed = extract('        function RamiPlayerSeat','        function RamiShelfRack');
const history = extract('        function recentRamiThrows','        function advanceRamiThrow');
const w = new JSDOM('<main id="root"></main>', {runScripts:'outside-only',pretendToBeVisual:true}).window;
global.window = w;
global.document = w.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
w.React = React;
w.MeldLayout = require('../../assets/js/meld-layout.js');
w.eval(babel.transformSync(`
    const {useState,useRef,useEffect,useMemo}=React;
    const avatarUrl=()=>'/avatar.webp';
    const inkOf=color=>color;
    const RamiTile=({tile})=><span data-test-tile={tile.val}>{tile.val}</span>;
    const JK=({v})=><span data-test-tile={v}>{v}</span>;
    ${history}
    ${closed}
    ${view}
    const tableCode=id=>id;
    ${listView}
    window.view = TileTableSpectator;
    window.activeTables=activeTileTables;
    window.ActiveList=RackActiveTables;
`,{plugins:[require('@babel/plugin-transform-react-jsx')]}).code);

const tile = (id,val) => ({id,val,color:'#3b82f6'});
const first = {
    docId:'closed', type:'rami', phase:'playing', currentTurn:'dana',
    turnStartedAt:Date.now(), turnSeconds:60, deck:[tile('deck',13)],
    discard:[tile('initial',2),tile('top',4)], srvAuth:true,
    board:[{id:'must-not-render',tiles:[tile('closed-board',11)]}],
    players:{
        dana:{username:'דנה',handCount:14,cards:[tile('secret1',12)]},
        bot_a:{username:'אור',isBot:true,cards:[tile('secret2',10),null]}
    }
};
const group = {id:'public',x:15,y:30,tiles:[tile('one',1),tile('two',2),tile('three',3)]};
const open = {...first,docId:'open',type:'rummikub',board:[group]};
const root = createRoot(w.document.getElementById('root'));
const el = selector => w.document.querySelector(selector);
let exits = 0;
const render = table => React.act(()=>root.render(React.createElement(w.view,{key:table.docId,table,onExit:()=>exits++})));

(async () => {
    await render(first);
    assert.equal(el('.closed-stage .closed-seat[data-active] strong').textContent,'דנה');
    assert.match(el('.closed-clock').textContent,/59|60/);
    assert.match(el('.closed-seat[data-active]').textContent,/14 אבנים/);
    assert.ok(el('.closed-discard [data-test-tile="4"]'));
    assert.match(el('.rami-throw-strip li').textContent,/4/);
    assert.equal(el('.closed-rack, #felt-board, [data-test-tile="10"], [data-test-tile="11"], [data-test-tile="12"], [data-test-tile="13"]'),null);
    assert.doesNotMatch(el('main').textContent,/אוטומטי|bot/i);
    assert.equal(w.document.querySelectorAll('button').length,1);
    await render({...first,currentTurn:'bot_a',discard:[...first.discard,tile('next',7)]});
    assert.equal(el('.closed-seat[data-active] strong').textContent,'אור');
    assert.equal(el('.closed-discard [data-test-tile]').textContent,'7');
    await React.act(()=>el('.rk-spectator-header button').click());
    assert.equal(exits,1);

    await render(open);
    assert.ok(el('.rummikub-game .felt-bg .shared-free-board'));
    assert.ok(el('.rummikub-opponents .pl-ring.is-turn'));
    assert.deepEqual(Array.from(w.document.querySelectorAll('.board-group [data-test-tile]'),n=>n.textContent),['1','2','3']);
    assert.equal(el('.rummy-rack, .closed-rack, [data-test-tile="10"], [data-test-tile="12"], [data-test-tile="13"]'),null);
    assert.equal(w.document.querySelectorAll('button').length,1);
    await render({...open,srvAuth:false,turnSnapBoard:[group],board:[...open.board,{id:'draft',tiles:[tile('draft',9)]}]});
    assert.equal(el('[data-test-tile="9"]'),null,'a legacy draft is not a completed meld');
    await render({...open,board:[...open.board,{id:'new-meld',x:5,y:60,tiles:[tile('a',8),tile('b',9),tile('c',10)]}]});
    assert.equal(w.document.querySelectorAll('.board-group').length,2);
    const make=(type,i)=>({type,docId:type+'-'+i,createdAt:i,phase:'playing',maxPlayers:4,players:{a:{isBot:true},b:{isBot:true},c:{isBot:true},d:{isBot:true}}});
    const sessions=[...Array.from({length:12},(_,i)=>make('rami',i)),...Array.from({length:13},(_,i)=>make('rummikub',i))];
    sessions[0]={...sessions[0],botTable:true,botKind:'bots',phase:'showdown'};
    let watch;
    const list=game=>React.act(()=>root.render(React.createElement(w.ActiveList,{game,tables:w.activeTables(sessions),fee:10,onWatch:id=>watch=id})));
    await list();assert.equal(w.document.querySelectorAll('#playing-rami + ul li').length,10);
    assert.equal(w.document.querySelectorAll('#playing-rummikub + ul li').length,10);
    assert.match(w.document.querySelector('#root').textContent,/סבב חדש/);
    assert.doesNotMatch(w.document.querySelector('#root').textContent,/בוטים|אימון|אוטומטי/);
    assert.equal(w.document.querySelectorAll('.rk-watch-eye[aria-label="לצפייה בלבד"]').length,20);
    assert.equal(w.document.querySelectorAll('.rk-ring').length,0,'watch-only cards never suggest an occupied human seat count');
    await React.act(()=>el('#playing-rami + ul li button').click());assert.equal(watch,'rami-0');
    sessions[0].botTable=false;await list();assert.ok(Array.from(w.document.querySelectorAll('bdi'),e=>e.textContent).includes('rami-10'));
    await list('rummikub');assert.equal(w.document.querySelectorAll('.rk-table-grid li').length,10);
    console.log('PASS: spectator and up to ten actual sessions per game, including labeled continuing bot training');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
    await React.act(()=>root.unmount());
    w.close();
});
