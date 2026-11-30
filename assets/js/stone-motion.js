/* Animate confirmed changes in local table coordinates. The motion layer never submits a move. */
window.RKStoneMotion = function (surface) {
    let pending = null;
    const stones = () => Array.from(surface.querySelectorAll('.closed-slot button[data-tid]'));
    const bounds = el => {
        if (!el) return null;
        const box = window.RKTable.rect(el.getBoundingClientRect());
        return box.width && box.height ? box : null;
    };
    const reduced = () => document.hidden || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    function prepare(type, id) {
        pending = null;
        if (reduced()) return;
        const hand = stones();
        const source = type === 'discard' ? hand.find(el => el.dataset.tid === String(id)) :
            surface.querySelector(type === 'stock' ? '.closed-stack' : '.closed-discard-face');
        const from = bounds(source);
        if (type !== 'arrange' && !from) return;
        const before = new Map(hand.map(el => [el.dataset.tid, type === 'arrange' ? bounds(el) : null]));
        const size = bounds(surface);
        if (size) pending = {type,id:String(id),before,from,size,at:Date.now()};
    }
    function travel(el, from, duration) {
        const to = bounds(el);
        if (!el?.animate || !from || !to) return;
        const dx = from.left - to.left + (from.width - to.width) / 2;
        const dy = from.top - to.top + (from.height - to.height) / 2;
        if (Math.hypot(dx,dy) < 2) return;
        el.animate([
            { transform:'translate('+dx+'px,'+dy+'px) scale('+Math.min(1.3,from.width/to.width)+')' },
            { transform:'none' }
        ], {duration,easing:'cubic-bezier(.22,.68,.26,1)'});
    }
    function settle(live) {
        if (!pending) return;
        const {type,id,before,from,size,at} = pending;
        const now = bounds(surface);
        if (surface !== live || !now || Math.abs(now.width-size.width)>2 || Math.abs(now.height-size.height)>2 ||
            reduced() || Date.now()-at > 3500) { pending=null; return; }
        if (type === 'arrange') {
            stones().forEach(el=>travel(el,before.get(el.dataset.tid),185));
        } else if (type === 'discard') {
            const pile = surface.querySelector('.closed-discard-face');
            if (pile?.dataset.discardId !== id) return;
            travel(pile,from,240);
        } else {
            const added = stones().filter(el=>!before.has(el.dataset.tid));
            if (!added.length) return;
            if (added.length === 1) travel(added[0].querySelector('.rummy-tile'),from,260);
        }
        pending = null;
    }
    return {prepare,settle,cancel(){pending=null;}};
};
