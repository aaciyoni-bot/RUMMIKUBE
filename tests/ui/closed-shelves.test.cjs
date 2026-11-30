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
 // Dragging the natural red 4 into 2–3–joker–5–6 redeems that joker.
 async function jokerDrop(order, from, x, expected, {color='red', value=4, cancel=false}={}) {
   const ids=['two','three','joker','five','six','four'];
   const values=[2,3,'☻',5,6,value];
   const tiles=Object.fromEntries(ids.map((id,i)=>[id,{id,val:values[i],color:id==='four'?color:'red'}]));
   const initial=Array(14).fill(null);
   order.forEach((id,i)=>initial[i+7]=id);
   initial[from]='four';
   function Run(){const [slots,setSlots]=React.useState(initial);return React.createElement(w.Shelf,{slots,columns:7,tiles,canDiscard:true,onDiscard:id=>discarded.push(id),onArrange:setSlots});}
   await React.act(()=>root.render(React.createElement(Run)));
   w.document.querySelectorAll('.closed-shelf-row').forEach((row,i)=>{row.getBoundingClientRect=()=>({left:0,right:700,width:700,top:100*i,bottom:100*(i+1)});});
   await move('four',x,150,{end:cancel?'pointercancel':'pointerup'});
   assert.equal(w.document.querySelectorAll('[data-tid]').length,6);
   assert.deepEqual([...w.document.querySelectorAll('.closed-shelf-row')[1].querySelectorAll('[data-tid]')].map(el=>el.dataset.tid),expected);
   if(!expected.includes('joker')){
     assert.ok(!tile('joker').hasAttribute('data-meld'));
     if(from<7)assert.equal(index('joker'),from);
     assert.ok(expected.every(id=>tile(id).hasAttribute('data-meld')));
   }
   assert.deepEqual(discarded,['c']);
 }
 const before=['two','three','joker','five','six'], natural=['two','three','four','five','six'];
 await jokerDrop(before,2,250,natural);
 await jokerDrop(before,2,305,natural);
 await jokerDrop(before,2,195,natural);
 await jokerDrop(['two','three','joker','four','five','six'],10,250,natural);
 await jokerDrop(before,2,250,before,{cancel:true});
 await jokerDrop(before,2,250,['two','three','four','joker','five','six'],{color:'blue'});
 await jokerDrop(before,2,495,[...before,'four'],{value:7});
 // The loose orange/red tens move together. The black ten past the gap stays put.
 async function holdPair(values,colors,anchor,paired) {
   const ids=['left','right','apart'];
   const tiles=Object.fromEntries(ids.map((id,i)=>[id,{id,val:values[i],color:colors[i]}]));
   const initial=Array(14).fill(null);initial[2]='left';initial[3]='right';initial[5]='apart';
   function Pair(){const [slots,setSlots]=React.useState(initial);return React.createElement(w.Shelf,{slots,columns:7,tiles,canDiscard:true,onDiscard:id=>discarded.push(id),onArrange:setSlots});}
   await React.act(()=>root.render(React.createElement(Pair)));
   w.document.querySelectorAll('.closed-shelf-row').forEach((row,i)=>{row.getBoundingClientRect=()=>({left:0,right:700,width:700,top:100*i,bottom:100*(i+1)});});
   const el=tile(anchor);const x=(index(anchor)+.5)*100;
   await React.act(()=>event(el,'pointerdown',x,50));
   await React.act(()=>new Promise(r=>setTimeout(r,330)));
   assert.equal(w.document.querySelectorAll('[data-held]').length,paired?2:1);
   assert.equal(w.document.querySelectorAll('[data-meld]').length,0,'a held pair is not a completed meld');
   await React.act(()=>event(el,'pointermove',x,150));await React.act(()=>event(el,'pointerup',x,150));
   assert.equal(index('apart'),5);assert.equal(index(anchor),anchor==='left'?9:10);
   if(paired)assert.deepEqual([index('left'),index('right')],[9,10]);
   else assert.equal(index('right'),3);
   assert.equal(w.document.querySelectorAll('[data-held]').length,0);
   assert.deepEqual(discarded,['c']);
 }
 await holdPair([10,10,10],['orange','red','black'],'left',true);
 await holdPair([10,10,10],['orange','red','black'],'right',true);
 await holdPair([4,5,6],['red','red','red'],'right',true);
 await holdPair([4,5,6],['red','blue','red'],'left',false);
 // On iPhone the wooden lip below the last row must still accept the tile.
 w.RKTable.iPhone=true; w.inkOf=color=>color;
 await React.act(()=>root.render(React.createElement(Game,{key:'iphone'})));
 const rack=w.document.querySelector('.closed-rack');
 rack.getBoundingClientRect=()=>({left:0,right:700,top:0,bottom:208,width:700,height:208});
 rack.querySelectorAll('.closed-shelf-row').forEach((row,i)=>{
   row.getBoundingClientRect=()=>({left:0,right:700,width:700,top:i*100,bottom:(i+1)*100});
 });
 const fire=(node,type,x,y)=>{
   const e=new w.Event(type,{bubbles:true,cancelable:true});
   Object.assign(e,{pointerId:2,pointerType:'touch',clientX:x,clientY:y,isPrimary:true,button:0});
   node.dispatchEvent(e);
 };
 await React.act(()=>fire(tile('x'),'pointerdown',450,50));
 await React.act(()=>fire(rack,'pointermove',550,220));
 assert.equal(rack.querySelector('[data-landing]').dataset.slot,'12');
 await React.act(()=>fire(rack,'pointerup',550,220));
 assert.equal(index('x'),12);
 assert.deepEqual(discarded,['c']);
 await React.act(()=>root.unmount());w.close();console.log('PASS: 777 snaps onto one shelf, tile edges insert between neighbors, pointer cancellation is lossless, and only tapping discards');
})().catch(e=>{console.error(e);w.close();process.exitCode=1;});
