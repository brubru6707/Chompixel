// Escapees: when the anvil smashes a project card, the characters from that
// card's hover animation (src/quirks/*.js) slip out and live on the page.
// They pop out of the card with a spin, fall, land on the scrap pile at the
// bottom of the screen (window.__anvilPile.surfaceY(x), or the floor), and
// then get on with it: zombies and monsters shamble along the pile, rats dart
// about, Chompixel's hero throws axes at the walkers (who fall over and stay
// down for a while), parts tumble and settle, chip layers flutter down.
// The anvil squashes them flat if it lands on them and knocks loose parts
// around when it lands nearby. The bottom-left Reset button ('site:reset')
// poofs them all away.
//
// Each quirk module may expose escapees(thumbRect) -> sprite descriptors:
//   { frames: [canvas...], fps, w, h, x, y (viewport px: center x, FEET y),
//     kind: 'walker'|'scurrier'|'shooter'|'hopper'|'rigid'|'flyer',
//     facing: 1|-1, bullet?: [canvas...] (shooter), bulletSize?: [w, h] }
// One fixed, transparent, pointer-events:none canvas draws everything.

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MAX = () => Math.round((window.innerWidth < 640 ? 36 : 60) * (window.__quality === 'low' ? 0.6 : 1));
const GRAV = 1700;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];

// ---------- layer ----------
const cv = document.createElement('canvas');
cv.className = 'escapees-layer';
cv.setAttribute('aria-hidden', 'true');
Object.assign(cv.style, { position: 'fixed', left: '0', top: '0', width: '100vw', height: '100vh', pointerEvents: 'none', zIndex: '65' });
document.body.appendChild(cv);
const g = cv.getContext('2d');
let W = 0, H = 0, DPR = 1;
function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    cv.style.width = W + 'px'; cv.style.height = H + 'px';
}
resize();
window.addEventListener('resize', () => { resize(); kick(); });
window.addEventListener('qualitychange', () => { enforceCap(); kick(); });

// ---------- the ground ----------
// Where things stand: the top of the anvil's scrap pile at x if the anvil
// exposes it, else the bottom of the screen (or the top of the phone dock).
function floorY() {
    const dock = document.querySelector('.mobile-dock');
    if (dock && dock.classList.contains('show')) {
        const r = dock.getBoundingClientRect();
        if (r.height && r.top > 0) return r.top;
    }
    return H;
}
// Never stand higher than just under the sticky topbar, even on a tall scrap
// tower, so nobody walks off the top of the screen.
function ceilingY() {
    const bar = document.querySelector('.topbar');
    const b = bar ? bar.getBoundingClientRect().bottom : 60;
    return Math.max(0, b) + 70;
}
function surfaceY(x) {
    const f = floorY();
    const p = window.__anvilPile;
    if (p && typeof p.surfaceY === 'function') {
        const y = p.surfaceY(Math.max(0, Math.min(W - 1, x)));
        if (Number.isFinite(y)) return Math.max(Math.min(f, ceilingY()), Math.min(f, y));
    }
    return f;
}
// Keep clear of the bottom-left Reset button and the bottom-right controls:
// they aren't ground, so treat their columns as walls when walking.
function blockedX() {
    const out = [];
    for (const sel of ['.site-reset', '.corner-controls', '.anvil-reset', '[data-site-reset]']) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.width && r.bottom > H - 140) out.push([r.left - 6, r.right + 6, r.top - 4]);
    }
    return out;
}

// ---------- state ----------
let ents = [], bullets = [], fx = [], pops = [];
let aggroCount = 0;
let raf = 0, last = 0, frozen = !!window.__motionStill || reduceMotion;
const whiteCache = new WeakMap();
function whiteOf(src) {
    let c = whiteCache.get(src);
    if (c) return c;
    c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const x = c.getContext('2d');
    x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    whiteCache.set(src, c);
    return c;
}

const SPEED = { walker: [26, 48], scurrier: [110, 190], shooter: [36, 58], hopper: [40, 70], rigid: [0, 0], flyer: [0, 0] };

let nextId = 1;
function spawn(d, cardRect) {
    if (!d || !d.frames || !d.frames.length) return;
    const cx = cardRect.left + cardRect.width / 2;
    const e = {
        id: nextId++, d, kind: d.kind || 'rigid', w: d.w, h: d.h,
        x: d.x, y: d.y,
        vx: (d.x - cx) * rand(1.2, 2.2) + rand(-90, 90),
        vy: -rand(380, 640),
        rot: 0, vrot: rand(-9, 9),
        facing: d.facing || (Math.random() < 0.5 ? -1 : 1),
        state: 'air', t: 0, ft: Math.random() * 10, age: 0,
        speed: rand(...(SPEED[d.kind] || [30, 50])),
        hp: d.hp || (d.kind === 'walker' ? 2 : 1), flash: 0,
        dead: false, deadT: 0, squash: 0, fade: 1, dying: false,
        cool: rand(0.6, 1.4), pause: 0, hopIn: rand(0.4, 1.6), flutter: rand(0, 6),
        lie: d.kind === 'flyer' ? pick([-1, 1]) : 0,
        indestructible: !!d.indestructible, turret: !!d.turret, rebuilder: !!d.rebuilder, owlbot: !!d.owlbot, hot: 0, recoil: 0,
    };
    if (e.kind === 'flyer') { e.vy = -rand(120, 260); e.vrot = rand(-3, 3); }
    if (frozen) { e.rot = 0; e.vy = 0; land(e); e.rot = e.rest || 0; }
    ents.push(e);
}

function enforceCap() {
    const live = ents.filter((e) => !e.dying && !e.indestructible && !e.drone);
    let over = live.length - MAX();
    if (over <= 0) return;
    // fade corpses first, then the oldest
    const order = live.slice().sort((a, b) => (b.dead - a.dead) || (b.age - a.age));
    for (const e of order) { if (over-- <= 0) break; e.dying = true; }
}

function puff(x, y, n = 10, col = ['#e8e4f2', '#b9b0dd', '#8c84ad']) {
    for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, s = rand(40, 180);
        fx.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: rand(0.35, 0.7), max: 0.7, s: pick([3, 4, 5]), c: pick(col), drag: 3 });
    }
}
function pop(text, x, y, color = '#ffe14d') { pops.push({ text, x, y, life: 1.1, color }); }

// ---------- the cat and the lava ----------
function theCat() {
    const c = window.__cat2d;
    if (!c || !c.cat || c.swallowed) return null;
    const k = c.cat, b = k.bbox;
    if (!Number.isFinite(k.x) || !b || b.x2 < 0 || b.x1 > W || k.state === 'held' || k.state === 'swallowed') return null;
    return { api: c, x: k.x, y: k.y, cy: (b.y1 + b.y2) / 2, b, grounded: k.grounded, half: Math.max(14, (b.x2 - b.x1) * 0.28) };
}
const lavaY = (x) => { const L = window.__lava; return L && L.surfaceY && L.poolActive !== false ? L.surfaceY(Math.max(0, Math.min(W - 1, x))) : Infinity; };
// lava over the ground here (the pile can stick out above it)
const isLava = (x) => { const ly = lavaY(x); return ly < Infinity && ly < surfaceY(x) - 1.5; };
function explode(e) {
    if (e.dying) return;
    if (e.indestructible) { e.hot = 3; clang(e, 'TSSS'); return; }
    const L = window.__lava;
    if (L && L.boom) L.boom(e.x, e.y - e.h / 2, Math.max(1.2, (e.h * 2.6) / 40));
    puff(e.x, e.y - e.h / 2, 14, ['#ff7a1a', '#ffd36a', '#3a2a2a', '#fff']);
    e.dying = true; e.fade = 0;
}
function startDissolve(e) {
    if (e.indestructible) { e.hot = 3; return; }
    if (e.dissolving != null) return;
    e.dissolving = 0; e.dissolveDur = rand(10, 16); e.state = 'lava'; e.vx = 0; e.vy = 0; e.vrot = 0;
}
// jump over lava ahead, or turn back if it's too wide
function lavaHop(e) {
    const dir = e.facing, max = Math.max(150, e.h * 5);
    for (let d = 10; d <= max; d += 8) {
        const q = e.x + dir * d;
        if (q < e.w / 2 || q > W - e.w / 2) break;
        if (!isLava(q) && !isLava(q + dir * e.w * 0.4)) {
            const dist = q + dir * e.w * 0.3 - e.x, T = Math.max(0.42, Math.min(0.75, Math.abs(dist) / 320));
            e.state = 'air'; e.vx = dist / T; e.vy = -0.5 * GRAV * T + (surfaceY(q) - e.y) / T; e.vrot = 0; e.lavaHop = true;
            if (Math.random() < 0.4) pop('!', e.x, e.y - e.h - 8, '#ffb22e');
            return true;
        }
    }
    e.facing *= -1; e.pause = rand(0.2, 0.5);
    return true;
}

// ---------- per-kind behaviour ----------
function onGround(e, dt) {
    if (e.indestructible) { specialGround(e, dt); return; }
    const blocks = blockedX();
    const surf = surfaceY(e.x);
    // if the ground fell away under it (pile shifted), fall
    if (surf - e.y > 8) { e.state = 'air'; e.vy = 0; return; }
    e.y += (surf - e.y) * Math.min(1, dt * 18);
    if (isLava(e.x) && e.y > lavaY(e.x) + 1) {
        if (e.zenT > 0) { lavaHop(e); return; }                 // invincible during Zenith: just hop out
        if (e.kind === 'rigid' || e.kind === 'flyer' || e.dead) startDissolve(e); else explode(e);
        return;
    }
    if (e.calmT > 0) e.calmT -= dt;
    if (e.biteCool > 0) e.biteCool -= dt;
    if (e.lunge > 0) e.lunge -= dt;
    if (e.dead) { e.deadT += dt; if (e.deadT > 7) e.dying = true; return; }
    if (e.kind === 'shooter' && heroBrain(e, dt)) return;
    // standing under the Reset button or the corner controls: get out from under
    const under = blocks.find(([a, b, top]) => e.x > a && e.x < b && e.y > top);
    if (e.kind === 'rigid' || e.kind === 'flyer') {
        if (under) { const [a, b] = under; e.vx = (e.x - a < b - e.x ? -1 : 1) * 90; if (a <= 0 && e.vx < 0) e.vx = 90; if (b >= W && e.vx > 0) e.vx = -90; }
        e.vx *= Math.pow(0.02, dt);
        e.x += e.vx * dt;
        e.rot += (e.rest - e.rot) * Math.min(1, dt * 10);
        return;
    }
    // walkers & co
    e.ft += dt;
    // run from the chomper (Bruno's avatar come alive) when it's close
    const C = window.__chomper;
    let flee = 1;
    if (C && C.active && Number.isFinite(C.x)) {
        const cx = C.x + (C.w || 0) / 2, cy = C.y + (C.h || 0) / 2;
        if (Math.hypot(cx - e.x, cy - (e.y - e.h / 2)) < 240) {
            e.facing = cx > e.x ? -1 : 1; e.pause = 0; flee = 2.2;
            if (!e.scared) { e.scared = true; pop('!', e.x, e.y - e.h - 8, '#ff5a5a'); }
        } else e.scared = false;
    }
    // the cat: zombies chase and bite it, rats run from it
    const cat = theCat();
    let chase = 1;
    if (cat && flee === 1) {
        const dx = cat.x - e.x, same = cat.grounded && Math.abs(cat.y - e.y) < 46;
        if (e.kind === 'scurrier' && Math.hypot(dx, cat.cy - (e.y - e.h / 2)) < 170) {
            e.facing = dx > 0 ? -1 : 1; e.pause = 0; flee = 1.9;
        } else if (e.kind === 'walker' && !e.d.friendly && !(e.calmT > 0) && same && Math.abs(dx) < 320 && (e.aggro || aggroCount < 3)) {
            if (!e.aggro) { e.aggro = true; aggroCount++; }
            e.fightT = (e.fightT || 0) + dt;
            e.facing = dx > 0 ? 1 : -1; e.pause = 0; chase = 1.35;
            if (Math.abs(dx) < e.w * 0.45 + cat.half && !(e.biteCool > 0)) {
                e.biteCool = rand(1.0, 1.6); e.lunge = 0.18;
                pop('CHOMP', e.x + e.facing * e.w * 0.3, e.y - e.h - 6, '#ff3b52');
                fx.push({ x: cat.x - e.facing * 4, y: cat.cy, vx: 0, vy: 0, life: 0.12, max: 0.12, s: 10, c: '#ff3b52', drag: 0 });
                cat.api.hit({ vx: e.facing * rand(520, 760), vy: -rand(640, 820), kind: 'bite', from: { x: e.x, y: e.y } });
            }
            if (e.fightT > 20) { e.aggro = false; aggroCount = Math.max(0, aggroCount - 1); e.fightT = 0; e.calmT = 15; e.facing *= -1; }
        } else if (e.aggro) { e.aggro = false; aggroCount = Math.max(0, aggroCount - 1); }
    } else if (e.aggro) { e.aggro = false; aggroCount = Math.max(0, aggroCount - 1); }
    if (e.pause > 0) { e.pause -= dt; }
    else {
        const nx = e.x + e.facing * e.speed * flee * chase * (e.zenT > 0 ? 2 : 1) * dt;
        if (isLava(nx + e.facing * e.w * 0.45) && !isLava(e.x)) { lavaHop(e); return; }
        const ahead = surfaceY(nx + e.facing * e.w * 0.4);
        if (under) { const [a, b] = under; e.facing = (e.x - a < b - e.x && a > 0) || b >= W ? -1 : 1; }
        const wall = nx < e.w / 2 || nx > W - e.w / 2 || (!under && blocks.some(([a, b, top]) => nx + e.facing * e.w * 0.4 > a && nx + e.facing * e.w * 0.4 < b && surfaceY(nx) > top));
        if (wall || surf - ahead > e.h * 0.55) { e.facing *= -1; e.pause = rand(0.1, 0.5); }
        else e.x = nx;
        // bump into each other: turn around now and then
        for (const o of ents) {
            if (o === e || o.dead || o.state !== 'ground' || o.kind === 'rigid' || o.kind === 'flyer') continue;
            const dx = o.x - e.x;
            if (Math.abs(dx) < (e.w + o.w) * 0.32 && Math.sign(dx) === e.facing && Math.abs(o.y - e.y) < e.h) {
                if (Math.random() < 0.6) { e.facing *= -1; e.pause = rand(0.1, 0.4); }
                break;
            }
        }
        if (flee === 1 && e.kind === 'scurrier' && Math.random() < dt * 0.9) { e.pause = rand(0.2, 0.9); if (Math.random() < 0.4) e.facing *= -1; }
        if (flee === 1 && e.kind === 'walker' && Math.random() < dt * 0.12) e.facing *= -1;
    }
    if (e.kind === 'hopper') {
        e.hopIn -= dt;
        if (e.hopIn <= 0) { e.state = 'air'; e.vy = -rand(260, 420); e.vx = e.facing * rand(60, 120); e.vrot = 0; e.hopIn = rand(0.6, 1.8); }
    }
    if (e.kind === 'shooter') {
        e.cool -= dt;
        if (e.cool <= 0) {
            let best = null, bd = 520;
            for (const o of ents) {
                if (o.dead || o.kind !== 'walker' || o.d.friendly || o.state !== 'ground') continue;
                const dx = Math.abs(o.x - e.x);
                if (dx < bd && Math.abs(o.y - e.y) < 90) { bd = dx; best = o; }
            }
            // the cat is fair game too (preferred most of the time)
            const cat = theCat();
            if (cat && Math.abs(cat.x - e.x) > 30 && Math.abs(cat.x - e.x) < 560 && e.y - cat.cy < 300 && cat.cy - e.y < 120 && (!best || Math.random() < 0.65)) {
                e.facing = cat.x > e.x ? 1 : -1;
                const sx = e.x + e.facing * e.w * 0.45, sy = e.y - e.h * 0.55;
                const sp = 560, t = Math.max(0.12, Math.abs(cat.x - sx) / sp);
                const vy = (cat.cy - sy - 0.5 * 220 * t * t) / t + rand(-70, 70);         // aim, with jitter: sometimes misses
                const b = e.d.bullet;
                const bw = (e.d.bulletSize && e.d.bulletSize[0]) || e.w * 0.4, bh = (e.d.bulletSize && e.d.bulletSize[1]) || e.h * 0.4;
                bullets.push({ x: sx, y: sy, vx: e.facing * sp, vy, frames: b, w: bw, h: bh, rot: 0, life: 1.4, from: e, atCat: true });
                fx.push({ x: sx + e.facing * 4, y: sy, vx: 0, vy: 0, life: 0.07, max: 0.07, s: 6, c: '#ffe14d', drag: 0 });
                e.pause = 0.25; e.cool = rand(0.7, 1.1);
                best = null;
            } else if (best) {
                e.facing = best.x > e.x ? 1 : -1;
                const b = e.d.bullet;
                const bw = (e.d.bulletSize && e.d.bulletSize[0]) || e.w * 0.4, bh = (e.d.bulletSize && e.d.bulletSize[1]) || e.h * 0.4;
                bullets.push({ x: e.x + e.facing * e.w * 0.45, y: e.y - e.h * 0.55, vx: e.facing * 520, vy: -40, frames: b, w: bw, h: bh, rot: 0, life: 1.2, from: e });
                fx.push({ x: e.x + e.facing * e.w * 0.55, y: e.y - e.h * 0.55, vx: 0, vy: 0, life: 0.07, max: 0.07, s: 6, c: '#ffe14d', drag: 0 });
                e.pause = 0.25;
                e.cool = rand(0.7, 1.4);
            } else if (e.cool <= 0) e.cool = 0.5;
        }
    }
}

