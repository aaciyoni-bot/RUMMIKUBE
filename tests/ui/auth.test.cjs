const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),babel=require('@babel/core');
const html=fs.readFileSync(path.join(__dirname,'../../index.html'),'utf8');const jsx=html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/const root = ReactDOM.createRoot[\s\S]*$/,'window.AuthTest={AuthView,GuestNicknameForm,ClubTermsGate,OwnerBotTarget};');
const w=new JSDOM('<div id="root"></div>',{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true}).window;global.window=w;global.document=w.document;Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),ReactDOM={...require('react-dom'),...require('react-dom/client')};w.React=React;w.ReactDOM=ReactDOM;w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});let calls=0;w.fb={auth:{},googleProvider:{},signIn:async()=>{calls++;throw Error('unavailable');},signInWithPopup:async()=>{calls++;throw {code:'auth/network-request-failed'};},signInWithRedirect:async()=>{throw Error('offline');},getRedirectResult:async()=>null};w.eval(babel.transformSync(jsx,{plugins:[[require('@babel/plugin-transform-react-jsx'),{runtime:'classic'}]],compact:false}).code);
const root=ReactDOM.createRoot(w.document.getElementById('root'));
(async()=>{
    const viewport = Object.assign(new w.EventTarget(), {height:780, offsetTop:0, scale:1});
    Object.defineProperty(w, 'visualViewport', {value:viewport});
    const frame = () => new Promise(resolve => w.requestAnimationFrame(resolve));
    function Entry() {
        const [naming,setNaming] = React.useState(false);
        return naming
            ? React.createElement(w.AuthTest.GuestNicknameForm,{onSave:async()=>{}})
            : React.createElement(w.AuthTest.AuthView,{onGuest:async()=>setNaming(true)});
    }
    await React.act(()=>root.render(React.createElement(Entry)));
    assert.ok(w.document.querySelector('.auth-card'));
    assert.deepEqual(
        [...w.document.querySelectorAll('.auth-card button')].map(b=>b.getAttribute('aria-label') || b.textContent.replace('←','').trim()),
        ['היכנס כאורח','המשך עם Google']
    );
    assert.equal(w.document.querySelector('.auth-card input'),null);
    const button = text => [...w.document.querySelectorAll('button')].find(b=>text.test(b.textContent));
    const google = button(/Google/);
    assert.ok(google);
    await React.act(async()=>google.click());
    assert.equal(calls,1);
    assert.ok(w.document.querySelector('[role=alert]'));
    assert.equal(google.disabled,false);
    await React.act(async()=>button(/היכנס כאורח/).click());
    assert.equal(w.document.querySelectorAll('.auth-card input').length,1);
    const nickname = w.document.querySelector('input[name="nickname"]');
    assert.ok(nickname);
    const authPage = w.document.querySelector('.rk-auth-page');
    const setViewport = async (height, offsetTop) => {
        Object.assign(viewport, {height, offsetTop});
        viewport.dispatchEvent(new w.Event('resize'));
        await frame();
    };
    nickname.focus();
    await setViewport(390, 70);
    assert.ok(authPage.hasAttribute('data-keyboard-open'));
    assert.equal(authPage.style.getPropertyValue('--auth-visible-height'),'390px');
    assert.equal(authPage.style.getPropertyValue('--auth-visible-top'),'70px');

    await setViewport(320, 90);
    assert.ok(authPage.hasAttribute('data-keyboard-open'));
    assert.equal(authPage.style.getPropertyValue('--auth-visible-height'),'320px');
    nickname.blur();
    await setViewport(780, 0);
    assert.equal(authPage.hasAttribute('data-keyboard-open'),false);
    let acceptedUid, offline = true;
    const termsCalls = [];
    w.fb.httpsCallable = () => async request => {
        termsCalls.push(request);
        if (offline) throw Error("offline");
        return {data:{version:request.version,accepted:request.action==="accept"}};
    };
    await React.act(async()=>root.render(React.createElement(w.AuthTest.ClubTermsGate,{
        uid:"member", onAccepted:uid=>{acceptedUid=uid;}
    })));
    assert.ok(w.document.querySelector('[role=alert]'));
    assert.equal(acceptedUid, undefined);
    offline = false;
    await React.act(async()=>button(/ניסיון נוסף/).click());
    const check = w.document.querySelector('input[type=checkbox]');
    const enter = button(/אישור וכניסה/);
    assert.equal(check.checked,false);
    assert.equal(enter.disabled,true);
    assert.ok(!enter.textContent.includes('בוט'));
    assert.ok(!w.document.querySelector('label').textContent.includes('בוט'));
    assert.equal(w.document.querySelector('details'),null);
    assert.ok(!w.document.querySelector('form').textContent.includes('בוט'));
    await React.act(async()=>check.click());
    await React.act(async()=>enter.click());
    assert.equal(acceptedUid,"member");
    assert.deepEqual(termsCalls.map(x=>x.action),['status','status','accept']);
    // A returning player sees only the regular launch splash while checking stored consent.
    let completeStatus;
    const returningCalls=[];
    w.fb.httpsCallable=()=>request=>{
        returningCalls.push(request.action);
        return new Promise(resolve=>{completeStatus=()=>resolve({data:{accepted:true,version:request.version}});});
    };
    function ReturningPlayer(){
        const [uid,setUid]=React.useState(null);
        return uid ? React.createElement('main',null,'לובי') : React.createElement(w.AuthTest.ClubTermsGate,{uid:'returning',onAccepted:setUid});
    }
    await React.act(()=>root.render(React.createElement(ReturningPlayer)));
    assert.ok(w.document.querySelector('.rk-connection.rk-launch-art'));
    assert.equal(w.document.querySelector('form, input[type=checkbox]'),null);
    assert.doesNotMatch(w.document.getElementById('root').textContent,/תקנון|בודקים/);
    await React.act(async()=>completeStatus());
    assert.equal(w.document.getElementById('root').textContent,'לובי');
    assert.deepEqual(returningCalls,['status']);
    // Reloading / mounting again still checks the server without requesting consent again.
    await React.act(()=>root.render(React.createElement(ReturningPlayer,{key:'new-session'})));
    assert.ok(w.document.querySelector('.rk-connection.rk-launch-art'));
    assert.equal(w.document.querySelector('form, input[type=checkbox]'),null);
    await React.act(async()=>completeStatus());
    assert.equal(w.document.getElementById('root').textContent,'לובי');
    assert.deepEqual(returningCalls,['status','status']);
    let setting=80;
    w.fb.httpsCallable = () => async request => {
        if (request.action === 'setTarget') setting=request.target;
        return {data:{target:setting, played:10,wins:8,matchups:[{count:1,humans:3,played:3,wins:1},{count:2,humans:2,played:4,wins:3},{count:1,played:3,wins:2},{count:2,played:0,wins:0},{count:3,played:10,wins:8}]}};
    };
    await React.act(async()=>root.render(React.createElement(w.AuthTest.OwnerBotTarget)));
    const targetInput=w.document.querySelector('input[type=number]');
    assert.equal(targetInput.value,'80');
    assert.ok(w.document.querySelector('form').textContent.includes('8 ניצחונות מתוך 10'));
    assert.ok(w.document.querySelector('form').textContent.includes('בוט אחד מול שחקן · 67% (2 ניצחונות מתוך 3)'));
    assert.ok(w.document.querySelector('form').textContent.includes('שני בוטים מול שחקן · עדיין אין משחקים שהוכרעו'));
    assert.ok(w.document.querySelector('form').textContent.includes('בוט אחד מול שלושה שחקנים · 33%'));
    assert.ok(w.document.querySelector('form').textContent.includes('שני בוטים מול שני שחקנים · 75%'));
    async function adjust(value) {
        await React.act(async()=>{
            Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set.call(targetInput,String(value));
            targetInput.dispatchEvent(new w.Event('input',{bubbles:true}));
        });
        await React.act(async()=>button(/שמירת יעד/).click());
        assert.equal(setting,value);
    }
    await adjust(65);
    await adjust(95);
    await React.act(()=>root.unmount());
    w.close();
    console.log('PASS: two entry choices, Google retry, and nickname keyboard viewport.');
})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
