const fs=require('fs'),path=require('path'),assert=require('node:assert/strict'),{JSDOM}=require('jsdom'),babel=require('@babel/core');
const html=fs.readFileSync(path.join(__dirname,'../../index.html'),'utf8');const jsx=html.match(/<script type="text\/babel">([\s\S]*?)<\/script>/)[1].replace(/const root = ReactDOM.createRoot[\s\S]*$/,'window.AuthTest=AuthView;');
const w=new JSDOM('<div id="root"></div>',{url:'http://localhost/',runScripts:'outside-only',pretendToBeVisual:true}).window;global.window=w;global.document=w.document;Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),ReactDOM={...require('react-dom'),...require('react-dom/client')};w.React=React;w.ReactDOM=ReactDOM;w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});let calls=0;w.fb={auth:{},googleProvider:{},signIn:async()=>{calls++;throw Error('unavailable');},signInWithPopup:async()=>{calls++;throw {code:'auth/network-request-failed'};},signInWithRedirect:async()=>{throw Error('offline');},getRedirectResult:async()=>null};w.eval(babel.transformSync(jsx,{plugins:[[require('@babel/plugin-transform-react-jsx'),{runtime:'classic'}]],compact:false}).code);
const root=ReactDOM.createRoot(w.document.getElementById('root'));
(async()=>{
    const viewport = Object.assign(new w.EventTarget(), {height:780, offsetTop:0, scale:1});
    Object.defineProperty(w, 'visualViewport', {value:viewport});
    const frame = () => new Promise(resolve => w.requestAnimationFrame(resolve));
    await React.act(()=>root.render(React.createElement(w.AuthTest)));
    assert.ok(w.document.querySelector('.auth-card'));
    const button = text => [...w.document.querySelectorAll('button')].find(b=>text.test(b.textContent));
    const google = button(/Google/);
    assert.ok(google);
    await React.act(async()=>google.click());
    assert.equal(calls,1);
    assert.ok(w.document.querySelector('[role=alert]'));
    assert.equal(google.disabled,false);
    await React.act(()=>button(/היכנס כאורח|הכנס כאורח/).click());

    const phone = w.document.querySelector('input[aria-label="מספר טלפון"]');
    const name = w.document.querySelector('input[aria-label="השם שלך"]');
    const pin = w.document.querySelector('input[aria-label="קוד אישי"]');
    assert.ok(phone && name && pin);
    const authPage = w.document.querySelector('.rk-auth-page');
    const setViewport = async (height, offsetTop) => {
        Object.assign(viewport, {height, offsetTop});
        viewport.dispatchEvent(new w.Event('resize'));
        await frame();
    };
    phone.focus();
    await setViewport(390, 70);
    assert.ok(authPage.hasAttribute('data-keyboard-open'));
    assert.equal(authPage.style.getPropertyValue('--auth-visible-height'),'390px');
    assert.equal(authPage.style.getPropertyValue('--auth-visible-top'),'70px');

    const {Simulate} = require('react-dom/test-utils');
    await React.act(()=>{
        for (const [field, text] of [[name,'שחקן בדיקה'],[phone,'0500000000'],[pin,'1234']]) {
            field.value = text;
            Simulate.change(field);
        }
    });
    const steps = [];
    w.fb.httpsCallable = (_, operation) => async () => {
        steps.push(operation);
        if (operation === 'pinAuth') throw {details:{phoneVerificationRequired:true}};
        if (operation === 'otpSend') return {data:{ok:true}};
        throw Error('Unexpected auth operation');
    };
    await React.act(async()=>button(/היכנס \/ הירשם/).click());
    assert.deepEqual(steps, ['pinAuth','otpSend']);
    const otp = w.document.querySelector('input[autocomplete="one-time-code"]');
    assert.ok(otp);
    otp.focus();
    await setViewport(320, 90);
    assert.ok(authPage.hasAttribute('data-keyboard-open'));
    assert.equal(authPage.style.getPropertyValue('--auth-visible-height'),'320px');
    otp.blur();
    await setViewport(780, 0);
    assert.equal(authPage.hasAttribute('data-keyboard-open'),false);
    await React.act(()=>root.unmount());
    w.close();
    console.log('PASS: Google retry, guest form, SMS challenge, and keyboard viewport.');
})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
