const {test}=require('node:test');
const assert=require('node:assert/strict'), vm=require('node:vm'), fs=require('node:fs'), path=require('node:path');
function surface() {
    const animation=[];
    const node=(x,dataset={})=>({dataset,getBoundingClientRect:()=>({left:x,top:10,width:40,height:54}),animate:(_,o)=>animation.push(o.duration)});
    const tile=id=>{const face=node(240);return {...face,dataset:{tid:id},querySelector:()=>face};};
    const stones=[tile('old')], pile=node(130,{discardId:'exposed'}),stock=node(80);
    const view={...node(0),querySelectorAll:()=>stones,querySelector:sel=>sel==='.closed-stack'?stock:pile};
    const document={hidden:false},window={RKTable:{rect:r=>r},matchMedia:()=>({matches:false})};
    vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../assets/js/stone-motion.js'),'utf8'),{document,window});
    return {stones,pile,tile,view,animation,document,motion:window.RKStoneMotion(view)};
}
test('one new tile animates from the stock or exposed pile only once',()=>{
    for(const type of ['stock','pile']) {
        const s=surface();s.motion.prepare(type);s.motion.settle(s.view);assert.deepEqual(s.animation,[]);
        s.stones.push(s.tile('new'));s.motion.settle(s.view);s.motion.settle(s.view);
        assert.deepEqual(s.animation,[260]);
    }
});
test('a rejected action or an old discard never animates a different tile',()=>{
    const s=surface();s.motion.prepare('discard','old');s.motion.settle(s.view);
    s.motion.cancel();s.pile.dataset.discardId='old';s.motion.settle(s.view);assert.deepEqual(s.animation,[]);
    s.motion.prepare('discard','old');s.motion.settle(s.view);assert.deepEqual(s.animation,[240]);
});
test('returning to the table or the tab becoming hidden cancels an outstanding gesture',()=>{
    const s=surface();s.motion.prepare('stock');s.stones.push(s.tile('new'));s.motion.settle(null);
    s.motion.settle(s.view);assert.deepEqual(s.animation,[]);
    s.motion.prepare('stock');s.document.hidden=true;s.stones.push(s.tile('late'));s.motion.settle(s.view);assert.deepEqual(s.animation,[]);
});