function land(e) {
    // never come to rest on the floor under the Reset button or the corner controls
    for (const [a, b, top] of blockedX()) {
        if (e.x + e.w * 0.4 > a && e.x - e.w * 0.4 < b && surfaceY(e.x) > top) {
            const left = a - e.w * 0.5, right = b + e.w * 0.5;
            e.x = (a <= 0) ? right : (b >= W) ? left : (e.x - a < b - e.x ? left : right);
        }
    }
    const surf = surfaceY(e.x);
    e.y = surf;
    if (e.kind === 'rigid' && Math.abs(e.vy) > 380) {
        e.vy *= -0.32; e.vx *= 0.6; e.vrot *= 0.5;
        return false;
    }
    e.state = 'ground'; e.vy = 0;
    if (e.kind === 'rigid' || e.kind === 'flyer') {
        // settle flat: nearest quarter turn for parts, flat for plates
        e.rest = e.kind === 'flyer' || e.indestructible ? 0 : Math.round(e.rot / (Math.PI / 2)) * (Math.PI / 2);
        if (Math.abs(e.rest) > Math.PI) e.rest = 0;
    } else {
        e.rot = 0; e.vrot = 0; e.vx = 0;
        if (!e.landed) { e.landed = true; e.pause = rand(0.2, 0.7); }
    }
    return true;
}

function kill(e, how) {
    if (e.dead) return;
    e.dead = true; e.deadT = 0; e.aggro = false;
    if (how === 'squash') { e.squash = 1; puff(e.x, e.y - 4, 12); }
    else { e.rot = e.facing * (Math.PI / 2) * 0.96; puff(e.x, e.y - e.h * 0.4, 6, ['#c6ff33', '#fff']); }
}

// ---------- indestructible specials: the Wyzer turret and the Aloft repair bot ----------
// Both come from quirk escapees() with { indestructible: true } plus turret: true
// (src/quirks/wyzer.js camera) or rebuilder: true (src/quirks/aloft.js glove).
// Lava, the anvil, cars and the chomper can knock them around but never destroy
// them; only 'site:reset' clears them.
const lowQ = () => window.__quality === 'low';
const flyers = [];        // pieces in flight (bag -> blueprint), sparks for the bot
const scorches = [];      // laser burn marks on page elements { el, ox, oy, life }
let beams = [];           // { t, dur, x1, y1, x2, y2 }
function clang(e, text = 'CLANG') {
    if ((e.clangT || 0) > 0) return;
    e.clangT = 0.5;
    pop(text, e.x, e.y - e.h - 10, '#d7f0ff');
    puff(e.x, e.y - e.h / 2, lowQ() ? 3 : 6, ['#fff', '#d7f0ff', '#8c84ad']);
}
function visibleEl(el) {
    if (!el || !el.isConnected) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 10 && r.height > 8 && r.bottom > 0 && r.top < H && getComputedStyle(el).visibility !== 'hidden';
}
// ground for the specials: the pile/floor, or floating on the lava surface
function specialGround(e, dt) {
    const surf = surfaceY(e.x);
    const ly = lavaY(e.x);
    const inLava = ly < Infinity && ly < surf - 1.5;
    if (e.clangT > 0) e.clangT -= dt;
    if (e.rebuilder) { botBrain(e, dt, surf, inLava ? ly : surf); return; }
    const gy = inLava ? ly : surf;
    if (!inLava && gy - e.y > 8) { e.state = 'air'; e.vy = 0; return; }
    e.y += (gy - e.y) * Math.min(1, dt * 18);
    if (inLava) {
        e.hot = Math.max(e.hot || 0, 2.4);
        if (Math.random() < dt * (lowQ() ? 1.5 : 3)) puff(e.x + rand(-e.w / 3, e.w / 3), e.y - 2, 1, ['#3a2a2a', '#6b5a5a', '#ff7a1a']);
        e.lavaT = (e.lavaT || 0) + dt;
        if (e.lavaT > 1.6) { e.lavaT = 0; e.facing = e.x < W / 2 ? 1 : -1; lavaHop(e); if (e.state === 'air') { pop('HOP', e.x, e.y - e.h - 8, '#ffb22e'); return; } }
    } else e.lavaT = 0;
    const under = blockedX().find(([a, b, top]) => e.x > a && e.x < b && e.y > top);
    if (under) { const [a, b] = under; e.vx = (e.x - a < b - e.x ? -1 : 1) * 90; if (a <= 0 && e.vx < 0) e.vx = 90; if (b >= W && e.vx > 0) e.vx = -90; }
    e.vx *= Math.pow(0.02, dt);
    e.x = Math.max(e.w / 2, Math.min(W - e.w / 2, e.x + e.vx * dt));
    if (e.owlbot) { owlBrain(e, dt); return; }
    e.rot += (0 - e.rot) * Math.min(1, dt * 10);
    if (e.turret) turretBrain(e, dt);
}

// ---- the turret ----
const BOOT = 1.7;
function lensPt(e) {
    const lx = e.d.lens ? e.d.lens[0] : 0.46, ly = e.d.lens ? e.d.lens[1] : 0.44;
    const rx = e.recoil > 0 ? -Math.cos(e.aim || 0) * e.recoil * 6 : 0;
    return { x: e.x - e.w / 2 + lx * e.w + rx, y: e.y - e.h + ly * e.h };
}
function targetPos(t) {
    if (!t) return null;
    if (t.type === 'bot') { const o = t.o; return o && ents.includes(o) && !o.dying && !botDown(o) ? { x: o.x, y: o.y - o.h / 2 } : null; }
    if (t.type === 'cat') { const c = theCat(); return c ? { x: c.x, y: c.cy } : null; }
    if (t.type === 'esc') { const o = t.o; return o && !o.dead && !o.dying && ents.includes(o) && o.state !== 'lava' ? { x: o.x, y: o.y - o.h / 2 } : null; }
    if (t.type === 'car') { const C = window.__cars; const c = C && C.list ? C.list().find((k) => k.id === t.id) : null; return c && (c.mode === 'drive' || c.mode === 'air') ? { x: c.x, y: c.y - (c.h || 30) * 0.5 } : null; }
    if (t.type === 'chomp') { const C = window.__chomper; const s = C && C.state; return s && s.mode && !['home', 'wake', 'homing'].includes(s.mode) ? { x: s.x, y: s.y } : null; }
    if (t.type === 'el') { if (!visibleEl(t.el)) return null; const r = t.el.getBoundingClientRect(); return { x: r.left + t.ox * r.width, y: r.top + t.oy * r.height }; }
    return null;
}
function findTarget(e) {
    const L = lensPt(e), R = 500;
    const rv = rivalOf(e);                      // the Barn Owl walker: always the priority when it's around
    if (rv && !botDown(rv) && Math.hypot(rv.x - e.x, rv.y - e.y) < 900 && Math.random() < 0.8) return { type: 'bot', o: rv };
    const cands = [];
    const add = (t, p, w = 1) => { const d = Math.hypot(p.x - L.x, p.y - L.y); if (d < R && d > 24) cands.push({ t, d: d / w }); };
    const cat = theCat();
    if (cat) add({ type: 'cat' }, { x: cat.x, y: cat.cy }, 1.15);
    for (const o of ents) {
        if (o === e || o.dead || o.dying || o.indestructible || o.kind === 'rigid' || o.kind === 'flyer' || o.state === 'lava') continue;
        add({ type: 'esc', o }, { x: o.x, y: o.y - o.h / 2 });
    }
    const C = window.__cars;
    if (C && C.list) for (const c of C.list()) if (c.mode === 'drive' || c.mode === 'air') add({ type: 'car', id: c.id }, { x: c.x, y: c.y - (c.h || 30) * 0.5 });
    const CH = window.__chomper, cs = CH && CH.state;
    if (cs && cs.mode && !['home', 'wake', 'homing'].includes(cs.mode) && !(e.chompCool > 0)) add({ type: 'chomp' }, { x: cs.x, y: cs.y }, 0.9);
    cands.sort((a, b) => a.d - b.d);
    // now and then (or when there's nothing alive around) burn a page element
    if ((e.elemCool || 0) <= 0 && (!cands.length || Math.random() < 0.18)) {
        const els = document.querySelectorAll('main .project, main .stat, main .leaf, main .about-card, main .polaroid, main .section-title, main .btn');
        let best = null, bd = R;
        for (const el of els) {
            if (!visibleEl(el)) continue;
            const r = el.getBoundingClientRect();
            const p = { x: Math.max(r.left, Math.min(r.right, L.x)), y: Math.max(r.top, Math.min(r.bottom, L.y)) };
            const d = Math.hypot(p.x - L.x, p.y - L.y);
            if (d < bd && d > 30) { bd = d; best = { type: 'el', el, ox: (p.x - r.left) / r.width, oy: (p.y - r.top) / r.height }; }
        }
        if (best) return best;
    }
    return cands.length ? cands[0].t : null;
}
function turretBrain(e, dt) {
    botTimers(e, dt);
    if (e.stunT > 0) { e.rot = Math.PI / 2 * 0.9 * (e.facing || 1); e.phase = 'idle'; e.beamEnd = null; return; }
    if (botDown(e)) { e.phase = 'idle'; e.beamEnd = null; return; }
    if (e.boot == null) { e.boot = 0; e.phase = 'idle'; e.cool = 0.6; e.aim = -Math.PI / 2 * 0; e.searchT = 0; e.elemCool = rand(4, 8); pop('BOOTING', e.x, e.y - e.h - 12, '#4f95ff'); }
    if (e.recoil > 0) e.recoil = Math.max(0, e.recoil - dt * 6);
    if (e.chompCool > 0) e.chompCool -= dt;
    e.elemCool -= dt;
    if (e.boot < BOOT) {
        e.boot += dt;
        e.aim = Math.PI + Math.sin(e.boot * 5.5) * 1.1;          // swivel scan
        if (e.boot >= BOOT) pop('TARGET ACQUIRED', e.x, e.y - e.h - 14, '#ff3b52');
        return;
    }
    e.searchT -= dt;
    if (e.searchT <= 0 && e.phase === 'idle') { e.searchT = 0.2; e.tgt = findTarget(e); }
    const L = lensPt(e);
    const p = targetPos(e.tgt);
    if (p) {
        const want = Math.atan2(p.y - L.y, p.x - L.x);
        let da = want - e.aim; da = Math.atan2(Math.sin(da), Math.cos(da));
        e.aim += da * Math.min(1, dt * 10);
        e.facing = Math.cos(e.aim) >= 0 ? 1 : -1;
    } else if (e.phase !== 'beam') { e.tgt = null; if (e.phase === 'charge') e.phase = 'idle'; e.aim += Math.sin(e.age * 0.8) * dt * 0.6; }
    if (e.phase === 'idle') {
        e.cool -= dt;
        if (e.cool <= 0 && p) { e.phase = 'charge'; e.pt = 0; }
    } else if (e.phase === 'charge') {
        e.pt += dt;
        if (e.pt >= 0.3 && p) {
            e.phase = 'beam'; e.pt = 0;
            e.dur = e.tgt.type === 'el' ? 1.2 : rand(0.15, 0.4);
            e.miss = e.tgt.type !== 'el' && Math.random() < 0.12;
            e.recoil = 1;
            if (Math.random() < 0.55) pop(pick(['PEW', 'ZAP', 'PEW PEW']), L.x, L.y - 14, '#ff3b52');
            if (!e.miss) laserHit(e, e.tgt, p, L);
        }
    } else if (e.phase === 'beam') {
        e.pt += dt;
        const end = p ? { x: p.x + (e.miss ? 26 : 0), y: p.y + (e.miss ? -18 : 0) } : null;
        if (end) {
            e.beamEnd = end;
            if (!e.miss && Math.random() < dt * (lowQ() ? 12 : 30)) {
                const a = Math.random() * Math.PI * 2, s = rand(60, 200);
                fx.push({ x: end.x, y: end.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: rand(0.2, 0.45), max: 0.45, s: pick([2, 3]), c: pick(['#fff', '#ffd36a', '#ff3b52']), drag: 3 });
            }
            if (e.tgt && e.tgt.type === 'el' && !e.miss) {
                let sc = scorches.find((s) => s.el === e.tgt.el && s.fresh);
                if (!sc) { sc = { el: e.tgt.el, ox: e.tgt.ox, oy: e.tgt.oy, life: 6, r: 2, fresh: true }; scorches.push(sc); }
                sc.r = Math.min(14, 2 + e.pt * 11);
            }
        }
        if (e.pt >= e.dur || !end) {
            if (end && e.tgt && e.tgt.type === 'el' && !e.miss && e.pt >= e.dur) {
                const sc = scorches.find((s) => s.el === e.tgt.el && s.fresh); if (sc) sc.fresh = false;
                if (typeof window.__shatter === 'function') { try { window.__shatter(e.tgt.el, end.x, end.y, Math.cos(e.aim) * 500, -300); } catch (err) { /* ignore */ } }
                e.elemCool = rand(10, 14);
            }
            e.phase = 'idle'; e.beamEnd = null;
            if (e.burst > 0) { e.burst--; e.cool = 0.18; }
            else { e.cool = rand(0.7, 1.1); if (Math.random() < 0.18) e.burst = 2; }
            e.searchT = 0;
        }
    }
}
function laserHit(e, t, p, L) {
    const d = Math.hypot(p.x - L.x, p.y - L.y) || 1, ux = (p.x - L.x) / d;
    fx.push({ x: p.x, y: p.y, vx: 0, vy: 0, life: 0.1, max: 0.1, s: 12, c: '#fff', drag: 0 });
    if (t.type === 'cat') {
        const c = theCat();
        if (c) c.api.hit({ vx: ux * rand(620, 820), vy: -rand(460, 640), kind: 'bullet', from: { x: L.x, y: L.y } });
    } else if (t.type === 'bot') {
        botHit(t.o, ux, pick(['ERR', 'OW (ERR)', 'GLITCH']));
        e.fightT = 6;
    } else if (t.type === 'esc' && t.o.drone) {
        droneDie(t.o);
    } else if (t.type === 'esc') {
        const o = t.o;
        o.state = 'air'; o.vx = ux * rand(300, 420); o.vy = -rand(260, 380); o.vrot = Math.sign(ux || 1) * rand(5, 9); o.flash = 0.14; o.pause = 0;
        if (o.swipeHp == null) o.swipeHp = Math.round(rand(2, 3));
        o.swipeHp -= 1;
        if (o.swipeHp <= 0) o.killOnLand = true;
        pop(o.killOnLand ? 'FRIED' : 'ZAP', o.x, o.y - o.h - 8, '#ff3b52');
        if (o.aggro) { o.aggro = false; o.calmT = 4; }
    } else if (t.type === 'car') {
        const C = window.__cars; if (C && C.hit) C.hit(t.id, ux * 260, -320, 1);
    } else if (t.type === 'chomp') {
        const C = window.__chomper; if (C && C.hit) { C.hit(520); e.chompCool = 3; }
    }
}

