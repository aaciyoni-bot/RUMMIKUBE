const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const babel = require('@babel/core');
const React = require('react');
const ReactDOM = {...require('react-dom'),...require('react-dom/client')};

const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const jsx = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1]
    .replace(/const root = ReactDOM.createRoot[\s\S]*$/, 'window.DemoTest={DemoGames, GuestLobby, AuthView, GuestWalletForm, GuestNicknameForm, RackHome, TileResults, deviceGuestKey, newDemo, demoComputerTurn, validateGroup};');
const w = new JSDOM('<div id="root"></div>', {url:'http://localhost/', runScripts:'outside-only', pretendToBeVisual:true}).window;
global.window = w;
global.document = w.document;
Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});
global.IS_REACT_ACT_ENVIRONMENT = true;
w.React = React;
w.ReactDOM = ReactDOM;
w.matchMedia = () => ({matches:false, addEventListener(){}, removeEventListener(){}});
w.RamiBotBrain = require('../../functions/ramiBrain');
for (const file of ['table-orientation.js','meld-layout.js']) {
    w.eval(fs.readFileSync(path.join(__dirname,'../../assets/js',file),'utf8'));
}
w.screen.orientation = {lock:async () => {},unlock() {}};
w.HTMLElement.prototype.scrollIntoView = function () {};
w.eval('let seed=73; Math.random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}');
let remoteAccesses = 0;
w.fb = new Proxy({}, {get() {remoteAccesses++;throw new Error('A practice table accessed Firebase');}});
w.eval(babel.transformSync(jsx, {plugins:[require('@babel/plugin-transform-react-jsx')]}).code);

function assertTiles(game) {
    const tiles = [...game.racks.flat(), ...game.stock, ...game.pile, ...game.board.flatMap(group => group.tiles)];
    assert.equal(tiles.length, 106);
    assert.equal(new Set(tiles.map(tile => tile.id)).size, 106);
    for (const group of game.board) assert.ok(w.DemoTest.validateGroup(group.tiles));
}

