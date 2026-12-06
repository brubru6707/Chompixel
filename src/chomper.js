// The Chomper: triple-click Bruno's hero photo (canvas#avatar) and it wakes up.
// The photo shakes, splits open into a fat Pac-Man jaw on its RIGHT side
// (dark red gullet, jagged pixel teeth, drool, a red glow), screams, pops out
// of its frame and goes on a rampage: it hops around the page with the same
// kind of physics as the cat (stands on card/button top edges, rides them as
// the page scrolls, swept landings, walls, throwable with mouse or finger) and
// EATS the page bite by bite: every bite carves a pixel bite-mark out of the
// real element (a CSS mask), crumbs fly into its mouth, and a finished element
// goes invisible. It also gulps anvil scraps, escaped characters and the cat.
//
// Drop the anvil on it and it gets squashed and SPITS everything back out
// (last eaten first); each spat element tumbles, bounces, then flies home and
// is restored. Third anvil hit (or an empty belly), another triple-click, the
// ↺ Reset button ('site:reset') or Stop animations: it spits it all out and
// hops back into its frame.
//
// APIs it uses (all optional, checked at runtime):
//   window.__anvil {x,y,w,h,vx,vy,held,resting,home} + 'anvil:impact' event
//   window.__anvilPile.surfaceY(x) / takeNear(x,y,r) / put(items,x,y,vx,vy)
//   window.__escapees.takeNear(x,y,r) / put(items,x,y,vx,vy)
//   window.__cat2d.cat / swallow() / spit(x,y,vx,vy)
// Debug: window.__chomper = { wake(), calm(), eat(el), state, belly }

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const isStill = () => reduceMotion || !!window.__motionStill;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const now = () => performance.now();
const ease = (t) => t * t * (3 - 2 * t);
const backOut = (u) => { const c = 1.6; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); };

const avatar = document.getElementById('avatar');
if (!avatar) throw new Error('[chomper] no #avatar');
const mainEl = document.querySelector('main') || document.body;

// ------------------------------------------------------------------ viewport
let W = 0, H = 0, phone = false, S0 = 96;
function measure() {
    W = document.documentElement.clientWidth || window.innerWidth;
    H = document.documentElement.clientHeight || window.innerHeight;
    phone = W < 640;
    S0 = phone ? 70 : 96;
}
measure();

// ------------------------------------------------------------------ sprite
// The photo is N×N "pixels"; the sprite canvas is C×C so the jaws have room
// to swing open. Drawn with smoothing off and scaled up by CSS: chunky pixels.
const N = 36, C = 88, O = (C - N) / 2;
const HX = O, HY = O + 0.56 * N;                     // jaw hinge: the left edge, like Pac-Man
const sprite = document.createElement('canvas');
sprite.width = sprite.height = C;
sprite.className = 'chomper';
sprite.setAttribute('aria-hidden', 'true');
const sc = sprite.getContext('2d');
const photo = document.createElement('canvas');
photo.width = photo.height = N;
const pc = photo.getContext('2d');
let photoReady = false;
const img = new Image();
img.onload = () => {
    const s = Math.min(img.naturalWidth, img.naturalHeight);
    pc.imageSmoothingEnabled = true;
    pc.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, N, N);
    photoReady = true;
};
img.src = 'assets/landing/bruno.webp';

// fixed jagged teeth (sprite px), per jaw
const mkTeeth = (seed) => {
    const out = [];
    let x = Math.round(N * 0.22), i = 0;
    const len = O + N - HX;
    while (x < len - 1) {
        const w = 2 + ((seed + i * 7) % 3 === 0 ? 1 : 0);
        const fang = i === 2 || x > len - 6;
        const h = fang ? 4 + (i % 2) : 2 + ((seed * 3 + i * 5) % 3);
        out.push({ x, w, h });
        x += w + ((i + seed) % 4 === 0 ? 1 : 0);
        i++;
    }
    return out;
};
const TEETH_UP = mkTeeth(1), TEETH_LO = mkTeeth(4);

function px(x, y, w, h, col) { sc.fillStyle = col; sc.fillRect(Math.round(x), Math.round(y), w, h); }

// open: total jaw angle in radians. eyes: 'normal' | 'evil' | 'spin'
function drawSprite(open, eyes, t, drool) {
    sc.clearRect(0, 0, C, C);
    sc.imageSmoothingEnabled = false;
    const h = open / 2;
    const R = (O + N - HX) * 1.04;
    // ---- gullet (behind the jaws)
    if (open > 0.03) {
        sc.save();
        sc.beginPath();
        sc.moveTo(HX - 1, HY);
        sc.arc(HX - 1, HY, R, -h - 0.04, h + 0.04);
        sc.closePath();
        const g = sc.createRadialGradient(HX, HY, 0, HX, HY, R);
        g.addColorStop(0, '#000000');
        g.addColorStop(0.45, '#2a0006');
        g.addColorStop(1, '#7a0a1c');
        sc.fillStyle = g;
        sc.fill();
        // tongue
        sc.fillStyle = '#b3203d';
        sc.beginPath();
        sc.ellipse(HX + R * 0.55, HY + Math.sin(h) * R * 0.45, R * 0.32, Math.max(1, Math.sin(h) * R * 0.22), h * 0.6, 0, Math.PI * 2);
        sc.fill();
        sc.restore();
    }
    // ---- a jaw: the photo's upper or lower part, rotated about the hinge
    const jaw = (upper) => {
        sc.save();
        sc.translate(HX, HY); sc.rotate(upper ? -h : h); sc.translate(-HX, -HY);
        sc.beginPath();
        if (upper) sc.rect(O, O, N, HY - O); else sc.rect(O, HY, N, O + N - HY);
        sc.save(); sc.clip();
        if (photoReady) sc.drawImage(photo, O, O, N, N);
        else { sc.fillStyle = '#5a4a40'; sc.fillRect(O, O, N, N); }
        sc.restore();
        // black outline on the outer edges only (like the avatar's border);
        // the cut edge gets a lip and teeth once the mouth opens
        sc.fillStyle = '#000';
        if (upper) { sc.fillRect(O, O, N, 1); sc.fillRect(O, O, 1, HY - O); sc.fillRect(O + N - 1, O, 1, HY - O); }
        else { sc.fillRect(O, O + N - 1, N, 1); sc.fillRect(O, HY, 1, O + N - HY); sc.fillRect(O + N - 1, HY, 1, O + N - HY); }
        if (open > 0.05) {
            // lip + teeth along the cut edge, pointing into the mouth
            const dir = upper ? 1 : -1, ey = upper ? HY - 1 : HY;
            px(HX, ey, O + N - HX, 1, open > 0.25 ? '#4a0410' : '#1a0206');
            for (const th of (upper ? TEETH_UP : TEETH_LO)) {
                const x0 = HX + th.x;
                for (let k = 0; k < th.h; k++) {
                    const w = Math.max(1, Math.round(th.w * (1 - k / th.h)));
                    const off = Math.floor((th.w - w) / 2);
                    px(x0 + off, upper ? HY + k : HY - 1 - k, w, 1, k === th.h - 1 ? '#d9cfb8' : '#f6f0df');
                }
                px(x0, upper ? HY : HY - 1, 1, 1, '#9b8e78');
            }
            void dir;
        }
        if (upper) {
            // eyes (in the photo they sit at ~34% / 57% across, 31% down)
            const E = [[O + 0.33 * N, O + 0.30 * N], [O + 0.56 * N, O + 0.30 * N]];
            if (eyes === 'evil') {
                const f = 0.75 + 0.25 * Math.sin(t * 18);
                for (const [ex, ey2] of E) {
                    sc.globalAlpha = 0.55 * f; px(ex - 2, ey2 - 1, 4, 3, '#ff1a3c'); sc.globalAlpha = 1;
                    px(ex - 1, ey2, 2, 1, '#ff2b4a'); px(ex, ey2, 1, 1, '#fff2a0');
                }
            } else if (eyes === 'spin') {
                const SP = [[0, 0], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1], [2, -1], [2, 0], [2, 1], [2, 2]];
                for (const [ex, ey2] of E) {
                    px(ex - 2, ey2 - 2, 5, 5, '#ffffff');
                    const a = t * 14;
                    for (let i = 0; i < SP.length; i++) {
                        const [u, v] = SP[i];
                        const ca = Math.cos(a), sa = Math.sin(a);
                        px(ex + Math.round(u * ca - v * sa), ey2 + Math.round(u * sa + v * ca), 1, 1, '#000');
                    }
                }
            }
        }
        sc.restore();
    };
    jaw(false);
    jaw(true);
    // ---- drool between the jaws
    if (drool && open > 0.35) {
        // two thin strands hanging from the upper teeth, breaking and re-forming
        const xs = [0.55, 0.82];
        xs.forEach((f, i) => {
            const d = f * R;
            const xu = HX + d * Math.cos(-h), yu = HY + d * Math.sin(-h) + 3;
            const yl = HY + d * Math.sin(h) - 3;
            const ph = (t * 0.9 + i * 0.5) % 1;                       // 0..1 stretch cycle
            const len = Math.max(0, (yl - yu) * (0.25 + 0.55 * ph));
            sc.fillStyle = `rgba(215, 240, 255, ${0.65 - 0.35 * ph})`;
            for (let y = 0; y < len; y++) if (y < 2 || y % 3 !== 1) sc.fillRect(Math.round(xu), Math.round(yu + y), 1, 1);
            if (len > 2) { sc.fillStyle = 'rgba(215, 240, 255, 0.8)'; sc.fillRect(Math.round(xu), Math.round(yu + len), 1, 1); }
        });
    }
}

