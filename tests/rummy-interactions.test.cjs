'use strict';
// Exercise the actual inline handlers with deterministic DOM, clock and Firebase adapters.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(process.env.RUMMY_HTML_PATH || require('node:path').join(__dirname, '../index.html'), 'utf8');
const tile = id => ({id, val: 7, color: 'red'});
function gesture({rack = [tile('a'), null, tile('b')], board = [], source = 'rack', target = null, group = false, turn = 10} = {}) {
  const listeners = new Map(), frames = new Map();
  let frameId = 0, hits = 0;
  const updates = [], errors = [], cues = [];
  const dragged = source === 'rack' ? rack[0] : board[0].tiles[0];
  const drag = {type: group ? 'group' : 'single', tile: dragged, tiles: board[0]?.tiles,
    source, tileIndex: 0, groupId: board[0]?.id, turnStartedAt: turn, startX: 0, startY: 0};
  const ctx = {
    rack, board, practice: undefined, dragData: drag, dragDataRef: {current: drag}, dragPosRef: {current: {}}, hoverRef: {current:null}, hintRef: {current:null},
    longPressTimer: {current:null}, tableState: {id:'test', currentTurn:'me', turnStartedAt:10, phase:'playing'},
    user:{uid:'me'}, hasDropped:true, srvAuth:true, startIdsSet:new Set(), startRackIds:new Set(board.flatMap(g => g.tiles.map(t=>t.id))),
    startTurnRack:rack, startTurnBoard:board, boardScale:1, hoverTarget:null, settleTmRef:{current:null},
    moveError: groups => groups.every(group => ctx.validateGroup(group.tiles)) ? null : 'invalid',
    submitOnce: action => action(), submitBoard: async () => updates.push('win'),
    liveRef:{current:null}, FIRST_MELD_MIN:30,
    setRack: v=>{ctx.rack=v; updates.push('rack');}, setBoard:v=>{ctx.board=v; updates.push('board');},
    setDragData:v=>{ctx.dragData=v;}, setHoverTarget:v=>{ctx.hoverTarget=v;}, setInsertHint:()=>{},
    setSettleGid:()=>{}, flashError:m=>errors.push(m), showToast:()=>{}, playSnd:name=>cues.push(name), navigator:{},
    setTimeout:()=>1, clearTimeout:()=>{},
    requestAnimationFrame:f=>{frames.set(++frameId,f); return frameId;}, cancelAnimationFrame:id=>frames.delete(id),
    validateGroup:vm.runInNewContext(html.slice(html.indexOf('const validateGroup = (group)'),html.indexOf('const groupPoints = (tiles)'))+';validateGroup'),
    mapInsertAfterSelf:v=>v, boardInsertBeforeId:()=>null, autoSortRun:v=>v,
    newBoardGroup:tiles=>({id:'new-group',tiles}), spliceBefore:(b,_,g)=>b.push(g),
    window:{addEventListener:(n,f)=>listeners.set(n,f),removeEventListener:n=>listeners.delete(n)},
    document:{getElementById:()=>null,elementFromPoint:()=>{hits++;return target ? {closest:()=>({getAttribute:()=>target})} : null;}},
    useEffect:f=>{ctx.cleanup=f();}
  };
  const start=html.indexOf('            useEffect(() => {',html.indexOf('/* ---------- מנוע גרירה'));
  const end=html.indexOf('\n\n',html.indexOf('}, [dragData,',start));
  ctx.document.documentElement={hasAttribute:()=>false};
  vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname,'../assets/js/table-orientation.js'),'utf8'),ctx);
  vm.runInNewContext(html.slice(start,end),ctx);
  return {ctx, listeners, frames, updates, errors, cues, hits:()=>hits,
    emit:async(n,e={clientX:5,clientY:5})=>{await listeners.get(n)?.(e);},
    frame:()=>{const pending=[...frames.values()];frames.clear();pending.forEach(f=>f());}};
}
test('dropping outside a destination preserves exact rack slots',async()=>{
  const g=gesture({rack:[null,tile('a'),tile('b')]});
  g.ctx.dragDataRef.current.tile= g.ctx.rack[1];g.ctx.dragDataRef.current.tileIndex=1;
  const before=JSON.stringify(g.ctx.rack);await g.emit('pointerup');
  assert.equal(JSON.stringify(g.ctx.rack),before);assert.equal(g.updates.length,0);
});
test('pointer cancellation cleans drag state without moving any tiles',async()=>{
  const g=gesture();await g.emit('pointermove');await g.emit('pointercancel');
  assert.equal(g.ctx.dragData,null);assert.equal(g.ctx.dragDataRef.current,null);
  assert.equal(g.frames.size,0);assert.equal(g.updates.length,0);
});
test('window blur cancels a drag',async()=>{const g=gesture();await g.emit('blur');assert.equal(g.ctx.dragDataRef.current,null);});
test('120 pointer events perform one hit test in a frame',async()=>{
  const g=gesture({target:'board-new'});
  for(let i=0;i<120;i++)await g.emit('pointermove',{clientX:i,clientY:i});
  assert.equal(g.hits(),0);assert.equal(g.frames.size,1);g.frame();assert.equal(g.hits(),1);
  assert.equal(g.ctx.dragPosRef.current.x,119);
});
test('full rack rejects a returning board tile without losing it',async()=>{
  const g=gesture({rack:[tile('a'),tile('b')],board:[{id:'g',tiles:[tile('c')]}],source:'board',target:'rack-slot-0'});
  const before=JSON.stringify([g.ctx.rack,g.ctx.board]);await g.emit('pointerup');
  assert.equal(JSON.stringify([g.ctx.rack,g.ctx.board]),before);assert.equal(g.errors.length,1);
});
test('partial capacity rejects a whole returning group atomically',async()=>{
  const g=gesture({rack:[tile('a'),null],board:[{id:'g',tiles:[tile('c'),tile('d')]}],source:'board',group:true,target:'rack-slot-1'});
  const before=JSON.stringify([g.ctx.rack,g.ctx.board]);await g.emit('pointerup');assert.equal(JSON.stringify([g.ctx.rack,g.ctx.board]),before);
});
test('rack swap keeps both tiles',async()=>{
  const g=gesture({target:'rack-slot-2'});await g.emit('pointerup');
  assert.equal(g.ctx.rack[0].id,'b');assert.equal(g.ctx.rack[2].id,'a');
});
test('valid rack-to-board drop conserves tiles and ignores duplicate pointerup',async()=>{
  const g=gesture({target:'board-new'});await g.emit('pointerup');await g.emit('pointerup');
  assert.equal(g.ctx.board.length,1);assert.equal(g.ctx.board[0].tiles[0].id,'a');assert.equal(g.ctx.rack[0],null);
  assert.equal(g.updates.length,2);
});
test('shared board stores the drop point and keeps a moved meld together',async()=>{
  const board=[{id:'original',tiles:[tile('a'),tile('b'),tile('c')]}];
  const g=gesture({board,source:'board',group:true,target:'board-new'});
  const box={left:20,top:40,width:700,height:300,right:720,bottom:340};
  g.ctx.document.getElementById=id=>id==='felt-board'?{getBoundingClientRect:()=>box,scrollTop:15}:null;
  await g.emit('pointerup',{clientX:451,clientY:227});
  assert.equal(g.ctx.board.length,1);
  assert.equal(g.ctx.board[0].id,'original');
  assert.equal(g.ctx.board[0].placement.x,431/700);
  assert.equal(g.ctx.board[0].placement.y,202/300);
  assert.equal(g.ctx.board[0].tiles.map(t=>t.id).join(':'),'a:b:c');
});
test('turn change during a drag cancels the stale move',async()=>{
  const g=gesture({target:'board-new',turn:9});await g.emit('pointerup');assert.equal(g.updates.length,0);
});
test('observer attaches once the loading screen is replaced by the board',()=>{
  let node=null, observed=0, deps;
  const ctx={loading:false,tableState:{phase:'waiting'},tableDocId:'test',document:{getElementById:()=>node},ResizeObserver:class{observe(){observed++;}disconnect(){}},setFeltSize:()=>{},React:{useLayoutEffect:(fn,d)=>{deps=d;fn();}}};
  const from=html.lastIndexOf('            React.useLayoutEffect(() => {',html.indexOf('const ro = new ResizeObserver'));
  const to=html.indexOf('\n\n',from);
  const code=html.slice(from,to);vm.runInNewContext(code,ctx);const first=deps.slice();node={clientWidth:400,clientHeight:200};ctx.tableState.phase='playing';
  // React reruns an effect only when its declared dependencies change.
  ctx.React.useLayoutEffect=(fn,d)=>{if(d.some((v,i)=>!Object.is(v,first[i])))fn();};vm.runInNewContext(code,ctx);
  assert.equal(observed,1);
});

