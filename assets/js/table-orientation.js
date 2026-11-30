// All game coordinates are measured in the displayed table's coordinate system.
(function (win) {
    const root = document.documentElement;
    let active = false, landscape = true, lockOwner = 0, generation = 0;
    const landscapeMedia = win.matchMedia?.('(orientation: landscape)');
    const iPhone = /iPhone|iPod/.test(navigator.userAgent);
    const appleTouch = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const viewport = () => {
        const visual = win.visualViewport;
        if (appleTouch && visual && Math.abs(visual.scale - 1) < 0.01 && visual.width && visual.height) {
            return {w:visual.width, h:visual.height};
        }
        return {w:win.innerWidth, h:win.innerHeight};
    };
    // Safari can dispatch orientationchange before either viewport finishes resizing.
    const sideways = () => root.hasAttribute('data-rk-sideways') && !landscapeMedia?.matches;
    const mobile = () => Math.min(win.innerWidth, win.innerHeight) < 1000 &&
        (navigator.maxTouchPoints > 0 || win.matchMedia?.('(pointer: coarse)').matches);
    const width = () => sideways() ? viewport().h : viewport().w;
    const height = () => sideways() ? viewport().w : viewport().h;
    let settleTimer,frame, lastSize='';
    function sync() {
        if (!active) {root.removeAttribute('data-rk-sideways');return;}
        const {w,h}=viewport();
        const rotate=!!(landscape && mobile() && h>w && !landscapeMedia?.matches);
        root.toggleAttribute('data-rk-sideways',rotate);
        root.style.setProperty('--rk-screen-width',w+'px');
        root.style.setProperty('--rk-screen-height',h+'px');
        const size=[w,h,rotate].join('/');
        if(size!==lastSize){lastSize=size;win.dispatchEvent(new Event('rk-table-viewport'));}
    }
    function settledSync(){
        sync();win.cancelAnimationFrame(frame);win.clearTimeout(settleTimer);
        frame=win.requestAnimationFrame(sync);settleTimer=win.setTimeout(sync,380);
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
    let ownedFullscreen = false;
    function canExpand() {
        return !!document.fullscreenEnabled && !!root.requestFullscreen && !win.RKNative &&
            !win.matchMedia?.('(display-mode: standalone)').matches;
    }
    async function expand() {
        if (!mobile() || !canExpand() || document.fullscreenElement) return false;
        try {
            await root.requestFullscreen({navigationUI:'hide'});
            ownedFullscreen = true;
            return true;
        } catch { return false; }
    }
    function exitExpanded() {
        if (ownedFullscreen && document.fullscreenElement === root) document.exitFullscreen().catch(()=>{});
        ownedFullscreen = false;
    }

    // The visual follows the finger in table coordinates. Drop targets still use
    // the original pointer coordinates, including when the page is rotated.
    let stopPreview = null;
    function previewTile(e, tile, color) {
        if (e.pointerType !== 'touch' || !tile) return;
        stopPreview?.();
        const bubble = document.createElement('div');
        bubble.className = 'rk-finger-preview';
        bubble.setAttribute('aria-hidden','true');
        const face = document.createElement('span');
        face.textContent = tile.val === '☻' ? '🤡' : String(tile.val);
        face.style.color = color;
        bubble.append(face);
        document.body.append(bubble);
        root.setAttribute('data-rk-touch-drag','');
        const id = e.pointerId;
        function position(ev) {
            if (ev.pointerId !== id) return;
            const p = point(ev.clientX,ev.clientY);
            const w = bubble.offsetWidth, h = bubble.offsetHeight;
            const fitsAbove = p.y >= h+24;
            const x = fitsAbove ? p.x-w/2 : p.x < width()/2 ? p.x+28 : p.x-w-28;
            const y = fitsAbove ? p.y-h-22 : p.y-h/2;
            bubble.style.transform = 'translate3d('+Math.max(3,Math.min(width()-w-3,x))+'px,'+
                Math.max(3,Math.min(height()-h-3,y))+'px,0)';
        }
        function finish(ev) {
            if (ev?.pointerId != null && ev.pointerId !== id) return;
            win.removeEventListener('pointermove',position,true);
            win.removeEventListener('pointerup',finish,true);
            win.removeEventListener('pointercancel',finish,true);
            win.removeEventListener('blur',finish);
            root.removeAttribute('data-rk-touch-drag');
            stopPreview = null;
            if (ev?.type === 'pointerup' && !win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
                bubble.classList.add('released');
                win.setTimeout(()=>bubble.remove(),110);
            } else bubble.remove();
        }
        position(e);
        stopPreview = finish;
        win.addEventListener('pointermove',position,true);
        win.addEventListener('pointerup',finish,true);
        win.addEventListener('pointercancel',finish,true);
        win.addEventListener('blur',finish);
    }
    function enter() {
        active = true;
        root.setAttribute('data-rk-table','');
        root.toggleAttribute('data-rk-iphone', iPhone);
        win.addEventListener('resize', settledSync);
        win.visualViewport?.addEventListener('resize', settledSync);
        landscapeMedia?.addEventListener?.('change', settledSync);
        win.addEventListener('pageshow', settledSync);
        win.addEventListener('orientationchange', settledSync);
        win.screen.orientation?.addEventListener?.('change', settledSync);
        choose(true);
        return () => {
            stopPreview?.();
            active = false;
            root.removeAttribute('data-rk-table');
            root.removeAttribute('data-rk-iphone');
            ++generation;
            release();
            sync();
            win.removeEventListener('resize', settledSync);
            win.visualViewport?.removeEventListener('resize', settledSync);
            landscapeMedia?.removeEventListener?.('change', settledSync);
            win.removeEventListener('pageshow', settledSync);
            win.cancelAnimationFrame(frame);win.clearTimeout(settleTimer);lastSize='';
            root.style.removeProperty('--rk-screen-width');root.style.removeProperty('--rk-screen-height');
            win.removeEventListener('orientationchange', settledSync);
            win.screen.orientation?.removeEventListener?.('change', settledSync);
        };
    }
    function point(x, y) { return sideways() ? {x:y, y:viewport().w-x} : {x,y}; }
    function rect(r) {
        return sideways() && r ? {left:r.top, right:r.bottom, top:viewport().w-r.right,
            bottom:viewport().w-r.left, width:r.height, height:r.width} : r;
    }
    win.RKTable = {enter, choose, canExpand, expand, exitExpanded, previewTile, width, height, point, rect, mobile, iPhone};
})(window);