// ------------------------------------------------------------------ DOM bits
const fx = document.createElement('canvas');
fx.className = 'chomper-fx';
fx.setAttribute('aria-hidden', 'true');
const fxc = fx.getContext('2d');
let DPR = 1;
function sizeFx() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    fx.width = Math.round(W * DPR); fx.height = Math.round(H * DPR);
    fx.style.width = W + 'px'; fx.style.height = H + 'px';
}
const slot = document.createElement('div');
slot.className = 'chomper-slot';
slot.setAttribute('aria-hidden', 'true');
let mounted = false;
function mount() {
    if (mounted) return;
    document.body.appendChild(slot);
    document.body.appendChild(sprite);
    document.body.appendChild(fx);
    sizeFx();
    mounted = true;
}
function placeSlot() {
    const r = avatar.getBoundingClientRect();
    slot.style.left = (r.left + window.scrollX) + 'px';
    slot.style.top = (r.top + (window.__sy ? window.__sy() : window.scrollY)) + 'px';
    slot.style.width = r.width + 'px';
    slot.style.height = r.height + 'px';
}
function avatarInner() {
    const r = avatar.getBoundingClientRect();
    const b = parseFloat(getComputedStyle(avatar).borderTopWidth) || 0;
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, s: r.width - 2 * b };
}