// ---- the repair bot (Aloft glove) ----
const BAG_MAX = 5;
function botJobs() {
    const out = [];
    const P = window.__anvilPile;
    if (P && P.broken) for (const b of P.broken()) out.push({ type: 'anvil', el: b.el, n0: b.n0, left: b.left, accent: b.accent, at: b.at });
    const Lv = window.__lava;
    if (Lv && Lv.melted) for (const m of Lv.melted()) out.push({ type: 'lava', el: m.el, n0: 8, left: 0, accent: m.color, at: 0 });
    return out;
}
function jobRect(j) { const r = j.el.getBoundingClientRect(); return r; }
// most of the element has to be in view (below the sticky topbar) to be worked on
function onScreen(r) {
    const bar = document.querySelector('.topbar'), top = bar ? bar.getBoundingClientRect().bottom : 60;
    if (r.width < 4 || r.height < 4) return false;
    const vis = Math.min(r.bottom, H - 10) - Math.max(r.top, top + 4);
    return vis > Math.min(r.height * 0.6, 120);
}
function botBrain(e, dt, surf, groundY) {
    // a hover bot: it flies low over the floor/pile/lava, steering itself
    if (e.botInit == null) { e.botInit = 1; e.bag = []; e.mode = 'look'; e.lookT = 0; e.jobT = 0; e.tx = e.x; e.ty = groundY - 14; pop('ON IT!', e.x, e.y - e.h - 12, '#4f95ff'); }
    e.jobT -= dt; e.lookT -= dt;
    if (e.flash > 0) e.flash -= dt;
    // keep a valid job (oldest broken thing that's on screen)
    if (e.job && !botJobs().some((j) => j.el === e.job.el)) { e.job = null; if (e.mode === 'build') e.mode = 'look'; }
    if (!e.job && e.jobT <= 0) {
        e.jobT = 0.5;
        const js = botJobs().filter((j) => onScreen(jobRect(j))).sort((a, b) => a.at - b.at);
        if (js.length) { const j = js[0]; e.job = { ...j, need: j.type === 'anvil' ? Math.max(3, Math.min(12, Math.ceil(j.n0 * 0.5))) : 6, got: 0 }; }
    }
    const P = window.__anvilPile;
    const hoverY = (x) => { const g = surfaceY(x), ly = lavaY(x); return (ly < Infinity && ly < g - 1.5 ? ly - 30 : g - 14) + Math.sin(e.age * 3.2) * 3; };
    let speed = 170;
    if (e.mode === 'look' || e.mode === 'scour') {
        if (e.bag.length >= BAG_MAX || (e.bag.length >= 3 && e.job && e.job.need - e.job.got <= e.bag.length)) e.mode = 'carry';
        else {
            const shards = P && P.shards ? P.shards() : [];
            if (shards.length) {
                // prefer pieces of the thing we're rebuilding
                let best = null, bd = Infinity;
                for (const s of shards) {
                    if (s.x < 10 || s.x > W - 10 || s.y < 0 || s.y > H + 10) continue;
                    const d = Math.abs(s.x - e.x) + Math.abs(s.y - e.y) * 0.5 - (e.job && s.el === e.job.el ? 400 : 0);
                    if (d < bd) { bd = d; best = s; }
                }
                if (best) {
                    e.mode = 'scour'; e.tx = best.x; e.ty = best.y - 16;
                    if (Math.abs(best.x - e.x) < 26 && Math.abs(best.y - e.y) < 60) {
                        const got = P.takeNear(best.x, best.y, 34) || [];
                        const keep = got.slice(0, BAG_MAX - e.bag.length), extra = got.slice(keep.length);
                        if (extra.length && P.put) P.put(extra, best.x, best.y - 10, 0, -120);
                        for (const it of keep) {
                            e.bag.push(it);
                            flyers.push({ x: best.x + rand(-8, 8), y: best.y, tx: () => bagPt(e), t: 0, dur: 0.35, c: (it.rec && it.rec.accent) || '#b9b0dd', s: 6 });
                        }
                        if (keep.length) { pop('shk', e.x, e.y - e.h - 6, '#e8e4f2'); puff(best.x, best.y, lowQ() ? 3 : 7, ['#b9b0dd', '#8c84ad', '#e8e4f2']); }
                    }
                } else if (e.bag.length) e.mode = 'carry';
            } else if (e.job && e.bag.length < 2) {
                // nothing left on the floor: scrape slag off the ground (fabricates pieces)
                e.mode = 'scour'; e.tx = e.x + (e.x < W / 2 ? 60 : -60); e.ty = hoverY(e.tx);
                e.slagT = (e.slagT || 0) + dt;
                if (Math.random() < dt * (lowQ() ? 2 : 5)) puff(e.x, surfaceY(e.x) - 2, 1, ['#8c84ad', '#5a5470']);
                if (e.slagT > 1.1) { e.slagT = 0; e.bag.push({ slag: true }); pop('shk', e.x, e.y - e.h - 6, '#e8e4f2'); }
            } else if (e.bag.length) e.mode = 'carry';
            else e.mode = 'idle';
        }
    }
    if (e.mode === 'carry') {
        if (!e.job) { e.mode = e.bag.length >= BAG_MAX ? 'idle' : 'look'; }
        else {
            const r = jobRect(e.job);
            if (!onScreen(r)) { e.job = null; e.mode = 'look'; }
            else {
                speed = 260;
                e.tx = r.left + Math.min(r.width - 10, Math.max(10, e.x - r.left)); e.ty = r.bottom + 4;
                e.tx = Math.max(r.left + 20, Math.min(r.right - 20, e.tx));
                if (Math.hypot(e.tx - e.x, e.ty - e.y) < 30) { e.mode = 'build'; e.tossT = 0; }
            }
        }
    }
    if (e.mode === 'build') {
        const j = e.job;
        if (!j) e.mode = 'look';
        else {
            const r = jobRect(j);
            if (!onScreen(r)) { e.job = null; e.mode = 'look'; }
            else {
                e.tx = Math.max(r.left + 20, Math.min(r.right - 20, e.x)); e.ty = r.bottom + 4;
                e.tossT -= dt;
                if (e.tossT <= 0 && e.bag.length) {
                    e.tossT = 0.26;
                    const it = e.bag.shift();
                    const tx = r.left + rand(0.08, 0.92) * r.width, ty = r.top + rand(0.1, 0.9) * r.height;
                    const fl = { x: bagPt(e).x, y: bagPt(e).y, tx: () => ({ x: tx - (j.r0x || 0), y: ty }), t: 0, dur: 0.45, c: (it.rec && it.rec.accent) || j.accent || '#c6ff33', s: 7, arc: true,
                        done: () => { j.got++; for (let k = 0; k < (lowQ() ? 2 : 4); k++) fx.push({ x: tx, y: ty, vx: rand(-80, 80), vy: rand(-120, -20), life: 0.35, max: 0.35, s: 2, c: '#c6ff33', drag: 3 }); (j.pieces || (j.pieces = [])).push({ fx: (tx - r.left) / r.width, fy: (ty - r.top) / r.height, c: (it.rec && it.rec.accent) || j.accent || '#4f95ff' }); } };
                    flyers.push(fl);
                }
                if (j.got >= j.need) {
                    const ok = j.type === 'anvil' ? (P && P.restore && P.restore(j.el)) : (window.__lava && window.__lava.restoreEl && window.__lava.restoreEl(j.el));
                    if (ok) {
                        pop('REBUILT!', r.left + r.width / 2, Math.max(70, r.top - 8), '#c6ff33');
                        for (let k = 0; k < (lowQ() ? 8 : 18); k++) fx.push({ x: r.left + Math.random() * r.width, y: r.top + Math.random() * r.height, vx: rand(-60, 60), vy: rand(-140, -30), life: 0.6, max: 0.6, s: pick([2, 3, 4]), c: pick(['#c6ff33', '#fff', '#4f95ff']), drag: 2 });
                    }
                    e.job = null; e.mode = e.bag.length ? 'look' : 'look';
                } else if (!e.bag.length && !flyers.some((f) => f.done)) e.mode = 'look';
            }
        }
    }
    if (e.mode === 'idle') {
        e.tx = e.idleX != null ? e.idleX : e.x; e.ty = hoverY(e.tx);
        if (Math.random() < dt * 0.25) e.idleX = Math.max(e.w, Math.min(W - e.w, e.x + rand(-140, 140)));
        if (Math.random() < dt * 0.08) pop(pick(['*polish*', 'HI!', '~']), e.x, e.y - e.h - 8, '#d7f0ff');
        if (e.lookT <= 0) { e.lookT = 0.6; e.mode = 'look'; }
    }
    // avoid lava under the target and the controls' columns
    if (e.mode !== 'carry' && e.mode !== 'build') e.ty = Math.min(e.ty, hoverY(e.tx));
    for (const [a, b, top] of blockedX()) if (e.tx > a && e.tx < b && e.ty > top - 10) e.tx = e.tx - a < b - e.tx ? a - e.w / 2 : b + e.w / 2;
    // steer
    const dx = e.tx - e.x, dy = e.ty - e.y, dd = Math.hypot(dx, dy);
    if (dd > 1) { const s = Math.min(speed, dd * 4); e.x += (dx / dd) * s * dt; e.y += (dy / dd) * s * dt; if (Math.abs(dx) > 4) e.facing = dx > 0 ? 1 : -1; }
    e.x = Math.max(e.w / 2, Math.min(W - e.w / 2, e.x));
    e.y = Math.max(ceilingY() - 40, Math.min(groundY, e.y));
    e.rot = Math.sin(e.age * 2.1) * 0.08 + (e.mode === 'scour' ? Math.sin(e.age * 14) * 0.12 : 0);
    if (e.mode === 'scour' && Math.random() < dt * (lowQ() ? 2 : 6)) puff(e.x + e.facing * e.w * 0.3, surfaceY(e.x) - 2, 1, ['#b9b0dd', '#8c84ad']);
}
function bagPt(e) { return { x: e.x - e.facing * e.w * 0.48, y: e.y - e.h * 0.35 }; }
function stepSpecials(dt) {
    for (let i = flyers.length - 1; i >= 0; i--) {
        const f = flyers[i];
        f.t += dt;
        const k = Math.min(1, f.t / f.dur), T = f.tx();
        f.cx = f.x + (T.x - f.x) * k; f.cy = f.y + (T.y - f.y) * k - (f.arc ? Math.sin(k * Math.PI) * 50 : 0);
        if (k >= 1) { if (f.done) f.done(); flyers.splice(i, 1); }
    }
    for (let i = scorches.length - 1; i >= 0; i--) { const s = scorches[i]; if (!s.fresh) s.life -= dt; if (s.life <= 0 || !s.el.isConnected) scorches.splice(i, 1); }
}
function drawSpecialsBack() {
    // blueprints for jobs in progress (behind everything)
    for (const e of ents) {
        if (!e.rebuilder || !e.job || e.dying) continue;
        const r = jobRect(e.job);
        if (!onScreen(r)) continue;
        g.save();
        g.globalAlpha = 0.9;
        g.strokeStyle = 'rgba(79,149,255,0.85)'; g.lineWidth = 2; g.setLineDash([6, 5]); g.lineDashOffset = -e.age * 20;
        g.strokeRect(Math.round(r.left) + 0.5, Math.round(r.top) + 0.5, Math.round(r.width) - 1, Math.round(r.height) - 1);
        g.setLineDash([]);
        g.fillStyle = 'rgba(79,149,255,0.06)'; g.fillRect(r.left, r.top, r.width, r.height);
        g.fillStyle = 'rgba(79,149,255,0.22)';
        for (let x = r.left + 16; x < r.right; x += 16) g.fillRect(Math.round(x), r.top, 1, r.height);
        for (let y = r.top + 16; y < r.bottom; y += 16) g.fillRect(r.left, Math.round(y), r.width, 1);
        // delivered pieces stay as the visual
        for (const p of e.job.pieces || []) { g.fillStyle = p.c; g.fillRect(Math.round(r.left + p.fx * r.width) - 4, Math.round(r.top + p.fy * r.height) - 4, 8, 8); g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(Math.round(r.left + p.fx * r.width) - 4, Math.round(r.top + p.fy * r.height) + 3, 8, 1); }
        // progress bar
        const k = Math.min(1, e.job.got / e.job.need), bw = Math.min(180, r.width - 20), bx = r.left + (r.width - bw) / 2, by = Math.max(72, r.top - 22);
        g.fillStyle = '#000'; g.fillRect(Math.round(bx) - 2, Math.round(by) - 2, Math.round(bw) + 4, 12);
        g.fillStyle = '#1b1430'; g.fillRect(Math.round(bx), Math.round(by), Math.round(bw), 8);
        g.fillStyle = '#4f95ff'; g.fillRect(Math.round(bx), Math.round(by), Math.round(bw * k), 8);
        g.font = '8px "Press Start 2P", monospace'; g.textAlign = 'center'; g.textBaseline = 'bottom';
        g.fillStyle = '#000'; g.fillText('REBUILDING…', Math.round(bx + bw / 2) + 1, Math.round(by) - 3);
        g.fillStyle = '#d7f0ff'; g.fillText('REBUILDING…', Math.round(bx + bw / 2), Math.round(by) - 4);
        g.restore();
    }
    for (const s of scorches) {
        if (!visibleEl(s.el)) continue;
        const r = s.el.getBoundingClientRect(), x = r.left + s.ox * r.width, y = r.top + s.oy * r.height;
        g.globalAlpha = Math.min(1, s.life / 2) * 0.85;
        g.fillStyle = '#1a0d0a'; g.beginPath(); g.arc(x, y, s.r, 0, Math.PI * 2); g.fill();
        if (s.fresh) { g.strokeStyle = '#ff7a1a'; g.lineWidth = 2; g.stroke(); }
        g.globalAlpha = 1;
    }
}
function drawSpecialsFront() {
    for (const e of ents) {
        if (!e.indestructible || e.dying) continue;
        // heat glow when it's been sitting in lava
        if (e.hot > 0) {
            g.save(); g.globalCompositeOperation = 'lighter';
            g.globalAlpha = Math.min(1, e.hot / 1.5) * 0.3; g.fillStyle = '#ff6a10';
            g.fillRect(Math.round(e.x - e.w / 2), Math.round(e.y - e.h), Math.round(e.w), Math.round(e.h));
            g.restore();
        }
        if (e.rebuilder) {
            // the sack: grows with what's inside
            const b = bagPt(e), n = e.bag ? e.bag.length : 0, s = Math.round(10 + n * 2.6);
            const x = Math.round(b.x - s / 2), y = Math.round(b.y - s / 2 + Math.sin(e.age * 3) * 1.5);
            g.fillStyle = '#000'; g.fillRect(x - 2, y - 2, s + 4, s + 4);
            g.fillStyle = '#9a6b3a'; g.fillRect(x, y, s, s);
            g.fillStyle = '#c08a4e'; g.fillRect(x + 1, y + 1, s - 4, 2); g.fillRect(x + 1, y + 1, 2, s - 4);
            g.fillStyle = '#6e4a26'; g.fillRect(x + 2, y + s - 3, s - 3, 2);
            g.fillStyle = '#3a2a18'; g.fillRect(x + Math.round(s / 2) - 3, y - 4, 6, 4);   // the tie
            if (n) { g.fillStyle = '#ffe14d'; g.fillRect(x + s - 5, y - 6, 4, 4); }
            continue;
        }
        if (!e.turret) continue;
        const L = lensPt(e), a = e.aim || 0;
        const u = e.w / 26;   // sprite px
        // LED: blinks while booting / charging, steady when armed
        const ledX = e.x - e.w / 2 + (e.d.led ? e.d.led[0] : 0.27) * e.w, ledY = e.y - e.h + (e.d.led ? e.d.led[1] : 0.3) * e.h;
        const booting = e.boot != null && e.boot < BOOT, blink = booting ? Math.floor(e.boot * 8) % 2 : e.phase === 'charge' ? Math.floor(e.pt * 20) % 2 : 1;
        if (e.boot != null) { g.fillStyle = blink ? '#ff3b3b' : '#5a1a1a'; g.fillRect(Math.round(ledX - u / 2), Math.round(ledY - u / 2), Math.ceil(u), Math.ceil(u)); }
        // pupil/glint tracks the aim
        if (e.boot != null) {
            g.fillStyle = e.phase === 'charge' || e.phase === 'beam' ? '#ff3b52' : '#8fd8ff';
            g.fillRect(Math.round(L.x + Math.cos(a) * u * 1.4 - u), Math.round(L.y + Math.sin(a) * u * 1.4 - u), Math.ceil(u * 2), Math.ceil(u * 2));
        }
        if (e.phase === 'charge') {
            const k = Math.min(1, e.pt / 0.3), s = Math.round(3 + k * 9);
            g.save(); g.globalCompositeOperation = 'lighter';
            g.fillStyle = `rgba(255,60,80,${(0.4 + 0.5 * k).toFixed(2)})`; g.fillRect(Math.round(L.x - s / 2), Math.round(L.y - s / 2), s, s);
            g.fillStyle = '#fff'; g.fillRect(Math.round(L.x - 1), Math.round(L.y - 1), 3, 3);
            g.restore();
        }
        if (e.phase === 'beam' && e.beamEnd) {
            const x1 = Math.round(L.x), y1 = Math.round(L.y), x2 = Math.round(e.beamEnd.x), y2 = Math.round(e.beamEnd.y);
            const wob = Math.floor(e.pt * 30) % 2;
            g.save(); g.lineCap = 'butt';
            if (!lowQ()) { g.strokeStyle = 'rgba(255,40,60,0.32)'; g.lineWidth = 8 + wob * 2; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }
            g.strokeStyle = '#ff2a3a'; g.lineWidth = 3; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
            g.strokeStyle = '#fff'; g.lineWidth = 1; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
            g.fillStyle = '#fff'; g.fillRect(x2 - 3, y2 - 3, 6, 6);
            if (!lowQ()) { g.fillStyle = 'rgba(255,60,80,0.5)'; g.fillRect(x2 - 6, y2 - 6, 12, 12); }
            g.restore();
        }
    }
    for (const f of flyers) {
        if (f.cx == null) continue;
        g.fillStyle = '#000'; g.fillRect(Math.round(f.cx - f.s / 2) - 1, Math.round(f.cy - f.s / 2) - 1, f.s + 2, f.s + 2);
        g.fillStyle = f.c; g.fillRect(Math.round(f.cx - f.s / 2), Math.round(f.cy - f.s / 2), f.s, f.s);
    }
}

