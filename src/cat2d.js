// The Stick Cat, as a 3D "desktop pet" living on the 2D landing page.
//
// The model and its moves are the real 3D rig (src/mascot/rig.js + anims.js);
// this file is the page physics and the brain:
//   - It stands on the TOP EDGES of page elements (cards, stat tiles, buttons,
//     the scope...). The bottom of the viewport (or the phone dock) is the
//     floor; the viewport sides are climbable walls. Hidden, filtered,
//     not-yet-revealed, shattered or topbar-covered elements are not ground.
//   - It rides its platform as the page scrolls. Scroll hard and it rides it
//     like an elevator; when the scroll stops sharply it gets LAUNCHED.
//   - Grab it (mouse or finger): it dangles from the scruff and swings; let go
//     to drop or throw it. Swept collision, so fast throws can't tunnel.
//   - Reacts to the anvil (src/anvil.js): flattened if hit, falls if its
//     platform is shattered, stands on the resting anvil, looks up when it's
//     held overhead.
//
// Rendering: one small transparent WebGL canvas that follows the cat with a
// CSS transform (orthographic camera), plus DOM bits for the speech bubble,
// Zzz, dizzy stars, speed lines and a contact shadow. three.js and the rig are
// lazy-loaded after the page has loaded, so first paint isn't slowed.
// Respects the "Stop animations" switch (window.__motionStill, 'motionchange')
// and prefers-reduced-motion: a calm frozen sit that still rides the scroll.
//
// Debug: window.__cat2d = { state, cat, platforms, do(name, arg), spawn(x, y), ready, scrollV }
(function () {
    'use strict';
    if (window.__cat2d) return;
    const SCRIPT_SRC = (document.currentScript && document.currentScript.src) || new URL('src/cat2d.js', location.href).href;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isStill = () => reduceMotion || !!window.__motionStill;
    const coarse = window.matchMedia('(hover: none)').matches;
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    const lerp = (a, b, t) => a + (b - a) * t;
    const rand = (a, b) => a + Math.random() * (b - a);
    const ease = (t) => t * t * (3 - 2 * t);
    const now = () => performance.now();

    // ------------------------------------------------------------ viewport
    let W = 0, H = 0, k = 30, catPx = 85, SIDE = 200, R = 2.4, phone = false;
    function measure() {
        W = document.documentElement.clientWidth || window.innerWidth;
        H = document.documentElement.clientHeight || window.innerHeight;
        phone = W < 640;
        catPx = phone ? 60 : 85;
    }
    measure();

    // ------------------------------------------------------------ DOM bits
    const cv = document.createElement('canvas');
    cv.className = 'cat3d';
    cv.setAttribute('aria-hidden', 'true');
    const fx = document.createElement('div');
    fx.className = 'cat3d-fx';
    fx.setAttribute('aria-hidden', 'true');
    fx.innerHTML = '<div class="cat3d-shadow"></div><div class="cat3d-lines"></div><div class="cat3d-stars"><i>&#9733;</i><i>&#9733;</i><i>&#9733;</i></div><div class="cat3d-zzz"><i>z</i><i>z</i><i>z</i></div><div class="cat3d-bubble"></div>';
    const elShadow = fx.querySelector('.cat3d-shadow'), elLines = fx.querySelector('.cat3d-lines');
    const elStars = fx.querySelector('.cat3d-stars'), elZzz = fx.querySelector('.cat3d-zzz'), elBubble = fx.querySelector('.cat3d-bubble');
    let mounted = false;
    function mount() {
        if (mounted) return;
        document.body.appendChild(cv);
        document.body.appendChild(fx);
        mounted = true;
    }

    // ------------------------------------------------------------ platforms
    const SEL = '.project, .cabinet, .stat, .leaf, .about-card, .polaroid, .section-title, .btn, .chip-btn, .tree-when, .scope';
    const NO_GO = '.corner-controls, .mobile-dock.show, .topbar';   // never stand on or over these
    const FLOOR = { floor: true, el: null };
    const ANVIL = { anvil: true, el: null, fixed: true, x1: 0, x2: 0, top: 0, bottom: 0 };
    let plats = [], ceiling = 0, floorY = 0, lastRefresh = 0;
    const isFixedEl = () => false;
    let zones = [];      // viewport rects the cat must keep its body out of
    // Things that are NOT the real page: clones the anvil/lava/chomper make of
    // page elements (they keep classes like .project/.btn, so they'd match SEL
    // and become ghost platforms), overlay layers.
    const OVERLAY = '.anvil-shards, .anvil-shard, .lava-melt, .chomper-spat, .chomper-fx, .escapees-layer, .cat3d-fx';
    let gone = new WeakSet();         // elements known to be destroyed (anvil:shatter)
    let platDirty = true;
    // cheap per-frame check of one element + its ancestors: hidden/masked/heating
    function inlineGone(el) {
        if (!el || !el.isConnected) return true;
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            if (gone.has(n)) return true;
            const st = n.style;
            if (st && (st.visibility === 'hidden' || st.display === 'none' || (st.maskImage && st.maskImage !== 'none') || (st.webkitMaskImage && st.webkitMaskImage !== 'none'))) return true;
            const cl = n.classList;
            if (cl && (cl.contains('lava-hot') || cl.contains('hide'))) return true;
        }
        return false;
    }
    function hiddenEl(el, r) {
        if (r.width < 0.6 * catPx || r.height < 8) return true;
        if (!el.closest('main') || el.closest(OVERLAY)) return true;             // clones / overlays: not real ground
        if (inlineGone(el)) return true;                                        // shattered, melted, being eaten, filtered
        if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
        if (!isFixedEl(el) && el.offsetParent === null) return true;              // display:none (filtered)
        if (el.closest('.topbar') || el.closest('.mobile-dock') || el.closest('.corner-controls')) return true;
        if (el.closest('.reveal') && !el.closest('.reveal').classList.contains('in') && document.documentElement.classList.contains('js')) return true;
        const cs = getComputedStyle(el);
        if (cs.visibility === 'hidden' || +cs.opacity < 0.2) return true;     // shattered by the anvil, faded
        return false;
    }
    function refreshPlatforms(force) {
        const t = now();
        if (!force && !platDirty && t - lastRefresh < 300) return;
        lastRefresh = t; platDirty = false;
        const sy = (window.__sy ? window.__sy() : window.scrollY);
        const tb = document.querySelector('.topbar');
        ceiling = tb ? Math.max(0, tb.getBoundingClientRect().bottom) : 0;
        const dock = (window.__dock ? window.__dock() : document.querySelector('.mobile-dock.show'));
        const dr = dock && dock.getBoundingClientRect();
        floorY = Math.min(H, dr && dr.height > 0 && dr.top > H * 0.5 ? dr.top + 1 : H) - 1;
        zones = [];
        document.querySelectorAll('.corner-controls, .mobile-dock.show').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) zones.push({ x1: r.left - 8, x2: r.right + 8, y1: r.top - 8, y2: r.bottom + 8 });
        });
        const out = [];
        document.querySelectorAll(SEL).forEach((el) => {
            const r = (window.__inkRect ? window.__inkRect(el) : el.getBoundingClientRect());
            if (hiddenEl(el, r)) return;
            const fixed = isFixedEl(el);
            let pad = el.classList.contains('polaroid') ? 6 : 0;
            if (el.classList.contains('section-title') && el.firstElementChild) pad = Math.max(0, el.firstElementChild.getBoundingClientRect().top - r.top);
            out.push({ el, fixed, x1: r.left + 3, x2: r.right - 3, top: (fixed ? r.top : r.top + sy) + pad, bottom: fixed ? r.bottom : r.bottom + sy });
        });
        plats = out;
        if (cat.plat && cat.plat !== FLOOR && cat.plat !== ANVIL) {
            const np = plats.find((q) => q.el === cat.plat.el);
            if (np) cat.plat = np;
            else if (cat.grounded) { cat.plat = null; startFall(0); }
        }
    }
    // Mark the platform list stale when the page changes under the cat.
    if ('MutationObserver' in window) {
        const main = document.querySelector('main');
        const SEL_OR_SECTION = SEL + ', section, main';
        if (main) new MutationObserver((list) => {
            if (platDirty) return;
            for (const m of list) { const t = m.target; if (t.matches && t.matches(SEL_OR_SECTION)) { platDirty = true; return; } }
        }).observe(main, { attributes: true, attributeFilter: ['style', 'class'], subtree: true });
    }
    if ('ResizeObserver' in window) { const main = document.querySelector('main'); if (main) new ResizeObserver(() => { platDirty = true; }).observe(main); }
    window.addEventListener('anvil:shatter', (e) => { const el = e.detail && e.detail.el; if (el) gone.add(el); platDirty = true; });
    window.addEventListener('lava:touch', () => { platDirty = true; });
    window.addEventListener('site:reset', () => { gone = new WeakSet(); setTimeout(() => { platDirty = true; }, 50); });
    function anvilPlat() {
        const a = window.__anvil;
        if (!a || a.held || !a.resting || a.home || !(a.w > 20)) return null;
        ANVIL.x1 = a.x + 4; ANVIL.x2 = a.x + a.w - 4; ANVIL.top = a.y; ANVIL.bottom = a.y + a.h;
        return ANVIL;
    }
    const vTop = (pl, sy = (window.__sy ? window.__sy() : window.scrollY)) => pl === FLOOR ? floorY : (pl.fixed ? pl.top : pl.top - sy);
    const vBottom = (pl, sy = (window.__sy ? window.__sy() : window.scrollY)) => pl === FLOOR ? floorY : (pl.fixed ? pl.bottom : pl.bottom - sy);
    const margin = () => 0.38 * catPx;
    function rangeOf(pl, sy) {
        let a = pl === FLOOR ? margin() : pl.x1, b = pl === FLOOR ? W - margin() : pl.x2;
        const t = vTop(pl, sy), half = 0.45 * catPx;
        for (const z of zones) {
            if (t - catPx * 1.15 > z.y2 || t < z.y1) continue;              // the standing cat doesn't reach the zone
            const zl = z.x1 - half, zr = z.x2 + half;
            if (zr <= a || zl >= b) continue;
            const left = [a, Math.min(b, zl)], right = [Math.max(a, zr), b];
            const lw = left[1] - left[0], rw = right[1] - right[0];
            if (lw <= 0 && rw <= 0) return [a, a - 1];                       // all of it is off-limits
            if (rw <= 0 || (lw > 0 && Math.abs(cat.x - (left[0] + left[1]) / 2) < Math.abs(cat.x - (right[0] + right[1]) / 2))) { a = left[0]; b = left[1]; }
            else { a = right[0]; b = right[1]; }
        }
        return [a, b];
    }
    const x1Of = (pl) => rangeOf(pl)[0];
    const x2Of = (pl) => rangeOf(pl)[1];
    // can stand there: top far enough below the topbar for the whole cat (ears too) and above the floor
    const standable = (pl, sy) => { const r = rangeOf(pl, sy); if (r[1] - r[0] < 0.5 * catPx) return false; if (pl === FLOOR) return true; const t = vTop(pl, sy); return t > ceiling + catPx * 1.12 && t < floorY - 2; };
    // platforms are rebuilt every refresh: look a remembered one up by its element
    const fresh = (pl) => (!pl ? null : pl === FLOOR || pl === ANVIL ? pl : plats.find((q) => q.el === pl.el) || null);
    const allPlats = () => { const a = anvilPlat(); return a ? plats.concat([a, FLOOR]) : plats.concat([FLOOR]); };

    // ------------------------------------------------------------ cat state
    const cat = {
        x: 0, y: 0, vx: 0, vy: 0, face: 1, yaw: 0,
        state: 'none', sid: 0, t: 0, data: {}, plat: null, grounded: false,
        queue: [], spin: 0, spinV: 0, swing: 0, swingV: 0, squash: 1, squashV: 0,
        bbox: { x1: -99, y1: -99, x2: -99, y2: -99, hx: -99, hy: -99, top: 0 }, lookY: 0, lookX: 0,
        offscreenFor: 0, stateAge: 0, bubbleT: 0, starsT: 0, lastLaunch: 0,
        // fights / lava / suit
        flashT: 0, singedT: 0, invulnUntil: 0, hits: 0, lastHitT: 0, patience: 1, angryUntil: 0,
        swipeCool: 0, lavaCool: 0, scanT: 0,
    };
    const GRAV = 2300;
    function setState(s, data = {}) {
        cat.state = s; cat.t = 0; cat.data = data; cat.sid++; cat.stateAge = 0;
    }
    function startFall(vy = 0) {
        cat.grounded = false; cat.plat = null; cat.vy = vy;
        setState('air', {});
    }
    function standOn(pl) {
        cat.plat = pl; cat.grounded = true; cat.vy = 0; cat.vx = 0; cat.y = vTop(pl);
    }
    function say(text, dur = 1.4) {
        const words = ['meow', 'mrrp', 'AWOO', 'mew!', 'nya', 'MEOW'];
        elBubble.textContent = text || words[Math.floor(Math.random() * words.length)];
        cat.bubbleT = dur;
    }

    // ------------------------------------------------------------ tasks / brain
    function next() { const fn = cat.queue.shift(); if (fn) fn(); else decide(); }
    const T = {
        walkTo(x, run) { return () => { const far = Math.abs(x - cat.x) > 2.6 * catPx && !phone; setState(run || far ? 'run' : 'walk', { tx: x }); }; },
        crawlTo(x) { return () => setState('crawl', { tx: x }); },
        hold(state, dur, data = {}) { return () => setState(state, { dur, ...data }); },
        face(dir) { return () => { cat.face = dir; next(); }; },
        jump(target) { return () => setState('crouch', { dur: 0.28, jump: target }); },
        climb(side) { return () => setState('climb', side); },
    };
    function pick(w) {
        let s = 0; for (const n in w) s += Math.max(0, w[n]);
        let r = Math.random() * s;
        for (const n in w) { r -= Math.max(0, w[n]); if (r <= 0) return n; }
        return Object.keys(w)[0];
    }
    const pointer = { x: -1, y: -1, t: 0, inside: false };

    function reachable() {
        if (!cat.grounded || !cat.plat) return [];
        const g = cat.y, px1 = x1Of(cat.plat), px2 = x2Of(cat.plat), out = [];
        for (const pl of plats) {
            if (pl === cat.plat || !standable(pl)) continue;
            const t = vTop(pl), dy = g - t;
            if (dy > 1.9 * catPx || dy < -6 * catPx) continue;
            if (Math.abs(dy) < 4 && pl.x1 <= px2 && pl.x2 >= px1) continue;
            const gap = pl.x1 > px2 ? pl.x1 - px2 : (pl.x2 < px1 ? px1 - pl.x2 : 0);
            if (gap > 3.2 * catPx || (gap === 0 && dy > 20)) continue;
            out.push(pl);
        }
        if (cat.plat !== FLOOR && floorY - g < 6.5 * catPx) out.push(FLOOR);
        return out;
    }
    function climbables() {
        if (!cat.grounded || !cat.plat) return [];
        const g = cat.y, px1 = x1Of(cat.plat), px2 = x2Of(cat.plat), out = [];
        for (const pl of plats) {
            if (pl.fixed || pl === cat.plat || !standable(pl)) continue;
            const t = vTop(pl), b = vBottom(pl);
            if (b < g - 6 || t > g - 1.3 * catPx || g - t > H * 0.55) continue;
            for (const side of [-1, 1]) {
                const sx = side < 0 ? pl.x1 - 3 : pl.x2 + 3;
                if (sx > px1 + 10 && sx < px2 - 10) out.push({ pl, sx, side });
            }
        }
        return out;
    }

    function decide() {
        cat.queue.length = 0;
        if (isStill()) { setState('sit', { dur: 1e9 }); return; }
        if (!cat.grounded || !cat.plat) { startFall(); return; }
        const pl = cat.plat, x1 = x1Of(pl) + 0.25 * catPx, x2 = Math.max(x1, x2Of(pl) - 0.25 * catPx);
        const onFloor = pl === FLOOR;
        // stalk a lingering cursor
        if (!coarse && pointer.inside && now() - pointer.t < 2500) {
            const dx = pointer.x - cat.x, dy = cat.y - pointer.y;
            if (Math.abs(dx) < 4 * catPx && dy > 10 && dy < 2.6 * catPx && pointer.x > x1 && pointer.x < x2 && Math.random() < 0.5) {
                const dir = Math.sign(dx) || 1;
                cat.queue.push(T.face(dir), T.crawlTo(clamp(pointer.x - dir * 0.9 * catPx, x1, x2)), T.face(dir),
                    T.hold('wiggle', 0.7), () => pounce(), T.hold('swipe', 1.5), T.hold('sit', rand(1.5, 2.5)));
                return next();
            }
        }
        const reach = reachable(), clim = climbables();
        const w = {
            wander: 26, run: phone ? 2 : 6, hop: reach.length ? (onFloor ? 30 : 22) : 0,
            climb: clim.length ? (onFloor ? 12 : 5) : 0, wall: onFloor && !phone ? 4 : 0,
            crawl: 6, sit: 10, groom: 5, yawn: 3, stretch: 4, nap: phone ? 7 : 4, meow: 4,
            wave: 3, dance: 2, howl: 2,
        };
        const dir = () => (Math.random() < 0.5 ? -1 : 1);
        switch (pick(w)) {
            case 'wander': cat.queue.push(T.walkTo(rand(x1, x2)), T.hold('idle', rand(1, 2.5))); break;
            case 'run': cat.queue.push(T.walkTo(cat.x < (x1 + x2) / 2 ? x2 : x1, true), T.hold('idle', rand(0.6, 1.2))); break;
            case 'crawl': cat.queue.push(T.crawlTo(clamp(cat.x + dir() * rand(0.8, 2) * catPx, x1, x2)), T.hold('idle', 0.8)); break;
            case 'sit': cat.queue.push(T.hold('sit', rand(2.5, 6))); break;
            case 'groom': cat.queue.push(T.hold('groom', rand(3, 5))); break;
            case 'yawn': cat.queue.push(T.hold('yawn', 2.7)); break;
            case 'stretch': cat.queue.push(T.hold('stretch', 3.3)); break;
            case 'nap': cat.queue.push(T.hold('sleep', rand(6, 12)), T.hold('stretch', 3.3)); break;
            case 'meow': cat.queue.push(T.hold('meow', 1.5)); break;
            case 'wave': cat.queue.push(T.hold('wave', 2.6)); break;
            case 'dance': cat.queue.push(T.hold('dance', rand(2, 4))); break;
            case 'howl': cat.queue.push(T.hold('howl', 3.4)); break;
            case 'hop': planHop(reach[Math.floor(Math.random() * reach.length)]); break;
            case 'climb': {
                const c = clim[Math.floor(Math.random() * clim.length)], d = c.side < 0 ? 1 : -1;
                cat.queue.push(T.walkTo(c.sx - d * wallGap()), T.face(d), T.climb({ sx: c.sx, pl: c.pl, face: d }));
                break;
            }
            case 'wall': {
                const fr = rangeOf(FLOOR);
                let left = cat.x < W / 2;
                const okL = fr[0] <= margin() + 1, okR = fr[1] >= W - margin() - 1;
                if (left && !okL) left = false; if (!left && !okR) left = okL;
                if ((left && !okL) || (!left && !okR)) { cat.queue.push(T.hold('sit', 3)); break; }
                const d = left ? -1 : 1;
                const sx = left ? 0 : W;
                cat.queue.push(T.walkTo(clamp(sx - d * wallGap(), fr[0], fr[1])), T.face(d), T.climb({ sx, wall: true, stopY: cat.y - rand(0.25, 0.5) * (cat.y - ceiling), face: d }));
                break;
            }
        }
        next();
    }
    const wallGap = () => 0.6 * k;           // the climb clip's wall is 0.6 units in front of the root
    function planHop(tgt) {
        const pl = cat.plat, px1 = x1Of(pl) + 8, px2 = x2Of(pl) - 8;
        const tx1 = x1Of(tgt) + 0.3 * catPx, tx2 = Math.max(tx1, x2Of(tgt) - 0.3 * catPx);
        let launchX, landX;
        if (tgt === FLOOR) { const d = cat.x < W / 2 ? -1 : 1; launchX = d < 0 ? px1 : px2; landX = clamp(launchX + d * rand(0.5, 1.2) * catPx, tx1, tx2); }
        else if (tgt.x1 > px2) { launchX = px2; landX = clamp(tgt.x1 + rand(0.3, 0.8) * catPx, tx1, tx2); }
        else if (tgt.x2 < px1) { launchX = px1; landX = clamp(tgt.x2 - rand(0.3, 0.8) * catPx, tx1, tx2); }
        else {
            const d = cat.x - px1 < px2 - cat.x ? -1 : 1;
            launchX = d < 0 ? px1 : px2;
            landX = clamp(launchX + d * rand(0.5, 1) * catPx, tx1, tx2);
            if (landX >= px1 && landX <= px2) landX = clamp(d < 0 ? px1 - 0.5 * catPx : px2 + 0.5 * catPx, tx1, tx2);
        }
        const d = Math.sign(landX - launchX) || 1;
        cat.queue.push(T.walkTo(launchX), T.face(d), T.jump({ pl: tgt, x: landX }));
    }
    function pounce() {
        const pl = cat.plat; if (!pl) return next();
        const tx = clamp(pointer.x + cat.face * 0.3 * catPx, x1Of(pl) + 10, x2Of(pl) - 10);
        const apex = clamp(pointer.y, cat.y - 2.5 * catPx, cat.y - 0.5 * catPx);
        launchTo(tx, vTop(pl), apex, { pounce: true });
    }
    function launchTo(tx, ty, apexY, data) {
        const y0 = cat.y;
        apexY = Math.min(apexY, y0 - 12, ty - 12);
        apexY = Math.max(apexY, ceiling + catPx * 1.05);        // don't bonk the topbar
        const vy0 = -Math.sqrt(2 * GRAV * Math.max(1, y0 - apexY));
        const t1 = -vy0 / GRAV, t2 = Math.sqrt(Math.max(0, 2 * (ty - apexY) / GRAV));
        cat.vx = (tx - cat.x) / Math.max(0.15, t1 + t2);
        cat.vy = vy0;
        cat.grounded = false; cat.plat = null;
        setState('air', data);
    }

    // ------------------------------------------------------------ scroll → elevator
    const scroll = { last: (window.__sy ? window.__sy() : window.scrollY), v: 0, peak: 0, dist: 0, dir: 0, lastT: now(), quietUntil: 0 };
    function trackScroll(dt) {
        const sy = (window.__sy ? window.__sy() : window.scrollY), d = sy - scroll.last;
        scroll.last = sy;
        if (Math.abs(d) > 0.85 * H || now() < scroll.quietUntil) {          // anchor jump / nav link smooth-scroll: not the user flinging
            scroll.v = 0; scroll.peak = 0; scroll.dist = 0; scroll.dir = 0;
            if (cat.state === 'ride') decide();
            return;
        }
        const v = clamp(d / Math.max(dt, 0.008), -9000, 9000);
        scroll.v += (v - scroll.v) * (1 - Math.exp(-dt / 0.07));
        const av = Math.abs(scroll.v), dir = Math.sign(scroll.v);
        if (av > 650) {
            if (scroll.dir && dir !== scroll.dir) { scroll.peak = 0; scroll.dist = 0; }
            scroll.dir = dir; scroll.dist += Math.abs(d); scroll.peak = Math.max(scroll.peak, av);
        } else if (av < 140 && (scroll.dist > 0 || scroll.peak > 0)) {
            const fire = scroll.dist > 1.1 * H && scroll.peak > 1400;
            const peak = scroll.peak, dirWas = scroll.dir;
            scroll.peak = 0; scroll.dist = 0; scroll.dir = 0;
            if (fire) elevatorStop(peak, dirWas);
            else if (cat.state === 'ride') decide();
        }
    }
    const riding = () => cat.grounded && !['held', 'climb', 'mantle', 'flat'].includes(cat.state);
    function elevatorStop(peak, dir) {
        if (!riding() || isStill()) { if (cat.state === 'ride') decide(); return; }
        // The elevator is a scroll-UP thing (Bruno: "scroll all the way up ... it
        // launches the cat"). Scrolling down just lets the cat ride away with
        // the page; and never launch a cat that's off-screen.
        const onScreen = cat.y > ceiling && cat.y - catPx < H;
        if (dir > 0 || !onScreen) { if (cat.state === 'ride') decide(); return; }
        // Launched: inherit the elevator's momentum (always upward, it's what makes it fun)
        let vy = -clamp(500 + 0.5 * peak, 800, 2500);
        const maxUp = Math.sqrt(2 * GRAV * Math.max(50, cat.y + 0.22 * H));     // apex at most a bit above the viewport
        vy = Math.max(vy, -maxUp);
        const toward = cat.x < W / 2 ? 1 : -1;
        cat.vx = toward * rand(80, 320) * (phone ? 0.6 : 1);
        cat.grounded = false; cat.plat = null; cat.queue.length = 0;
        cat.vy = vy;
        cat.spin = 0; cat.spinV = (Math.random() < 0.5 ? -1 : 1) * rand(7, 13);
        cat.lastLaunch = now();
        setState('air', { tumble: true, launch: true, from: cat.y });
        say(['WHEEE!', 'AAAAA!', 'YEET', 'MRRAAAOW!'][Math.floor(Math.random() * 4)], 1.1);
    }

    // ------------------------------------------------------------ physics update
    function update(dt) {
        const c = cat, sy = (window.__sy ? window.__sy() : window.scrollY);
        c.t += dt; c.stateAge += dt;
        if (c.bubbleT > 0) c.bubbleT -= dt;
        if (c.starsT > 0) c.starsT -= dt;
        c.patience = Math.min(1, c.patience + dt * 0.025);
        suitTick(dt);
        if (lavaCheck()) return;
        fightTick(dt);
        // standing on something: ride it; fall or move to the floor if it goes away
        if (c.grounded && c.plat) {
            const pl = c.plat;
            if (pl === ANVIL) {
                const a = anvilPlat();
                if (!a) startFall(0); else c.y = a.top;
            } else if (pl !== FLOOR && inlineGone(pl.el)) {
                startFall(0);                                                        // its ground just vanished (smashed / melted / eaten)
            } else if (pl !== FLOOR) {
                const t = vTop(pl);
                const fast = Math.abs(scroll.v) > 650;
                if (t > floorY - 1) standOn(FLOOR);                                  // carried off the bottom (scrolling up): the floor is the elevator now
                else c.y = t;      // carried up/off the top (scrolling down): stay on it and scroll away with the page (no teleport to the floor)
            } else c.y = suit.on ? floorY - Math.max(0, lavaDepth(c.x) - 0.22 * catPx) : floorY;   // suited: wade, boots in the lava
            if (c.grounded && c.plat && c.state !== 'mantle') {
                const [a, b] = rangeOf(c.plat);
                const physA = c.plat === FLOOR ? 0 : c.plat.x1, physB = c.plat === FLOOR ? W : c.plat.x2;
                if (c.x < physA - 6 || c.x > physB + 6) startFall(0);
                else if ((c.x < a - 2 || c.x > b + 2) && !c.data.evading) {
                    if (b - a < 0.5 * catPx) startFall(0);
                    else { c.queue.length = 0; const tx = clamp(c.x, a + 10, b - 10); setState(c.state === 'run' ? 'run' : 'walk', { tx, evading: true }); }
                }
            }
        }
        // excited ride during a big scroll
        if (riding() && !isStill() && scroll.v < -900 && scroll.dist > 0.35 * H && c.state !== 'ride' && c.y > ceiling && c.y - catPx < H) {
            c.queue.length = 0; setState('ride', {});
            say('WHEEE', 1.0);
        }
        // the anvil
        anvilCheck();

        const st = c.state;
        switch (st) {
            case 'walk': case 'run': case 'crawl': {
                const v = moveSpeed(st) * (suit.on ? 0.6 : 1);
                const dx = c.data.tx - c.x;
                if (Math.abs(dx) < 2) { c.x = c.data.tx; next(); break; }
                c.face = Math.sign(dx);
                if (lavaAhead(v * dt)) break;
                c.x += c.face * Math.min(Math.abs(dx), v * dt);
                if (c.stateAge > 25) next();
                break;
            }
            case 'crouch':
                if (c.t >= c.data.dur) {
                    const j = c.data.jump, pl = fresh(j.pl);
                    if (!pl || (pl.el && inlineGone(pl.el)) || !standable(pl)) { next(); break; }
                    const ty = vTop(pl);
                    launchTo(j.x, ty, Math.min(c.y, ty) - (0.45 * catPx + Math.abs(j.x - c.x) * 0.12), {});
                }
                break;
            case 'air': physicsAir(dt, sy); break;
            case 'climb': {
                const d = c.data;
                c.face = d.face;
                if (c.grounded) { c.grounded = false; c.plat = null; }
                c.x = d.sx - d.face * wallGap();
                c.y -= climbSpeed() * dt;
                if (c.y - catPx * 1.08 < ceiling + 2) { leapOff(); break; }
                if (d.wall) { if (c.y <= d.stopY) leapOff(); }
                else {
                    d.pl = fresh(d.pl);
                    if (!d.pl || inlineGone(d.pl.el) || !standable(d.pl)) { startFall(0); break; }
                    const t = vTop(d.pl);
                    if (c.y - 1.42 * k <= t) {
                        setState('mantle', { pl: d.pl, d: d.face, x0: c.x, y0: c.y, up: (c.y - t) / k });
                    }
                }
                if (c.stateAge > 14) startFall(0);
                break;
            }
            case 'mantle': {
                const d = c.data, dur = CLIPS ? CLIPS.mantle.dur : 1.6;
                const tt = Math.min(c.t * MANTLE_RATE, dur);
                d.pl = fresh(d.pl);
                if (!d.pl || inlineGone(d.pl.el) || !standable(d.pl)) { startFall(0); break; }
                const r = CLIPS ? CLIPS.mantle.root(tt, { up: d.up }) : [0, d.up * tt / dur, 0.95 * tt / dur];
                const t = vTop(d.pl);
                d.y0 = t + d.up * k;                         // keep it glued to the ledge if the page scrolls
                c.x = d.x0 + d.d * r[2] * k;
                c.y = d.y0 - r[1] * k;
                if (tt >= dur) {
                    c.x = clamp(c.x, d.pl.x1 + 8, d.pl.x2 - 8);
                    standOn(d.pl); setState('idle', { dur: 0.6 });
                }
                break;
            }
            case 'flat':
                if (c.t > 1.5 && !c.data.popped) { c.data.popped = true; c.squashV = 9; say('mrrp!', 1); }
                if (c.t > 2.1) { c.queue.length = 0; cat.queue.push(T.hold('stretch', 3.3)); next(); }
                break;
            case 'held': case 'ride': break;
            case 'suitup': case 'suitoff':
                if (c.t >= c.data.dur) next();
                break;
            case 'swipe':
                if (c.data.target != null && !c.data.struck && c.t > 0.28) {
                    c.data.struck = true;
                    const E = window.__escapees;
                    if (E && E.hit) E.hit(c.data.target, c.face * rand(380, 520), -rand(240, 340), 'claw');
                }
                if (c.data.dur !== undefined && c.t >= c.data.dur) next();
                break;
            default:
                if (c.data.dur !== undefined && c.t >= c.data.dur) next();
        }
        // squash spring (flattened → pop back)
        if (c.state !== 'flat') { c.squashV += ((1 - c.squash) * 160 - c.squashV * 12) * dt; c.squash += c.squashV * dt; }
        // watchdog
        if (c.stateAge > 40 && !['sleep', 'held', 'sit'].includes(c.state) && !isStill()) {
            c.stateAge = 0; if (c.grounded) decide(); else startFall(0);
        }
    }
    function physicsAir(dt, sy) {
        const c = cat;
        const prevX = c.x, prevY = c.y, prevSy = c.data.lastSy ?? sy;
        c.data.lastSy = sy;
        c.vy += GRAV * dt;
        c.x += c.vx * dt; c.y += c.vy * dt;
        if (c.data.tumble) { c.spin += c.spinV * dt; c.spinV *= Math.exp(-dt * 0.4); }
        const m = margin();
        const rest = c.data.hitKind ? 0.8 : 0.45;
        if (c.x < m) { c.x = m; c.vx = Math.abs(c.vx) * rest; c.spinV *= -0.7; }
        if (c.x > W - m) { c.x = W - m; c.vx = -Math.abs(c.vx) * rest; c.spinV *= -0.7; }
        // the top: only a launch may leave the viewport, and not for long
        const headTop = c.y - catPx * 1.08;
        if (!c.data.launch && headTop < ceiling) { c.y = ceiling + catPx * 1.08; if (c.vy < 0) c.vy = Math.abs(c.vy) * 0.2; }
        if (c.data.launch && c.y < -0.3 * H) { c.y = -0.3 * H; if (c.vy < 0) c.vy = 0; }
        if (!c.data.tumble && c.vx) c.face = Math.sign(c.vx);
        if (c.vy >= 0) {
            // swept landing: the earliest platform top the feet crossed this frame
            let hit = null, bestF = 2;
            for (const pl of allPlats()) {
                if (pl !== FLOOR && (!standable(pl, sy) || (pl.el && inlineGone(pl.el)))) continue;
                const t = vTop(pl, sy), tp = pl === ANVIL || pl === FLOOR ? t : vTop(pl, prevSy);
                const a = prevY - tp, b = c.y - t;
                if (a > 0.5 || b < 0) continue;
                const f = b - a > 1e-6 ? clamp(-a / (b - a), 0, 1) : 1;
                const xc = prevX + (c.x - prevX) * f;
                if (xc < x1Of(pl) - 2 || xc > x2Of(pl) + 2) continue;
                if (f < bestF) { bestF = f; hit = pl; c.data.xc = xc; }
            }
            if (hit) {
                const impact = c.vy, tumble = c.data.tumble, dropped = c.y - (c.data.from ?? c.y);
                c.x = c.data.xc;
                // knocked around: bounce a couple of times before settling
                if (c.data.bouncy > 0 && impact > 650) {
                    c.data.bouncy--;
                    c.y = vTop(hit, sy) - 1; c.vy = -impact * 0.42; c.vx *= 0.75; c.spinV *= 0.8;
                    return;
                }
                standOn(hit);
                c.spin = 0; c.spinV = 0; c.queue.length = 0;
                if (c.data.hitKind && c.hits >= 3) {
                    // beaten up: dizzy, then angry (fights back hard for a while)
                    c.starsT = 2.4; setState('dizzy', { dur: 2.6 }); say('@_@', 1.2);
                    c.angryUntil = now() + 9000;
                    c.invulnUntil = now() + 3200;           // a grace period: no stunlocks
                    c.hits = 0;
                    cat.queue.push(() => { say('HSSSS!', 1.2); setState('wiggle', { dur: 0.6 }); });
                } else if (tumble && (impact > 1100 || dropped > 0.55 * H)) {
                    c.starsT = 3.2; setState('dizzy', { dur: 3.6 }); say(['@_@', 'ow...', 'mrrrp'][Math.floor(Math.random() * 3)], 1.3);
                } else setState('land', { dur: impact > 1300 ? 0.6 : 0.5, hard: impact > 1300 });
                return;
            }
        }
        if (c.y > floorY + 40) { c.y = floorY; standOn(FLOOR); setState('land', { dur: 0.5 }); }
    }
    function leapOff() {
        const c = cat, d = -c.face;            // away from the wall
        c.face = d;
        const cands = plats.filter((pl) => standable(pl) && !pl.fixed && vTop(pl) > c.y - 1.5 * catPx
            && (d > 0 ? pl.x2 > c.x + 40 && pl.x1 - c.x < 4 * catPx : pl.x1 < c.x - 40 && c.x - pl.x2 < 4 * catPx));
        if (cands.length) {
            const pl = cands[Math.floor(Math.random() * cands.length)];
            const x = clamp(d > 0 ? Math.max(pl.x1, c.x) + rand(0.3, 0.9) * catPx : Math.min(pl.x2, c.x) - rand(0.3, 0.9) * catPx, pl.x1 + 10, pl.x2 - 10);
            launchTo(x, vTop(pl), Math.min(c.y, vTop(pl)) - 0.5 * catPx, {});
        } else {
            c.vx = d * 160; c.vy = -380; c.grounded = false; c.plat = null; setState('air', {});
        }
    }

    // ------------------------------------------------------------ hits (knockback)
    // __cat2d.hit({ vx, vy, kind: 'bullet'|'bite'|'claw'|'blast', from, dmg })
    const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
    function knock(o = {}) {
        if (!ready || swallowed || cat.state === 'held' || isStill()) return false;
        const t = now(), kind = o.kind || 'bullet';
        if (!o.force && t < cat.invulnUntil) return false;
        cat.invulnUntil = t + 600;
        cat.hits = (t - cat.lastHitT < 6000 ? cat.hits : 0) + 1; cat.lastHitT = t;
        cat.patience = Math.max(0, cat.patience - 0.22 * (o.dmg || 1));
        const heavy = suit.on ? 0.55 : 1;                 // the heat suit is heavy
        let vx = (o.vx || 0) * heavy, vy = Math.min(o.vy ?? -500, -180) * heavy;
        if (kind === 'blast') vy = Math.min(o.vy ?? -1300, -900);
        cat.queue.length = 0; cat.grounded = false; cat.plat = null;
        cat.vx = clamp(vx, -1600, 1600); cat.vy = vy;
        cat.spin = 0; cat.spinV = (Math.sign(vx) || 1) * rand(8, 14);
        setState('air', { tumble: true, from: cat.y, bouncy: kind === 'blast' ? 1 : 2, hitKind: kind });
        cat.flashT = 0.16;
        say(kind === 'blast' ? pickOne(['HOT HOT!', 'KABOOM', 'AAAAA!']) : kind === 'bite' ? pickOne(['HISS', 'MRRAOW', 'OW!']) : pickOne(['OW!', 'ow!', 'MRRAOW', 'HISS']), 1);
        wake();
        return true;
    }

    // ------------------------------------------------------------ lava
    const lavaDepth = (x) => { const L = window.__lava; if (!L || !L.surfaceY || L.poolActive === false) return 0; const sY = L.surfaceY(x); return sY < floorY - 0.5 ? floorY - sY : 0; };
    function safeSpot(x, dir, max) {
        for (let d = 8; d <= max; d += 8) { const q = x + dir * d; if (q < margin() || q > W - margin()) return null; if (lavaDepth(q) < 1 && lavaDepth(q + dir * 0.25 * catPx) < 1) return q + dir * 0.2 * catPx; }
        return null;
    }
    // walking on the floor toward lava: hop over it, or stop and turn around
    function lavaAhead(step) {
        const c = cat;
        if (suit.on || c.plat !== FLOOR || isStill()) return false;
        const nx = c.x + c.face * (step + 0.32 * catPx);
        if (lavaDepth(nx) < 1.5 || lavaDepth(c.x) >= 1.5) return false;
        const far = safeSpot(nx, c.face, 3.6 * catPx);
        if (far !== null) {
            c.queue.length = 0;
            launchTo(clamp(far, margin(), W - margin()), floorY, c.y - (0.95 * catPx + Math.abs(far - c.x) * 0.12), { lavaHop: true });
            if (Math.random() < 0.5) say('!', 0.7);
        } else { c.data.tx = c.x; c.queue.length = 0; next(); }
        return true;
    }
    // touching lava (not suited): explode, non-fatally
    function lavaCheck() {
        const c = cat;
        if (isStill() || c.state === 'held' || !window.__lava) return false;
        const d = lavaDepth(c.x);
        if (d < 2.5) return false;
        const surfY = floorY - d;
        if (c.y < surfY + 2) return false;
        if (suit.on) {
            if (Math.random() < 0.06 && window.__lava.puff) window.__lava.puff(c.x + rand(-10, 10), surfY, 1);
            if (Math.random() < 0.004) say('tsss', 0.8);
            return false;
        }
        if (now() < c.lavaCool) return false;
        c.lavaCool = now() + 1300;
        if (window.__lava.boom) window.__lava.boom(c.x, c.y - 0.35 * catPx, catPx * 2.2 / 40);
        // blast toward the nearer edge of the pool
        const L = safeSpot(c.x, -1, W), R = safeSpot(c.x, 1, W);
        const dir = R === null ? -1 : L === null ? 1 : (R - c.x < c.x - L ? 1 : -1);
        c.singedT = 5; c.starsT = 3;
        knock({ vx: dir * rand(260, 440), vy: -1350, kind: 'blast', force: true });
        return true;
    }

    // ------------------------------------------------------------ fights with escaped characters
    function fightTick(dt) {
        const c = cat, E = window.__escapees;
        if (!E || !E.list || isStill() || !c.grounded) return;
        c.scanT -= dt;
        if (c.scanT > 0) return;
        c.scanT = 0.2;
        const busy = ['swipe', 'climb', 'mantle', 'crouch', 'flat', 'dizzy', 'suitup', 'suitoff', 'land'].includes(c.state);
        const list = E.list();
        let foe = null, fd = 1e9, rat = null, rd = 1e9, foes = 0;
        for (const e of list) {
            if (e.dead || e.state !== 'ground') continue;
            const dx = e.x - c.x, dy = Math.abs(e.y - c.y);
            if (dy > 40) continue;
            if (e.kind === 'walker' || e.kind === 'shooter') { if (Math.abs(dx) < 3 * catPx) foes++; if (Math.abs(dx) < fd) { fd = Math.abs(dx); foe = e; } }
            if (e.kind === 'scurrier' && Math.abs(dx) < rd) { rd = Math.abs(dx); rat = e; }
        }
        const angry = now() < c.angryUntil;
        // retreat when out of patience and outnumbered: jump up out of reach
        if (!busy && c.patience < 0.35 && foes >= 1) {
            const up = reachable().filter((pl) => pl !== FLOOR && vTop(pl) < c.y - 40);
            if (up.length) { c.patience = Math.min(1, c.patience + 0.45); say(pickOne(['nope', 'mrrp!', 'HISS']), 0.9); planHop(pickOne(up)); next(); return; }
            if (c.plat === FLOOR && !phone) {                   // nothing to jump to: climb the screen edge
                const fr = rangeOf(FLOOR), left = c.x < W / 2 ? (fr[0] <= margin() + 1) : !(fr[1] >= W - margin() - 1);
                const d = left ? -1 : 1, sx = left ? 0 : W;
                c.patience = Math.min(1, c.patience + 0.45); say('nope', 0.9);
                c.queue.length = 0;
                cat.queue.push(T.walkTo(clamp(sx - d * wallGap(), fr[0], fr[1]), true), T.face(d), T.climb({ sx, wall: true, stopY: c.y - 0.5 * (c.y - ceiling), face: d }));
                next(); return;
            }
        }
        // swipe an adjacent zombie
        if (!busy && foe && fd < 0.75 * catPx && now() > c.swipeCool && (angry || Math.random() < 0.55 || now() - c.lastHitT < 2500)) {
            c.swipeCool = now() + (angry ? 700 : 1100);
            c.face = Math.sign(foe.x - c.x) || c.face;
            c.queue.length = 0;
            setState('swipe', { dur: 0.9, target: foe.id, struck: false });
            cat.queue.push(T.hold('idle', 0.4));
            if (Math.random() < 0.4) say(angry ? 'HSSS!' : 'hss', 0.7);
            return;
        }
        // chase a rat now and then
        if (!busy && rat && rd < 4 * catPx && rd > 0.6 * catPx && ['idle', 'sit', 'walk', 'groom'].includes(c.state) && Math.random() < 0.08) {
            const pl = c.plat, tx = clamp(rat.x, x1Of(pl) + 10, x2Of(pl) - 10);
            c.queue.length = 0; cat.queue.push(T.walkTo(tx, true), T.hold('wiggle', 0.5), T.hold('swipe', 0.9), T.hold('sit', 1.5)); next();
        }
    }

    // ------------------------------------------------------------ the heat suit (the lava bucket is out)
    const suit = { on: false, phase: 'off', t: 0, group: null, pieces: [], wantOff: 0 };
    function buildSuit() {
        if (suit.group || !model) return;
        const silver = new THREE.MeshStandardMaterial({ color: 0xc9ced8, metalness: 0.7, roughness: 0.38, flatShading: true });
        const orange = new THREE.MeshStandardMaterial({ color: 0xff7a1f, metalness: 0.2, roughness: 0.55, flatShading: true });
        const dark = new THREE.MeshStandardMaterial({ color: 0x2b2633, metalness: 0.3, roughness: 0.7, flatShading: true });
        const glass = new THREE.MeshStandardMaterial({ color: 0x9fdcff, metalness: 0.1, roughness: 0.08, transparent: true, opacity: 0.3, depthWrite: false });
        const b = model.b, hc = 0.45;
        const add = (bone, geo, mat, pos, order, rot) => {
            if (!b[bone]) return;
            const m = new THREE.Mesh(geo, mat);
            m.position.set(pos[0], pos[1], pos[2]);
            if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
            m.userData = { order, base: m.position.clone(), rot0: m.rotation.clone() };
            m.scale.setScalar(0.0001);
            b[bone].add(m);
            suit.pieces.push(m);
        };
        for (const sd of ['L', 'R']) {
            add('foot' + sd, new THREE.BoxGeometry(0.2, 0.16, 0.3), silver, [0, 0.06, 0.05], 0);
            add('foot' + sd, new THREE.BoxGeometry(0.21, 0.04, 0.31), orange, [0, -0.01, 0.05], 0);
            add('shin' + sd, new THREE.CylinderGeometry(0.085, 0.075, 0.3, 7), silver, [0, -0.18, 0], 1);
            add('thigh' + sd, new THREE.CylinderGeometry(0.09, 0.085, 0.32, 7), orange, [0, -0.2, 0], 1);
            add('uArm' + sd, new THREE.CylinderGeometry(0.075, 0.07, 0.34, 7), orange, [0, -0.2, 0], 3);
            add('fArm' + sd, new THREE.CylinderGeometry(0.07, 0.065, 0.28, 7), silver, [0, -0.16, 0], 3);
            add('hand' + sd, new THREE.SphereGeometry(0.1, 7, 5), silver, [0, -0.04, 0], 4);
        }
        add('hips', new THREE.CylinderGeometry(0.2, 0.18, 0.13, 8), silver, [0, 0.02, 0], 2);
        add('spine', new THREE.CylinderGeometry(0.21, 0.2, 0.12, 8), orange, [0, 0.12, 0], 2);
        add('spine', new THREE.CylinderGeometry(0.22, 0.21, 0.12, 8), silver, [0, 0.25, 0], 2);
        add('chest', new THREE.CylinderGeometry(0.22, 0.22, 0.13, 8), orange, [0, 0.1, 0], 2);
        add('chest', new THREE.CylinderGeometry(0.2, 0.22, 0.12, 8), silver, [0, 0.22, 0], 2);
        add('chest', new THREE.CylinderGeometry(0.075, 0.075, 0.3, 7), orange, [0, 0.14, -0.24], 5);   // air tank
        add('chest', new THREE.SphereGeometry(0.075, 6, 4), dark, [0, 0.31, -0.24], 5);
        add('neck', new THREE.TorusGeometry(0.26, 0.06, 5, 10), silver, [0, 0.05, 0], 6, [Math.PI / 2, 0, 0]);
        add('head', new THREE.SphereGeometry(0.7, 12, 9), glass, [0, hc, 0.02], 6);                       // fishbowl helmet
        add('head', new THREE.TorusGeometry(0.69, 0.035, 4, 16), silver, [0, hc, 0.02], 6, [0, 0, 0]);  // helmet rim
        suit.group = true;
    }
    function pieceScale(m, t, off) {
        // pieces pop on one by one: order 0..6, 0.2s apart, little overshoot bounce
        const k = clamp((t - m.userData.order * 0.2) / 0.28, 0, 1);
        if (off) return 1 - k;
        return k <= 0 ? 0.0001 : k < 1 ? Math.sin(k * Math.PI * 0.5) * (1 + 0.25 * Math.sin(k * Math.PI)) : 1;
    }
    function setSuitInstant(on) {
        buildSuit();
        suit.on = on; suit.phase = on ? 'on' : 'off';
        for (const m of suit.pieces) { m.scale.setScalar(on ? 1 : 0.0001); m.position.copy(m.userData.base); m.rotation.copy(m.userData.rot0); m.visible = on; }
    }
    function suitUp() {
        if (!ready || suit.phase === 'up' || suit.phase === 'on') return;
        buildSuit();
        if (isStill()) { setSuitInstant(true); return; }
        suit.on = true; suit.phase = 'up'; suit.t = 0;
        for (const m of suit.pieces) { m.visible = true; m.position.copy(m.userData.base); m.rotation.copy(m.userData.rot0); }
        if (cat.state !== 'held' && cat.grounded) { cat.queue.length = 0; setState('suitup', { dur: 1.7 }); cat.queue.push(T.hold('idle', 0.5)); }
        say('!', 0.6);
        wake();
    }
    function suitOff() {
        if (!ready || suit.phase === 'off' || suit.phase === 'down') return;
        if (isStill()) { setSuitInstant(false); return; }
        suit.phase = 'down'; suit.t = 0;
        if (cat.state !== 'held' && cat.grounded) { cat.queue.length = 0; setState('suitoff', { dur: 1.5 }); cat.queue.push(T.hold('idle', 0.4)); }
        wake();
    }
    function suitTick(dt) {
        if (!suit.group) return;
        if (suit.phase === 'up' || suit.phase === 'down') {
            const prev = suit.t; suit.t += dt;
            const off = suit.phase === 'down';
            for (const m of suit.pieces) {
                const sc = Math.max(0.0001, pieceScale(m, suit.t, off));
                m.scale.setScalar(sc);
                const o = m.userData.order * 0.2;
                if (!off && prev < o + 0.12 && suit.t >= o + 0.12) { m.userData.clank = true; }
                if (off) { const k = clamp((suit.t - o) / 0.28, 0, 1); m.position.y = m.userData.base.y - k * 0.5; m.rotation.z = m.userData.rot0.z + k * 1.2; }
            }
            // one pop + a puff per piece group
            for (let o = 0; o <= 6; o++) {
                const at = o * 0.2 + 0.1;
                if (prev < at && suit.t >= at) {
                    if (window.__lava && window.__lava.puff) window.__lava.puff(cat.x + rand(-12, 12), cat.y - rand(0.2, 1) * catPx, 1);
                    if (o === 2 || o === 6) say(off ? 'phew' : 'CLANK', 0.5);
                }
            }
            if (suit.t > 1.6) {
                if (off) { suit.on = false; suit.phase = 'off'; for (const m of suit.pieces) m.visible = false; }
                else suit.phase = 'on';
            }
        }
        // take it off once the bucket is home and the lava is gone/cool
        if (suit.phase === 'on') {
            const L = window.__lava;
            const calm = !L || (!L.bucketOut && !(L.poolY < floorY - 2));
            suit.wantOff = calm ? suit.wantOff + dt : 0;
            if (suit.wantOff > 1.2 && cat.grounded && cat.state !== 'held') { suit.wantOff = 0; suitOff(); }
        }
    }
    window.addEventListener('lava:bucket', (e) => { if (e.detail && e.detail.out) suitUp(); });
    window.addEventListener('site:reset', () => { if (suit.group) setSuitInstant(false); });
    window.addEventListener('motionchange', () => { if (isStill() && suit.group) setSuitInstant(suit.phase === 'up' || suit.phase === 'on'); });

    // ------------------------------------------------------------ debug: platform lines
    let dbgCv = null;
    function debugPlatforms(on) {
        if (!on) { if (dbgCv) { dbgCv.remove(); dbgCv = null; } return; }
        if (dbgCv) return;
        dbgCv = document.createElement('canvas');
        Object.assign(dbgCv.style, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '95' });
        document.body.appendChild(dbgCv);
        wake();
    }
    function drawDebug() {
        if (!dbgCv) return;
        if (dbgCv.width !== W || dbgCv.height !== H) { dbgCv.width = W; dbgCv.height = H; }
        const g2 = dbgCv.getContext('2d');
        g2.clearRect(0, 0, W, H);
        g2.lineWidth = 3; g2.font = '10px monospace';
        for (const pl of plats) {
            const t = vTop(pl), ok = standable(pl);
            g2.strokeStyle = ok ? 'rgba(0,255,120,.9)' : 'rgba(255,200,0,.6)';
            g2.beginPath(); g2.moveTo(pl.x1, t); g2.lineTo(pl.x2, t); g2.stroke();
        }
        g2.strokeStyle = 'rgba(80,160,255,.9)'; g2.beginPath(); g2.moveTo(0, floorY); g2.lineTo(W, floorY); g2.stroke();
        if (cat.plat) { const pl = cat.plat, t = vTop(pl); g2.strokeStyle = '#ff2bd6'; g2.lineWidth = 5; g2.beginPath(); g2.moveTo(pl === FLOOR ? 0 : pl.x1, t); g2.lineTo(pl === FLOOR ? W : pl.x2, t); g2.stroke(); }
        g2.fillStyle = '#fff'; g2.fillText(`${cat.state} plats:${plats.length}`, 8, H - 8);
    }

    // ------------------------------------------------------------ anvil
    function boxHit(a) {
        const b = cat.bbox;
        return a && a.x < b.x2 - 6 && a.x + a.w > b.x1 + 6 && a.y < b.y2 && a.y + a.h > b.y1 + 0.25 * (b.y2 - b.y1);
    }
    function flatten() {
        if (cat.state === 'flat' || cat.state === 'held') return;
        cat.queue.length = 0;
        if (!cat.grounded) { // squash it onto whatever is below
            const below = allPlats().filter((pl) => cat.x >= x1Of(pl) && cat.x <= x2Of(pl) && vTop(pl) >= cat.y - 2 && (pl === FLOOR || standable(pl)))
                .sort((p, q) => vTop(p) - vTop(q))[0] || FLOOR;
            standOn(below);
        }
        setState('flat', {});
        cat.squash = 0.16; cat.squashV = 0; cat.starsT = 2.6;
        say(Math.random() < 0.5 ? 'x_x' : 'MRRP!', 1.4);
    }
    function anvilCheck() {
        const a = window.__anvil;
        if (!a || !(a.w > 0)) return;
        if (!a.held && !a.resting && a.vy > 200 && boxHit(a)) flatten();
        // flinch / look up while it's held right above
        if (a.held && Math.abs(a.x + a.w / 2 - cat.x) < 1.6 * catPx && a.y + a.h < cat.bbox.y1 + 10) cat.data.anvilAbove = true;
        else cat.data.anvilAbove = false;
    }
    window.addEventListener('anvil:impact', (e) => {
        const d = e.detail || {};
        if (boxHit(d)) { flatten(); wake(); }
    });

    // ------------------------------------------------------------ 3D
    let THREE = null, Animator = null, CLIPS = null, StickCat = null;
    let renderer = null, scene = null, camera = null, pivot = null, model = null, anim = null, ready = false, heightU = 2.7;
    const RATE = { walk: 1.9, run: 1.65, crawl: 2.0, climb: 3.4 };
    const MANTLE_RATE = 1.25;
    const moveSpeed = (st) => (CLIPS ? CLIPS[st].vel[2] : 1) * k * RATE[st];
    const climbSpeed = () => (CLIPS ? CLIPS.climb.vel[1] : 0.6) * k * RATE.climb;
    let cy = 1.3, scruffY = 1.62;

    async function load() {
        const base = new URL('../', SCRIPT_SRC);
        const [three, rig, an] = await Promise.all([
            import(new URL('assets/vendor/three/three.module.min.js', base).href),
            import(new URL('src/mascot/rig.js', base).href),
            import(new URL('src/mascot/anims.js', base).href),
        ]);
        THREE = three; StickCat = rig.StickCat; Animator = an.Animator; CLIPS = an.CLIPS;
        const A = await rig.loadAnalysis();
        model = new StickCat(A, 'smooth');
        anim = new Animator(model);
        // measure the model (ears included) in its idle pose
        anim.update(0.016);
        model.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model.root);
        heightU = Math.max(2.2, box.max.y);
        cy = heightU * 0.48;
        scruffY = DIMOK(rig) ? rig.DIM.hipY + rig.DIM.spine + rig.DIM.chest + rig.DIM.neck + 0.12 : 1.6;

        scene = new THREE.Scene();
        pivot = new THREE.Group();
        pivot.add(model.root);
        scene.add(pivot);
        scene.add(new THREE.HemisphereLight(0xfff4ea, 0x3a2f66, 1.55));
        const key = new THREE.DirectionalLight(0xffffff, 2.1); key.position.set(-2.5, 4, 5); scene.add(key);
        const rim = new THREE.DirectionalLight(0x9fe8ff, 0.9); rim.position.set(3, 2, -4); scene.add(rim);
        camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
        renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: 'low-power', premultipliedAlpha: true });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(0x000000, 0);
        sizeRenderer();
        ready = true;
    }
    const DIMOK = (rig) => rig && rig.DIM && typeof rig.DIM.hipY === 'number';
    let curDpr = 0;
    function sizeRenderer() {
        measure();
        k = catPx / heightU;
        R = heightU * 0.82 + 0.45;                    // generous: dangling, stretching, tumbling all fit
        SIDE = Math.ceil(2 * R * k);
        cv.style.width = SIDE + 'px'; cv.style.height = SIDE + 'px';
        if (!renderer) return;
        curDpr = window.__quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, phone ? 1.75 : 2);
        renderer.setPixelRatio(curDpr);
        renderer.setSize(SIDE, SIDE, false);
        camera.left = -R; camera.right = R; camera.top = R; camera.bottom = -R;
        const th = 0.16;                               // look down on it a touch, so it reads as 3D
        camera.position.set(0, cy + Math.sin(th) * 20, Math.cos(th) * 20);
        camera.lookAt(0, cy, 0);
        camera.updateProjectionMatrix();
    }

    // ------------------------------------------------------------ animation mapping
    let lastSid = -1, rate = 1;
    const ONCE = { yawn: 'yawn', stretch: 'stretch', meow: 'meow', howl: 'howl', wave: 'wave', swipe: 'swipe' };
    function loop(name, fade = 0.22) { if (!anim.cur || anim.cur.name !== name) anim.play(name, { fade }); }
    function once(name, opts = {}) {
        if (lastSid !== cat.sid) { anim.play(name, { fade: opts.fade ?? 0.2, restart: true, then: opts.then || 'idle' }); if (opts.t) anim.cur.t = opts.t; }
    }
    function scrub(name, t, dtS) {
        if (!anim.cur || anim.cur.name !== name) anim.play(name, { fade: 0.12, restart: true, then: 'idle' });
        anim.cur.t = Math.max(0, t - dtS);
    }
    function driveAnim(dt) {
        const c = cat, s = c.state;
        rate = 1;
        let hold = 0;
        switch (s) {
            case 'idle': case 'none': loop('idle'); break;
            case 'walk': case 'run': case 'crawl': loop(s, 0.18); rate = RATE[s]; break;
            case 'climb': loop('climb', 0.2); rate = RATE.climb; break;
            case 'mantle': once('mantle', { fade: 0.1 }); if (lastSid !== c.sid) anim.cur.opts.up = c.data.up; rate = MANTLE_RATE; break;
            case 'dance': loop('dance'); break;
            case 'sit': case 'groom': case 'sleep': {
                once('sit');
                // hold the sit; stand up for the last stretch of the state
                const left = (c.data.dur ?? 1e9) - c.t;
                hold = left > 1.15 ? 3.3 : 0;
                if (hold && anim.cur.name === 'sit' && anim.cur.t > hold) anim.cur.t = hold;
                if (!hold && anim.cur.name === 'sit' && anim.cur.t < 3.5) anim.cur.t = 3.5;
                break;
            }
            case 'dizzy': once('fall', { t: 0.55 }); break;
            case 'wiggle': loop('crawl'); rate = 0.0001; break;
            case 'crouch': scrub('jump', 0.06 + 0.26 * Math.min(1, c.t / (c.data.dur || 0.28)), dt); break;
            case 'ride': scrub('jump', 0.3, dt); break;
            case 'land': once('jump', { t: 0.97, fade: 0.06 }); break;
            case 'air':
                if (c.data.tumble || c.data.launch) loop('idle', 0.1);
                else if (c.data.pounce) scrub('jump', 0.44, dt);
                else scrub('jump', c.vy < -250 ? 0.46 : c.vy < 250 ? 0.6 : 0.82, dt);
                break;
            case 'held': loop('idle', 0.1); break;
            case 'flat': loop('idle', 0.05); break;
            default:
                if (ONCE[s]) once(ONCE[s]); else loop('idle');
        }
        lastSid = c.sid;
        const out = anim.update(dt * rate);
        for (const e of out.events) if (e.name === 'say') say(e.data);
        overrides(dt);
    }
    // procedural layers on top of the clips
    function overrides() {
        const c = cat, b = model.b, tt = anim.time, s = c.state;
        const E = (bone, x, y, z) => { b[bone].rotation.set(x, y, z); };
        if (s === 'held' || (s === 'air' && (c.data.tumble || c.data.launch))) {
            const f = Math.sin(tt * 15), g = Math.sin(tt * 13 + 1.3), calm = s === 'held' ? (c.data.calm || 0) : 0;
            E('uArmL', lerp(-0.6 + 1.1 * f, -0.1, calm), 0, lerp(1.9 + 0.4 * g, 0.6, calm));
            E('uArmR', lerp(-0.6 - 1.1 * g, -0.1, calm), 0, -lerp(1.9 + 0.4 * f, 0.6, calm));
            E('fArmL', -0.5, 0, 0.4); E('fArmR', -0.5, 0, -0.4);
            E('thighL', lerp(0.7 * g, 0.05, calm), 0, 0.15); E('thighR', lerp(-0.7 * f, -0.05, calm), 0, -0.15);
            E('shinL', lerp(0.6 + 0.4 * f, 0.15, calm), 0, 0); E('shinR', lerp(0.6 + 0.4 * g, 0.15, calm), 0, 0);
            b.jaw.rotation.x = lerp(0.45 + 0.15 * Math.abs(f), 0.05, calm);
            b.tail0.rotation.x = -1.2 + 0.5 * f;
        }
        if (s === 'groom') {   // paw to the mouth, little licks
            const lick = Math.sin(tt * 9);
            E('uArmR', -2.35 + 0.08 * lick, 0.3, -0.35); E('fArmR', -1.75, 0, 0.1);
            b.head.rotation.x += 0.18; b.head.rotation.y += -0.25;
            b.jaw.rotation.x = 0.12 + 0.08 * Math.max(0, lick);
            model.setEyes(0.75);
        }
        if (s === 'sleep') {
            b.head.rotation.x += 0.28; b.neck.rotation.x += 0.12;
            model.setEyes(1);
        }
        if (s === 'ride') {     // braced, ears pinned back, mouth open: WHEEE
            b.jaw.rotation.x = 0.55;
            if (b.earL) b.earL.rotation.x = -0.9; if (b.earR) b.earR.rotation.x = -0.9;
            const shake = Math.sin(tt * 40) * 0.04;
            b.head.rotation.z += shake; b.chest.rotation.z -= shake;
        }
        if (suit.on && ['walk', 'run', 'crawl'].includes(s)) {      // heavy, clunky steps in the heat suit
            b.chest.rotation.z += 0.14 * Math.sin(tt * 7.5); b.hips.rotation.z -= 0.08 * Math.sin(tt * 7.5);
            b.head.rotation.z += 0.06 * Math.sin(tt * 7.5 + 0.6);
        }
        if (s === 'suitup' || s === 'suitoff') {
            const k = Math.sin(tt * 10);
            b.head.rotation.x += 0.35; b.jaw.rotation.x = s === 'suitup' ? 0.3 : 0.1;
            E('uArmL', -0.4, 0, 0.9 + 0.15 * k); E('uArmR', -0.4, 0, -0.9 - 0.15 * k);
            if (b.earL) b.earL.rotation.x = -0.6; if (b.earR) b.earR.rotation.x = -0.6;
        }
        if (s === 'wiggle') { b.hips.rotation.z += 0.18 * Math.sin(tt * 26); b.tail0.rotation.z = 0.35 * Math.sin(tt * 18); }
        if (s === 'dizzy') { b.head.rotation.z += 0.18 * Math.sin(tt * 6); b.head.rotation.x += 0.08 * Math.sin(tt * 6 + 1); }
        if (s === 'flat') { model.setEyes(1); b.jaw.rotation.x = 0.3; }
        // look at the cursor / up at a held anvil, while calm
        if (['idle', 'sit', 'meow', 'wave'].includes(s) || c.data.anvilAbove) {
            const up = c.data.anvilAbove ? -0.55 : 0;
            b.head.rotation.x += lerp(0, clamp(-c.lookY * 0.35 + up, -0.6, 0.35), 0.9);
            b.head.rotation.y += clamp(c.lookX * 0.45, -0.5, 0.5);
            if (c.data.anvilAbove) { b.jaw.rotation.x = Math.max(b.jaw.rotation.x, 0.35); if (b.earL) b.earL.rotation.x = -0.8; if (b.earR) b.earR.rotation.x = -0.8; }
        }
    }
    function yawTarget() {
        const c = cat, s = c.state, f = c.face;
        switch (s) {
            case 'walk': case 'run': return f * 1.2;
            case 'crawl': case 'wiggle': return f * 1.3;
            case 'climb': case 'mantle': return f * Math.PI / 2;
            case 'crouch': case 'land': return f * 1.05;
            case 'air': return c.data.tumble ? c.yaw : f * (c.data.pounce ? 1.35 : 1.0);
            case 'swipe': return f * 0.9;
            case 'ride': return f * 0.45;
            case 'held': return f * 0.35;
            default: return f * 0.28;      // facing the viewer, a touch toward where it was going
        }
    }

    // ------------------------------------------------------------ render
    const _v = { a: null, b: null };
    function render(dt, glDraw = true) {
        if (!ready) return;
        const c = cat;
        // yaw spring
        const ty = yawTarget();
        c.yaw += (ty - c.yaw) * (1 - Math.exp(-dt * (c.state === 'climb' || c.state === 'mantle' ? 14 : 8)));
        model.root.rotation.y = c.yaw;
        // pivot: mid-body normally; the scruff when held; spin while tumbling
        const held = c.state === 'held';
        model.root.position.set(0, held ? -scruffY : -cy, 0);
        pivot.position.set(0, cy, 0);
        pivot.rotation.set(0, 0, held ? -c.swing : (c.state === 'air' && c.data.tumble ? c.spin : 0));
        // squash (flattened under the anvil / landing pop): about the feet
        const sq = clamp(c.squash, 0.12, 1.6);
        const sx = sq < 1 ? 1 + (1 - sq) * 0.9 : 1 - (sq - 1) * 0.4;
        model.root.scale.set(sx, sq, sx);
        model.root.position.y = held ? -scruffY : -cy;

        // where the canvas goes: map a world anchor to a page point
        let ax, ay, wx = 0, wy = 0, wz = 0;
        if (held) { ax = c.x; ay = c.y; wy = cy; }
        else if (c.state === 'air' && c.data.tumble) { ax = c.x; ay = c.y - cy * k; wy = cy; }
        else { ax = c.x; ay = c.y; wy = 0; }
        const v = new THREE.Vector3(wx, wy, wz).project(camera);
        const px = (v.x + 1) / 2 * SIDE, py = (1 - v.y) / 2 * SIDE;
        const shake = c.flashT > 0 ? 2.5 : 0;
        const left = ax - px + (shake ? rand(-shake, shake) : 0), top = ay - py + (shake ? rand(-shake, shake) : 0);
        cv.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
        applyTint();
        if (glDraw) renderer.render(scene, camera);

        // page-space box of the model (for hits, bubbles, clipping checks)
        model.root.updateMatrixWorld(true);
        let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
        const pts = ['head', 'hips', 'handL', 'handR', 'footL', 'footR', 'tail8', 'earL', 'earR', 'chest'];
        const p = new THREE.Vector3();
        let hx = 0, hy = 0;
        for (const n of pts) {
            const bone = model.b[n]; if (!bone) continue;
            p.set(0, n === 'head' ? 0.95 : n.startsWith('ear') ? 0.35 : 0, 0);
            bone.localToWorld(p);
            p.project(camera);
            const X = left + (p.x + 1) / 2 * SIDE, Y = top + (1 - p.y) / 2 * SIDE;
            x1 = Math.min(x1, X); y1 = Math.min(y1, Y); x2 = Math.max(x2, X); y2 = Math.max(y2, Y);
            if (n === 'head') { hx = X; }
        }
        p.set(0, 0.45, 0); model.b.head.localToWorld(p); p.project(camera);
        hx = left + (p.x + 1) / 2 * SIDE; hy = top + (1 - p.y) / 2 * SIDE;
        // the stick skeleton in page space, for an exact "is the pointer on the cat" test
        const P = (bone, y = 0) => { p.set(0, y, 0); model.b[bone].localToWorld(p); p.project(camera); return [left + (p.x + 1) / 2 * SIDE, top + (1 - p.y) / 2 * SIDE]; };
        const chains = [['hips', 'chest', 'neck'], ['uArmL', 'fArmL', 'handL'], ['uArmR', 'fArmR', 'handR'], ['thighL', 'shinL', 'footL'], ['thighR', 'shinR', 'footR'], ['tail0', 'tail3', 'tail6', 'tail8']];
        hitSegs.length = 0;
        for (const ch of chains) { let q = P(ch[0]); for (let i = 1; i < ch.length; i++) { const r = P(ch[i]); hitSegs.push([q[0], q[1], r[0], r[1]]); q = r; } }
        p.set(0.56, 0.45, 0); model.b.head.localToWorld(p); p.project(camera);
        const ex = left + (p.x + 1) / 2 * SIDE, ey = top + (1 - p.y) / 2 * SIDE;
        hitHead = [hx, hy, Math.hypot(ex - hx, ey - hy)];
        hitEars = ['earL', 'earR'].filter((n) => model.b[n]).map((n) => P(n, 0.3));
        const pad = 0.2 * catPx;
        c.bbox = { x1: x1 - pad, y1: y1 - pad * 0.6, x2: x2 + pad, y2: y2 + 4, hx, hy, top: y1 };
        renderFx(left, top);
    }
    // hit flash (white) / singed by lava (dark, fading) on top of the base drop-shadows
    const BASE_FILTER = 'drop-shadow(0 0 1px rgba(255, 255, 255, 0.7)) drop-shadow(0 2px 2px rgba(0, 0, 0, 0.55))';
    let lastFilter = '';
    function applyTint() {
        const c = cat;
        let f = '';
        if (c.flashT > 0) f = 'brightness(2.4) saturate(0.2) ';
        else if (c.singedT > 0) { const k = clamp(c.singedT / 5, 0, 1); f = `brightness(${(1 - 0.55 * k).toFixed(2)}) sepia(${(0.6 * k).toFixed(2)}) `; }
        const v = f ? f + BASE_FILTER : '';
        if (v !== lastFilter) { cv.style.filter = v; lastFilter = v; }
    }
    function renderFx() {
        const c = cat, b = c.bbox;
        // speech bubble (DOM, crisp)
        if (c.bubbleT > 0) {
            elBubble.style.display = 'block';
            const bw = elBubble.offsetWidth, bh = elBubble.offsetHeight;
            const bx = clamp(b.hx - bw / 2, 4, W - bw - 4), by = Math.max(ceiling + 4, b.top - bh - 10);
            elBubble.style.transform = `translate3d(${bx.toFixed(0)}px, ${by.toFixed(0)}px, 0)`;
            elBubble.style.opacity = String(clamp(c.bubbleT / 0.25, 0, 1));
            elBubble.style.setProperty('--tail', `${clamp(b.hx - bx, 8, bw - 8).toFixed(0)}px`);
        } else elBubble.style.display = 'none';
        // dizzy stars around the head
        if (c.starsT > 0) {
            elStars.style.display = 'block';
            const t = now() / 1000;
            elStars.querySelectorAll('i').forEach((s, i) => {
                const a = t * 5 + i * 2.09;
                s.style.transform = `translate3d(${(b.hx + Math.cos(a) * 0.32 * catPx - 6).toFixed(1)}px, ${(b.top + 0.1 * catPx + Math.sin(a) * 0.08 * catPx).toFixed(1)}px, 0)`;
            });
        } else elStars.style.display = 'none';
        // Zzz
        if (c.state === 'sleep') {
            elZzz.style.display = 'block';
            const t = now() / 1000;
            elZzz.querySelectorAll('i').forEach((z, i) => {
                const q = (t * 0.45 + i / 3) % 1;
                z.style.opacity = String(Math.sin(q * Math.PI));
                z.style.transform = `translate3d(${(b.hx + (0.25 + q * 0.3) * catPx).toFixed(1)}px, ${(b.top - q * 0.45 * catPx).toFixed(1)}px, 0) scale(${0.7 + q * 0.6})`;
            });
        } else elZzz.style.display = 'none';
        // speed lines while riding the elevator
        const speed = Math.abs(scroll.v);
        if (c.state === 'ride' && speed > 600) {
            elLines.style.display = 'block';
            elLines.style.opacity = String(clamp((speed - 600) / 1500, 0.3, 1));
            elLines.style.transform = `translate3d(${(c.x - 0.5 * catPx).toFixed(0)}px, ${(scroll.v > 0 ? c.y : b.top - catPx * 0.9).toFixed(0)}px, 0)`;
            elLines.style.height = `${(0.9 * catPx).toFixed(0)}px`;
            elLines.style.backgroundPositionY = `${((now() / 1000) * (scroll.v > 0 ? -900 : 900)) % 64}px`;
        } else elLines.style.display = 'none';
        // contact shadow on whatever is below
        let gy = null;
        if (c.grounded) gy = c.y;
        else if (c.state !== 'climb' && c.state !== 'mantle') {
            let best = 1e9;
            for (const pl of allPlats()) {
                if (pl !== FLOOR && !standable(pl)) continue;
                const t = vTop(pl);
                if (c.x >= x1Of(pl) && c.x <= x2Of(pl) && t >= c.y - 2 && t < best) best = t;
            }
            gy = best < 1e9 ? best : null;
        }
        if (gy !== null && c.state !== 'held') {
            const h = Math.max(0, gy - c.y), fade = clamp(1 - h / (3 * catPx), 0, 1);
            const w = 0.62 * catPx * (0.6 + 0.4 * fade) * (c.state === 'flat' ? 1.6 : 1);
            elShadow.style.display = 'block';
            elShadow.style.width = w.toFixed(0) + 'px';
            elShadow.style.opacity = (0.55 * fade).toFixed(2);
            elShadow.style.transform = `translate3d(${(c.x - w / 2).toFixed(1)}px, ${(gy - 5).toFixed(1)}px, 0)`;
        } else elShadow.style.display = 'none';
    }

    // ------------------------------------------------------------ input
    const drag = { on: false, id: null, moved: false, sx: 0, sy: 0, hist: [], suppress: 0 };
    const hitSegs = []; let hitHead = [-999, -999, 0], hitEars = [];
    function segDist(px, py, s) {
        const dx = s[2] - s[0], dy = s[3] - s[1], L = dx * dx + dy * dy || 1;
        const u = clamp(((px - s[0]) * dx + (py - s[1]) * dy) / L, 0, 1);
        return Math.hypot(px - (s[0] + u * dx), py - (s[1] + u * dy));
    }
    // exact: on the head (or ears), or within tol px of a limb / the body stick
    function hitBody(x, y, tol) {
        if (!ready) return false;
        if (Math.hypot(x - hitHead[0], y - hitHead[1]) <= hitHead[2] * 1.05 + tol * 0.5) return true;
        for (const e of hitEars) if (Math.hypot(x - e[0], y - e[1]) <= 0.1 * catPx + tol * 0.5) return true;
        const w = 0.05 * catPx + tol;
        for (const sg of hitSegs) if (segDist(x, y, sg) <= w) return true;
        return false;
    }
    const CONTROL = 'a, button, input, select, textarea, label, summary, [role="button"], [tabindex]';
    function grabbable(x, y, target) {
        if (!hit(x, y)) return false;
        const t = target && target.closest ? target : null;
        if (t && t.closest(NO_GO)) return false;                    // never steal taps from the corner controls / dock / topbar
        // forgiving grab: a stick figure is mostly air, so allow 14px around the
        // body (missing it starts a text selection); over a link or button only
        // (nearly) the body itself counts, so we never steal those clicks
        return hitBody(x, y, t && t.closest(CONTROL) ? 4 : 14);
    }
    function hit(x, y) {
        const b = cat.bbox;
        if (!ready || !b || x < b.x1 || x > b.x2 || y < b.y1 || y > b.y2) return false;
        return true;
    }
    let hovering = false;
    function setHover(on) {
        if (on === hovering) return;
        hovering = on;
        document.documentElement.classList.toggle('cat-hover', on);
    }
    document.addEventListener('pointermove', (e) => {
        pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = now(); pointer.inside = true;
        if (drag.on && e.pointerId === drag.id) {
            if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) { drag.moved = true; pickUp(); }
            if (drag.moved) { drag.hist.push([e.clientX, e.clientY, now()]); if (drag.hist.length > 8) drag.hist.shift(); }
            return;
        }
        if (e.pointerType === 'mouse') setHover(grabbable(e.clientX, e.clientY, e.target));
    }, { passive: true });
    document.documentElement.addEventListener('mouseleave', () => { pointer.inside = false; setHover(false); });
    document.addEventListener('pointerdown', (e) => {
        if (drag.on || e.button > 0 || !grabbable(e.clientX, e.clientY, e.target)) return;
        e.preventDefault(); e.stopPropagation();
        drag.on = true; drag.id = e.pointerId; drag.moved = false;
        drag.sx = e.clientX; drag.sy = e.clientY; drag.hist = [[e.clientX, e.clientY, now()]];
        pointer.x = e.clientX; pointer.y = e.clientY;
        try { document.documentElement.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
        document.documentElement.classList.add('cat-drag');
        wake();
    }, { capture: true });
    document.addEventListener('touchstart', (e) => {
        const t = e.touches[0];
        if (t && e.touches.length === 1 && grabbable(t.clientX, t.clientY, e.target)) e.preventDefault();   // don't scroll: we're grabbing the cat
    }, { capture: true, passive: false });
    document.addEventListener('touchmove', (e) => { if (drag.on) e.preventDefault(); }, { capture: true, passive: false });
    document.addEventListener('selectstart', (e) => { if (drag.on) e.preventDefault(); }, true);
    function endDrag(e, cancel) {
        if (!drag.on || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
        drag.on = false;
        drag.suppress = now();
        document.documentElement.classList.remove('cat-drag');
        try { document.documentElement.releasePointerCapture(drag.id); } catch (_) { /* fine */ }
        if (!drag.moved) { if (!cancel) tapped(); return; }
        const h = drag.hist, b = h[h.length - 1];
        let a = h[0];                                    // velocity over the last ~100ms only (a flick, not the whole drag)
        for (let i = h.length - 2; i >= 0; i--) { a = h[i]; if (b[2] - h[i][2] > 90) break; }
        const dt = Math.max(16, b[2] - a[2]) / 1000;
        let vx = (b[0] - a[0]) / dt, vy = (b[1] - a[1]) / dt;
        if (cancel || now() - b[2] > 120) { vx = 0; vy = 0; }
        const sp = Math.hypot(vx, vy), max = 2800;
        if (sp > max) { vx *= max / sp; vy *= max / sp; }
        // from the scruff down to the feet
        cat.y = cat.y + (scruffY) * k * Math.cos(cat.swing);
        cat.x = clamp(cat.x, margin(), W - margin());
        cat.vx = vx * 0.8; cat.vy = vy * 0.8;
        cat.grounded = false; cat.plat = null; cat.queue.length = 0;
        const hard = sp > 650;
        cat.spin = 0; cat.spinV = hard ? clamp(vx / 110, -15, 15) || 7 : 0;
        setState('air', { tumble: hard, from: cat.y });
        wake();
    }
    document.addEventListener('pointerup', (e) => endDrag(e, false), true);
    document.addEventListener('pointercancel', (e) => endDrag(e, true), true);
    document.documentElement.addEventListener('lostpointercapture', (e) => { if (drag.on && e.pointerId === drag.id) endDrag(e, false); });
    window.addEventListener('blur', () => { if (drag.on) endDrag(null, true); });
    document.addEventListener('click', (e) => {
        if (now() - drag.suppress < 450) { e.preventDefault(); e.stopPropagation(); drag.suppress = 0; }
    }, true);
    function pickUp() {
        cat.queue.length = 0;
        cat.grounded = false; cat.plat = null;
        cat.swing = 0; cat.swingV = 0; cat.squash = 1; cat.squashV = 0;
        setState('held', { calm: 0 });
        cat.x = pointer.x; cat.y = pointer.y;
        say(['mrrp!', 'HEY', 'mew?!'][Math.floor(Math.random() * 3)], 1.2);
    }
    function tapped() {
        if (isStill()) { say(); renderNow(); return; }
        cat.queue.length = 0;
        if (cat.state === 'sleep') { cat.queue.push(T.hold('stretch', 3.3)); say('...mrr?'); return next(); }
        if (cat.grounded) { setState('meow', { dur: 1.5 }); cat.queue.push(T.hold('sit', rand(1.5, 3))); }
    }
    function updateHeld(dt) {
        const c = cat;
        c.t += dt;
        if (c.bubbleT > 0) c.bubbleT -= dt;
        const vx = (pointer.x - c.x) / Math.max(dt, 0.008);
        const ax = (vx - (c.data.lastVx || 0)) / Math.max(dt, 0.008);
        c.data.lastVx = vx;
        c.x = pointer.x; c.y = pointer.y;
        const L = scruffY * k;
        c.swingV += (-(GRAV / L) * Math.sin(c.swing) - (clamp(ax, -40000, 40000) / L) * Math.cos(c.swing) * 0.35) * dt;
        c.swingV *= Math.exp(-dt * 2.4);
        c.swing = clamp(c.swing + c.swingV * dt, -1.3, 1.3);
        if (Math.abs(vx) > 40) c.face = vx > 0 ? -1 : 1;
        c.data.calm = clamp((c.data.calm || 0) + (Math.abs(vx) < 30 ? dt * 0.4 : -dt * 2), 0, 0.75);
    }

    // ------------------------------------------------------------ loop
    let raf = 0, last = 0, frameMs = 0;
    let animAcc = 0, renderAcc = 0;
    const CALM = new Set(['idle', 'sit', 'sleep', 'groom', 'yawn', 'stretch', 'meow', 'wave', 'crouch', 'dizzy']);
    let swallowed = false;          // eaten by the chomper (src/chomper.js): hidden, frozen
    function frame(t) {
        raf = 0;
        if (swallowed) return;
        const t0 = performance.now();
        let dt = (t - (last || t)) / 1000;
        last = t;
        dt = clamp(dt, 0.001, 0.05);            // tab hidden → shown: no teleporting
        refreshPlatforms(false);
        trackScroll(dt);
        lookAt(dt);
        if (cat.state === 'held') updateHeld(dt);
        else if (isStill() && cat.grounded && cat.state !== 'flat') {
            // calm: sit and ride the scroll; if the platform leaves the screen, settle on the floor (no falls, no launches)
            cat.t += dt; if (cat.bubbleT > 0) cat.bubbleT -= dt;
            if (cat.plat === ANVIL && !anvilPlat()) cat.plat = FLOOR;
            if (cat.plat && cat.plat !== FLOOR) { const t = vTop(cat.plat); if (!fresh(cat.plat) || t > floorY - 1) cat.plat = FLOOR; }
            if (cat.plat) cat.y = vTop(cat.plat);
            cat.x = clamp(cat.x, x1Of(cat.plat || FLOOR), Math.max(x1Of(cat.plat || FLOOR), x2Of(cat.plat || FLOOR)));
            if (cat.state !== 'sit') setState('sit', { dur: 1e9 });
        }
        else update(dt);
        recover(dt);
        if (cat.flashT > 0) cat.flashT -= dt;
        if (cat.singedT > 0) cat.singedT -= dt;
        if (dbgCv) drawDebug();
        if (ready) {
            // Perf: physics runs every frame, but the WebGL draw is the costly
            // part. Calm grounded poses redraw at ~30fps; off-screen, not at all.
            // The cat's page position (a CSS transform) updates every frame so
            // motion stays smooth; the 3D pose is redrawn at 30fps (20 when
            // calm, every frame only while held), and not at all off-screen.
            animAcc += isStill() && cat.grounded ? 0 : dt; renderAcc += dt;
            const calm = cat.grounded && !drag.on && Math.abs(cat.vx || 0) < 5 &&
                (CALM.has(cat.state) || CALM.has(cat.data && cat.data.act));
            const vis = cat.x > -220 && cat.x < W + 220 && cat.y > -260 && cat.y < H + 260;
            const held = drag.on || cat.state === 'held';
            const low = window.__quality === 'low';
            const due = held || renderAcc >= (calm ? (low ? 1 / 15 : 1 / 20) : (low ? 1 / 20 : 1 / 30)) - 0.002;
            if (vis) {
                if (due) { driveAnim(animAcc); animAcc = 0; }
                render(dt, due);
                if (due) renderAcc = 0;
            } else { animAcc = Math.min(animAcc, 0.1); renderAcc = 0; }
        }
        frameMs = frameMs * 0.95 + (performance.now() - t0) * 0.05;
        if (shouldRun()) raf = requestAnimationFrame(frame);
    }
    function lookAt(dt) {
        const c = cat;
        if (pointer.inside && now() - pointer.t < 4000) {
            const dx = (pointer.x - c.bbox.hx) / (3 * catPx), dy = (pointer.y - c.bbox.hy) / (3 * catPx);
            c.lookX += (clamp(dx, -1, 1) - c.lookX) * (1 - Math.exp(-dt * 6));
            c.lookY += (clamp(dy, -1, 1) - c.lookY) * (1 - Math.exp(-dt * 6));
        } else { c.lookX *= Math.exp(-dt * 2); c.lookY *= Math.exp(-dt * 2); }
    }
    // never lost: off-screen for too long (and not mid-launch) → drop back in from the top
    function recover(dt) {
        const c = cat, b = c.bbox;
        const launched = c.state === 'air' && c.data.launch;
        const out = b.x2 < 0 || b.x1 > W || b.y2 < 0 || b.y1 > H || !isFinite(c.x) || !isFinite(c.y);
        // riding a platform that scrolled out of view: it's still on the page,
        // just not where you're looking. Wait; after ~10s away (and once the
        // page is at rest) it hops back in from the top to find you.
        const riding = c.grounded && c.plat && c.plat !== FLOOR && isFinite(c.y) && (c.y < ceiling + 4 || c.y - catPx > H);
        if (riding) {
            c.offscreenFor = 0;
            c.awayFor = (c.awayFor || 0) + dt;
            if (c.awayFor > 10 && Math.abs(scroll.v) < 40 && !isStill()) { c.awayFor = 0; dropIn(); say(['mrrp?', 'found you', 'meow!'][Math.floor(Math.random() * 3)]); }
            return;
        }
        c.awayFor = 0;
        c.offscreenFor = out && !launched && c.state !== 'held' ? c.offscreenFor + dt : 0;
        if (c.offscreenFor > 1.2 || (launched && c.stateAge > 6)) { c.offscreenFor = 0; dropIn(); }
    }
    function dropIn(x) {
        if (swallowed) { swallowed = false; cv.style.visibility = ''; fx.style.visibility = ''; }
        cat.x = x ?? rand(0.2, 0.8) * W; cat.y = ceiling + catPx * 1.15;
        cat.vx = 0; cat.vy = 0; cat.queue.length = 0; cat.grounded = false; cat.plat = null; cat.spin = 0; cat.spinV = 0; cat.squash = 1;
        setState('air', {});
        wake();
    }
    function shouldRun() {
        if (document.hidden) return false;
        if (drag.on || cat.state === 'held') return true;
        if (isStill()) return !cat.grounded || cat.bubbleT > 0 || cat.state === 'flat' || !ready;
        return true;
    }
    function wake() { if (!raf && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }
    function renderNow() { wake(); }

    window.addEventListener('scroll', () => { if (!raf) wake(); }, { passive: true });
    function onResize() {
        const was = { W, H };
        measure(); sizeRenderer(); refreshPlatforms(true);
        cat.x = clamp(cat.x * (was.W ? W / was.W : 1), margin(), W - margin());
        if (cat.grounded && cat.plat === FLOOR) cat.y = floorY;
        wake();
    }
    window.addEventListener('resize', onResize);
    window.addEventListener('qualitychange', () => { if (ready) sizeRenderer(); wake(); });
    window.addEventListener('orientationchange', () => setTimeout(onResize, 150));
    if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { last = 0; scroll.last = (window.__sy ? window.__sy() : window.scrollY); scroll.v = 0; wake(); } });
    document.addEventListener('click', (e) => {
        const a = e.target && e.target.closest && e.target.closest('a[href^="#"]');
        if (a) scroll.quietUntil = now() + 2200;                                 // in-page nav scrolls the page for you: no launch
        setTimeout(() => { refreshPlatforms(true); wake(); }, 60);               // filters, anchors, the anvil
    }, true);
    window.addEventListener('motionchange', () => {
        cat.queue.length = 0;
        if (isStill()) { if (cat.grounded) setState('sit', { dur: 1e9 }); }
        else if (cat.grounded) decide();
        wake();
    });

    // ------------------------------------------------------------ start
    function spawnAt(x, y) {
        cat.x = x; cat.y = y; cat.vx = 0; cat.vy = 0; cat.queue.length = 0;
        cat.grounded = false; cat.plat = null; cat.spin = 0; cat.spinV = 0; cat.squash = 1;
        setState('air', {});
        wake();
    }
    let readyResolve;
    const readyP = new Promise((r) => { readyResolve = r; });
    async function start() {
        try {
            mount();
            await load();
        } catch (err) { console.warn('[cat] 3D failed to load', err); cv.remove(); fx.remove(); return; }
        refreshPlatforms(true);
        const cab = plats.find((p) => p.el.classList.contains('cabinet') && standable(p));
        const sx = cab ? rand(cab.x1 + 0.6 * catPx, cab.x2 - 0.6 * catPx) : W * 0.7;
        if (isStill()) {
            cat.x = sx; standOn(cab || FLOOR); setState('sit', { dur: 1e9 });
        } else {
            spawnAt(sx, ceiling + catPx * 1.2);
            cat.queue.push(T.hold('idle', 0.8), T.hold('meow', 1.5));
        }
        wake();
        readyResolve(true);
    }
    const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 400));
    const go = () => idle(() => start(), { timeout: 2500 });
    if (document.readyState === 'complete') setTimeout(go, 300);
    else window.addEventListener('load', () => setTimeout(go, 300));

    // ------------------------------------------------------------ debug / tests
    // Bottom-left "Reset" button: drop the cat back in from the top, fresh.
    window.addEventListener('site:reset', () => { try { dropIn(); } catch (e) { /* not ready yet */ } });

    // The chomper (src/chomper.js) can swallow the cat and spit it back out.
    function swallow() {
        if (swallowed || !ready || cat.state === 'held') return false;
        swallowed = true;
        cv.style.visibility = 'hidden'; fx.style.visibility = 'hidden';
        cat.queue.length = 0; setState('swallowed', {});
        cat.bbox = { x1: -99, y1: -99, x2: -99, y2: -99, hx: -99, hy: -99, top: 0 };
        return true;
    }
    function spit(x, y, vx = 0, vy = -400) {
        if (!swallowed) return false;
        swallowed = false;
        cv.style.visibility = ''; fx.style.visibility = '';
        spawnAt(clamp(x, margin(), W - margin()), Math.max(ceiling + catPx * 1.15, y));
        cat.vx = vx; cat.vy = vy;
        cat.spinV = clamp(vx / 120, -12, 12) || 8; cat.starsT = 3.2;
        setState('air', { tumble: true, from: cat.y });
        say(['ack!', 'blech', '@_@'][Math.floor(Math.random() * 3)], 1.3);
        wake();
        return true;
    }

    window.__cat2d = {
        get swallowed() { return swallowed; },
        swallow, spit,
        get state() { return cat.state; },
        cat, FLOOR, ready: readyP,
        get platforms() { return plats; },
        get scrollV() { return scroll.v; },
        get frameMs() { return frameMs; },
        get k() { return k; }, get side() { return SIDE; },
        spawn: spawnAt, dropIn, decide, flatten,
        hit: knock, debugPlatforms,
        suitUp, suitOff, get suited() { return suit.on; }, get suitPhase() { return suit.phase; },
        get patience() { return cat.patience; },
        do(name, arg) {
            cat.queue.length = 0;
            const pl = cat.plat;
            switch (name) {
                case 'hop': { const r = reachable(); if (r.length) { planHop(r[(arg || 0) % r.length]); next(); } return r.length; }
                case 'climb': { const c = climbables(); if (c.length) { const q = c[(arg || 0) % c.length], d = q.side < 0 ? 1 : -1; cat.queue.push(T.walkTo(q.sx - d * wallGap()), T.face(d), T.climb({ sx: q.sx, pl: q.pl, face: d })); next(); } return c.length; }
                case 'wall': { const left = arg === 'left' || (arg == null && cat.x < W / 2); const d = left ? -1 : 1; const sx = left ? 0 : W; const fr = rangeOf(FLOOR); cat.queue.push(T.walkTo(clamp(sx - d * wallGap(), fr[0], fr[1])), T.face(d), T.climb({ sx, wall: true, stopY: cat.y - 0.45 * (cat.y - ceiling), face: d })); next(); return 1; }
                case 'walk': case 'run': cat.queue.push(T.walkTo(arg ?? clamp(cat.x + 150, x1Of(pl) + 10, x2Of(pl) - 10), name === 'run'), T.hold('idle', 1.5)); next(); return 1;
                case 'crawl': cat.queue.push(T.crawlTo(arg ?? clamp(cat.x + 120, x1Of(pl) + 10, x2Of(pl) - 10)), T.hold('idle', 1.5)); next(); return 1;
                case 'pounce': pointer.inside = true; pointer.t = now(); cat.queue.push(T.hold('wiggle', 0.7), () => pounce(), T.hold('swipe', 1.5), T.hold('sit', 3)); next(); return 1;
                case 'say': say(arg); return 1;
                case 'launch': elevatorStop(arg || 3000, -1); return 1;
                default: setState(name, { dur: arg || 3 }); cat.queue.push(T.hold('idle', 1.5)); return 1;
            }
        },
    };
})();