function pop(x, y, text, color, big) {
    const d = document.createElement('div');
    d.className = 'chomper-pop' + (big ? ' big' : '');
    d.textContent = text;
    d.style.left = x + 'px'; d.style.top = y + 'px';
    d.style.color = color || '#ff3b52';
    document.body.appendChild(d);
    if (isStill()) { setTimeout(() => d.remove(), 900); return; }
    d.animate([
        { transform: 'translate(-50%, -50%) scale(0.4) rotate(-10deg)', opacity: 1 },
        { transform: 'translate(-50%, -120%) scale(1.25) rotate(5deg)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-50%, -190%) scale(1) rotate(-3deg)', opacity: 0 },
    ], { duration: big ? 1200 : 850, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => d.remove();
}
let shakeT = 0, shakeAmp = 0;
function shake(amp) { if (isStill()) return; shakeAmp = Math.max(shakeAmp, amp); shakeT = 0.35; }
function stepShake(dt) {
    if (shakeT <= 0) return;
    shakeT -= dt;
    const k = Math.max(0, shakeT / 0.35) * shakeAmp;
    mainEl.style.translate = `${(Math.random() - 0.5) * 2 * k}px ${(Math.random() - 0.5) * 2 * k}px`;
    if (shakeT <= 0) { mainEl.style.translate = ''; shakeAmp = 0; }
}

// ------------------------------------------------------------------ platforms
const SEL = '.project, .cabinet, .stat, .leaf, .about-card, .polaroid, .section-title, .btn, .tree-when, .scope';
const NO_GO = '.topbar, .corner-controls, .site-reset, .mobile-dock, .anvil-shards';
let plats = [], lastScan = 0, ceiling = 0, floorBase = 0;
function hiddenEl(el, r) {
    if (r.width < 30 || r.height < 8) return true;
    if (el.offsetParent === null) return true;
    if (el.closest(NO_GO)) return true;
    const rv = el.closest('.reveal');
    if (rv && !rv.classList.contains('in') && document.documentElement.classList.contains('js')) return true;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || +cs.opacity < 0.2) return true;
    return false;
}
function scan(force) {
    const t = now();
    if (!force && t - lastScan < 300) return;
    lastScan = t;
    const tb = document.querySelector('.topbar');
    ceiling = tb ? Math.max(0, tb.getBoundingClientRect().bottom) : 0;
    const dock = (window.__dock ? window.__dock() : document.querySelector('.mobile-dock.show'));
    const dr = dock && dock.getBoundingClientRect();
    floorBase = Math.min(H, dr && dr.height > 0 && dr.top > H * 0.5 ? dr.top : H) - 1;
    const sy = (window.__sy ? window.__sy() : window.scrollY), out = [];
    document.querySelectorAll(SEL).forEach((el) => {
        const r = (window.__inkRect ? window.__inkRect(el) : el.getBoundingClientRect());
        if (hiddenEl(el, r)) return;
        let pad = el.classList.contains('polaroid') ? 6 : 0;
        if (el.classList.contains('section-title') && el.firstElementChild) pad = Math.max(0, el.firstElementChild.getBoundingClientRect().top - r.top);
        out.push({ el, x1: r.left + 3, x2: r.right - 3, top: r.top + sy + pad });
    });
    plats = out;
    if (B.plat && B.plat !== FLOOR) {
        const np = plats.find((q) => q.el === B.plat.el);
        if (np) B.plat = np; else if (B.mode === 'ground') fall();
    }
}
const FLOOR = { floor: true };
function floorAt(x) {
    let f = floorBase;
    const pile = window.__anvilPile;
    if (pile && typeof pile.surfaceY === 'function') { const y = pile.surfaceY(x); if (isFinite(y)) f = Math.min(f, y); }
    return f;
}
const vTop = (p, sy = (window.__sy ? window.__sy() : window.scrollY)) => (p === FLOOR ? floorAt(B.x) : p.top - sy);
const standable = (p, sy) => {
    if (p === FLOOR) return true;
    if (p.x2 - p.x1 < 0.6 * B.s) return false;
    const t = vTop(p, sy);
    return t > ceiling + B.s + 6 && t < floorBase - 2;
};

// ------------------------------------------------------------------ the body
// x,y = center of the photo square, in viewport px. s = current size.
const B = {
    mode: 'home', t: 0, x: 0, y: 0, vx: 0, vy: 0, s: S0, sT: S0, rot: 0, spin: 0, face: 1,
    plat: null, open: 0, data: {}, sq: 1, sqV: 0, spinEyes: 0, hits: 0, lastHit: 0, lastGulp: 0, decideAt: 0,
};
const G = 2600;
const belly = [];          // swallowed things, in order: {type:'el'|'pile'|'esc'|'cat', ...}
const bitten = new Map();  // el -> {mask canvas, ctx, pad, w, h, full}
let grow = 1;

function setMode(m, data = {}) { B.mode = m; B.t = 0; B.data = data; }
function fall(vy = 0) { B.plat = null; B.vy = vy; setMode('air', { tumble: false }); }
function standOn(p) {
    B.plat = p; B.vx = 0; B.vy = 0;
    B.y = vTop(p) - B.s / 2;
    setMode('ground', {});
    B.decideAt = B.t + rand(0.25, 0.7);
}

// ------------------------------------------------------------------ eating
const EDIBLE = 'main .project, main .stat, main .polaroid, main .leaf, main .about-card, main .section-title, main p, main .btn';
const BIG = '.project, .stat, .polaroid, .leaf, .about-card';
function edible(el) {
    if (el.closest(NO_GO) || el.closest('.scope, .cabinet, .hero-id .scope')) return false;
    if (bitten.get(el)?.full) return false;
    // a paragraph/button inside a card: the card is the meal
    const host = el.parentElement && el.parentElement.closest(BIG + ', .section-title');
    if (host && !host.matches('.section-title') && host !== el) return false;
    for (const rec of belly) if (rec.type === 'el' && rec.el.contains(el) && rec.full) return false;
    const r = el.getBoundingClientRect();
    if (hiddenEl(el, r)) return false;
    if (r.width < 30 || r.height < 14) return false;
    if (r.bottom < ceiling + 20 || r.top > H - 20 || r.right < 0 || r.left > W) return false;
    return true;
}
function pickTarget() {
    let best = null, bestD = Infinity;
    document.querySelectorAll(EDIBLE).forEach((el) => {
        if (!edible(el)) return;
        const r = el.getBoundingClientRect();
        const dx = Math.max(r.left - B.x, 0, B.x - r.right), dy = Math.max(r.top - B.y, 0, B.y - r.bottom);
        const d = Math.hypot(dx, dy) + rand(0, 80);
        if (d < bestD) { bestD = d; best = el; }
    });
    return best;
}
function maskRec(el) {
    let rec = bitten.get(el);
    if (rec) return rec;
    const r = el.getBoundingClientRect();
    const pad = 16, Q = 4;                       // mask px = 4 css px: chunky bite marks
    const w = r.width + pad * 2, h = r.height + pad * 2;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w / Q)); c.height = Math.max(1, Math.ceil(h / Q));
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height);
    rec = { el, c, x, pad, Q, w: r.width, h: r.height, full: false, bites: 0 };
    bitten.set(el, rec);
    return rec;
}
function applyMask(rec) {
    const url = `url(${rec.c.toDataURL()})`;
    const st = rec.el.style;
    for (const p of ['maskImage', 'webkitMaskImage']) st[p] = url;
    for (const p of ['maskSize', 'webkitMaskSize']) st[p] = `calc(100% + ${rec.pad * 2}px) calc(100% + ${rec.pad * 2}px)`;
    for (const p of ['maskPosition', 'webkitMaskPosition']) st[p] = `-${rec.pad}px -${rec.pad}px`;
    for (const p of ['maskRepeat', 'webkitMaskRepeat']) st[p] = 'no-repeat';
    st.maskClip = 'no-clip'; st.webkitMaskClip = 'no-clip';
    st.maskMode = 'alpha';
}
// carve one pixel bite mark (a circle with tooth scallops) at local (bx, by)
function bite(rec, bx, by, r, face) {
    const { x, Q, pad } = rec;
    x.save();
    x.globalCompositeOperation = 'destination-out';
    x.fillStyle = '#000';
    const cx = (bx + pad) / Q, cy = (by + pad) / Q, rr = r / Q;
    const disc = (X, Y, R) => {
        const R2 = R * R;
        for (let j = Math.floor(Y - R); j <= Math.ceil(Y + R); j++)
            for (let i = Math.floor(X - R); i <= Math.ceil(X + R); i++)
                if ((i + 0.5 - X) ** 2 + (j + 0.5 - Y) ** 2 <= R2) x.fillRect(i, j, 1, 1);
    };
    disc(cx, cy, rr);
    // tooth scallops on the far side of the bite
    for (let k = -2; k <= 2; k++) {
        const a = (face > 0 ? 0 : Math.PI) + k * 0.42;
        disc(cx + Math.cos(a) * rr * 0.92, cy + Math.sin(a) * rr * 0.92, rr * 0.3);
    }
    x.restore();
    rec.bites++;
    applyMask(rec);
}
function crumbs(x, y, r, el) {
    const cs = getComputedStyle(el);
    const accent = cs.getPropertyValue('--c').trim() || '#ff8a2a';
    const bg = cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : '#1b1430';
    const cols = [accent, bg, cs.color || '#f3efff', '#000'];
    for (let i = 0; i < 14; i++) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * r;
        parts.push({ x: x + Math.cos(a) * d, y: y + Math.sin(a) * d, vx: Math.cos(a) * rand(60, 200), vy: Math.sin(a) * rand(60, 200) - 80,
            col: cols[i % cols.length], s: rand(3, 6), life: 0.9, t: 0, home: true });
    }
}
// the bite plan: a serpentine grid over the element, from the side we're on
function planBites(el) {
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    const n = clamp(Math.round(area / (B.s * B.s * 0.55)), 3, 18);
    const cols = Math.max(1, Math.round(Math.sqrt(n * r.width / Math.max(1, r.height))));
    const rows = Math.max(1, Math.ceil(n / cols));
    const cw = r.width / cols, ch = r.height / rows;
    const rad = Math.max(cw, ch) * 0.78;
    const fromLeft = B.x < r.left + r.width / 2;
    const out = [];
    for (let j = 0; j < rows; j++) {
        const ltr = (j % 2 === 0) === fromLeft;
        for (let i = 0; i < cols; i++) {
            const c = ltr ? i : cols - 1 - i;
            out.push({ x: (c + 0.5) * cw, y: (j + 0.5) * ch, r: rad, face: ltr ? 1 : -1 });
        }
    }
    return out;
}
// where the body must be so its mouth tip is on viewport point (px, py)
const mouthOff = () => ({ x: 0.45 * B.s, y: 0.08 * B.s });
function bodyFor(px, py, face) { const m = mouthOff(); return { x: px - face * m.x, y: py - m.y }; }
function mouthPt() { const m = mouthOff(); return { x: B.x + B.face * m.x, y: B.y + m.y }; }