// ---------- the UTRA leaf's Crazyflie-style drone ----------
// When the "Quadrotor Researcher · Brown UTRA" leaf ([data-escapee="drone"])
// shatters, a tiny quadcopter flies out and hunts the cat. It's destroyable
// (anvil, car explosions, lava, turret lasers) and comes back from the leaf
// ~15s later while the leaf is still broken; once the leaf is rebuilt it flies
// home. One at a time.
let darts = [], droneRespawn = null;
const DRONE_FRAMES = (() => {
    const mk = (f) => {
        const c = document.createElement('canvas'); c.width = c.height = 16;
        const q = c.getContext('2d');
        const P = (x, y, w, h, col) => { q.fillStyle = col; q.fillRect(x, y, w, h); };
        // X-shaped green PCB arms (outlined)
        for (let i = 0; i < 12; i++) {
            const a = 2 + i, b = 13 - i;
            P(a - 1, a - 1, 3, 3, '#0b0a10'); P(a - 1, b - 1, 3, 3, '#0b0a10');
        }
        for (let i = 0; i < 12; i++) { const a = 2 + i, b = 13 - i; P(a, a, 1, 1, '#3fa64a'); P(a, b, 1, 1, '#3fa64a'); }
        // centre board + battery
        P(5, 5, 6, 6, '#0b0a10'); P(6, 6, 4, 4, '#2f8f3a'); P(6, 7, 4, 2, '#b9c2d0'); P(6, 7, 4, 1, '#e4e9f2');
        // motors
        for (const [x, y] of [[1, 1], [12, 1], [1, 12], [12, 12]]) { P(x - 1, y - 1, 4, 4, '#0b0a10'); P(x, y, 2, 2, '#4a4a58'); }
        // prop blurs (3 frames: -, \, |)
        q.fillStyle = 'rgba(220,225,240,0.7)';
        for (const [x, y] of [[2, 2], [13, 2], [2, 13], [13, 13]]) {
            if (f === 0) q.fillRect(x - 2, y, 5, 1);
            else if (f === 1) { q.fillRect(x - 1, y - 1, 1, 1); q.fillRect(x, y, 1, 1); q.fillRect(x + 1, y + 1, 1, 1); }
            else q.fillRect(x, y - 2, 1, 5);
        }
        // status LEDs (blue / red, blinking)
        P(7, 4, 1, 1, f === 1 ? '#7fd0ff' : '#2a5fd0');
        P(8, 4, 1, 1, f === 2 ? '#ff6a6a' : '#7a1a1a');
        return c;
    };
    return [mk(0), mk(1), mk(2)];
})();
function droneLeaf() { return document.querySelector('[data-escapee="drone"]'); }
function leafBroken(leaf) {
    if (!leaf) return false;
    const P = window.__anvilPile;
    if (P && P.broken && P.broken().some((b) => b.el === leaf)) return true;
    return getComputedStyle(leaf).visibility === 'hidden';
}
function spawnDrone(leaf) {
    if (reduceMotion || ents.some((e) => e.drone && !e.dying)) return;
    const r = leaf.getBoundingClientRect();
    const x = Math.max(30, Math.min(W - 30, r.left + r.width * 0.5)), y = Math.max(90, Math.min(H - 80, r.top + r.height * 0.5));
    const e = {
        id: nextId++, d: { frames: DRONE_FRAMES, fps: 24, always: true }, kind: 'drone', drone: true, leaf,
        w: 32, h: 32, x, y: y + 16, vx: rand(-60, 60), vy: -140, rot: 0, vrot: 0, facing: 1, state: 'fly', t: 0, ft: 0, age: 0,
        hp: 1, flash: 0, dead: false, deadT: 0, squash: 0, fade: 1, dying: false, launchT: 0.9, cool: 1.2, side: Math.random() < 0.5 ? -1 : 1,
        sideT: rand(3, 6), stand: rand(140, 220), knockT: 0, spin: 0,
    };
    ents.push(e);
    pop('BZZZ', x, y - 26, '#4f95ff');
    kick();
}
function droneDie(e) {
    if (e.dying) return;
    const L = window.__lava;
    if (L && L.boom) L.boom(e.x, e.y - e.h / 2, 1.4);
    puff(e.x, e.y - e.h / 2, lowQ() ? 6 : 12, ['#3fa64a', '#0b0a10', '#ffd36a', '#fff']);
    e.dying = true; e.fade = 0;
    if (e.leaf && leafBroken(e.leaf)) droneRespawn = { leaf: e.leaf, at: performance.now() + 15000 };
}
function droneUpdate(e, dt) {
    e.age += dt; e.ft += dt;
    if (e.flash > 0) e.flash -= dt;
    const cy = e.y - e.h / 2;
    // hazards: lava below, a falling anvil
    const ly = lavaY(e.x);
    if (ly < Infinity && e.y > ly - 2) { droneDie(e); return; }
    const A = window.__anvil;
    if (A && !A.held && Math.hypot(A.vx || 0, A.vy || 0) > 300 && e.x > A.x - 10 && e.x < A.x + A.w + 10 && cy > A.y - 10 && cy < A.y + A.h + 10) { droneDie(e); return; }
    // the leaf got rebuilt: fly home and vanish into it
    if (e.leaf && !leafBroken(e.leaf)) {
        const r = e.leaf.getBoundingClientRect(), tx = r.left + r.width / 2, ty = r.top + r.height / 2;
        if (!e.home) { e.home = true; pop('HOME!', e.x, cy - 20, '#4f95ff'); }
        const dx = tx - e.x, dy = ty - cy, d = Math.hypot(dx, dy);
        if (d < 24 || r.bottom < 0 || r.top > H) { e.dying = true; e.fade = 0.4; return; }
        e.vx += (dx / d * 320 - e.vx) * Math.min(1, dt * 4); e.vy += (dy / d * 320 - e.vy) * Math.min(1, dt * 4);
        e.x += e.vx * dt; e.y += e.vy * dt; e.rot = e.vx * 0.0016;
        return;
    }
    if (e.launchT > 0) { e.launchT -= dt; e.vy *= Math.pow(0.2, dt); e.x += e.vx * dt; e.y += e.vy * dt; e.rot = Math.sin(e.age * 32) * 0.35 * e.launchT; return; }
    if (e.knockT > 0) {                    // tumbling after a swipe / ram, then recovers
        e.knockT -= dt; e.vx *= Math.pow(0.15, dt); e.vy = e.vy * Math.pow(0.15, dt) + 160 * dt;
        e.x += e.vx * dt; e.y += e.vy * dt; e.spin *= Math.pow(0.1, dt); e.rot += e.spin * dt;
    } else {
        const cat = theCat();
        let tx, ty;
        e.sideT -= dt; if (e.sideT <= 0) { e.sideT = rand(3, 6); e.side *= -1; e.stand = rand(140, 220); }
        if (cat) { tx = cat.x + e.side * e.stand + Math.sin(e.age * 1.3) * 30; ty = cat.cy - 90 + Math.sin(e.age * 2.1) * 22; }
        else { tx = W * 0.5 + Math.sin(e.age * 0.35) * W * 0.32; ty = H * 0.38 + Math.sin(e.age * 0.9) * 40; }
        const bar = document.querySelector('.topbar'), top = (bar ? bar.getBoundingClientRect().bottom : 60) + 40;
        tx = Math.max(30, Math.min(W - 30, tx)); ty = Math.max(top, Math.min(H - 140, ty));
        const dx = tx - e.x, dy = ty - cy, d = Math.hypot(dx, dy) || 1, sp = Math.min(280, d * 2.4);
        e.vx += (dx / d * sp - e.vx) * Math.min(1, dt * 3); e.vy += (dy / d * sp - e.vy) * Math.min(1, dt * 3);
        e.x += e.vx * dt; e.y += e.vy * dt;
        e.rot += (e.vx * 0.0018 - e.rot) * Math.min(1, dt * 8);
        // shoot the cat
        e.cool -= dt;
        if (cat && e.cool <= 0) {
            const ddx = cat.x - e.x, ddy = cat.cy - cy, dist = Math.hypot(ddx, ddy);
            if (dist < 460 && dist > 40) {
                const a = Math.atan2(ddy, ddx) + rand(-0.2, 0.2), sp2 = 520;
                darts.push({ x: e.x, y: cy + 6, vx: Math.cos(a) * sp2, vy: Math.sin(a) * sp2, life: 1.3 });
                if (Math.random() < 0.4) pop('pew', e.x, cy - 18, '#7fd0ff');
                e.vx -= Math.cos(a) * 40; e.vy -= Math.sin(a) * 40;     // recoil
            }
            e.cool = rand(0.8, 1.2);
        }
    }
    e.x = Math.max(16, Math.min(W - 16, e.x)); e.y = Math.max(40, Math.min(H - 40, e.y));
}
function stepDrones(dt) {
    if (droneRespawn && performance.now() >= droneRespawn.at) {
        const leaf = droneRespawn.leaf; droneRespawn = null;
        if (leafBroken(leaf)) spawnDrone(leaf);
    }
    const cat = darts.length ? theCat() : null;
    for (const b of darts) {
        b.life -= dt; b.x += b.vx * dt; b.y += b.vy * dt;
        if (cat && b.life > 0) {
            const bb = cat.b, ix = (bb.x2 - bb.x1) * 0.2, iy = (bb.y2 - bb.y1) * 0.1;
            if (b.x > bb.x1 + ix && b.x < bb.x2 - ix && b.y > bb.y1 + iy && b.y < bb.y2 - iy) {
                b.life = 0;
                fx.push({ x: b.x, y: b.y, vx: 0, vy: 0, life: 0.1, max: 0.1, s: 9, c: '#7fd0ff', drag: 0 });
                for (let k = 0; k < (lowQ() ? 2 : 5); k++) fx.push({ x: b.x, y: b.y, vx: rand(-120, 120), vy: rand(-160, 20), life: 0.3, max: 0.3, s: 2, c: pick(['#7fd0ff', '#fff']), drag: 3 });
                const s = Math.hypot(b.vx, b.vy) || 1;
                cat.api.hit({ vx: b.vx / s * rand(520, 720), vy: -rand(380, 540), kind: 'bullet', from: { x: b.x, y: b.y } });
            }
        }
    }
    darts = darts.filter((b) => b.life > 0 && b.x > -20 && b.x < W + 20 && b.y > -20 && b.y < H + 20);
}