test('open board inserts a stone or a held group at the visible edge',async()=>{
  const tens = ['blue10','yellow10','joker'].map(tile);
  for (const group of [false,true]) {
    const g = gesture({rack:[tile('red10'),tile('black10')],board:[{id:'tens',tiles:tens}],target:'board-group-tens'});
    if (group) Object.assign(g.ctx.dragDataRef.current,{type:'group_from_rack',startIndex:0,tiles:g.ctx.rack.slice()});
    const stones = tens.map((_,i)=>({getBoundingClientRect:()=>({left:i*40,right:(i+1)*40})}));
    const zone = {getAttribute:()=> 'board-group-tens',querySelectorAll:()=>stones};
    g.ctx.document.elementFromPoint=()=>({closest:()=>zone});
    await g.emit('pointerup',{clientX:41,clientY:20});
    assert.deepEqual(Array.from(g.ctx.board[0].tiles,t=>t.id),group
      ? ['blue10','red10','black10','yellow10','joker'] : ['blue10','red10','yellow10','joker']);
    assert.deepEqual(g.cues,[group ? 'placeGroup':'place']);
  }
});
test('repositioning a middle stone in the same meld preserves its identity and other stones',async()=>{
  const pieces=['red','blue','orange','black'].map(tile);
  const g=gesture({source:'board',board:[{id:'tens',tiles:pieces}],target:'board-group-tens'});
  Object.assign(g.ctx.dragDataRef.current,{tile:pieces[1],tileIndex:1});
  const zone={getAttribute:()=> 'board-group-tens',querySelectorAll:()=>pieces.map((_,i)=>({getBoundingClientRect:()=>({left:i*40,right:(i+1)*40})}))};
  g.ctx.document.elementFromPoint=()=>({closest:()=>zone});
  await g.emit('pointerup',{clientX:158,clientY:20});
  assert.equal(g.ctx.board.length,1);
  assert.deepEqual(Array.from(g.ctx.board[0].tiles,t=>t.id),['red','orange','black','blue']);
});

