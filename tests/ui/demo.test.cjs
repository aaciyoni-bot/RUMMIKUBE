const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const babel = require('@babel/core');
const React = require('react');
const ReactDOM = require('react-dom/client');

const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const jsx = html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1]
    .replace(/const root = ReactDOM.createRoot[\s\S]*$/, 'window.DemoTest={DemoGames, GuestLobby, AuthView, GuestWalletForm, newDemo, demoComputerTurn, validateGroup};');
const w = new JSDOM('<div id="root"></div>', {url:'http://localhost/', runScripts:'outside-only', pretendToBeVisual:true}).window;
global.window = w;
global.document = w.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
w.React = React;
w.ReactDOM = ReactDOM;
w.matchMedia = () => ({matches:false, addEventListener(){}, removeEventListener(){}});
w.RamiBotBrain = require('../../functions/ramiBrain');
w.eval(babel.transformSync(jsx, {plugins:[require('@babel/plugin-transform-react-jsx')]}).code);

function assertTiles(game) {
    const tiles = [...game.racks.flat(), ...game.stock, ...game.pile, ...game.board.flatMap(group => group.tiles)];
    assert.equal(tiles.length, 106);
    assert.equal(new Set(tiles.map(tile => tile.id)).size, 106);
    for (const group of game.board) assert.ok(w.DemoTest.validateGroup(group.tiles));
}

(async () => {
    const {DemoGames, GuestLobby, AuthView, GuestWalletForm, newDemo, demoComputerTurn} = w.DemoTest;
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
    const button = label => [...w.document.querySelectorAll('button')]
        .find(element => (element.getAttribute('aria-label') || element.textContent.trim()) === label);
    const click = label => React.act(() => button(label).click());
    function Entry() {
        const [screen, setScreen] = React.useState('auth');
        if (screen === 'demo') return React.createElement(DemoGames, {onBack:() => setScreen('guest')});
        if (screen === 'guest') return React.createElement(GuestLobby, {onDemo:() => setScreen('demo')});
        return React.createElement(AuthView, {onGuest:() => setScreen('guest'), onDemo:() => setScreen('demo')});
    }
    await React.act(() => root.render(React.createElement(Entry)));
    await click('היכנס כאורח');
    assert.match(w.document.body.textContent, /יתרת צ׳יפים 0/);
    assert.equal(w.document.querySelectorAll('input').length, 0);
    assert.equal(w.document.querySelector('.rk-guest-play h2').textContent, 'רמי ורמי הורדות');
    assert.equal(button('משחקי דמו').closest('.rk-guest-play'), null);
    await click('משחקי דמו');
    await click('רמי');
    assert.equal(w.document.querySelectorAll('.rk-demo-rack button').length, 14);
    assert.doesNotMatch(w.document.body.textContent, /צ׳יפים/);
    await click('משיכת אבן');
    assert.equal(w.document.querySelectorAll('.rk-demo-rack button').length, 15);
    await React.act(() => w.document.querySelector('.rk-demo-rack button').click());
    await click('זריקת האבן');
    assert.equal(w.document.querySelectorAll('.rk-demo-rack .rk-demo-tile').length, 14);
    await click('חזרה למשחקי דמו');
    await click('רמי הורדות');
    await React.act(() => w.document.querySelector('.rk-demo-rack button').click());
    await click('הנחת סדרה');
    await click('סיום תור');
    assert.match(w.document.querySelector('[role="alert"]').textContent, /חוקיות/);
    await click('ביטול מהלכי התור');
    assert.equal(w.document.querySelectorAll('.rk-demo-rack button').length, 14);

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
    await React.act(() => root.render(React.createElement(GuestWalletForm, {mode:'redeem', onDone:() => {done = true;}})));
    for (const [name,value] of Object.entries({username:'demoPlayer',password:'test-password',code:'EXAMPLE'})) {
        w.document.querySelector('input[name="'+name+'"]').value = value;
    }
    await React.act(async () => w.document.querySelector('form').dispatchEvent(new w.Event('submit', {bubbles:true, cancelable:true})));
    assert.equal(payload.username, 'demoPlayer');
    assert.equal(payload.code, 'EXAMPLE');
    assert.equal(token, 'test-token');
    assert.ok(done);
    await React.act(() => root.unmount());
    w.close();
    console.log('PASS: entry without an account, both demo modes, tile conservation and voucher form.');
})().catch(error => {console.error(error); w.close(); process.exitCode = 1;});