// ---------- the Chompixel hero's real abilities (dash / axe / Zenith) ----------
// Matches the game (src/scenes/mainscene/dash.js, zenith.js): a short dash
// with a knockback shield (1s cooldown), an axe chop up close, and when things
// get bad, 3s of Zenith: axes every 130ms, double speed, gold trail, rainbow
// flurries, invincibility.
let ghosts = [], zenAxes = [];
function heroEnemies(e) {
    const out = [];
    for (const o of ents) if (o !== e && !o.dead && !o.dying && o.kind === 'walker' && !o.d.friendly && o.state !== 'lava') out.push(o);
    return out;
}
function heroBrain(e, dt) {
    if (e.hpMax == null) { e.hpMax = Math.max(5, e.hp || 5); e.hp = e.hpMax; e.dashCool = 0; e.axeCool = 0; e.zenCool = 0; e.regenT = 0; e.hurtT = 0; e.thinkT = 0; }
    e.dashCool -= dt; e.axeCool -= dt; e.zenCool -= dt; if (e.hurtT > 0) e.hurtT -= dt;
    if (e.hp < e.hpMax && !(e.hurtT > 0)) { e.regenT += dt; if (e.regenT > 6) { e.regenT = 0; e.hp++; } } else e.regenT = 0;
    // an ongoing dash or chop owns the frame
    if (e.dashT > 0) {
        e.dashT -= dt;
        const nx = Math.max(e.w / 2, Math.min(W - e.w / 2, e.x + e.dashV * dt));
        e.x = nx; e.y += (surfaceY(e.x) - e.y) * Math.min(1, dt * 20);
        e.ghostT = (e.ghostT || 0) - dt;
        if (e.ghostT <= 0) { e.ghostT = 0.04; ghosts.push({ x: e.x, y: e.y, img: e.d.frames[Math.floor(e.ft * 10) % e.d.frames.length], w: e.w, h: e.h, facing: e.facing, life: 0.25, gold: e.zenT > 0 }); }
        // shield ring knocks back whatever it passes through
        for (const o of heroEnemies(e)) if (Math.abs(o.x - e.x) < 26 && Math.abs(o.y - e.y) < 30 && !o.dashHit) { o.dashHit = true; o.state = 'air'; o.vx = Math.sign(e.dashV) * 320; o.vy = -280; o.flash = 0.12; }
        const cat = theCat();
        if (cat && !e.dashCat && Math.abs(cat.x - e.x) < 34 && Math.abs(cat.y - e.y) < 50) { e.dashCat = true; cat.api.hit({ vx: Math.sign(e.dashV) * 420, vy: -360, kind: 'blast', from: { x: e.x, y: e.y } }); }
        if (e.dashT <= 0) for (const o of ents) o.dashHit = false;
        return true;
    }
    if (e.axeT > 0) {
        const before = e.axeT; e.axeT -= dt;
        if (before > 0.16 && e.axeT <= 0.16 && e.axeTgt) {
            const t = e.axeTgt;
            if (t === 'cat') { const cat = theCat(); if (cat && Math.abs(cat.x - e.x) < 60) cat.api.hit({ vx: e.facing * 480, vy: -420, kind: 'claw', from: { x: e.x, y: e.y } }); }
            else if (ents.includes(t) && !t.dead) {
                t.flash = 0.14; t.hp = (t.hp || 2) - 1; t.state = 'air'; t.vx = e.facing * 260; t.vy = -240;
                if (t.hp <= 0) { t.killOnLand = true; pop('+1', t.x, t.y - t.h - 6, '#c6ff33'); }
            }
            pop('CHOP', e.x + e.facing * 20, e.y - e.h - 6, '#ff8a2a');
        }
        return e.axeT > 0;
    }
    // trouble score (checked 4x/s)
    e.thinkT -= dt;
    if (e.thinkT > 0) return false;
    e.thinkT = 0.25;
    const foes = heroEnemies(e);
    const near = foes.filter((o) => Math.abs(o.x - e.x) < 90 && Math.abs(o.y - e.y) < 60);
    const cat = theCat();
    const catNear = cat && Math.abs(cat.x - e.x) < 80 && Math.abs(cat.y - e.y) < 70;
    let lavaNear = false;
    for (const dx of [-60, -30, 30, 60]) if (isLava(e.x + dx)) lavaNear = true;
    // zombies right next to it bite now and then
    const biter = near.find((o) => Math.abs(o.x - e.x) < 26);
    if (biter && !(e.zenT > 0) && Math.random() < 0.35) {
        biter.lunge = 0.18; biter.facing = e.x > biter.x ? 1 : -1;
        pop('CHOMP', biter.x, biter.y - biter.h - 6, '#ff3b52');
        window.__escapees.hit(e, (e.x > biter.x ? 1 : -1) * 220, -220, 'bite');
        return false;
    }
    const trouble = (e.hp <= 2 ? 2 : 0) + near.length + (e.hurtT > 0 ? 1 : 0) + (lavaNear ? 1 : 0) + (catNear ? 1 : 0);
    if (trouble < 1 || e.zenT > 0) return false;
    // ZENITH
    if (e.zenCool <= 0 && (e.hp <= 2 || near.length >= 3)) { startZenith(e); return false; }
    // AXE: something right next to it
    const adj = near.find((o) => Math.abs(o.x - e.x) < 34);
    const catAdj = cat && Math.abs(cat.x - e.x) < 44 && Math.abs(cat.y - e.y) < 60;
    if (e.axeCool <= 0 && (adj || catAdj)) {
        e.axeTgt = adj || 'cat'; e.facing = ((adj ? adj.x : cat.x) > e.x) ? 1 : -1;
        e.axeT = 0.3; e.axeCool = 0.6; e.pause = 0.3;
        return true;
    }
    // DASH: away from the threat (or across lava)
    if (e.dashCool <= 0) {
        let tx = null;
        if (near.length) tx = near.reduce((s, o) => s + o.x, 0) / near.length;
        else if (catNear) tx = cat.x;
        let dir = tx == null ? e.facing : (tx > e.x ? -1 : 1);
        if (lavaNear && isLava(e.x + dir * 50)) dir = isLava(e.x - dir * 50) ? dir : -dir;
        if ((dir < 0 && e.x < 80) || (dir > 0 && e.x > W - 80)) dir = -dir;
        e.facing = dir; e.dashT = 0.18; e.dashV = dir * rand(120, 180) / 0.18; e.dashCool = 1; e.dashCat = false;
        puff(e.x, e.y - 3, lowQ() ? 4 : 9, ['#e8e4f2', '#b9b0dd', '#8c84ad']);
        return true;
    }
    return false;
}
function startZenith(e) {
    e.zenT = 3; e.zenCool = 25; e.zenSpawn = 0; e.hurtT = 0;
    pops.push({ text: 'Z E N I T H !!', x: e.x, y: e.y - e.h - 22, life: 1.8, color: '#ffd23f', big: true });
    // gold flash: a radial burst of gold pixels
    for (let i = 0, n = lowQ() ? 12 : 26; i < n; i++) {
        const a = (i / n) * Math.PI * 2, sp = rand(220, 420);
        fx.push({ x: e.x, y: e.y - e.h / 2, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.25, 0.45), max: 0.45, s: pick([3, 4, 5]), c: pick(['#ffd700', '#fff3a0', '#ffb22e']), drag: 3 });
    }
}
function stepHero(dt) {
    for (const e of ents) {
        if (e.kind !== 'shooter' || e.dying || !(e.zenT > 0)) continue;
        e.zenT -= dt;
        e.zenSpawn -= dt;
        e.ghostT = (e.ghostT || 0) - dt;
        if (e.ghostT <= 0) { e.ghostT = 0.07; ghosts.push({ x: e.x, y: e.y, img: e.d.frames[Math.floor(e.ft * 10) % e.d.frames.length], w: e.w, h: e.h, facing: e.facing, life: 0.35, gold: true }); }
        if (e.zenSpawn <= 0 && e.zenT > 0) {
            e.zenSpawn = 0.13;
            // zombies first, then the cat, cars, the drone; else a random point
            const foes = heroEnemies(e).filter((o) => Math.hypot(o.x - e.x, o.y - e.y) < 520);
            const cat = theCat();
            const C = window.__cars, cars = C && C.list ? C.list().filter((c) => (c.mode === 'drive' || c.mode === 'air') && Math.hypot(c.x - e.x, c.y - e.y) < 520) : [];
            const dr = ents.find((o) => o.drone && !o.dying && Math.hypot(o.x - e.x, o.y - e.y) < 520);
            let tgt = null;
            if (foes.length && Math.random() < 0.8) tgt = { type: 'esc', o: pick(foes) };
            else if (dr && Math.random() < 0.5) tgt = { type: 'drone', o: dr };
            else if (cat && Math.hypot(cat.x - e.x, cat.cy - e.y) < 520 && Math.random() < 0.6) tgt = { type: 'cat' };
            else if (cars.length) tgt = { type: 'car', id: pick(cars).id };
            const sx = e.x, sy = e.y - e.h * 0.6;
            let tx, ty;
            const p = tgt ? (tgt.type === 'esc' || tgt.type === 'drone' ? { x: tgt.o.x, y: tgt.o.y - tgt.o.h / 2 } : targetPos(tgt)) : null;
            if (p) { tx = p.x; ty = p.y; } else { const a = Math.random() * Math.PI * 2, d = rand(130, 300); tx = sx + Math.cos(a) * d; ty = sy + Math.sin(a) * d * 0.5; tgt = null; }
            zenAxes.push({ x: sx, y: sy, sx, sy, tx, ty, t: 0, dur: rand(0.28, 0.4), rot: 0, tgt, from: e });
        }
        if (e.zenT <= 0) { e.zenT = 0; pop('phew', e.x, e.y - e.h - 8, '#ffd23f'); }
    }
    for (const a of zenAxes) {
        a.t += dt; a.rot += dt * 26;
        const k = Math.min(1, a.t / a.dur), arc = Math.sin(k * Math.PI) * 40;
        a.x = a.sx + (a.tx - a.sx) * k; a.y = a.sy + (a.ty - a.sy) * k - arc;
        if (!lowQ() || Math.random() < 0.4) fx.push({ x: a.x, y: a.y, vx: rand(-30, 30), vy: rand(-30, 30), life: 0.3, max: 0.3, s: 3, c: `hsl(${Math.floor(Math.random() * 360)},100%,62%)`, drag: 2 });
        if (k >= 1 && !a.done) {
            a.done = true;
            const t = a.tgt;
            if (t && t.type === 'esc' && ents.includes(t.o) && !t.o.dead) { t.o.flash = 0.14; t.o.state = 'air'; t.o.vx = Math.sign(t.o.x - a.sx || 1) * 300; t.o.vy = -300; t.o.killOnLand = true; pop('+1', t.o.x, t.o.y - t.o.h - 6, '#ffd23f'); }
            else if (t && t.type === 'drone' && ents.includes(t.o)) droneDie(t.o);
            else if (t && t.type === 'cat') { const cat = theCat(); if (cat) cat.api.hit({ vx: Math.sign(cat.x - a.sx || 1) * 380, vy: -360, kind: 'blast', from: { x: a.x, y: a.y } }); }
            else if (t && t.type === 'car') { const C = window.__cars; if (C && C.hit) C.hit(t.id, Math.sign(a.tx - a.sx || 1) * 220, -260, 1); }
            for (let i = 0; i < (lowQ() ? 3 : 8); i++) fx.push({ x: a.x, y: a.y, vx: rand(-150, 150), vy: rand(-180, 40), life: 0.4, max: 0.4, s: 3, c: `hsl(${Math.floor(Math.random() * 360)},100%,62%)`, drag: 3 });
        }
    }
    zenAxes = zenAxes.filter((a) => !a.done);
    for (const g2 of ghosts) g2.life -= dt;
    ghosts = ghosts.filter((g2) => g2.life > 0);
}
function drawHeroBack() {
    for (const gh of ghosts) {
        g.save();
        g.globalAlpha = Math.max(0, gh.life / 0.35) * 0.5;
        g.translate(Math.round(gh.x), Math.round(gh.y)); g.scale(gh.facing < 0 ? -1 : 1, 1);
        g.drawImage(gh.gold ? goldOf(gh.img) : gh.img, -gh.w / 2, -gh.h, gh.w, gh.h);
        g.restore();
    }
}
const goldCache = new WeakMap();
function goldOf(src) {
    let c = goldCache.get(src);
    if (c) return c;
    c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
    const x = c.getContext('2d'); x.drawImage(src, 0, 0); x.globalCompositeOperation = 'source-in'; x.fillStyle = '#ffd23f'; x.fillRect(0, 0, c.width, c.height);
    goldCache.set(src, c);
    return c;
}
function drawHeroFront() {
    for (const e of ents) {
        if (e.kind !== 'shooter' || e.dying || e.dead) continue;
        const axe = e.d.bullet && e.d.bullet[0];
        // axe chop: swing through ~150 degrees
        if (e.axeT > 0 && axe) {
            const k = 1 - e.axeT / 0.3, a = (-110 + 150 * k) * Math.PI / 180;
            g.save(); g.translate(Math.round(e.x + e.facing * e.w * 0.2), Math.round(e.y - e.h * 0.55));
            g.scale(e.facing, 1); g.rotate(a);
            const s = e.h * 0.55; g.drawImage(axe, -s * 0.2, -s, s * 0.8, s);
            g.restore();
        }
        if (e.dashT > 0) {
            g.strokeStyle = 'rgba(127,208,255,0.85)'; g.lineWidth = 2;
            g.beginPath(); g.arc(Math.round(e.x), Math.round(e.y - e.h / 2), e.h * 0.65, 0, Math.PI * 2); g.stroke();
        }
        if (e.zenT > 0) {
            g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.16 + 0.1 * Math.sin(e.age * 30);
            g.fillStyle = '#ffd23f'; g.fillRect(Math.round(e.x - e.w * 0.6), Math.round(e.y - e.h * 1.05), Math.round(e.w * 1.2), Math.round(e.h * 1.1));
            g.restore();
        }
        // HP pips when hurt
        if (e.hpMax && e.hp < e.hpMax) {
            for (let i = 0; i < e.hpMax; i++) { g.fillStyle = '#000'; g.fillRect(Math.round(e.x - e.hpMax * 3.5 + i * 7) - 1, Math.round(e.y - e.h - 10) - 1, 6, 6); g.fillStyle = i < e.hp ? '#ff3b52' : '#3a2a3a'; g.fillRect(Math.round(e.x - e.hpMax * 3.5 + i * 7), Math.round(e.y - e.h - 10), 4, 4); }
        }
    }
    for (const a of zenAxes) {
        const fr = a.from && a.from.d.bullet;
        if (!fr || !fr.length) { g.fillStyle = '#ffd23f'; g.fillRect(Math.round(a.x) - 3, Math.round(a.y) - 3, 6, 6); continue; }
        const img = fr[Math.floor(a.rot / 1.6) % fr.length];
        const bs = a.from.d.bulletSize || [16, 20];
        g.save(); g.translate(Math.round(a.x), Math.round(a.y)); g.rotate(Math.round(a.rot / (Math.PI / 4)) * (Math.PI / 4));
        g.drawImage(img, -bs[0] / 2, -bs[1] / 2, bs[0], bs[1]);
        g.restore();
    }
    for (const b of darts) {
        const s = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / s, uy = b.vy / s;
        g.save(); g.lineCap = 'butt';
        if (!lowQ()) { g.strokeStyle = 'rgba(79,149,255,0.4)'; g.lineWidth = 5; g.beginPath(); g.moveTo(b.x - ux * 12, b.y - uy * 12); g.lineTo(b.x, b.y); g.stroke(); }
        g.strokeStyle = '#4f95ff'; g.lineWidth = 2; g.beginPath(); g.moveTo(b.x - ux * 12, b.y - uy * 12); g.lineTo(b.x, b.y); g.stroke();
        g.fillStyle = '#fff'; g.fillRect(Math.round(b.x) - 1, Math.round(b.y) - 1, 2, 2);
        g.restore();
    }
}