function startEat(el) {
    const bites = planBites(el);
    if (!bites.length) return false;
    const rec = maskRec(el);
    if (!belly.includes(rec)) { rec.type = 'el'; belly.push(rec); }
    const first = bites[0];
    leapTo(() => {
        const r = el.getBoundingClientRect();
        return bodyFor(r.left + first.x, r.top + first.y, first.face);
    }, () => setMode('eat', { el, rec, bites, i: 0, phase: 'chomp', from: { x: B.x, y: B.y } }), first.face);
    return true;
}
function stepEat(dt) {
    const d = B.data, el = d.el;
    const r = el.getBoundingClientRect();
    const gone = getComputedStyle(el).visibility === 'hidden' && !d.rec.full;   // shattered by the anvil meanwhile
    const off = r.bottom < ceiling - 40 || r.top > H + 40;
    if (gone || off || el.offsetParent === null) { B.open = 0.3; fall(-200); return; }
    const b = d.bites[d.i];
    B.face = b.face;
    const tgt = bodyFor(r.left + b.x, r.top + b.y, b.face);
    d.t = (d.t || 0) + dt;
    if (d.phase === 'move') {
        const u = Math.min(1, d.t / 0.13);
        B.x = d.from.x + (tgt.x - d.from.x) * ease(u);
        B.y = d.from.y + (tgt.y - d.from.y) * ease(u);
        B.open = 0.25 + 1.2 * ease(u);
        B.rot = -0.08 * b.face;
        if (u >= 1) { d.phase = 'chomp'; d.t = 0; }
    } else if (d.phase === 'chomp') {
        B.x = tgt.x; B.y = tgt.y;
        const u = Math.min(1, d.t / 0.09);
        B.open = 1.45 * (1 - u) + 0.05;
        if (u >= 1) {
            bite(d.rec, b.x, b.y, b.r, b.face);
            const m = mouthPt();
            crumbs(m.x, m.y, b.r * 0.6, el);
            B.sq = 0.86; B.sqV = 0;
            if (d.i % 3 === 0) pop(m.x, B.y - B.s * 0.7, ['CHOMP', 'NOM', 'MUNCH', 'CRONCH'][Math.floor(Math.random() * 4)], '#ffb22e');
            d.phase = 'chew'; d.t = 0;
        }
    } else {
        B.x = tgt.x; B.y = tgt.y;
        B.open = 0.05 + Math.abs(Math.sin(d.t * 30)) * 0.15;
        if (d.t > 0.08) {
            d.i++;
            if (d.i >= d.bites.length) return finishEat();
            d.phase = 'move'; d.t = 0; d.from = { x: B.x, y: B.y };
        }
    }
}
function finishEat() {
    const d = B.data, rec = d.rec;
    rec.full = true;
    rec.el.style.visibility = 'hidden';
    grow = Math.min(1.5, grow + 0.07);
    B.sT = S0 * grow;
    pop(B.x, B.y - B.s * 0.8, ['*BURP*', 'MORE', 'YUM'][Math.floor(Math.random() * 3)], '#e8409e');
    scan(true);
    B.vx = rand(-120, 120); fall(-520);
    setMode('air', { tumble: true });
    B.spin = rand(-6, 6);
}

// ------------------------------------------------------------------ moving
// a scripted hop (no collisions on the way): to a moving target
function leapTo(target, done, face) {
    const t0 = target();
    const dist = Math.hypot(t0.x - B.x, t0.y - B.y);
    const dur = clamp(0.32 + dist / 1500, 0.32, 0.9);
    if (face) B.face = face; else B.face = t0.x >= B.x ? 1 : -1;
    B.plat = null;
    setMode('leap', { from: { x: B.x, y: B.y }, target, done, dur, apex: 50 + dist * 0.2, flip: dist > 380 && Math.random() < 0.5 });
}
function stepLeap(dt) {
    const d = B.data;
    const u = Math.min(1, B.t / d.dur);
    const T = d.target();
    const e = ease(u);
    B.x = d.from.x + (T.x - d.from.x) * e;
    B.y = d.from.y + (T.y - d.from.y) * e - Math.sin(u * Math.PI) * d.apex;
    B.rot = d.flip ? B.face * u * Math.PI * 2 : B.face * Math.sin(u * Math.PI) * 0.35;
    B.open = 0.4 + 1.2 * Math.sin(u * Math.PI);
    if (u >= 1) { B.rot = 0; d.done(); }
}
function reachablePlats() {
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    return plats.filter((p) => standable(p, sy) && p !== B.plat && Math.abs((p.x1 + p.x2) / 2 - B.x) < W * 0.7 && vTop(p, sy) > ceiling + B.s + 10);
}
function hopSomewhere() {
    const c = reachablePlats();
    if (!c.length || Math.random() < 0.25) {
        // a bouncy hop in place / along the floor
        B.vx = rand(-260, 260) || 150; B.face = Math.sign(B.vx);
        fall(-rand(700, 950));
        setMode('air', { tumble: Math.random() < 0.4 });
        B.spin = B.data.tumble ? B.face * rand(5, 9) : 0;
        return;
    }
    const p = c[Math.floor(Math.random() * c.length)];
    const x = rand(p.x1 + B.s * 0.5, Math.max(p.x1 + B.s * 0.5, p.x2 - B.s * 0.5));
    leapTo(() => ({ x, y: vTop(p) - B.s / 2 }), () => standOn(p));
}
function catTarget() {
    const cd = window.__cat2d;
    if (!cd || !cd.cat || cd.swallowed || typeof cd.swallow !== 'function') return null;
    const c = cd.cat, b = c.bbox;
    if (!b || b.x2 < 0 || b.x1 > W || b.y2 < ceiling || b.y1 > H || c.state === 'held' || c.state === 'swallowed') return null;
    return { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2 };
}
function decide() {
    if (isStill()) return;
    if (B.calming) { B.decideAt = B.t + 0.3; return; }
    const ct = catTarget();
    if (ct && Math.hypot(ct.x - B.x, ct.y - B.y) < 520 && Math.random() < 0.22) {
        leapTo(() => catTarget() || { x: B.x, y: B.y }, () => {
            const c2 = catTarget();
            if (c2 && Math.hypot(c2.x - B.x, c2.y - B.y) < B.s * 1.1 && window.__cat2d.swallow()) {
                belly.push({ type: 'cat' });
                B.open = 1.5; B.sq = 1.25;
                pop(B.x, B.y - B.s * 0.8, 'GULP!', '#ff3b52', true);
                shake(5);
            }
            fall(-300); setMode('air', { tumble: false });
        });
        return;
    }
    const el = pickTarget();
    if (el && startEat(el)) return;
    if (Math.random() < 0.3) pop(B.x, B.y - B.s * 0.8, ['HUNGRY', 'FEED ME', 'grrr'][Math.floor(Math.random() * 3)], '#ff5a3c');
    hopSomewhere();
}
// gulp anvil scraps / escaped characters that are right in front of the mouth
function gulpNearby() {
    if (B.calming || now() - B.lastGulp < 350) return;
    const m = mouthPt(), r = B.s * 0.75;
    let got = 0;
    const pile = window.__anvilPile, esc = window.__escapees;
    if (pile && typeof pile.takeNear === 'function') {
        const it = pile.takeNear(m.x, m.y, r);
        if (it && it.length) { belly.push({ type: 'pile', items: it }); got += it.length; }
    }
    if (esc && typeof esc.takeNear === 'function') {
        const it = esc.takeNear(m.x, m.y, r);
        if (it && it.length) { belly.push({ type: 'esc', items: it }); got += it.length; }
    }
    if (got) {
        B.lastGulp = now(); B.sq = 1.2; B.open = 1.6;
        pop(m.x, m.y - B.s * 0.6, got > 2 ? 'SLURRP' : 'GULP', '#ffb22e');
    }
}

