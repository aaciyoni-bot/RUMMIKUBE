const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const babel = require('@babel/core');
const React = require('react');
const ReactDOM = {...require('react-dom'),...require('react-dom/client')};

const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const jsx = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1]
    .replace(/const root = ReactDOM.createRoot[\s\S]*$/, 'window.DemoTest={DemoGames, GuestLobby, AuthView, GuestWalletForm, GuestNicknameForm, deviceGuestKey, newDemo, demoComputerTurn, validateGroup};');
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
    const {DemoGames, GuestLobby, AuthView, GuestWalletForm, GuestNicknameForm, deviceGuestKey, newDemo, demoComputerTurn} = w.DemoTest;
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
        return React.createElement(AuthView, {onGuest:() => setScreen('guest'), onDemo:() => setScreen('demo')});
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
    let token;
    let done = false;
    w.fb = {auth:{}, functions:{},
        httpsCallable: (_, name) => async data => {
            assert.equal(name, 'rkGuestWallet');
            payload = data;
            return {data:{amount:25, token:'test-token'}};
        },
        signInWithCustomToken: async (_, value) => {token = value;},
    };
    function AccountEntry() {
        const [mode, setMode] = React.useState('login');
        return React.createElement(GuestWalletForm, {
            key:mode,
            mode,
            onSwitch:() => setMode(mode === 'login' ? 'redeem' : 'login'),
            onDone:() => {done = true;},
        });
    }
    await React.act(() => root.render(React.createElement(AccountEntry)));
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'כניסה לחשבון קיים');
    assert.ok(w.document.querySelector('.rk-auth-brand img'));
    assert.equal(w.document.querySelector('input[name="password"]').autocomplete, 'current-password');
    assert.equal(w.document.querySelector('input[name="code"]'), null);
    w.document.querySelector('input[name="username"]').value = 'previous-player';
    await click('יצירת חשבון עם קוד צ׳יפים');
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'יצירת חשבון עם קוד צ׳יפים');
    assert.equal(w.document.querySelector('input[name="password"]').autocomplete, 'new-password');
    assert.equal(w.document.querySelector('input[name="username"]').value, '');
    for (const [name,value] of Object.entries({username:'demoPlayer',password:'test-password',code:'EXAMPLE'})) {
        w.document.querySelector('input[name="'+name+'"]').value = value;
    }
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(payload.username, 'demoPlayer');
    assert.equal(payload.code, 'EXAMPLE');
    assert.equal(token, 'test-token');
    assert.ok(done);
    done = false;
    w.fb.signInWithCustomToken = async () => {throw new Error('network');};
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.match(w.document.querySelector('[role="alert"]').textContent, /קוד הצ׳יפים מומש.*כניסה עם שם משתמש/);
    assert.equal(done, false);
    w.fb.signInWithCustomToken = async (_, value) => {token = value;};
    await React.act(() => root.render(React.createElement(GuestWalletForm, {mode:'signup', onDone:() => {done = true;}})));
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'יצירת חשבון');
    assert.equal(w.document.querySelector('input[name="code"], input[type="tel"], input[type="email"]'), null);
    w.document.querySelector('input[name="username"]').value = 'newPlayer';
    w.document.querySelector('input[name="password"]').value = 'test-password';
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(payload.op, 'signup');
    assert.equal(payload.username, 'newPlayer');
    assert.ok(done);
    let chosenNickname;
    await React.act(() => root.render(React.createElement(GuestNicknameForm, {onSave:async name => {chosenNickname = name;}})));
    assert.equal(w.document.querySelector('.rk-auth h1').textContent, 'בחרו שם או כינוי שחקן');
    const nickname = w.document.querySelector('input[name="nickname"]');
    assert.equal(w.document.querySelectorAll('input').length, 1);
    assert.equal(nickname.autocomplete, 'nickname');
    nickname.value = '  ג׳וני 7  ';
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(chosenNickname, 'ג׳וני 7');
    await React.act(() => root.unmount());
    w.close();
    console.log('PASS: entry without an account, both demo modes, tile conservation and voucher form.');
})().catch(error => {console.error(error); w.close(); process.exitCode = 1;});