test('dropping on three elevens keeps an incompatible stone beside them',async()=>{
  const set = ['red','blue','black'].map(color=>({id:color+'11',val:11,color}));
  for (const [val,color,opened,joins] of [[4,'orange',true,false],[11,'orange',true,true],[11,'red',true,false],[11,'orange',false,false]]) {
    const incoming={id:'incoming',val,color};
    const g=gesture({rack:[incoming],board:[{id:'elevens',tiles:set}],target:'board-group-elevens'});
    g.ctx.hasDropped=opened;g.ctx.startIdsSet.add('elevens');
    const rect=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
    const zone={getAttribute:()=> 'board-group-elevens',getBoundingClientRect:()=>rect(20,15,128,50),
      querySelectorAll:()=>set.map((_,i)=>({getBoundingClientRect:()=>rect(24+i*40,18,40,44)}))};
    g.ctx.document.elementFromPoint=()=>({closest:()=>zone});
    g.ctx.document.getElementById=id=>id==='felt-board'?{getBoundingClientRect:()=>rect(0,0,640,220)}:null;
    await g.emit('pointerup',{clientX:45,clientY:35});
    assert.equal(g.ctx.board[0].id,'elevens');
    assert.equal(g.ctx.board.length,joins?1:2);
    assert.equal(g.ctx.board[0].tiles.length,joins?4:3);
    assert.equal(g.ctx.validateGroup(g.ctx.board[0].tiles),true);
    if (!joins) {
      assert.deepEqual(Array.from(g.ctx.board[0].tiles,t=>t.id),set.map(t=>t.id));
      assert.deepEqual(Array.from(g.ctx.board[1].tiles,t=>t.id),['incoming']);
      assert.ok(g.ctx.board[1].placement.x>g.ctx.board[0].placement.x);
    }
    assert.equal(g.ctx.rack[0],null);
  }
});
function extract(from,to) { return html.slice(html.indexOf(from),html.indexOf(to,html.indexOf(from))); }
test('two consecutive missed turns shorten only that seat and a manual move restores its clock',()=>{
  const duration=vm.runInNewContext(extract('function openTurnSeconds(', 'function RummyTable(')+';openTurnSeconds',{TURN_SECONDS:60});
  const table={currentTurn:'a',turnSeconds:45,players:{a:{missed:1},b:{missed:2}}};
  assert.equal(duration(table),45);table.currentTurn='b';assert.equal(duration(table),10);
  table.players.b.missed=0;assert.equal(duration(table),45);assert.equal(duration(table,2),10);
});
test('settlement accepts the entire winning rack on the board once and rejects missing, substituted or duplicate stones',()=>{
  const same=vm.runInNewContext(extract('function sameWinningInventory(', 'function openTurnSeconds(')+';sameWinningInventory');
  const rack=[tile('a'),tile('b')], table=[tile('c')];
  assert.ok(same([...rack,...table],[...table,...rack]));
  assert.ok(!same([...rack,...table],[...rack,rack[0]]));
  assert.ok(!same([...rack,...table],[...rack,{...table[0],color:'blue'}]));
  assert.ok(!same([...rack,...table],table));
});
test('expiry commits a legal drop exactly once and draws one penalty on an untouched or invalid turn',async()=>{
  for(const mode of ['legal','untouched','illegal']) {
    const calls=[], original=[tile('a'),tile('b'),tile('c'),tile('d')], end={};
    const ctx={tableDocId:'t',tableState:{phase:'playing',currentTurn:'me',turnStartedAt:22},user:{uid:'me'},handPending:false,
      rack:mode==='untouched'?original:[original[3]],isBoardValid:mode!=='illegal',board:mode==='untouched'?[]:[{id:'g',tiles:original.slice(0,3)}],hasDropped:true,
      startTurnBoard:[],startTurnRackCount:4,startTurnRack:original,submittedTurn:{current:null},turnActedRef:{current:null},timeoutAction:end,
      submitBoard:async()=>calls.push('move'),drawAndPass:async penalty=>calls.push(penalty?'penalty':'draw'),React:{useLayoutEffect:fn=>fn()},flashError:()=>{},showToast:()=>{}};
    vm.runInNewContext(extract('const moveError = (','const submitBoard = async')+
      extract('const submitOnce = async action','const handleNewRound = async')+';this.finish=handleEndTurn;',ctx);
    await Promise.all([end.current(),end.current(),ctx.finish()]);
    assert.deepEqual(calls,[mode==='legal'?'move':'penalty']);
  }
});
test('club player directory pins the signed-in membership while keeping agent, search and role filters',()=>{
  const self={uid:'self',username:'YONYON',status:'approved',role:'manager'};
  const usersList=[{uid:'client',agentUid:'self',status:'approved'},{uid:'other',status:'approved'},self,{uid:'system',isBot:true,status:'approved'},{uid:'await',status:'pending'}];
  const source=extract('const players = usersList.filter','const blockPhoneDirect = async');
  const roster=(canUseCashier,search='',memFilter='all')=>Array.from(vm.runInNewContext(source+';players',{usersList,user:{uid:'self'},canUseCashier,memFilter,search,ROLES:{MANAGER:'manager',AGENT:'agent'}}),p=>p.uid);
  assert.deepEqual(roster(true),['self','client','other']);assert.deepEqual(roster(false),['self','client']);
  assert.deepEqual(roster(true,'yonyon'),['self']);assert.deepEqual(roster(true,'','managers'),['self']);
});