// ---------- the Barn Owl camera node: walks on its goosenecks, flash-bolts things ----------
// Its attack is a purple-white "camera flash" bolt (SNAP!), aimed after a lime
// YOLO box locks on (it loves rats: "RAT 0.97"). Indestructible like the
// turret. When the Wyzer turret is out too, the two fight: HP bars, stuns,
// "ERR", and at 0 HP a ~4s reboot (dark, then back online). Trash talk included.
let bolts = [];
const BOT_HP = 5;
function rivalOf(e) {
    const want = e.turret ? 'owlbot' : e.owlbot ? 'turret' : null;
    if (!want) return null;
    return ents.find((o) => o[want] && !o.dying) || null;
}
function botDown(o) { return o.rebootT > 0; }
function owlLens(e) {
    const lx = e.d.lens ? e.d.lens[0] : 0.6, ly = e.d.lens ? e.d.lens[1] : 0.37;
    const fx = e.facing < 0 ? 1 - lx : lx;
    return { x: e.x - e.w / 2 + fx * e.w, y: e.y - e.h + ly * e.h };
}
function botHit(o, ux, text = 'ERR') {
    if (!o || botDown(o)) return;
    if (o.botHp == null) o.botHp = BOT_HP;
    o.botHp -= 1; o.fightT = 6; o.stunT = 0.6;
    o.state = 'air'; o.vx = ux * 240; o.vy = -260; o.vrot = Math.sign(ux || 1) * 6;
    for (let i = 0; i < (lowQ() ? 4 : 10); i++) fx.push({ x: o.x, y: o.y - o.h / 2, vx: rand(-160, 160), vy: rand(-200, 20), life: 0.4, max: 0.4, s: pick([2, 3]), c: pick(['#fff', '#ffd36a', '#c08aff']), drag: 3 });
    if (o.botHp <= 0) { o.rebootT = 4; pop('REBOOTING…', o.x, o.y - o.h - 12, '#8c84ad'); }
    else pop(text, o.x, o.y - o.h - 10, '#ff5a3c');
}
function botTimers(e, dt) {
    if (e.stunT > 0) e.stunT -= dt;
    if (e.fightT > 0) e.fightT -= dt;
    if (e.rebootT > 0) { e.rebootT -= dt; if (e.rebootT <= 0) { e.rebootT = 0; e.botHp = BOT_HP; pop('ONLINE', e.x, e.y - e.h - 12, '#c6ff33'); } }
    const rv = rivalOf(e);
    if (rv && !botDown(e)) {
        e.talkT = (e.talkT == null ? rand(3, 6) : e.talkT) - dt;
        if (e.talkT <= 0) {
            e.talkT = rand(6, 10);
            const lines = e.turret ? ['LOCAL AI > CLOUD', 'NO SUBSCRIPTION', 'I RUN QEMU', 'PRIVACY MODE'] : ['RATS ONLY', 'NIGHT VISION', 'I SEE YOU', '100K FRAMES'];
            pop(pick(lines), e.x, e.y - e.h - 14, e.turret ? '#ff8a8a' : '#c6ff33');
        }
    }
}
function owlTargets(e) {
    const L = owlLens(e), R = 480;
    const c = [];
    const add = (t, p, w = 1) => { const d = Math.hypot(p.x - L.x, p.y - L.y); if (d < R && d > 20) c.push({ t, d: d / w, p }); };
    const rv = rivalOf(e);
    if (rv && !botDown(rv) && Math.hypot(rv.x - e.x, rv.y - e.y) < 900 && Math.random() < 0.75) return { t: { type: 'bot', o: rv }, label: 'WYZER 0.99' };
    for (const o of ents) {
        if (o === e || o.dead || o.dying || o.indestructible || o.kind === 'rigid' || o.kind === 'flyer' || o.state === 'lava') continue;
        if (o.drone) add({ type: 'esc', o }, { x: o.x, y: o.y - o.h / 2 }, 0.9);
        else add({ type: 'esc', o }, { x: o.x, y: o.y - o.h / 2 }, o.kind === 'scurrier' ? 3 : 1);     // rats first
    }
    const cat = theCat(); if (cat) add({ type: 'cat' }, { x: cat.x, y: cat.cy }, 1.1);
    const C = window.__cars;
    if (C && C.list) for (const k of C.list()) if (k.mode === 'drive' || k.mode === 'air') add({ type: 'car', id: k.id }, { x: k.x, y: k.y - (k.h || 30) * 0.5 });
    if (rv && !botDown(rv)) add({ type: 'bot', o: rv }, { x: rv.x, y: rv.y - rv.h / 2 }, 2);
    if (!c.length) return null;
    c.sort((a, b) => a.d - b.d);
    const t = c[0].t;
    const label = t.type === 'cat' ? 'CAT 0.9' + ((Math.random() * 9) | 0) : t.type === 'car' ? 'CAR 0.88' : t.type === 'bot' ? 'WYZER 0.99' : t.o.drone ? 'DRONE 0.93' : t.o.kind === 'scurrier' ? 'RAT 0.9' + (6 + ((Math.random() * 4) | 0)) : 'ZOMBIE 0.8' + ((Math.random() * 9) | 0);
    return { t, label };
}
function tPos(t) {
    if (t && t.type === 'bot') { const o = t.o; return o && ents.includes(o) && !o.dying ? { x: o.x, y: o.y - o.h / 2, w: o.w, h: o.h } : null; }
    const p = targetPos(t);
    if (!p) return null;
    if (t.type === 'esc') return { x: p.x, y: p.y, w: t.o.w, h: t.o.h };
    if (t.type === 'cat') { const c = theCat(); return c ? { x: p.x, y: p.y, w: c.b.x2 - c.b.x1, h: c.b.y2 - c.b.y1 } : p; }
    return { x: p.x, y: p.y, w: 60, h: 36 };
}
function owlBrain(e, dt) {
    botTimers(e, dt);
    if (e.owlInit == null) { e.owlInit = 1; e.botHp = BOT_HP; e.ph = 'scan'; e.cool = 1; e.walkDir = e.facing || 1; pop('NIGHT MODE', e.x, e.y - e.h - 12, '#c08aff'); }
    e.walking = false;
    if (e.stunT > 0 && e.state === 'ground') { e.rot = e.facing * Math.PI / 2 * 0.9; return; }   // knocked flat / sideways
    if (botDown(e)) { e.rot += (0 - e.rot) * Math.min(1, dt * 6); return; }
    e.rot += (0 - e.rot) * Math.min(1, dt * 10);
    const rv = rivalOf(e);
    // walk: patrol, or flank the rival at ~220px
    let goal = null;
    if (rv && !botDown(rv)) goal = rv.x + (e.x < rv.x ? -1 : 1) * 220 + Math.sin(e.age * 0.7) * 60;   // close in and flank
    else if (e.tgt && e.tgt.t.type === 'esc' && e.tgt.t.o.kind === 'scurrier') goal = e.tgt.t.o.x - Math.sign(e.tgt.t.o.x - e.x) * 140;
    // standing under the corner controls / Reset button: walk out first
    const under = blockedX().find(([a, b, top]) => e.x > a - e.w * 0.3 && e.x < b + e.w * 0.3 && e.y > top);
    if (under && e.ph !== 'aim') {
        const [a, b] = under, out = (e.x - a < b - e.x && a > e.w) || b >= W - e.w ? -1 : 1;
        e.x = Math.max(e.w / 2, Math.min(W - e.w / 2, e.x + out * 70 * dt)); e.facing = out; e.walking = true; e.ft += dt;
    } else if (e.ph !== 'aim') {
        let dir = goal == null ? e.walkDir : (Math.abs(goal - e.x) > 12 ? Math.sign(goal - e.x) : 0);
        if (dir) {
            const nx = e.x + dir * 55 * dt;
            const blocked = blockedX().some(([a, b, top]) => nx + dir * e.w * 0.4 > a && nx + dir * e.w * 0.4 < b && surfaceY(nx) > top);
            if (nx < e.w / 2 || nx > W - e.w / 2 || blocked) { e.walkDir = -dir; }
            else if (isLava(nx + dir * e.w * 0.5) && !isLava(e.x)) { e.facing = dir; lavaHop(e); if (e.state === 'air') pop('HOP', e.x, e.y - e.h - 8, '#ffb22e'); return; }
            else { e.x = nx; e.facing = dir; e.walking = true; e.ft += dt; }
        }
    }
    // shoot
    e.cool -= dt;
    if (e.ph === 'scan' && e.cool <= 0) {
        const tg = owlTargets(e);
        if (tg) { e.tgt = tg; e.ph = 'aim'; e.pt = 0; const p = tPos(tg.t); if (p) e.facing = p.x > e.x ? 1 : -1; }
        else e.cool = 0.4;
    } else if (e.ph === 'aim') {
        e.pt += dt;
        const p = tPos(e.tgt.t);
        if (!p) { e.ph = 'scan'; e.cool = 0.3; e.tgt = null; return; }
        e.facing = p.x > e.x ? 1 : -1;
        e.box = { x: p.x, y: p.y, w: Math.max(20, p.w * 1.1), h: Math.max(16, p.h * 1.1), label: e.tgt.label };
        if (e.pt >= 0.45) {
            const L = owlLens(e), dx = p.x - L.x, dy = p.y - L.y, d = Math.hypot(dx, dy) || 1;
            const miss = Math.random() < 0.12, sp = 760;
            bolts.push({ x: L.x, y: L.y, sx: L.x, sy: L.y, tx: p.x + (miss ? rand(-40, 40) : 0), ty: p.y + (miss ? -30 : 0), t: 0, dur: d / sp, tgt: miss ? null : e.tgt.t, from: e });
            fx.push({ x: L.x, y: L.y, vx: 0, vy: 0, life: 0.09, max: 0.09, s: 16, c: '#fff', drag: 0 });
            pop('SNAP!', L.x, L.y - 16, '#e9d7ff');
            e.ph = 'scan'; e.cool = rand(0.8, 1.2); e.box = null;
            if (e.tgt.t.type === 'bot') e.fightT = 6;
        }
    }
}
function stepBolts(dt) {
    for (const b of bolts) {
        b.t += dt;
        const k = Math.min(1, b.t / b.dur);
        const p = b.tgt ? tPos(b.tgt) : null;
        if (p) { b.tx = p.x; b.ty = p.y; }
        b.px = b.x; b.py = b.y;
        b.x = b.sx + (b.tx - b.sx) * k; b.y = b.sy + (b.ty - b.sy) * k;
        if (k >= 1 && !b.done) {
            b.done = true;
            const ux = Math.sign(b.tx - b.sx || 1);
            for (let i = 0; i < (lowQ() ? 3 : 7); i++) fx.push({ x: b.x, y: b.y, vx: rand(-140, 140), vy: rand(-160, 30), life: 0.35, max: 0.35, s: pick([2, 3]), c: pick(['#fff', '#c08aff', '#e9d7ff']), drag: 3 });
            const t = b.tgt;
            if (!t) continue;
            if (t.type === 'bot') botHit(t.o, ux, pick(['ERR', 'ERR 0x2A', 'GLITCH']));
            else if (t.type === 'esc' && t.o.drone) droneDie(t.o);
            else if (t.type === 'esc') {
                const o = t.o;
                if (!ents.includes(o) || o.dead || o.dying) continue;
                o.state = 'air'; o.vx = ux * rand(260, 380); o.vy = -rand(240, 340); o.vrot = ux * rand(5, 9); o.flash = 0.14; o.pause = 0;
                if (o.kind === 'scurrier') { o.killOnLand = true; pop('GOTCHA', o.x, o.y - o.h - 8, '#c6ff33'); }
                else { if (o.swipeHp == null) o.swipeHp = Math.round(rand(2, 3)); o.swipeHp -= 1; if (o.swipeHp <= 0) o.killOnLand = true; pop('FLASH', o.x, o.y - o.h - 8, '#e9d7ff'); }
            } else if (t.type === 'cat') { const c = theCat(); if (c) c.api.hit({ vx: ux * rand(560, 760), vy: -rand(420, 600), kind: 'bullet', from: { x: b.x, y: b.y } }); }
            else if (t.type === 'car') { const C = window.__cars; if (C && C.hit) C.hit(t.id, ux * 240, -300, 1); }
        }
    }
    bolts = bolts.filter((b) => !b.done);
}
function drawOwl() {
    for (const e of ents) {
        if (!(e.owlbot || e.turret) || e.dying) continue;
        // rebooting: dark
        if (botDown(e)) {
            g.save(); g.globalAlpha = 0.55; g.fillStyle = '#000';
            g.fillRect(Math.round(e.x - e.w / 2), Math.round(e.y - e.h), Math.round(e.w), Math.round(e.h)); g.restore();
            if (Math.floor(e.age * 3) % 2) { g.fillStyle = '#8c84ad'; g.fillRect(Math.round(e.x) - 6, Math.round(e.y - e.h / 2), 3, 3); g.fillRect(Math.round(e.x) - 1, Math.round(e.y - e.h / 2), 3, 3); g.fillRect(Math.round(e.x) + 4, Math.round(e.y - e.h / 2), 3, 3); }
        }
        // HP bar while the two are fighting
        const rv = rivalOf(e);
        if (rv && (e.fightT > 0 || rv.fightT > 0 || (e.botHp != null && e.botHp < BOT_HP))) {
            const hp = e.botHp == null ? BOT_HP : e.botHp, bw = 34, bx = Math.round(e.x - bw / 2), by = Math.round(e.y - e.h - 8);
            g.fillStyle = '#000'; g.fillRect(bx - 1, by - 1, bw + 2, 6);
            g.fillStyle = '#3a2a3a'; g.fillRect(bx, by, bw, 4);
            g.fillStyle = e.turret ? '#ff3b52' : '#c6ff33'; g.fillRect(bx, by, Math.round(bw * Math.max(0, hp) / BOT_HP), 4);
        }
        if (!e.owlbot) continue;
        // IR LEDs glow red while aiming
        if (!botDown(e)) {
            const irx = e.facing < 0 ? 1 - (e.d.ir ? e.d.ir[0] : 0.2) : (e.d.ir ? e.d.ir[0] : 0.2);
            const x = e.x - e.w / 2 + irx * e.w, y = e.y - e.h + (e.d.ir ? e.d.ir[1] : 0.3) * e.h;
            const on = e.ph === 'aim' ? 1 : 0.35 + 0.2 * Math.sin(e.age * 4);
            g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = on;
            g.fillStyle = '#ff2a2a'; for (let i = 0; i < 3; i++) g.fillRect(Math.round(x) - 2, Math.round(y + i * e.h * 0.07) - 2, 4, 3);
            if (!lowQ()) { g.globalAlpha = on * 0.35; g.fillRect(Math.round(x) - 6, Math.round(y) - 6, 12, Math.round(e.h * 0.22)); }
            g.restore();
        }
        // YOLO box on the target
        if (e.box && e.ph === 'aim') {
            const b = e.box, blink = Math.floor(e.pt * 14) % 2;
            g.strokeStyle = blink ? '#c6ff33' : '#e9ff9a'; g.lineWidth = 2;
            g.strokeRect(Math.round(b.x - b.w / 2) + 0.5, Math.round(b.y - b.h / 2) + 0.5, Math.round(b.w), Math.round(b.h));
            g.font = '8px "Press Start 2P", monospace'; g.textAlign = 'left'; g.textBaseline = 'bottom';
            const tw = g.measureText(b.label).width;
            g.fillStyle = '#c6ff33'; g.fillRect(Math.round(b.x - b.w / 2), Math.round(b.y - b.h / 2) - 11, Math.round(tw) + 6, 11);
            g.fillStyle = '#0b0a10'; g.fillText(b.label, Math.round(b.x - b.w / 2) + 3, Math.round(b.y - b.h / 2) - 1);
            g.textAlign = 'center'; g.textBaseline = 'middle';
        }
    }
    for (const b of bolts) {
        if (b.px == null) continue;
        g.save(); g.lineCap = 'round';
        if (!lowQ()) { g.strokeStyle = 'rgba(192,138,255,0.45)'; g.lineWidth = 9; g.beginPath(); g.moveTo(b.px, b.py); g.lineTo(b.x, b.y); g.stroke(); }
        g.strokeStyle = '#c08aff'; g.lineWidth = 4; g.beginPath(); g.moveTo(b.px, b.py); g.lineTo(b.x, b.y); g.stroke();
        g.fillStyle = '#fff'; g.fillRect(Math.round(b.x) - 3, Math.round(b.y) - 3, 6, 6);
        g.restore();
    }
}

