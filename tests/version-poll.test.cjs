const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname,'..');
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
const script = html.match(/window\.__APP_VER = '[^']+';[\s\S]*?\n        \}\)\(\);/)[0];
const version = fs.readFileSync(path.join(root,'version.txt'),'utf8').trim();

test('check at launch, retain invitation and account URL, defer a new release during play',async()=>{
  let requests=0, finish;
  const destinations=[];
  const document={hidden:false,addEventListener(){}};
  const window={addEventListener(){},location:{href:'https://example.com/?agent=A#table',replace:u=>destinations.push(u)}};
  vm.runInNewContext(script,{window,document,navigator:{},URL,setInterval(){},fetch(url,opts){
    assert.equal(url,'./version.txt');assert.equal(opts.cache,'no-store');requests++;
    return new Promise(done=>{finish=v=>done({ok:true,text:async()=>v});});
  }});
  assert.equal(requests,1);assert.equal(window.__APP_VER,version);
  await window.__rkCheckUpdate();assert.equal(requests,1);
  finish(version);await window.__rkFirstCheck;
  const newer='v'+(Number(version.slice(1))+1);
  const second=window.__rkCheckUpdate();window.__inLiveGame=true;finish(newer);await second;
  await window.__rkCheckUpdate();assert.equal(requests,2);assert.deepEqual(destinations,[]);
  window.__inLiveGame=false;
  const third=window.__rkCheckUpdate();finish('v1');await third;assert.deepEqual(destinations,[]);
  const fourth=window.__rkCheckUpdate();finish(newer);await fourth;
  assert.deepEqual(destinations,['https://example.com/?agent=A&_rk='+newer+'#table']);
});
