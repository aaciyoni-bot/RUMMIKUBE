const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {JSDOM} = require('jsdom'), babel = require('@babel/core');
const w = new JSDOM('<div id="root"></div>', {url:'https://example.test/',runScripts:'outside-only',pretendToBeVisual:true}).window;
global.window=w;global.document=w.document;Object.defineProperty(global,'navigator',{value:w.navigator,configurable:true});
global.IS_REACT_ACT_ENVIRONMENT=true;
const React=require('react'),{createRoot}=require('react-dom/client');
w.React=React;w.MeldLayout=require('../../assets/js/meld-layout.js');w.validateGroup=require('../../functions/ramiBrain.js').validateGroup;
w.eval(fs.readFileSync(require('node:path').join(__dirname,'../../assets/js/table-orientation.js'),'utf8'));
const html=fs.readFileSync(path.join(__dirname,'../../index.html'),'utf8');
const component=html.slice(html.indexOf('        function RamiShelfRack('),html.indexOf('        function GameSoundControls('));
w.eval(babel.transformSync('const {useState,useEffect,useRef}=React;const RamiTile=({tile})=><span>{tile.val}</span>;'+component+';window.Shelf=RamiShelfRack;', {plugins:[require('@babel/plugin-transform-react-jsx')]}).code);
const hand=[['a',7,'red'],['b',7,'blue'],['c',7,'black'],['x',11,'blue']].map(([id,val,color])=>({id,val,color}));
const root=createRoot(w.document.getElementById('root')),discarded=[],cues=[];
w.GameAudio={play:cue=>cues.push(cue)};
const tile=id=>w.document.querySelector('[data-tid="'+id+'"]');
const index=id=>Number(tile(id).closest('[data-slot]').dataset.slot);
const event=(el,type,x,y)=>{const e=new w.Event(type,{bubbles:true});Object.assign(e,{clientX:x,clientY:y,pointerId:1,isPrimary:true,button:0});el.dispatchEvent(e);};
function Game(){const [slots,setSlots]=React.useState(['a','b','c',null,'x',null,null,null,null,null,null,null,null,null]);return React.createElement(w.Shelf,{slots,columns:7,tiles:Object.fromEntries(hand.map(t=>[t.id,t])),canDiscard:true,onDiscard:id=>discarded.push(id),onArrange:setSlots});}
(async()=>{
 await React.act(()=>root.render(React.createElement(Game)));
 w.document.querySelectorAll('.closed-shelf-row').forEach((row,i)=>{row.getBoundingClientRect=()=>({left:0,right:700,width:700,top:100*i,bottom:100*(i+1)});});
 async function move(id,x,y,{hold=false,end='pointerup'}={}){
   const el=tile(id),i=index(id);
   await React.act(()=>event(el,'pointerdown',(i%7+.5)*100,(Math.floor(i/7)+.5)*100));
   if(hold)await React.act(()=>new Promise(resolve=>setTimeout(resolve,340)));
   await React.act(()=>event(el,'pointermove',x,y));await React.act(()=>event(el,end,x,y));
 }
 assert.ok(tile('a').hasAttribute('data-meld'));assert.equal(tile('x').hasAttribute('data-meld'),false);
 await move('b',275,165,{hold:true});
 assert.deepEqual(cues,['pick','placeGroup']);
 assert.deepEqual(['a','b','c'].map(index),[8,9,10],'grabbing the middle 7 keeps offsets and all three pieces on one shelf');
 for(const id of ['a','b','c'])assert.equal(tile(id).style.transform,'','no released tile retains a fractional translation');
 await move('x',698,199);assert.equal(index('x'),13,'off-centre pointer snaps to the last slot');
 await move('x',155,120,{end:'pointercancel'});assert.equal(index('x'),13);
 await move('x',920,209);assert.equal(index('x'),13,'dragging off the rack is cancelled');
 await move('x',150,186);assert.equal(index('x'),7);assert.equal(index('a'),8,'inserting keeps neighboring tiles together');
 assert.deepEqual(discarded,[],'moving tiles never discards');
 const el=tile('c');await React.act(()=>{event(el,'pointerdown',350,150);event(el,'pointerup',350,150);});
 assert.deepEqual(discarded,['c']);assert.equal(w.document.querySelectorAll('[data-tid]').length,4);
 // The bottom shelf in the reported portrait hand: blue ten, yellow ten, then joker.
 async function tensDrop(x,edge,from=7) {
   const pieces=[['blue10',10,'blue'],['yellow10',10,'orange'],['red10',10,'red'],['joker','☻','black']];
   const tiles=Object.fromEntries(pieces.map(([id,val,color])=>[id,{id,val,color}]));
   const initial=Array(21).fill(null);initial[17]='blue10';initial[18]='yellow10';initial[19]='joker';initial[from]='red10';
   function Tens(){const [slots,setSlots]=React.useState(initial);return React.createElement(w.Shelf,{slots,columns:7,tiles,canDiscard:true,onDiscard:id=>discarded.push(id),onArrange:setSlots});}
   await React.act(()=>root.render(React.createElement(Tens)));
   w.document.querySelectorAll('.closed-shelf-row').forEach((row,i)=>{row.getBoundingClientRect=()=>({left:0,right:700,width:700,top:100*i,bottom:100*(i+1)});});
   const red=tile('red10');
   await React.act(()=>event(red,'pointerdown',(from%7+.5)*100,(Math.floor(from/7)+.5)*100));
   await React.act(()=>event(red,'pointermove',x,251));
   assert.equal(w.document.querySelector('[data-insert]').dataset.insert,edge);
   const landing=Number(w.document.querySelector('[data-landing]').dataset.slot);
   await React.act(()=>event(red,'pointerup',x,251));
   const order=[...w.document.querySelectorAll('.closed-shelf-row')[2].querySelectorAll('[data-tid]')].map(t=>t.dataset.tid);
   assert.deepEqual(order,['blue10','red10','yellow10','joker']);
   assert.equal(index('red10'),landing,'drop matches the actual preview slot');
   assert.equal(cues.at(-1),'place');
   for(const id of order.slice(0,3))assert.ok(tile(id).hasAttribute('data-meld'));
   assert.equal(w.document.querySelectorAll('[data-insert]').length,0);
   assert.deepEqual(discarded,['c']);
 }
 await tensDrop(398,'right');
 await tensDrop(405,'left');
 await tensDrop(405,'left',20);
 await React.act(()=>root.unmount());w.close();console.log('PASS: 777 snaps onto one shelf, tile edges insert between neighbors, pointer cancellation is lossless, and only tapping discards');
})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