function stepAir(dt) {
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    const prevY = B.y, prevSy = B.data.lastSy ?? sy;
    B.data.lastSy = sy;
    B.vy += G * dt;
    B.x += B.vx * dt; B.y += B.vy * dt;
    if (B.data.tumble) { B.rot += B.spin * dt; B.spin *= Math.exp(-dt * 0.6); }
    else B.rot *= Math.exp(-dt * 8);
    B.open += ((0.5 + 0.5 * Math.sin(B.t * 20)) * 1.0 - B.open) * Math.min(1, dt * 10);
    const half = B.s / 2;
    if (B.x < half) { B.x = half; B.vx = Math.abs(B.vx) * 0.5; B.spin *= -0.7; }
    if (B.x > W - half) { B.x = W - half; B.vx = -Math.abs(B.vx) * 0.5; B.spin *= -0.7; }
    if (B.y - half < ceiling) { B.y = ceiling + half; if (B.vy < 0) B.vy = Math.abs(B.vy) * 0.2; }
    if (B.vy < 0) return;
    // swept landing: the earliest platform top the bottom edge crossed
    const feet0 = prevY + half, feet1 = B.y + half;
    let hit = null, bestF = 2;
    for (const p of plats) {
        if (!standable(p, sy)) continue;
        const t1 = vTop(p, sy), t0 = vTop(p, prevSy);
        const a = feet0 - t0, b = feet1 - t1;
        if (a > 0.5 || b < 0) continue;
        const f = b - a > 1e-6 ? clamp(-a / (b - a), 0, 1) : 1;
        if (B.x < p.x1 - 4 || B.x > p.x2 + 4) continue;
        if (f < bestF) { bestF = f; hit = p; }
    }
    const fl = floorAt(B.x);
    if (!hit && feet1 >= fl) hit = FLOOR;
    if (!hit) return;
    const t = vTop(hit, sy);
    B.y = t - half;
    if (B.vy > 700) {
        // it's a box: bounce
        B.vy = -B.vy * 0.36; B.vx *= 0.7;
        B.sq = 0.7; B.sqV = 0;
        if (B.data.tumble) B.spin = -B.spin * 0.5 + rand(-3, 3);
        return;
    }
    B.rot = 0; B.spin = 0;
    B.sq = 0.82; B.sqV = 0;
    standOn(hit);
}
function stepGround(dt) {
    const p = B.plat;
    if (!p) return fall();
    if (p !== FLOOR) {
        const fp = plats.find((q) => q.el === p.el);
        if (!fp || !standable(fp)) {
            // platform scrolled off / eaten / smashed
            const t = fp ? vTop(fp) : 0;
            if (fp && t > floorBase - 2) { standOn(FLOOR); return; }
            return fall();
        }
        B.plat = fp;
        B.x = clamp(B.x, fp.x1 + B.s * 0.3, fp.x2 - B.s * 0.3);
    }
    B.y = vTop(B.plat) - B.s / 2;
    B.x = clamp(B.x, B.s / 2, W - B.s / 2);
    B.rot *= Math.exp(-dt * 10);
    B.open = 0.15 + 0.55 * Math.abs(Math.sin(B.t * Math.PI * 2.5));     // ~5 Hz chomping
    if (B.t > B.decideAt) decide();
}

// ------------------------------------------------------------------ spitting
const spat = [];   // flying clones
const COPY = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor',
    'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'boxShadow', 'fontSize', 'fontFamily',
    'fontWeight', 'lineHeight', 'letterSpacing', 'textShadow', 'padding', 'display', 'flexDirection', 'gap', 'alignItems', 'justifyContent'];
