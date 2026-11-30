'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const layout=require('../../assets/js/meld-layout');
const html=fs.readFileSync(require('node:path').join(__dirname,'../../index.html'),'utf8');
const source=html.slice(html.indexOf('        const validateGroup ='),html.indexOf('        const groupPoints ='));
const context={};vm.runInNewContext(source+';this.validate=validateGroup;',context);const validate=context.validate;
let serial=0;const tile=(val,color='blue')=>({id:String(++serial),val,color});
const run=(start,n,color='blue')=>Array.from({length:n},(_,i)=>tile(start+i,color));
const set=(val,n=3)=>['blue','red','black','orange'].slice(0,n).map(c=>tile(val,c));
const fixture=(hand,cols=13)=>({tiles:Object.fromEntries(hand.map(t=>[t.id,t])),slots:[...hand.map(t=>t.id),...Array(Math.max(0,cols-hand.length)).fill(null)]});
{
 const{tiles,slots}=fixture([...run(1,3),...set(9,4)]);
 const out=layout.separate(slots,13,tiles,validate),rec=layout.recognize(out,13,tiles,validate);
 assert.equal(out[3],null,'123 and 9999 must get an automatic gap');
 assert.deepEqual(rec.combos.map(c=>c.n),[3,4]);assert.equal(rec.valid.filter(Boolean).length,7);
 assert.deepEqual(out.filter(Boolean),slots.filter(Boolean),'no tile is lost or reordered');assert.strictEqual(layout.separate(out,13,tiles,validate),out,'normalization settles without a render loop');
}
{
 const{tiles,slots}=fixture([...run(1,3),...set(9,4),...run(5,3,'red'),...set(12)]);
 const rec=layout.recognize(slots,13,tiles,validate);assert.equal(rec.valid.filter(Boolean).length,13);
 assert.deepEqual(rec.combos.map(c=>c.n),[3,4,3,3]);assert.equal(rec.boundaries.filter(Boolean).length,3,'a full row still has visible separators');
 assert.deepEqual(layout.separate(slots,13,tiles,validate),slots);
}
{
 const{tiles,slots}=fixture(run(1,9));assert.deepEqual(layout.recognize(slots,13,tiles,validate).combos.map(c=>c.n),[9],'do not split a valid long run into three triples');
}
{
 const hand=[tile(9),tile(9),tile(9)],{tiles,slots}=fixture(hand);assert.equal(layout.recognize(slots,13,tiles,validate).valid.filter(Boolean).length,0,'duplicate colors cannot form a set');
 const joker={id:'joker',val:'☻',color:'black'},f=fixture([tile(1),joker,tile(3),...set(9,4)]);
 assert.deepEqual(layout.recognize(f.slots,13,f.tiles,validate).combos.map(c=>c.n),[3,4]);
}
{
 const hand=[...run(1,3),...set(9,4)],{tiles}=fixture(hand);const slots=[null,null,null,null,null,hand[0].id,hand[1].id,hand[2].id,...hand.slice(3).map(t=>t.id),null,null];
 const rec=layout.recognize(slots,7,tiles,validate);assert.equal(rec.valid[5],false,'a run cannot cross the shelf boundary');
}
{
  const slots = Object.freeze(['a','b','c',null,'d', null,'e','f','g','h']);
  const move = (from, count, to) => layout.moveOnShelves(slots, from, count, to, 5);
  assert.deepEqual(move(2,1,4), ['a','b','d',null,'c', null,'e','f','g','h']);
  assert.deepEqual(move(2,1,5), ['a','b',null,null,'d', 'c','e','f','g','h']);
  assert.deepEqual(move(0,3,8), ['f','g','h',null,'d', null,'e','a','b','c'], 'whole meld stays on destination shelf even at its right edge');
  assert.deepEqual(move(0,3,5), [null,'e','f',null,'d', 'a','b','c','g','h'], 'a manual gap in the displaced block keeps its place');
  assert.deepEqual(move(0,3,1), [null,'a','b','c','d', null,'e','f','g','h'], 'overlap moving right shifts only the cell being displaced');
  assert.deepEqual(move(7,3,6), ['a','b','c',null,'d', null,'f','g','h','e'], 'overlap moving left preserves every tile');
  assert.strictEqual(move(7,3,9), slots, 'a clamped drop back on the original group is a no-op');
  for (const args of [[3,1,0],[2,2,5],[4,2,6],[0,6,5],[0,0,2],[-1,1,0],[0,1,10],[NaN,1,0],[0,1.5,1]]) {
    assert.strictEqual(move(...args), slots, 'malformed or cross-shelf source leaves the rack untouched');
  }
  const partial = slots.slice(0,7);
  assert.strictEqual(layout.moveOnShelves(partial,0,3,5,5),partial,'short last shelf cannot split a meld');
  for (const invalid of [['a',{},null],['a','a',null]]) {
    assert.strictEqual(layout.moveOnShelves(invalid,0,1,2,3),invalid);
  }
}
console.log('PASS: meld recognition, shelf snapping, overlap, manual gaps, group moves, swaps and tile conservation');

