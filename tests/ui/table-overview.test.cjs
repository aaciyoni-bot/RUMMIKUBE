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
const roles = extract('        let currentTableAccess = {};','        // מצב קבוצה-יחידה');
const permissions = extract('        const isGodUser','        // מי רשאי לנהל');
const view = extract('        const tileOverviewMode','        function RackHome');
const directory = extract('        function RackMotif','        function canOpenManagement');
const w = new JSDOM('<main id="root"></main>', {runScripts:'outside-only',pretendToBeVisual:true}).window;
global.window = w;
global.document = w.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
w.React = React;
w.fb = {auth:{currentUser:{uid:'viewer'}}};
w.eval(babel.transformSync(`
    const {useState,useRef,useEffect,useMemo}=React;
    const avatarUrl=()=>'/avatar.webp';
    const rackAmount=Number;
    const RamiTile=({tile})=><span data-test-tile={tile.val}>{tile.val}</span>;
    ${roles}
    ${permissions}
    ${view}
    ${directory}
    window.view = TileTableOverview;
    window.directory = ({tables,game}) => <RackActiveTables tables={activeTileTables(tables)} game={game} fee={6}/>;
    window.canWatch = canWatchTileTables;
    window.setAccess = flags => { currentTableAccess = {uid:'viewer',...flags}; };
`,{plugins:[require('@babel/plugin-transform-react-jsx')]}).code);

const viewer = {uid:'viewer',role:'admin'};
const tile = (id,val) => ({id,val,color:'#3b82f6'});
const rack = [tile('secret',12),null];
const first = {
    docId:'closed', type:'rami', phase:'playing', turnPhase:'draw', currentTurn:'dana',
    turnStartedAt:Date.now(), turnSeconds:60, minBuyIn:100, deck:[tile('deck',13)],
    discard:[tile('top',4)], players:{
        dana:{username:'דנה',handCount:14,cards:rack},
        bot_a:{username:'אור',isBot:true,cards:rack}
    }
};
const open = {
    ...first, docId:'open', type:'rummikub', srvAuth:true, board:[],
    players:first.players
};
const draft = {...open,srvAuth:false,board:[{tiles:[tile('draft',11)]}],turnSnapBoard:[]};

w.setAccess({god:true});
assert.equal(w.canWatch(viewer,[first]),false,'a general administrator cannot watch');
w.setAccess({owner:true});
assert.equal(w.canWatch(viewer,[first]),true);
w.setAccess({primary:true,god:true});
assert.equal(w.canWatch(viewer,[first]),true);
assert.equal(w.canWatch({uid:'unknown'},[first]),false);
assert.equal(w.canWatch(viewer,[{...first,players:{viewer:{}}}]),false);
assert.equal(w.canWatch(viewer,[{...first,phase:'showdown',players:{viewer:{}}}]),false);

const root = createRoot(w.document.getElementById('root'));
const el = selector => w.document.querySelector(selector);
const click = button => React.act(()=>button.click());
let exits = 0;
const render = tables => React.act(()=>root.render(React.createElement(w.view,{tables,onExit:()=>exits++})));

(async () => {
    await render([first,open,{...first,docId:'waiting',phase:'waiting'}]);
    assert.equal(w.document.querySelectorAll('.rk-watch-directory button').length,2);
    await click(el('.rk-watch-directory button'));
    assert.equal(el('.rk-watch-seat[data-active] strong').textContent,'דנה');
    assert.match(el('.rk-watch-seat[data-active]').textContent,/14 אבנים/);
    assert.match(el('.rk-watch-seat[data-position="north"]').textContent,/אוטומטי/);
    assert.equal(el('[data-test-tile="12"]'),null);
    assert.equal(el('[data-test-tile="13"]'),null);
    assert.ok(el('[data-test-tile="4"]'));
    assert.equal(w.document.querySelectorAll('button').length,1,'only the back button is available while watching');
    const drawn = {...first,turnPhase:'discard',discard:[],
        players:{...first.players,dana:{...first.players.dana,handCount:15,picked:[first.discard[0]]}}};
    await render([drawn,open]);
    assert.match(el('.rk-watch-history li').textContent,/דנהמשיכה מערימת ההשלכות/);
    const thrown = {...drawn,turnPhase:'draw',currentTurn:'bot_a',discard:[tile('discard',7)],
        turnStartedAt:Date.now()+1};
    await render([thrown,open]);
    assert.equal(el('.rk-watch-seat[data-active] strong').textContent,'אור');
    assert.match(el('.rk-watch-history li').textContent,/דנההשלכת אבן7/);
    await render([{...thrown,deck:[],discard:[...thrown.discard,tile('second discard',9)],currentTurn:'dana',
        turnStartedAt:thrown.turnStartedAt+1},open]);
    assert.match(el('.rk-watch-history li').textContent,/אורהשלכת אבן9/);
    assert.match(el('.rk-watch-history li:nth-child(2)').textContent,/אורמשיכה מהקופה/);
    await render([{...thrown,phase:'showdown'},draft]);
    assert.equal(el('.rk-watch-table'),null,'finishing ends the owner view at once');
    assert.equal(w.document.querySelectorAll('.rk-watch-directory button').length,1);
    await click(el('.rk-watch-directory button'));
    assert.equal(el('[data-test-tile="11"]'),null,'an uncommitted open-table change is not presented as a move');
    const group = {tiles:[tile('one',1),tile('two',2),tile('three',3)]};
    await render([{...draft,board:[group],turnSnapBoard:[group],currentTurn:'bot_a',turnStartedAt:Date.now()+2}]);
    assert.equal(w.document.querySelectorAll('.rk-watch-meld [data-test-tile]').length,3);
    assert.match(el('.rk-watch-history li').textContent,/דנההנחת אבנים123/);
    await render([]);
    assert.equal(el('.rk-watch-empty').textContent,'אין כרגע שולחנות פעילים');
    await click(el('.rk-watch-action'));
    assert.equal(exits,1);

    w.setAccess({});
    const publicList = (tables,game) => React.act(()=>root.render(React.createElement(w.directory,{tables,game})));
    await publicList([first,open,{...first,docId:'ended',phase:'showdown'},{...first,docId:'waiting',phase:'waiting'}],'rami');
    assert.equal(w.document.querySelectorAll('.rk-active-tables li').length,1);
    assert.match(el('.rk-active-tables li').textContent,/משחק פעיל2\/4/);
    assert.equal(el('.rk-active-tables button'),null,'active rows do not try to seat players');
    assert.doesNotMatch(el('.rk-active-tables').textContent,/דנה|אור|אוטומטי/);
    await publicList([{...first,phase:'showdown'},open],'rami');
    assert.equal(el('.rk-active-tables'),null);
    await publicList([{...first,phase:'showdown'},open],'rummikub');
    assert.equal(w.document.querySelectorAll('.rk-active-tables li').length,1);
    console.log('PASS: owners can follow confirmed moves, all players can see active tables, and finished tables disappear');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
    await React.act(()=>root.unmount());
    w.close();
});