function copyStyles(o, c) {
    if (!(o instanceof Element) || !(c instanceof Element)) return;
    const cs = getComputedStyle(o);
    for (const k of COPY) c.style[k] = cs[k];
    const oc = o.children, cc = c.children;
    for (let i = 0; i < oc.length && i < cc.length; i++) copyStyles(oc[i], cc[i]);
}
function cloneOf(el) {
    const r = el.getBoundingClientRect();
    const c = el.cloneNode(true);
    copyStyles(el, c);
    c.removeAttribute('id');
    c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    c.querySelectorAll('canvas, video, .quirk').forEach((n) => n.remove());
    c.classList.remove('quirk-on', 'pop', 'hide');
    c.style.visibility = 'visible';
    for (const p of ['maskImage', 'webkitMaskImage']) c.style[p] = 'none';
    c.style.margin = '0';
    c.style.position = 'fixed'; c.style.left = '0'; c.style.top = '0';
    c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
    c.style.boxSizing = 'border-box';
    c.className += ' chomper-spat';
    return { node: c, w: r.width, h: r.height };
}
function restoreEl(rec) {
    const st = rec.el.style;
    for (const p of ['maskImage', 'webkitMaskImage', 'maskSize', 'webkitMaskSize', 'maskPosition', 'webkitMaskPosition', 'maskRepeat', 'webkitMaskRepeat', 'maskClip', 'webkitMaskClip', 'maskMode']) st[p] = '';
    if (rec.full) st.visibility = '';
    bitten.delete(rec.el);
}
function spitOne(item, power) {
    const m = mouthPt();
    const vx = B.face * rand(320, 720) * power, vy = -rand(520, 980) * power;
    if (item.type === 'el') {
        const { node, w, h } = cloneOf(item.el);
        document.body.appendChild(node);
        spat.push({ rec: item, node, w, h, x: m.x, y: m.y, vx, vy, a: 0, va: rand(-9, 9), s: 0.2, t: 0, phase: 'fly', bounces: 0 });
    } else if (item.type === 'pile') {
        const pile = window.__anvilPile;
        if (pile && typeof pile.put === 'function') pile.put(item.items, m.x, m.y, vx, vy);
    } else if (item.type === 'esc') {
        const esc = window.__escapees;
        if (esc && typeof esc.put === 'function') esc.put(item.items, m.x, m.y, vx, vy);
    } else if (item.type === 'cat') {
        const cd = window.__cat2d;
        if (cd && typeof cd.spit === 'function') cd.spit(m.x, m.y, vx, vy);
    }
    for (let i = 0; i < 6; i++) parts.push({ x: m.x, y: m.y, vx: vx * rand(0.2, 0.6) + rand(-80, 80), vy: vy * rand(0.2, 0.5), col: i % 2 ? '#d7f0ff' : '#7a0a1c', s: rand(3, 5), life: 0.7, t: 0, grav: true });
}
function stepSpat(dt) {
    for (let i = spat.length - 1; i >= 0; i--) {
        const p = spat[i];
        p.t += dt;
        if (p.phase === 'fly') {
            p.vy += G * 0.8 * dt;
            p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.va * dt;
            p.s = Math.min(0.6, p.s + dt * 1.4);
            const half = (p.h * p.s) / 2;
            const fl = floorBase;
            if (p.y + half > fl) { p.y = fl - half; p.vy = -Math.abs(p.vy) * 0.42; p.vx *= 0.7; p.va *= 0.6; p.bounces++; }
            if (p.x < 0 || p.x > W) p.vx = -p.vx;
            if (p.t > 1.15 || p.bounces >= 3) { p.phase = 'home'; p.t = 0; p.from = { x: p.x, y: p.y, a: p.a, s: p.s }; }
        } else {
            const r = p.rec.el.getBoundingClientRect();
            const u = Math.min(1, p.t / 0.6), e = backOut(u);
            const tx = r.left + r.width / 2, ty = r.top + r.height / 2;
            p.x = p.from.x + (tx - p.from.x) * e;
            p.y = p.from.y + (ty - p.from.y) * e - Math.sin(u * Math.PI) * 60;
            p.a = p.from.a * (1 - e);
            p.s = p.from.s + (1 - p.from.s) * e;
            if (u >= 1) {
                p.node.remove(); spat.splice(i, 1);
                restoreEl(p.rec);
                sparkle(tx, ty);
                scan(true);
                continue;
            }
        }
        p.node.style.transform = `translate(${(p.x - p.w / 2).toFixed(1)}px, ${(p.y - p.h / 2).toFixed(1)}px) rotate(${p.a.toFixed(3)}rad) scale(${p.s.toFixed(3)})`;
    }
}
function sparkle(x, y) {
    for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        parts.push({ x, y, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, col: ['#ffffff', '#ffb22e', '#4f95ff'][i % 3], s: 4, life: 0.5, t: 0 });
    }
}

// queue of things to spit, released a few frames apart
let spitQ = [], spitAt = 0, calmAfterSpit = false;
function onAnvilHit(speed) {
    if (B.mode === 'home' || B.mode === 'wake' || B.mode === 'homing') return;
    if (now() - B.lastHit < 700) return;
    B.lastHit = now();
    B.hits++;
    B.sq = 0.35; B.sqV = 0;
    B.spinEyes = 2.2;
    shake(Math.min(12, 5 + speed / 300));
    pop(B.x, B.y - B.s * 0.8, ['HURK!', 'BLEURGH', 'GLARK!'][Math.floor(Math.random() * 3)], '#ff3b52', true);
    if (B.mode === 'eat' || B.mode === 'leap') { fall(-250); setMode('air', { tumble: true }); B.spin = rand(-8, 8); }
    if (!belly.length) { calm(false); return; }            // nothing left to spit: it gives up
    const all = speed > 2200 || B.hits >= 3;
    const n = all ? belly.length : Math.min(3, belly.length);
    for (let i = 0; i < n; i++) spitQ.push(belly.pop());
    spitAt = now() + 250;
    if (B.hits >= 3) { calmAfterSpit = true; B.calming = true; }
}
function stepSpitQ() {
    if (!spitQ.length) {
        if (calmAfterSpit && !spat.length && B.mode !== 'held') { calmAfterSpit = false; calm(false); }
        return;
    }
    if (now() < spitAt) return;
    const it = spitQ.shift();
    B.open = 1.5; B.sq = 1.25;
    spitOne(it, 1);
    if (Math.random() < 0.5) pop(B.x + B.face * B.s * 0.5, B.y - B.s * 0.4, ['PTOO', 'BLECH', 'HWAK'][Math.floor(Math.random() * 3)], '#d7f0ff');
    spitAt = now() + 170;
}
window.addEventListener('anvil:impact', (e) => {
    const d = e.detail || {};
    if (!(d.w > 0)) return;
    const h = B.s / 2 + 10;
    if (d.x < B.x + h && d.x + d.w > B.x - h && d.y < B.y + h && d.y + d.h > B.y - h) onAnvilHit(d.speed || 1000);
});
function anvilCheck() {
    const a = window.__anvil;
    if (!a || a.held || a.home || !(a.w > 0)) return;
    const sp = Math.hypot(a.vx || 0, a.vy || 0);
    if ((a.vy || 0) < 250 && sp < 600) return;
    const h = B.s / 2;
    if (a.x < B.x + h && a.x + a.w > B.x - h && a.y < B.y + h && a.y + a.h > B.y - h * 0.6) onAnvilHit(sp);
}