function update(dt) {
    // anvil falling onto someone
    const A = window.__anvil;
    if (A && !A.held && A.vy > 250) {
        for (const e of ents) {
            if (e.dying || e.state !== 'ground') continue;
            if (e.x + e.w * 0.35 > A.x && e.x - e.w * 0.35 < A.x + A.w && A.y + A.h > e.y - e.h * 0.8 && A.y < e.y) {
                if (e.kind === 'rigid' || e.kind === 'flyer') { e.state = 'air'; e.vy = -rand(220, 380); e.vx = (e.x < A.x + A.w / 2 ? -1 : 1) * rand(120, 260); e.vrot = rand(-12, 12); if (e.indestructible) { clang(e); if (e.owlbot || e.turret) e.stunT = 1.2; } }
                else kill(e, 'squash');
            }
        }
    }
    aggroCount = 0;
    for (const e of ents) if (e.aggro && !e.dead && !e.dying) aggroCount++;
    stepSpecials(dt);
    stepDrones(dt);
    stepHero(dt);
    stepBolts(dt);
    for (const e of ents) {
        if (e.drone) { if (!e.dying) droneUpdate(e, dt); else e.fade -= dt * 2; continue; }
        e.age += dt;
        if (e.flash > 0) e.flash -= dt;
        if (e.hot > 0) e.hot -= dt * 0.5;
        if (e.dying) { e.fade -= dt * 1.6; continue; }
        if (e.state === 'lava') {                 // sinking into the pool: char, shrink, smoke, gone
            e.dissolving += dt / e.dissolveDur;
            const ly = lavaY(e.x);
            e.y = (ly < Infinity ? ly : e.y) + e.h * Math.min(1, e.dissolving) * 0.85;
            if (Math.random() < dt * 4) puff(e.x + rand(-e.w / 3, e.w / 3), (ly < Infinity ? ly : e.y) - 2, 1, ['#3a2a2a', '#6b5a5a', '#ff7a1a']);
            if (e.dissolving >= 1) { e.dying = true; e.fade = 0; const L = window.__lava; if (L && L.deposit) L.deposit(e.x, e.w * e.h * 0.05); }
            continue;
        }
        if (e.state === 'air') {
            if (e.kind === 'flyer') {
                e.flutter += dt * 5;
                e.vy = Math.min(e.vy + GRAV * 0.35 * dt, 90);
                e.vx += Math.sin(e.flutter) * 220 * dt;
                e.vx *= Math.pow(0.3, dt);
            } else e.vy += GRAV * dt;
            e.x += e.vx * dt; e.y += e.vy * dt; e.rot += e.vrot * dt;
            if (e.x < e.w / 2) { e.x = e.w / 2; e.vx = Math.abs(e.vx) * 0.5; }
            if (e.x > W - e.w / 2) { e.x = W - e.w / 2; e.vx = -Math.abs(e.vx) * 0.5; }
            const ly = lavaY(e.x);
            if (e.vy > 0 && ly < surfaceY(e.x) - 1.5 && e.y >= ly) {           // fell / was knocked into lava
                if (e.indestructible) {                                        // floats on it, sizzling
                    e.y = ly; e.hot = 3;
                    if (e.vy > 260) { e.vy *= -0.35; e.vx *= 0.6; clang(e, 'TSSS'); } else { e.state = 'ground'; e.vy = 0; e.rest = 0; }
                    continue;
                }
                if (e.zenT > 0) { e.y = ly; e.vy = -520; e.vx = (e.x < W / 2 ? 1 : -1) * 260; continue; }
                if (e.kind === 'rigid' || e.kind === 'flyer' || e.dead) startDissolve(e); else explode(e);
                continue;
            }
            if (e.vy > 0 && e.y >= surfaceY(e.x)) {
                land(e);
                e.lavaHop = false;
                if (e.killOnLand && e.state === 'ground') { e.killOnLand = false; kill(e, 'shot'); pop('KO', e.x, e.y - e.h - 6, '#ff8a2a'); }
            }
        } else onGround(e, dt);
        if (e.squash > 0 && e.squash < 1) e.squash = Math.min(1, e.squash + dt * 8);
    }
    const cat = bullets.length ? theCat() : null;
    for (const b of bullets) {
        b.life -= dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 220 * dt; b.rot += dt * 18;
        if (cat && b.life > 0) {
            const bb = cat.b, ix = (bb.x2 - bb.x1) * 0.22, iy = (bb.y2 - bb.y1) * 0.12;
            if (b.x > bb.x1 + ix && b.x < bb.x2 - ix && b.y > bb.y1 + iy && b.y < bb.y2 - iy) {
                b.life = 0;
                fx.push({ x: b.x, y: b.y, vx: 0, vy: 0, life: 0.1, max: 0.1, s: 9, c: '#fff', drag: 0 });
                cat.api.hit({ vx: Math.sign(b.vx) * rand(820, 1050), vy: -rand(620, 820), kind: 'bullet', from: { x: b.x, y: b.y } });
                continue;
            }
        }
        for (const o of ents) {
            if (o.dead || o.dying || o === b.from || o.d.friendly || o.kind === 'rigid' || o.kind === 'flyer' || o.kind === 'shooter') continue;
            if (Math.abs(o.x - b.x) < o.w * 0.4 && b.y > o.y - o.h && b.y < o.y) {
                b.life = 0; o.flash = 0.12; o.hp -= 1;
                o.x += Math.sign(b.vx) * 6;
                if (o.hp <= 0) { kill(o, 'shot'); pop('+1', o.x, o.y - o.h - 6, '#c6ff33'); }
                break;
            }
        }
    }
    bullets = bullets.filter((b) => b.life > 0 && b.x > -40 && b.x < W + 40);
    for (const f of fx) { f.life -= dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 300 * dt * (f.drag ? 1 : 0); if (f.drag) { f.vx *= Math.pow(0.05, dt); } }
    fx = fx.filter((f) => f.life > 0);
    for (const p of pops) { p.life -= dt; p.y -= 26 * dt; }
    pops = pops.filter((p) => p.life > 0);
    ents = ents.filter((e) => e.fade > 0);
}

