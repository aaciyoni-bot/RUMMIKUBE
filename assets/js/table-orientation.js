// All game coordinates are measured in the displayed table's coordinate system.
(function (win) {
    const root = document.documentElement;
    let active = false, landscape = true, lockOwner = 0, generation = 0;
    const sideways = () => root.hasAttribute('data-rk-sideways');
    const mobile = () => Math.min(win.innerWidth, win.innerHeight) < 1000 &&
        (navigator.maxTouchPoints > 0 || win.matchMedia?.('(pointer: coarse)').matches);
    const width = () => sideways() ? win.innerHeight : win.innerWidth;
    const height = () => sideways() ? win.innerWidth : win.innerHeight;
    function sync() {
        const rotate = active && landscape && mobile() && win.innerHeight > win.innerWidth;
        if (sideways() !== !!rotate) {
            root.toggleAttribute('data-rk-sideways', !!rotate);
            win.dispatchEvent(new Event('rk-table-viewport'));
        }
    }
    const native = () => win.RKNative?.orientation;
    function release() {
        if (!lockOwner) return;
        lockOwner = 0;
        try { Promise.resolve((native() || win.screen.orientation)?.unlock?.()).catch(() => {}); } catch {}
    }
    async function choose(wide, gesture = false) {
        landscape = wide;
        const token = ++generation;
        sync();
        if (!active || !mobile() || !wide) { release(); return; }
        try {
            const orientation = native() || win.screen.orientation;
            if (!orientation?.lock) return;
            // Many browsers allow rotation locking only while fullscreen. The CSS
            // fallback already gives the table its landscape layout without it.
            if (!native() && !gesture && !document.fullscreenElement &&
                !win.matchMedia?.('(display-mode: standalone)').matches &&
                !win.matchMedia?.('(display-mode: fullscreen)').matches) return;
            lockOwner = token;
            await orientation.lock('landscape');
            if (token !== generation && (!active || !landscape)) {
                if (!lockOwner) lockOwner = token;
                release();
            }
        } catch { if (lockOwner === token) lockOwner = 0; }
    }
    function enter() {
        active = true;
        root.setAttribute('data-rk-table','');
        win.addEventListener('resize', sync);
        win.addEventListener('orientationchange', sync);
        win.screen.orientation?.addEventListener?.('change', sync);
        choose(true);
        return () => {
            active = false;
            root.removeAttribute('data-rk-table');
            ++generation;
            release();
            sync();
            win.removeEventListener('resize', sync);
            win.removeEventListener('orientationchange', sync);
            win.screen.orientation?.removeEventListener?.('change', sync);
        };
    }
    function point(x, y) { return sideways() ? {x:y, y:win.innerWidth-x} : {x,y}; }
    function rect(r) {
        return sideways() && r ? {left:r.top, right:r.bottom, top:win.innerWidth-r.right,
            bottom:win.innerWidth-r.left, width:r.height, height:r.width} : r;
    }
    win.RKTable = {enter, choose, width, height, point, rect, mobile};
})(window);