// ------------------------------------------------------------------ wake / calm
function wake() {
    if (B.mode !== 'home' || isStill()) return;
    mount();
    measure(); sizeFx(); scan(true);
    const a = avatarInner();
    B.x = a.cx; B.y = a.cy; B.s = a.s; B.sT = S0 * grow; B.rot = 0; B.face = 1; B.open = 0; B.hits = 0; B.sq = 1;
    placeSlot();
    slot.classList.add('on');
    sprite.classList.add('on');
    avatar.classList.add('chomper-gone');
    setMode('wake', { said: false, shook: false });
    loopOn();
}
function stepWake(dt) {
    const t = B.t, a = avatarInner();
    B.x = a.cx; B.y = a.cy;
    const jit = t < 0.55 ? t / 0.55 * 2.5 : 3.5;
    B.x += (Math.random() - 0.5) * jit; B.y += (Math.random() - 0.5) * jit;
    if (t < 0.55) B.open = 0;
    else if (t < 1.35) {
        const u = (t - 0.55) / 0.8;
        B.open = 1.55 * ease(u) + (Math.random() - 0.5) * 0.12;      // tearing open
        if (!B.data.said && u > 0.2) { B.data.said = true; pop(B.x, B.y - B.s * 0.9, 'RAAAAH!', '#ff3b52', true); }
        if (!B.data.shook && u > 0.3) { B.data.shook = true; shake(10); }
    } else {
        // pop out of the frame toward the middle of the page
        const dir = B.x < W / 2 ? 1 : -1;
        B.face = dir; B.vx = dir * rand(380, 520);
        fall(-980);
        setMode('air', { tumble: true });
        B.spin = dir * 7;
    }
}
// calm down: spit everything still inside, then hop home into the frame
function calm(instant) {
    if (B.mode === 'home') return;
    if (B.mode === 'homing' && !instant) return;
    B.calming = true;
    if (instant || isStill()) {
        restoreAll();
        goneHome();
        return;
    }
    if (belly.length) {
        while (belly.length) spitQ.push(belly.pop());
        spitAt = now() + 150;
        calmAfterSpit = true;
        if (B.mode === 'eat' || B.mode === 'leap' || B.mode === 'held') { fall(-200); setMode('air', { tumble: false }); }
        return;
    }
    pop(B.x, B.y - B.s * 0.8, ['...sorry', 'ok ok', 'full'][Math.floor(Math.random() * 3)], '#d7f0ff');
    setMode('homing', { from: { x: B.x, y: B.y, s: B.s } });
}
function stepHoming(dt) {
    const d = B.data, a = avatarInner();
    const u = Math.min(1, B.t / 0.75), e = ease(u);
    B.x = d.from.x + (a.cx - d.from.x) * e;
    B.y = d.from.y + (a.cy - d.from.y) * e - Math.sin(u * Math.PI) * 140;
    B.s = d.from.s + (a.s - d.from.s) * e;
    B.sT = B.s;
    B.rot = Math.sin(u * Math.PI) * 0.6 * B.face;
    B.open = 0.6 * (1 - e);
    if (u >= 1) goneHome();
}
function goneHome() {
    setMode('home');
    B.calming = false; B.hits = 0;
    B.open = 0; B.rot = 0; B.vx = B.vy = 0; B.plat = null;
    grow = 1; B.sT = S0;
    spitQ.length = 0; calmAfterSpit = false;
    sprite.classList.remove('on');
    slot.classList.remove('on');
    avatar.classList.remove('chomper-gone');
    avatar.dispatchEvent(new Event('pointerleave'));      // landing.js: un-pixelate
    mainEl.style.translate = '';
}
function restoreAll() {
    for (const p of spat) { p.node.remove(); restoreEl(p.rec); }
    spat.length = 0;
    const items = belly.splice(0).concat(spitQ.splice(0));
    for (const it of items) {
        if (it.type === 'el') restoreEl(it);
        else if (it.type === 'cat') { const cd = window.__cat2d; if (cd && cd.spit) cd.spit(B.x, B.y, 0, -300); }
        else if (it.type === 'esc') { const esc = window.__escapees; if (esc && esc.put) esc.put(it.items, B.x, B.y, 0, -200); }
        else if (it.type === 'pile') { const pile = window.__anvilPile; if (pile && pile.put) pile.put(it.items, B.x, B.y, 0, -200); }
    }
    for (const rec of [...bitten.values()]) restoreEl(rec);
    calmAfterSpit = false;
    scan(true);
}
window.addEventListener('site:reset', () => {
    if (B.mode === 'home') { restoreAll(); return; }
    // pile/escapees are being reset by their own modules: just forget ours
    for (const it of belly) if (it.type === 'pile' || it.type === 'esc') it.items = [];
    restoreAll();
    if (isStill()) goneHome();
    else setMode('homing', { from: { x: B.x, y: B.y, s: B.s } });
});
window.addEventListener('motionchange', () => { if (isStill() && B.mode !== 'home') calm(true); });

// ------------------------------------------------------------------ input
let clicks = [];
function tripleTap() {
    const t = now();
    clicks = clicks.filter((c) => t - c < 700);
    clicks.push(t);
    if (clicks.length >= 3) { clicks = []; return true; }
    return false;
}
avatar.addEventListener('click', () => {
    if (isStill() || B.mode !== 'home') return;
    if (tripleTap()) wake();
});
const pointer = { x: 0, y: 0 };
const drag = { on: false, id: 0, moved: false, sx: 0, sy: 0, hist: [], suppress: 0 };
function onBody(x, y) {
    if (B.mode === 'home' || B.mode === 'wake') return false;
    const h = B.s / 2 + 6;
    return x > B.x - h && x < B.x + h && y > B.y - h && y < B.y + h;
}
document.addEventListener('pointermove', (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY;
    if (drag.on && e.pointerId === drag.id) {
        if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 5) {
            drag.moved = true;
            setMode('held', {});
            B.plat = null;
            pop(B.x, B.y - B.s * 0.8, ['GRAAH', 'LEMME GO', 'NOM?!'][Math.floor(Math.random() * 3)], '#ff5a3c');
        }
        if (drag.moved) { drag.hist.push([e.clientX, e.clientY, now()]); if (drag.hist.length > 8) drag.hist.shift(); }
        return;
    }
    if (e.pointerType === 'mouse') document.documentElement.classList.toggle('chomper-hover', onBody(e.clientX, e.clientY) && !e.target.closest?.(NO_GO));
}, { passive: true });
document.addEventListener('pointerdown', (e) => {
    if (drag.on || e.button > 0 || !onBody(e.clientX, e.clientY)) return;
    if (e.target && e.target.closest && e.target.closest(NO_GO)) return;
    e.preventDefault(); e.stopPropagation();
    drag.on = true; drag.id = e.pointerId; drag.moved = false;
    drag.sx = e.clientX; drag.sy = e.clientY; drag.hist = [[e.clientX, e.clientY, now()]];
    pointer.x = e.clientX; pointer.y = e.clientY;
    try { document.documentElement.setPointerCapture(e.pointerId); } catch (_) { /* fine */ }
    document.documentElement.classList.add('chomper-drag');
}, { capture: true });
document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (t && e.touches.length === 1 && onBody(t.clientX, t.clientY)) e.preventDefault();
}, { capture: true, passive: false });
document.addEventListener('touchmove', (e) => { if (drag.on) e.preventDefault(); }, { capture: true, passive: false });
document.addEventListener('selectstart', (e) => { if (drag.on) e.preventDefault(); }, true);
function endDrag(e, cancel) {
    if (!drag.on || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    drag.on = false;
    drag.suppress = now();
    document.documentElement.classList.remove('chomper-drag');
    try { document.documentElement.releasePointerCapture(drag.id); } catch (_) { /* fine */ }
    if (!drag.moved) {
        if (cancel) return;
        if (tripleTap()) { calm(false); return; }
        if (B.mode === 'ground') { B.open = 1.5; pop(B.x, B.y - B.s * 0.8, 'NOM?', '#ffb22e'); }
        return;
    }
    const h = drag.hist, b = h[h.length - 1];
    let a = h[0];
    for (let i = h.length - 2; i >= 0; i--) { a = h[i]; if (b[2] - h[i][2] > 90) break; }
    const dt = Math.max(16, b[2] - a[2]) / 1000;
    let vx = (b[0] - a[0]) / dt, vy = (b[1] - a[1]) / dt;
    if (cancel || now() - b[2] > 120) { vx = 0; vy = 0; }
    const sp = Math.hypot(vx, vy), max = 2800;
    if (sp > max) { vx *= max / sp; vy *= max / sp; }
    B.vx = vx * 0.85; B.vy = vy * 0.85;
    B.plat = null;
    setMode('air', { tumble: sp > 500 });
    B.spin = sp > 500 ? clamp(vx / 120, -14, 14) || 7 : 0;
}
document.addEventListener('pointerup', (e) => endDrag(e, false), true);
document.addEventListener('pointercancel', (e) => endDrag(e, true), true);
document.documentElement.addEventListener('lostpointercapture', (e) => { if (drag.on && e.pointerId === drag.id) endDrag(e, false); });
window.addEventListener('blur', () => { if (drag.on) endDrag(null, true); });
document.addEventListener('click', (e) => {
    if (now() - drag.suppress < 450) { e.preventDefault(); e.stopPropagation(); drag.suppress = 0; }
}, true);
function stepHeld(dt) {
    const tx = pointer.x, ty = pointer.y + B.s * 0.15;
    B.x += (tx - B.x) * Math.min(1, dt * 22);
    B.y += (ty - B.y) * Math.min(1, dt * 22);
    B.rot = Math.sin(B.t * 22) * 0.22;
    B.open = 0.3 + 1.4 * Math.abs(Math.sin(B.t * 16));
    if (tx !== B.x) B.face = tx > B.x ? 1 : -1;
}

// ------------------------------------------------------------------ particles
const parts = [];
function stepParts(dt) {
    if (!parts.length) { if (fx.style.display !== 'none') { fxc.clearRect(0, 0, fx.width, fx.height); fx.style.display = 'none'; } return; }
    fx.style.display = 'block';
    fxc.setTransform(DPR, 0, 0, DPR, 0, 0);
    fxc.clearRect(0, 0, W, H);
    const m = mouthPt();
    for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.t += dt;
        if (p.t > p.life) { parts.splice(i, 1); continue; }
        if (p.home && B.mode !== 'home') {
            // crumbs get sucked into the mouth
            const dx = m.x - p.x, dy = m.y - p.y, d = Math.hypot(dx, dy) || 1;
            const pull = 2600 * Math.min(1, p.t / 0.18);
            p.vx += (dx / d) * pull * dt; p.vy += (dy / d) * pull * dt;
            p.vx *= Math.exp(-dt * 3); p.vy *= Math.exp(-dt * 3);
            if (d < 8 && p.t > 0.1) { parts.splice(i, 1); continue; }
        } else if (p.grav) p.vy += G * 0.6 * dt;
        p.x += p.vx * dt; p.y += p.vy * dt;
        const k = 1 - p.t / p.life;
        fxc.globalAlpha = Math.min(1, k * 1.6);
        fxc.fillStyle = '#000';
        fxc.fillRect(Math.round(p.x - p.s / 2) + 1, Math.round(p.y - p.s / 2) + 1, p.s, p.s);
        fxc.fillStyle = p.col;
        fxc.fillRect(Math.round(p.x - p.s / 2), Math.round(p.y - p.s / 2), p.s, p.s);
    }
    fxc.globalAlpha = 1;
}
let dripAt = 0;
function drool() {
    if (B.mode === 'home' || B.open < 0.6 || now() < dripAt) return;
    dripAt = now() + rand(250, 700);
    const m = mouthPt();
    parts.push({ x: m.x - B.face * B.s * 0.15, y: m.y + B.s * 0.12, vx: rand(-20, 20), vy: rand(20, 60), col: '#d7f0ff', s: 3, life: 0.9, t: 0, grav: true });
}