// ---------- drawing ----------
function draw() {
    g.setTransform(DPR, 0, 0, DPR, 0, 0);
    g.clearRect(0, 0, W, H);
    g.imageSmoothingEnabled = false;
    drawSpecialsBack();
    drawHeroBack();
    const order = ents.slice().sort((a, b) => (a.kind === 'rigid' || a.kind === 'flyer' ? -1 : 0) - (b.kind === 'rigid' || b.kind === 'flyer' ? -1 : 0));
    for (const e of order) {
        g.globalAlpha = Math.max(0, Math.min(1, e.fade)) * (e.dead && e.deadT > 5 ? Math.max(0.15, 1 - (e.deadT - 5) / 2) : 1);
        const d = e.d;
        const nf = d.frames.length;
        const moving = e.state === 'ground' && !e.dead && e.pause <= 0 && e.kind !== 'rigid' && e.kind !== 'flyer';
        let fi = 0;
        if (nf > 1) {
            if (d.always || moving || e.state === 'air' || e.walking) fi = Math.floor(e.ft * (d.fps || 8)) % nf;
            if (e.owlbot && !e.walking) fi = 1;
        }
        let img = d.frames[fi];
        if (e.flash > 0) img = whiteOf(img);
        // shadow on the ground
        if (e.state === 'ground' && !e.dead) {
            g.fillStyle = 'rgba(0,0,0,0.35)';
            g.fillRect(Math.round(e.x - e.w * 0.32), Math.round(e.y - 2), Math.round(e.w * 0.64), 3);
        }
        let sx = 1, sy = 1;
        if (e.squash > 0) { sy = 1 - 0.78 * e.squash; sx = 1 + 0.6 * e.squash; }
        if (e.kind === 'flyer' && e.state === 'air') sx = Math.cos(e.flutter * 0.7);   // tumbling plate, seen edge-on now and then
        if (e.kind === 'flyer' && e.state === 'ground') sy = 0.4;                         // lying flat
        const bob = moving && e.kind !== 'scurrier' && Math.floor(e.ft * 8) % 2 ? -Math.max(1, e.h * 0.04) : 0;
        g.save();
        if (e.state === 'lava') {
            const ly = lavaY(e.x), k = Math.min(1, e.dissolving);
            if (ly < Infinity) { g.beginPath(); g.rect(0, 0, W, ly + 1); g.clip(); }
            g.filter = `sepia(${Math.min(1, k * 2).toFixed(2)}) saturate(${(1 + 2 * (1 - k)).toFixed(2)}) brightness(${(1.2 - 0.9 * k).toFixed(2)})`;
            sx *= 1 - 0.35 * k; sy *= 1 - 0.35 * k;
        }
        const lunge = e.lunge > 0 ? e.facing * 6 : 0;
        g.translate(Math.round(e.x + lunge), Math.round(e.y + bob));
        if (e.state === 'air' || e.kind === 'rigid' || e.dead || e.drone) {
            // rotate about the body center
            g.translate(0, -e.h / 2 * sy); g.rotate(e.rot); g.translate(0, e.h / 2 * sy);
        }
        g.scale(sx * (e.facing < 0 && ((e.kind !== 'rigid' && e.kind !== 'flyer') || e.rebuilder || e.owlbot) ? -1 : 1), sy);
        g.drawImage(img, -e.w / 2, -e.h, e.w, e.h);
        g.restore();
    }
    g.globalAlpha = 1;
    drawSpecialsFront();
    drawOwl();
    drawHeroFront();
    for (const b of bullets) {
        if (!b.frames || !b.frames.length) { g.fillStyle = '#ffe14d'; g.fillRect(Math.round(b.x) - 2, Math.round(b.y) - 2, 4, 4); continue; }
        const img = b.frames[Math.floor(b.rot / 1.6) % b.frames.length];
        g.save(); g.translate(Math.round(b.x), Math.round(b.y));
        g.rotate(Math.round(b.rot / (Math.PI / 2)) * (Math.PI / 2));
        g.drawImage(img, -b.w / 2, -b.h / 2, b.w, b.h);
        g.restore();
    }
    for (const f of fx) {
        g.globalAlpha = Math.max(0, Math.min(1, f.life / (f.max * 0.6)));
        g.fillStyle = f.c; g.fillRect(Math.round(f.x - f.s / 2), Math.round(f.y - f.s / 2), f.s, f.s);
    }
    g.globalAlpha = 1;
    g.font = '10px "Press Start 2P", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const p of pops) {
        g.globalAlpha = Math.min(1, p.life * 2);
        if (p.big) g.font = '16px "Press Start 2P", monospace';
        const px = Math.max(80, Math.min(W - 80, p.x));
        g.fillStyle = '#000'; g.fillText(p.text, Math.round(px) + 2, Math.round(p.y) + 2);
        g.fillStyle = p.color; g.fillText(p.text, Math.round(px), Math.round(p.y));
        if (p.big) g.font = '10px "Press Start 2P", monospace';
    }
    g.globalAlpha = 1;
}

// ---------- loop ----------
function frame(now) {
    raf = 0;
    // low quality: ~30fps (skip a frame, keep the time for the next one)
    if (window.__quality === 'low' && now - last < 30 && !document.hidden) { raf = requestAnimationFrame(frame); return; }
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (!frozen) update(dt);
    draw();
    if (!frozen && (ents.length || fx.length || bullets.length || pops.length || flyers.length || darts.length || zenAxes.length || ghosts.length || bolts.length || droneRespawn) && !document.hidden) raf = requestAnimationFrame(frame);
}
function kick() {
    if (raf) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
window.addEventListener('motionchange', () => {
    frozen = !!window.__motionStill || reduceMotion;
    if (frozen) for (const e of ents) if (e.drone) { e.y = surfaceY(e.x); e.rot = 0; }
    kick();
});
// car explosions and anvil impacts take the drone out
window.addEventListener('cars:explode', (ev) => {
    const d = ev.detail || {}, R = (d.radius || 120) + 20;
    for (const e of ents) if (e.drone && !e.dying && Math.hypot(e.x - (d.x || 0), (e.y - e.h / 2) - (d.y || 0)) < R) droneDie(e);
});

// ---------- events ----------
// Nudge loose things (and startle the living) when the anvil lands nearby.
window.addEventListener('anvil:impact', (ev) => {
    const d = ev.detail || {};
    const cx = (d.x || 0) + (d.w || 0) / 2, by = (d.y || 0) + (d.h || 0);
    let any = false;
    for (const e of ents) {
        if (e.dying) continue;
        const dist = Math.hypot(e.x - cx, (e.y - e.h / 2) - by);
        if (e.drone) { if (dist < 70) droneDie(e); continue; }
        if (dist > 240) continue;
        // a direct hit flattens anyone standing under it
        if (e.state === 'ground' && e.kind !== 'rigid' && e.kind !== 'flyer' && Math.abs(e.x - cx) < (d.w || 40) * 0.5 + e.w * 0.25 && Math.abs(e.y - by) < 30) { kill(e, 'squash'); any = true; continue; }
        const k = 1 - dist / 240;
        if (e.dead && e.kind !== 'rigid') continue;
        if (e.indestructible && dist < 90) clang(e);
        e.state = 'air';
        e.vy = -rand(180, 420) * k - 60;
        e.vx += Math.sign(e.x - cx || 1) * rand(120, 300) * k;
        if (e.kind === 'rigid' || e.kind === 'flyer') e.vrot = rand(-12, 12) * k;
        any = true;
    }
    if (any) kick();
});

// Reset: poof everyone away.
function clearAll() {
    for (const e of ents) puff(e.x, e.y - e.h / 2, 8);
    ents = []; bullets = []; pops = []; flyers.length = 0; scorches.length = 0; darts = []; zenAxes = []; ghosts = []; bolts = []; droneRespawn = null;
    escaped.clear();
    kick();
}
window.addEventListener('site:reset', clearAll);
window.addEventListener('anvil:rebuild', clearAll);

// ---------- the smash → escape hook ----------
const escaped = new Set();
function quirkThumb(el) {
    if (!el || !el.querySelector) return null;
    if (el.matches && el.matches('.project-thumb[data-quirk]')) return el;
    const card = el.closest ? el.closest('.project') : null;
    return (card || el).querySelector('.project-thumb[data-quirk]');
}
async function release(el) {
    if (reduceMotion) return;
    const leaf = el && el.closest ? el.closest('[data-escapee="drone"]') : null;
    if (leaf) { spawnDrone(leaf); return; }
    const thumb = quirkThumb(el);
    if (!thumb) return;
    const card = thumb.closest('.project') || thumb;
    if (escaped.has(card)) return;
    escaped.add(card);
    const rect = thumb.getBoundingClientRect();
    if (!rect.width) return;
    const q = window.__quirks;
    if (!q || typeof q.escapees !== 'function') return;
    let list = [];
    try { list = (await q.escapees(thumb.dataset.quirk, rect)) || []; } catch (err) { console.warn('[escapees]', err); return; }
    if (!list.length) return;
    // the card has moved if the page scrolled while we loaded: shift to now
    const now = thumb.getBoundingClientRect();
    const dx = now.left - rect.left, dy = now.top - rect.top;
    for (const d of list) { d.x += dx; d.y += dy; spawn(d, now); }
    pop(pick(["THEY'RE OUT!", 'ESCAPE!', 'BREAKOUT!', 'FREEDOM!']), now.left + now.width / 2, Math.max(40, now.top + now.height * 0.3), '#c6ff33');
    enforceCap();
    kick();
}
window.addEventListener('anvil:shatter', (ev) => { const d = ev.detail || {}; release(d.el); });

// Fallback: notice a card going visibility:hidden (that's how the anvil hides
// what it shattered) even if no 'anvil:shatter' event arrives.
const watched = document.querySelectorAll('.project, [data-escapee="drone"]');
if ('MutationObserver' in window) {
    const mo = new MutationObserver((list) => {
        for (const m of list) {
            const el = m.target;
            if (!(el instanceof Element)) continue;
            const dl = el.closest('[data-escapee="drone"]');
            if (dl) { if (getComputedStyle(dl).visibility === 'hidden' && window.__anvil && !ents.some((o) => o.drone && !o.dying)) spawnDrone(dl); continue; }
            const card = el.closest('.project');
            if (!card) continue;
            const hidden = getComputedStyle(card).visibility === 'hidden';
            if (hidden && window.__anvil) release(card);
            else if (!hidden && escaped.has(card) && !ents.length) escaped.delete(card);
        }
    });
    watched.forEach((el) => mo.observe(el, { attributes: true, attributeFilter: ['style', 'class'] }));
}

// test/debug access (used by the headless checks)
window.__escapeesDebug = { get ents() { return ents; }, spawnDrone: () => { const l = droneLeaf(); if (l) spawnDrone(l); } };
window.__escapees = {
    get count() { return ents.length; },
    release,
    clear: clearAll,
    // read-only snapshot: x = center, y = feet, viewport px
    list: () => ents.filter((e) => !e.dying).map((e) => ({ id: e.id, kind: e.kind, x: Math.round(e.x), y: Math.round(e.y), w: Math.round(e.w), h: Math.round(e.h), state: e.state, dead: e.dead, aggro: !!e.aggro, turret: e.turret, rebuilder: e.rebuilder, indestructible: e.indestructible, drone: !!e.drone, owlbot: !!e.owlbot, botHp: e.botHp, rebooting: e.rebootT > 0 || undefined, hp: e.kind === 'shooter' ? e.hp : undefined, zen: e.zenT > 0 || undefined, mode: e.mode || e.phase || null, bag: e.bag ? e.bag.length : undefined, job: e.job ? `${e.job.got}/${e.job.need}` : undefined })),
    // lava landed on (x, y): living characters explode, parts start to dissolve
    scorch(x, y, r) {
        let n = 0;
        for (const e of ents) {
            if (e.dying || e.state === 'lava') continue;
            if (Math.hypot(e.x - x, (e.y - e.h / 2) - y) > r + e.w * 0.4) continue;
            if (e.indestructible) { e.hot = 3; } else if (e.kind === 'rigid' || e.kind === 'flyer' || e.dead) { e.state = 'air'; e.vy = Math.max(e.vy, 0); } else explode(e);
            n++;
        }
        if (n) kick();
        return n;
    },
    // knockback (the cat's swipes): hit(id or item, vx, vy). Walkers take 2-3 swipes, then fall over.
    hit(ref, vx = 0, vy = -260, kind = 'claw') {
        const e = typeof ref === 'object' && ref ? (ents.includes(ref) ? ref : ents.find((o) => o.id === ref.id)) : ents.find((o) => o.id === ref);
        if (!e || e.dying || e.dead || e.state === 'lava') return false;
        if (e.drone) {                    // knocked away, spins, recovers
            e.knockT = 0.8; e.vx = vx * 0.8; e.vy = vy * 0.6; e.spin = rand(-16, 16); e.flash = 0.14;
            pop('BZT', e.x, e.y - e.h - 6, '#7fd0ff'); kick(); return true;
        }
        if (e.kind === 'shooter' && e.zenT > 0) { pop('NOPE', e.x, e.y - e.h - 8, '#ffd23f'); return true; }   // invincible in Zenith
        e.state = 'air'; e.vx = vx; e.vy = vy; e.vrot = Math.sign(vx || 1) * rand(5, 9); e.flash = 0.14; e.pause = 0;
        if (e.kind === 'shooter') {           // the hero has real HP (5) and gets into "trouble"
            if (e.hpMax == null) { e.hpMax = Math.max(5, e.hp || 5); e.hp = e.hpMax; }
            e.hp -= 1; e.hurtT = 1.5; e.thinkT = 0;
            if (e.hp <= 0) e.killOnLand = true;
            pop(e.killOnLand ? 'POW!' : 'OOF', e.x, e.y - e.h - 8, '#ff8a2a');
        } else if (e.kind !== 'rigid' && e.kind !== 'flyer') {
            if (e.swipeHp == null) e.swipeHp = Math.round(rand(2, 3));
            e.swipeHp -= 1;
            if (e.swipeHp <= 0) e.killOnLand = true;
            pop(e.killOnLand ? 'POW!' : 'SWAT', e.x, e.y - e.h - 8, '#ff8a2a');
            if (e.aggro) { e.aggro = false; e.calmT = 4; }
        }
        puff(e.x, e.y - e.h / 2, 5, ['#fff', '#ffd36a']);
        if (e.indestructible) clang(e, kind === 'blast' ? 'BONK' : 'CLANK');
        kick();
        return true;
    },
    // for the chomper: grab everything within r of (x, y) (body centers);
    // returns opaque items it can hand back with put()
    takeNear(x, y, r) {
        const got = [];
        ents = ents.filter((e) => {
            if (e.dying || Math.hypot(e.x - x, (e.y - e.h / 2) - y) > r) return true;
            if (e.indestructible) {             // the chomper can't eat these: PTOO
                if (!(e.ptooT > performance.now())) {
                    e.ptooT = performance.now() + 900;
                    e.state = 'air'; e.vx = Math.sign(e.x - x || 1) * rand(380, 520); e.vy = -rand(420, 560); e.vrot = rand(-10, 10);
                    pop('PTOO', e.x, e.y - e.h - 8, '#d7f0ff');
                }
                return true;
            }
            got.push(e); return false;
        });
        kick();
        return got;
    },
    // re-add taken items, launched from (x, y) with velocity (vx, vy)
    put(items, x, y, vx = 0, vy = -300) {
        for (const e of items || []) {
            if (!e || !e.d) continue;
            Object.assign(e, { x: x + rand(-8, 8), y: y + e.h / 2, vx: vx + rand(-60, 60), vy: vy + rand(-60, 30),
                state: 'air', vrot: rand(-10, 10), fade: 1, dying: false, landed: false, pause: 0 });
            ents.push(e);
        }
        enforceCap();
        kick();
    },
};