(async () => {
    const {DemoGames, GuestLobby, AuthView, GuestWalletForm, GuestNicknameForm, RackHome, TileResults, deviceGuestKey, newDemo, demoComputerTurn} = w.DemoTest;
    const key = deviceGuestKey();
    assert.match(key, /^[0-9a-f]{64}$/);
    assert.equal(deviceGuestKey(), key, 'Guest identity is reused across entries on this browser');
    for (const mode of ['open', 'closed']) {
        let game = newDemo(mode);
        assertTiles(game);
        for (let i = 0; i < 75 && !game.finished; i++) {
            const next = demoComputerTurn(game);
            assert.notEqual(next, game);
            assertTiles(next);
            game = next;
        }
    }

    const root = ReactDOM.createRoot(w.document.getElementById('root'));
    const button = label => [...w.document.querySelectorAll('button')].find(element => {
        const text = element.cloneNode(true);
        text.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
        return (element.getAttribute('aria-label') || text.textContent.trim()) === label;
    });
    const click = label => React.act(() => button(label).click());
    function Entry() {
        const [screen, setScreen] = React.useState('auth');
        if (screen === 'demo') return React.createElement(DemoGames, {onBack:() => setScreen('guest')});
        if (screen === 'guest') return React.createElement(GuestLobby, {onDemo:() => setScreen('demo')});
        return React.createElement(AuthView, {onGuest:() => setScreen('guest')});
    }
    await React.act(() => root.render(React.createElement(Entry)));
    assert.equal(button('משחקי דמו'), undefined);
    await click('היכנס כאורח');
    assert.match(w.document.body.textContent, /יתרת צ׳יפים 0/);
    assert.equal(w.document.querySelectorAll('input').length, 0);
    assert.equal(w.document.querySelector('.rk-guest-play h2').textContent, 'רמי ורמי הורדות');
    assert.equal(button('משחקי דמו').closest('.rk-guest-play'), null);
    await click('משחקי דמו');
    await click('רמי');
    const queryAll = selector => w.document.querySelectorAll(selector);
    assert.equal(queryAll('.closed-room .closed-seat').length, 4);
    assert.equal(queryAll('.closed-room .closed-rack [data-tid]').length, 14);
    assert.doesNotMatch(w.document.body.textContent, /צ׳יפים/);
    await click('משוך אבן');
    assert.equal(queryAll('.closed-room .closed-rack [data-tid]').length, 15);
    await React.act(() => w.document.querySelector('.closed-rack [data-tid]').click());
    assert.equal(queryAll('.closed-room .closed-rack [data-tid]').length, 14);
    await click('חזרה למשחקי דמו');
    await click('רמי הורדות');
    assert.ok(w.document.querySelector('.rummikub-game #felt-board'));
    assert.equal(queryAll('.rummikub-game .rummikub-opponents .pl-avatar').length, 3);
    assert.equal(queryAll('.rummikub-game .rack-slot [data-stone-id]').length, 14);
    await click('סיים תור');
    assert.match(w.document.querySelector('.err-shake').textContent, /לא הורדת אף אבן/);
    await click('משוך אבן');
    assert.equal(queryAll('.rummikub-game .rack-slot [data-stone-id]').length, 15);
    assert.equal(remoteAccesses, 0, 'Practice must neither read from nor write to Firebase');

    let payload;
    let result;
    w.fb = {functions:{},
        httpsCallable: (_, name) => async data => {
            assert.equal(name, 'rkGuestWallet');
            payload = data;
            return {data:{amount:25}};
        },
    };
    await React.act(() => root.render(React.createElement(GuestWalletForm, {onDone:value => {result = value;}})));
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'מימוש קוד צ׳יפים');
    assert.ok(w.document.querySelector('.rk-auth-brand img'));
    assert.equal(w.document.querySelectorAll('input').length, 1);
    w.document.querySelector('input[name="code"]').value = 'EXAMPLE';
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(payload.op, 'redeem');
    assert.equal(payload.code, 'EXAMPLE');
    assert.deepEqual(Object.keys(payload), ['op','code']);
    assert.equal(result.amount, 25);
    let chosenNickname;
    await React.act(() => root.render(React.createElement(GuestNicknameForm, {onSave:async name => {chosenNickname = name;}})));
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'בחרו שם או כינוי שחקן');
    const nickname = w.document.querySelector('input[name="nickname"]');
    assert.equal(w.document.querySelectorAll('input').length, 1);
    assert.equal(nickname.autocomplete, 'nickname');
    nickname.value = '  ג׳וני 7  ';
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(chosenNickname, 'ג׳וני 7');
    const playerId = 'G-123456789ABC';
    const copies = [];
    const toasts = [];
    Object.defineProperty(w.navigator, 'clipboard', {configurable:true, value:{writeText:async value => copies.push(value)}});
    const renderLobby = id => React.act(() => root.render(React.createElement(RackHome, {
        user:{uid:'guest-test', username:chosenNickname, playerId:id, deviceGuest:true},
        tables:[{players:{human:{isBot:false},virtual:{isBot:true}}},{players:{human:{isBot:false},second:{isBot:false},out:{out:true}}}], showToast:(...args) => toasts.push(args),
    })));
    await renderLobby(playerId);
    assert.equal([...w.document.querySelectorAll('.rk-facts dt')].find(e=>e.textContent==='שחקנים בשולחנות פנויים').nextElementSibling.textContent,'2');
    assert.equal(w.document.querySelector('.rk-player-id-value bdi').textContent, playerId);
    await React.act(async () => button('העתקת מזהה שחקן').click());
    assert.deepEqual(copies, [playerId]);
    assert.deepEqual(toasts, [['המזהה הועתק','success']]);
    await renderLobby('');
    assert.equal(button('העתקת מזהה שחקן'), undefined);
    const finishedAt = Math.max(Date.now(), Date.UTC(2026, 11, 4));
    const votes = [];
    w.fb.httpsCallable = (_,operation) => async data => {
        assert.equal(operation,'rkRamiRematch');
        votes.push(data);
        return {data:{state:'voting',serverNow:finishedAt,voted:data.decision==='yes'}};
    };
    await React.act(async () => root.render(React.createElement(TileResults, {
        table:{id:'finished',type:'rami',phase:'showdown',players:{'guest-test':{}},bank:{'guest-test':10},lastResults:{endedAt:finishedAt}},
        uid:'guest-test',showToast:()=>{},
    })));
    assert.ok(button('כן, משחק נוסף'));
    assert.ok(button('לא, סיום'));
    await React.act(async () => button('כן, משחק נוסף').click());
    assert.equal(votes.at(-1).tableId,'finished');
    assert.equal(votes.at(-1).round,finishedAt);
    assert.equal(votes.at(-1).decision,'yes');
    assert.equal(button('כן, משחק נוסף').disabled,true);
    await React.act(async () => button('לא, סיום').click());
    assert.equal(votes.at(-1).decision,'no');
    await React.act(() => root.unmount());
    w.close();
    console.log('PASS: entry without an account, both demo modes, tile conservation and voucher form.');
})().catch(error => {console.error(error); w.close(); process.exitCode = 1;});