for (const columns of [7,13]) {
  const oldColumns = columns === 7 ? 13 : 7;
  const prefix = Array.from({length:columns-2},()=>tile(1));
  const sevens = set(7);
  const hand = [...prefix,...sevens], ids = hand.map(t=>t.id);
  const tiles = Object.fromEntries(hand.map(t=>[t.id,t]));
  const capacity = columns === 7 ? 21 : 26;
  const oldSlots = ids.concat(Array((oldColumns - ids.length % oldColumns) % oldColumns).fill(null));
  const sorted = layout.packShelves([{ids:prefix.map(t=>t.id),keep:false},{ids:sevens.map(t=>t.id)}],columns,capacity);
  const rotated = layout.reflowShelves(oldSlots,oldColumns,columns,capacity,tiles,validate);
  for (const slots of [sorted,rotated]) {
    const first = slots.indexOf(sevens[0].id);
    assert.equal(slots.length,capacity);
    assert.deepEqual(slots.filter(Boolean),ids,'manual tile order survives reflow');
    assert.deepEqual(slots.slice(first,first+3),sevens.map(t=>t.id));
    assert.equal(Math.floor(first/columns),Math.floor((first+2)/columns),'7-7-7 stays level on the same shelf');
    assert.equal(layout.recognize(slots,columns,tiles,validate).valid[first],true);
  }
  const singles = Array.from({length:15},(_,i)=>({ids:['single-'+i]}));
  const dense = layout.packShelves(singles,columns,capacity);
  assert.equal(dense.length,capacity,'optional separators never spill a sortable hand into a new shelf');
  assert.deepEqual(dense.filter(Boolean),singles.flatMap(block=>block.ids));
}

{
 const groups=[
   {id:'old',x:50,y:50,tiles:run(3,3)},
   {id:'manual',placement:{x:.643,y:.713},tiles:run(6,4)},
   {id:'same',placement:{x:.643,y:.713},tiles:run(4,3)}
 ];
 for (const [width,height] of [[900,320],[450,170],[250,105]]) {
   const layoutResult=layout.sharedBoard(groups,width,height,42,45);
   const boxes=[...layoutResult.boxes.values()], manual=layoutResult.boxes.get('manual');
   assert.ok(Math.abs(manual.left+manual.width/2-Math.min(width-4-manual.width/2,width*.643))<.001);
   assert.ok(Math.abs(manual.top+manual.height/2-height*.713)<.001);
   for(const box of boxes){
     assert.ok(box.left>=0 && box.left+box.width<=width && box.top>=0 && box.top+box.height<=layoutResult.height);
     for(const other of boxes.filter(b=>b!==box))
       assert.ok(box.left+box.width<=other.left || other.left+other.width<=box.left || box.top+box.height<=other.top || other.top+other.height<=box.top);
   }
 }
}

{
  const insert=layout.insertOnShelf;
  // All possible source and target positions on two small, variably occupied shelves.
  for (let mask=1;mask<256;mask++) {
    const hand=Object.freeze(Array.from({length:8},(_,i)=>mask & (1<<i) ? i+1 : null));
    for(let from=0;from<8;from++) for(let to=0;to<8;to++) for(const after of [false,true]) {
      if(hand[from]==null) continue;
      const result=insert(hand,from,to,4,after);
      assert.deepEqual([...result].sort(),[...hand].sort(),'one copy of every tile');
      assert.equal(Math.floor(result.indexOf(hand[from])/4),Math.floor(to/4));
      const base=to-to%4, before=hand.slice(base,base+4).filter(id=>id!=null && id!==hand[from]);
      const retained=result.slice(base,base+4).filter(id=>id!=null && id!==hand[from]);
      assert.deepEqual(retained,before.filter(id=>retained.includes(id)),'every remaining neighbor keeps its order');
      if(from!==to && hand[to]!=null && retained.includes(hand[to])) {
        assert.equal(result.indexOf(hand[from])-result.indexOf(hand[to]),after?1:-1);
      }
    }
  }
}

{
  const groups = Array.from({length:26}, (_,i)=>({id:'group'+i,tiles:Array.from({length:4},(_,n)=>({id:4*i+n}))}));
  for (const [width,height,tw,th] of [[390,420,46,54],[800,166,46,54],[1100,310,58,67]]) {
    const fit = count => layout.fitSharedBoard(groups.slice(0,count),width,height,tw,th);
    const full = fit(26), sparse = fit(3);
    assert.equal(sparse.scale,1);
    assert.ok(full.scale < sparse.scale);
    assert.equal(full.boxes.size,26);
    assert.equal(full.height,height,'104 tiles fit on the playable surface');
    assert.equal(full.width,width);
    for (let i=1; i<=26; i++) {
      const current = fit(i);
      assert.ok(current.scale<=fit(i-1).scale);
      const boxes = [...current.boxes.values()];
      for (const [n,b] of boxes.entries()) {
        assert.ok(b.left>=0 && b.top>=0 && b.left+b.width<=width && b.top+b.height<=current.height);
        assert.ok(boxes.slice(n+1).every(o=>b.left+b.width<=o.left || o.left+o.width<=b.left || b.top+b.height<=o.top || o.top+o.height<=b.top));
      }
    }
  }
  const run = [{id:'long', tiles:Array(13).fill(1)}];
  const fit = layout.fitSharedBoard(run,375,400,46,54);
  assert.ok(fit.scale<1 && fit.width===375 && fit.boxes.get('long').width>=13*24);
  const extreme = layout.fitSharedBoard(groups,250,75,46,54);
  assert.ok(extreme.height>75 && extreme.scale*46>=24);
  const anchored = [{...groups[0],placement:{x:.65,y:.6}}];
  const b = layout.fitSharedBoard(anchored,800,300,46,54).boxes.get(anchored[0].id);
  assert.equal(b.left+b.width/2,520); assert.equal(b.top+b.height/2,180);
}