// ------------------------------------------------------------------ render
function render() {
    const eyes = B.spinEyes > 0 ? 'spin' : (B.mode === 'home' ? 'normal' : 'evil');
    drawSprite(Math.max(0, B.open), eyes, now() / 1000, B.mode !== 'wake' || B.t > 0.8);
    const css = B.s * C / N;
    const sx = (B.sq < 1 ? 1 + (1 - B.sq) * 0.8 : 1 - (B.sq - 1) * 0.5), sy = B.sq;
    const lift = (1 - sy) * B.s / 2;            // squash about the bottom edge
    sprite.style.width = sprite.style.height = css.toFixed(1) + 'px';
    sprite.style.transform = `translate3d(${(B.x - css / 2).toFixed(1)}px, ${(B.y - css / 2 + lift).toFixed(1)}px, 0) rotate(${B.rot.toFixed(3)}rad) scale(${(B.face * sx).toFixed(3)}, ${sy.toFixed(3)})`;
    const hunting = B.mode !== 'home' && B.mode !== 'homing';
    sprite.classList.toggle('hungry', hunting);
}

// ------------------------------------------------------------------ loop
let raf = 0, last = 0;
function loopOn() { if (!raf) { last = 0; raf = requestAnimationFrame(frame); } }
function frame(t) {
    raf = 0;
    let dt = (t - (last || t)) / 1000;
    last = t;
    dt = clamp(dt, 0.001, 0.05);
    B.t += dt;
    if (B.mode !== 'home') {
        scan(false);
        if (B.spinEyes > 0) B.spinEyes -= dt;
        // squash spring
        B.sqV += ((1 - B.sq) * 220 - B.sqV * 14) * dt; B.sq += B.sqV * dt;
        // size eases toward its target (it gets fatter with every meal)
        B.s += (B.sT - B.s) * Math.min(1, dt * 4);
        switch (B.mode) {
            case 'wake': stepWake(dt); break;
            case 'air': stepAir(dt); break;
            case 'ground': stepGround(dt); break;
            case 'leap': stepLeap(dt); break;
            case 'eat': stepEat(dt); break;
            case 'held': stepHeld(dt); break;
            case 'homing': stepHoming(dt); break;
        }
        if (B.mode !== 'home') {
            if (B.mode !== 'wake' && B.mode !== 'homing' && B.mode !== 'held') { anvilCheck(); gulpNearby(); }
            stepSpitQ();
            drool();
            // never lost: off-screen for too long → drop back in from the top
            const out = B.x < -B.s || B.x > W + B.s || B.y > H + B.s || B.y < -H * 0.5 || !isFinite(B.x + B.y);
            B.lost = out && B.mode !== 'held' ? (B.lost || 0) + dt : 0;
            if (B.lost > 1.2) { B.lost = 0; B.x = rand(0.2, 0.8) * W; B.y = ceiling + B.s; B.vx = 0; fall(0); }
            if (B.mode !== 'home') render();
        }
    }
    stepSpat(dt);
    stepParts(dt);
    stepShake(dt);
    if (B.mode !== 'home' || parts.length || spat.length || shakeT > 0) raf = requestAnimationFrame(frame);
}
window.addEventListener('resize', () => { measure(); if (mounted) { sizeFx(); placeSlot(); } scan(true); });
window.addEventListener('scroll', () => { if (mounted && B.mode !== 'home') placeSlot(); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && B.mode !== 'home') loopOn(); });

// ------------------------------------------------------------------ debug
window.__chomper = {
    wake, calm: () => calm(false),
    eat: (el) => { if (B.mode !== 'home') return startEat(typeof el === 'string' ? document.querySelector(el) : el); },
    hit: (speed = 1200) => onAnvilHit(speed),
    get state() { return { mode: B.mode, x: Math.round(B.x), y: Math.round(B.y), s: Math.round(B.s), belly: belly.length, hits: B.hits, open: +B.open.toFixed(2) }; },
    get body() { return B; },
    // test hook: the sprite at a given jaw angle, as a data URL
    draw(open, eyes = 'evil', t = 0) { drawSprite(open, eyes, t, true); return sprite.toDataURL(); },
};
