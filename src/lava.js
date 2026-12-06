// A 3D lava bucket parked next to the anvil (topbar; next to the projects
// title on phones). Grab it and drag; it sways with the motion. Hold it still
// for a moment and it tips over and POURS lava on whatever is under it; fling
// it hard and lava sloshes out. Let go and it flies home and refills.
//
// The lava is a pixel metaball fluid in one fixed, low-res, click-through
// canvas: particles fall, run along the top edges of page elements, drip off,
// and pool at the bottom of the screen in a glowing heightfield with crust,
// bubbles and embers. Lava that touches a card, tile, polaroid, paragraph or
// button MELTS it: it heats up, sags and drips like a candle (vertical strips
// of a clone of the element), and its color drains into the stream.
//
// Anvil shards and escaped characters that touch lava burn up. The anvil glows
// red-hot if it sits in the pool. "Reset" (bottom-left, 'site:reset') cools
// everything to crust that crumbles away and reforms what melted.
//
// API:  window.__lava = { surfaceY(x), poolY, count, heatAt(x, y) }
// Event: window 'lava:touch' { x, y, r } whenever lava hits something.
// Debug: window.__lavaDebug = { pour(x, y, amount), melt(sel), state(), reset() }
import * as THREE from '../assets/vendor/three/three.module.min.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const still = () => reduceMotion || !!window.__motionStill;
const phone = () => window.innerWidth <= 640;
const html = document.documentElement;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------------ home spots
// One right before each anvil home (topbar; projects title on phones).
const homeSpots = [];
document.querySelectorAll('.anvil-home').forEach((a) => {
    const i = document.createElement('i');
    i.className = 'lava-home' + (a.classList.contains('anvil-home-m') ? ' lava-home-m' : '');
    i.setAttribute('aria-hidden', 'true');
    if (a.classList.contains('anvil-home-m')) a.after(i); else a.before(i);
    homeSpots.push(i);
});
if (!homeSpots.length) throw new Error('[lava] no anvil home to sit next to');
function homeEl() {
    for (const el of homeSpots) if (el.offsetParent !== null && el.getBoundingClientRect().width > 0) return el;
    return homeSpots[0];
}

// ------------------------------------------------------------------ bucket (three.js)
const C = 150;                              // CSS px of the bucket's render canvas
const FRAME = 2.7;                          // world units across the canvas
const UNIT = C / FRAME;                     // px per unit at scale 1
const BW = 0.98;                            // bucket visual width in units (with ears)
const FLY = () => (phone() ? 46 : 58);      // bucket width while held

const bcanvas = document.createElement('canvas');
bcanvas.className = 'lava-bucket';
bcanvas.setAttribute('aria-hidden', 'true');
document.body.appendChild(bcanvas);
const renderer = new THREE.WebGLRenderer({ canvas: bcanvas, alpha: true, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(C, C, false);
bcanvas.style.width = bcanvas.style.height = C + 'px';
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;

const scene = new THREE.Scene();
const cam = new THREE.OrthographicCamera(-FRAME / 2, FRAME / 2, FRAME / 2, -FRAME / 2, 0.1, 50);
cam.position.set(0, 1.5, 4);
cam.lookAt(0, 0, 0);
const VIEW = cam.position.clone().normalize();      // rotate about this = rotate on screen

(function lights() {
    const pm = new THREE.PMREMGenerator(renderer);
    const room = new THREE.Scene();
    room.add(new THREE.Mesh(new THREE.SphereGeometry(10, 16, 8), new THREE.MeshBasicMaterial({ color: 0x1a1426, side: THREE.BackSide })));
    const panel = (c, x, y, z, w, h, k) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
        m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
    };
    panel(0xffffff, 0, 6, 2, 8, 3, 2.6);
    panel(0xff7a1a, -6, 0, 2, 3, 6, 2.2);      // warm lava bounce
    panel(0x4f95ff, 6, 1, -1, 3, 5, 1.2);
    scene.environment = pm.fromScene(room, 0.03).texture;
    pm.dispose();
    const key = new THREE.DirectionalLight(0xfff0e0, 2.2); key.position.set(2, 4, 3); scene.add(key);
    scene.add(new THREE.HemisphereLight(0xc0c8ff, 0x2a1a20, 0.8));
})();

const tiltG = new THREE.Group();          // rotates about the view axis (screen tilt)
scene.add(tiltG);
const pail = new THREE.Group();
tiltG.add(pail);
const metal = new THREE.MeshStandardMaterial({ color: 0x9aa3b4, metalness: 0.75, roughness: 0.32, envMapIntensity: 1.6, side: THREE.DoubleSide, flatShading: true });
const darkM = new THREE.MeshStandardMaterial({ color: 0x2a2230, metalness: 0.5, roughness: 0.6 });
const H0 = -0.4, H1 = 0.4, R0 = 0.33, R1 = 0.44;   // pail bottom/top y and radii
{
    const prof = [new THREE.Vector2(0.001, H0), new THREE.Vector2(R0, H0), new THREE.Vector2(R1, H1)];
    pail.add(new THREE.Mesh(new THREE.LatheGeometry(prof, 14), metal));
    const ring = (r, y, t) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, t, 6, 18), metal); m.rotation.x = Math.PI / 2; m.position.y = y; pail.add(m); };
    ring(R1 + 0.005, H1, 0.035);
    ring(R0 + (R1 - R0) * 0.28 + 0.012, H0 + 0.8 * 0.28, 0.018);
    ring(R0 + (R1 - R0) * 0.66 + 0.012, H0 + 0.8 * 0.66, 0.018);
    // ears + handle
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 0.08), darkM); e.position.set(s * (R1 + 0.02), H1 - 0.1, 0); pail.add(e); }
    const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-R1 - 0.03, H1 - 0.1, 0), new THREE.Vector3(-0.36, H1 + 0.22, 0.02),
        new THREE.Vector3(0, H1 + 0.36, 0.04), new THREE.Vector3(0.36, H1 + 0.22, 0.02), new THREE.Vector3(R1 + 0.03, H1 - 0.1, 0),
    ]);
    pail.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.018, 5, false), darkM));
}
// the lava inside: a disc with a procedural texture + bubbles + an orange light
const lavaTexCv = document.createElement('canvas');
lavaTexCv.width = lavaTexCv.height = 64;
{
    const g = lavaTexCv.getContext('2d');
    g.fillStyle = '#ff7a12'; g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 70; i++) {
        const x = Math.random() * 64, y = Math.random() * 64, r = rand(3, 9);
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        const hot = Math.random() < 0.5;
        gr.addColorStop(0, hot ? 'rgba(255,230,140,.9)' : 'rgba(120,20,6,.75)');
        gr.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
}
const lavaTex = new THREE.CanvasTexture(lavaTexCv);
lavaTex.wrapS = lavaTex.wrapT = THREE.RepeatWrapping;
lavaTex.colorSpace = THREE.SRGBColorSpace;
const lavaDisc = new THREE.Mesh(new THREE.CircleGeometry(1, 20), new THREE.MeshBasicMaterial({ map: lavaTex, toneMapped: false }));
lavaDisc.rotation.x = -Math.PI / 2;
pail.add(lavaDisc);
const bubbles = [0, 1, 2].map(() => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd36a, toneMapped: false }));
    pail.add(m); return { m, ph: Math.random() * 6, x: rand(-0.2, 0.2), z: rand(-0.15, 0.15) };
});
const glow = new THREE.PointLight(0xff6a10, 2.5, 2.2);
pail.add(glow);

// ------------------------------------------------------------------ bucket state
const B = {
    mode: 'home',       // home | held | fly
    x: 0, y: 0,         // centre (viewport px)
    vx: 0, vy: 0,
    size: 24,
    tilt: 0, tiltV: 0, // screen tilt, clockwise radians
    level: 1,           // 0..1
    pourDir: 1,
    stillT: 0,
    held: null,         // { id, px, py, pvx, pvy, t }
    fly: null,          // { x0, y0, s0, t }
    wiggle: 0,
    splashT: 0,
    hover: false,
};
function homeBox() {
    const r = homeEl().getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, size: Math.max(18, Math.min(r.width, r.height * 1.05)) };
}
function snapHome() { const h = homeBox(); B.x = h.x; B.y = h.y; B.size = h.size; B.vx = B.vy = 0; B.tilt = 0; B.tiltV = 0; }

let lastLevelDrawn = -1, bucketT = 0;
function drawBucket(now) {
    // level → disc height and radius (the pail tapers)
    const lv = clamp(B.level, 0, 1);
    const y = H0 + 0.06 + lv * 0.68;
    const rr = R0 + (R1 - R0) * ((y - H0) / (H1 - H0)) - 0.015;
    lavaDisc.position.y = y;
    lavaDisc.scale.setScalar(rr);
    lavaDisc.visible = lv > 0.02;
    glow.position.set(0, y + 0.25, 0.1);
    glow.intensity = lv > 0.02 ? 2.6 : 0;
    lavaTex.offset.set((now / 9000) % 1, (now / 13000) % 1);
    for (const b of bubbles) {
        const k = ((now / 900 + b.ph) % 1);
        b.m.visible = lv > 0.08;
        b.m.position.set(b.x * rr / 0.44, y + 0.01, b.z * rr / 0.44);
        b.m.scale.setScalar(Math.sin(k * Math.PI) * (0.6 + 0.6 * lv));
    }
    tiltG.quaternion.setFromAxisAngle(VIEW, -B.tilt + Math.sin(B.wiggle * 18) * B.wiggle * 0.35);
    renderer.render(scene, cam);
    lastLevelDrawn = lv;
    const s = B.size / (BW * UNIT);
    bcanvas.style.transform = `translate(${(B.x - C / 2).toFixed(1)}px, ${(B.y - C / 2).toFixed(1)}px) scale(${s.toFixed(4)})`;
}

// ------------------------------------------------------------------ lava canvas
const S = 3;                                 // css px per lava pixel
const lc = document.createElement('canvas');
lc.className = 'lava-canvas';
lc.setAttribute('aria-hidden', 'true');
document.body.appendChild(lc);
const lctx = lc.getContext('2d');
const field = document.createElement('canvas');
const fctx = field.getContext('2d', { willReadFrequently: true });
let W = 0, H = 0, LW = 0, LH = 0, FW = 0, FH = 0;
// perf: the gooey metaball field runs at half the lava canvas resolution (it's
// the per-pixel CPU part); the result is scaled up nearest-neighbour, so drops
// are just chunkier pixels. The pool keeps the full lava resolution.
const MS = 2;
function resize() {
    W = window.innerWidth; H = window.innerHeight;
    LW = Math.ceil(W / S); LH = Math.ceil(H / S);
    FW = Math.ceil(LW / MS); FH = Math.ceil(LH / MS);
    lc.width = LW; lc.height = LH;
    field.width = FW; field.height = FH;
    lctx.imageSmoothingEnabled = false;
    resizePool();
}

// blob sprite for the metaball field (white, soft falloff)
const BLOB = 32;
const blob = document.createElement('canvas');
blob.width = blob.height = BLOB;
{
    const g = blob.getContext('2d'), id = g.createImageData(BLOB, BLOB);
    for (let y = 0; y < BLOB; y++) for (let x = 0; x < BLOB; x++) {
        const d = Math.hypot(x + 0.5 - BLOB / 2, y + 0.5 - BLOB / 2) / (BLOB / 2);
        const a = d >= 1 ? 0 : Math.pow(1 - d * d, 2);
        const i = (y * BLOB + x) * 4;
        id.data[i] = id.data[i + 1] = id.data[i + 2] = 255; id.data[i + 3] = Math.round(a * 255);
    }
    g.putImageData(id, 0, 0);
}
const tintBlobs = new Map();
function tintBlob(color) {
    let c = tintBlobs.get(color);
    if (c) return c;
    c = document.createElement('canvas'); c.width = c.height = BLOB;
    const g = c.getContext('2d');
    const gr = g.createRadialGradient(BLOB / 2, BLOB / 2, 0, BLOB / 2, BLOB / 2, BLOB / 2);
    gr.addColorStop(0, color); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, BLOB, BLOB);
    tintBlobs.set(color, c);
    return c;
}

// value (0..255 summed alpha) → lava colour
const STOPS_HOT = [
    [0, 255, 110, 20, 0], [38, 255, 110, 20, 0], [92, 255, 96, 16, 70],
    [100, 70, 14, 8, 255], [116, 150, 26, 10, 255], [138, 228, 62, 12, 255],
    [172, 255, 128, 20, 255], [208, 255, 188, 58, 255], [240, 255, 238, 168, 255], [255, 255, 250, 215, 255],
];
const STOPS_COLD = [
    [0, 0, 0, 0, 0], [92, 0, 0, 0, 0], [100, 26, 20, 22, 255], [140, 48, 38, 38, 255], [200, 70, 54, 50, 255], [255, 96, 70, 60, 255],
];
function buildLut(stops) {
    const lut = new Uint8ClampedArray(256 * 4);
    for (let v = 0; v < 256; v++) {
        let k = 0;
        while (k < stops.length - 2 && stops[k + 1][0] < v) k++;
        const a = stops[k], b = stops[k + 1], t = clamp((v - a[0]) / Math.max(1, b[0] - a[0]), 0, 1);
        for (let c = 0; c < 4; c++) lut[v * 4 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t;
    }
    return lut;
}
const LUT_HOT = buildLut(STOPS_HOT), LUT_COLD = buildLut(STOPS_COLD);
const NOISE = new Int8Array(4096);
for (let i = 0; i < NOISE.length; i++) NOISE[i] = Math.round(rand(-1, 1) * 14);

// ------------------------------------------------------------------ platforms / floor
const PLAT_SEL = '.project, .cabinet, .stat, .leaf, .about-card, .polaroid, .section-title, .btn, .chip-btn, .tree-when, .scope';
const MELT_SEL = 'main .project, main .stat, main .polaroid, main .leaf, main .about-card, main .section-title, main p, main .btn';
const NEVER = '.topbar, .mobile-dock, .corner-controls, .site-reset, .motion-toggle, .anvil-shards, .lava-melt, .chomper-spat, .chomper-fx';
let plats = [], meltables = [], lastScan = -1e9;
function hidden(el) {
    if (el.offsetParent === null) return true;
    for (let n = el; n && n !== document.body; n = n.parentElement) if (n.style && n.style.visibility === 'hidden') return true;
    return getComputedStyle(el).visibility === 'hidden';
}
function scan(force) {
    const now = performance.now();
    if (!force && now - lastScan < 300) return;
    lastScan = now;
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    plats = [];
    document.querySelectorAll(PLAT_SEL).forEach((el) => {
        if (el.closest(NEVER) || melts.has(el)) return;
        const rv = el.closest('.reveal');
        if (rv && !rv.classList.contains('in')) return;
        if (hidden(el)) return;
        const r = (window.__inkRect ? window.__inkRect(el) : el.getBoundingClientRect());
        if (r.width < 30 || r.height < 8 || r.bottom < -200 || r.top > H + 200) return;
        plats.push({ el, x1: r.left + 1, x2: r.right - 1, top: r.top + sy });
    });
    meltables = [];
    document.querySelectorAll(MELT_SEL).forEach((el) => {
        if (el.closest(NEVER) || melts.has(el)) return;
        if (el.id === 'avatar' || el.querySelector('#avatar') && window.__chomper && window.__chomper.active) return;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8 || r.bottom < -100 || r.top > H + 100) return;
        if (hidden(el)) return;
        meltables.push({ el, l: r.left, r: r.right, t: r.top + sy, b: r.bottom + sy, area: r.width * r.height });
    });
    // outermost first: a card wins over the paragraph inside it
    meltables.sort((a, b) => b.area - a.area);
}
let _floorY = 0, _floorAt = -1;
function floorY() {
    // perf: memoised per frame (it was being recomputed per particle/shard)
    const t = performance.now();
    if (t - _floorAt < 12) return _floorY;
    _floorAt = t;
    return (_floorY = floorYNow());
}
function floorYNow() {
    const dock = (window.__dock ? window.__dock() : document.querySelector('.mobile-dock.show'));
    if (!dock || getComputedStyle(dock).display === 'none') return H;
    const r = dock.getBoundingClientRect();
    return r.height > 0 && r.top > H * 0.5 ? Math.min(H, r.top) : H;
}

// ------------------------------------------------------------------ pool (heightfield)
const COL = 4;                       // css px per pool column
let pool = new Float32Array(0), poolTmp = new Float32Array(0), poolVol = 0;
const crust = [];                    // per column slow crust phase
function resizePool() {
    const n = Math.ceil(W / COL) + 1;
    const old = pool;
    pool = new Float32Array(n); poolTmp = new Float32Array(n);
    for (let i = 0; i < n && i < old.length; i++) pool[i] = old[i];
    while (crust.length < n) crust.push(Math.random() * 100);
}
const poolH = (x) => { const i = clamp(Math.round(x / COL), 0, pool.length - 1); return pool[i] || 0; };
const POOL_MAX = () => H * (phone() ? 0.18 : 0.22);
let lastDeposit = -1e9;
function deposit(x, vol, tint) {
    lastDeposit = performance.now();
    const i = clamp(Math.round(x / COL), 0, pool.length - 1);
    const h = vol / COL;
    // a little splash spread over 5 columns
    const w = [0.12, 0.22, 0.32, 0.22, 0.12];
    for (let k = -2; k <= 2; k++) { const j = i + k; if (j >= 0 && j < pool.length) pool[j] += h * w[k + 2]; }
    if (tint) poolTints.push({ x, c: tint, life: 2.5 });
}
const poolTints = [];
function stepPool(dt) {
    const n = pool.length;
    if (!n) return;
    // viscous levelling: a few relaxation passes
    // lava is viscous but should still run out across the floor, not stand in a cone
    const k = clamp(dt * 9, 0, 0.35);
    for (let it = 0; it < 2; it++) {
        for (let i = 0; i < n; i++) {
            const l = pool[i > 0 ? i - 1 : 0], r = pool[i < n - 1 ? i + 1 : n - 1];
            poolTmp[i] = pool[i] + k * ((l + r) / 2 - pool[i]);
        }
        pool.set(poolTmp);
    }
    // angle of repose: thick lava slumps into low mounds, it never stands in spikes
    const MAXD = 1.6;                    // px of height difference allowed per 4px column
    for (let it = 0; it < 6; it++) {
        for (let i = 0; i < n - 1; i++) {
            const d = pool[i] - pool[i + 1];
            if (d > MAXD) { const m = (d - MAXD) * 0.5; pool[i] -= m; pool[i + 1] += m; }
            else if (d < -MAXD) { const m = (-d - MAXD) * 0.5; pool[i] += m; pool[i + 1] -= m; }
        }
    }
    // never above the cap: excess just spreads/evaporates
    const cap = POOL_MAX();
    // left alone, the pool cools: after ~12s with no new lava it shrinks into
    // crust over ~60-90s and is gone, so the page recovers on its own
    const idle = (performance.now() - lastDeposit) / 1000;
    const shrink = idle > 12 ? Math.pow(1 - 1 / 40, dt * 1) : 1;
    let vol = 0;
    for (let i = 0; i < n; i++) {
        let h = pool[i] * shrink;
        if (h > 0 && h < 2.4) h -= dt * 0.9;          // thin films cool and crust over
        if (h > cap) h = cap; if (h < 0.05) h = 0;
        pool[i] = h; vol += h;
    }
    poolVol = vol * COL;
    if (poolVol < 30 && poolVol > 0) { pool.fill(0); poolVol = 0; }
    for (let i = poolTints.length - 1; i >= 0; i--) if ((poolTints[i].life -= dt) <= 0) poolTints.splice(i, 1);
}

// ------------------------------------------------------------------ particles
const parts = [];
const MAXP = () => (phone() ? 250 : 500) * (window.__quality === 'low' ? 0.5 : 1);
const G = 1500;
const PVOL = 70;                     // pool volume (px²) a particle is worth
let pid = 0;
function spawn(x, y, vx, vy, r, tint) {
    if (parts.length >= MAXP()) return null;
    const p = { id: pid++, x, y, px: x, py: y, vx, vy, r: r || rand(4.2, 6.8), mode: 'air', plat: null, dir: 1, sp: 0, tint: tint || null, tl: tint ? 2.2 : 0, age: 0 };
    parts.push(p);
    return p;
}
function stepParts(dt, sy) {
    const fl = floorY();
    const pile = window.__anvilPile && window.__anvilPile.count > 0 ? window.__anvilPile : null;
    for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.age += dt;
        if (p.tl > 0) p.tl -= dt;
        p.px = p.x; p.py = p.y;
        if (p.mode === 'flow') {
            const pl = p.plat;
            if (!pl || melts.has(pl.el) || pl.el.style.visibility === 'hidden') { p.mode = 'air'; p.plat = null; p.vy = 20; p.vx = p.dir * p.sp * 0.6; continue; }
            p.sp = Math.max(18, p.sp * (1 - dt * 0.4));
            p.x += p.dir * p.sp * dt;
            p.y = pl.top - sy - p.r * 0.45;
            if (p.x < pl.x1 || p.x > pl.x2) { p.mode = 'air'; p.plat = null; p.vy = 30; p.vx = p.dir * p.sp * 0.7; }
            else if (!p.drip && (p.id + tick) % 6 === 0) touchAt(p.x, p.y + p.r, p);
            continue;
        }
        // air
        p.vy += G * dt;
        p.vx *= 1 - Math.min(1, dt * 0.8);
        p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x < p.r) { p.x = p.r; p.vx = Math.abs(p.vx) * 0.3; }
        else if (p.x > W - p.r) { p.x = W - p.r; p.vx = -Math.abs(p.vx) * 0.3; }
        // platforms: swept test of the bottom of the drop against each top edge
        if (p.vy > 0) {
            for (const pl of plats) {
                if (p.x < pl.x1 || p.x > pl.x2) continue;
                const top = pl.top - sy;
                if (p.py <= top && p.y >= top) {
                    p.mode = 'flow'; p.plat = pl; p.y = top - p.r * 0.45;
                    p.dir = Math.abs(p.vx) > 40 ? Math.sign(p.vx) : (Math.random() < 0.5 ? -1 : 1);
                    p.sp = rand(28, 70) + Math.abs(p.vx) * 0.2;
                    p.vx = p.vy = 0;
                    if (!p.drip) touchAt(p.x, top + 2, p);
                    break;
                }
            }
            if (p.mode === 'flow') continue;
        }
        // through non-platform meltables (paragraphs, ...)
        if (!p.drip && (p.id + tick) % 3 === 0) touchAt(p.x, p.y, p);
        // the anvil's scrap pile burns where lava lands on it
        if (pile && p.y > H * 0.45 && (p.id + tick) % 4 === 0) {
            const sY = pile.surfaceY(p.x);
            if (sY < fl - 2 && p.y >= sY) burnAt(p.x, sY, 26);
        }
        // the pool
        const surf = fl - poolH(p.x);
        if (p.y >= surf) { deposit(p.x, PVOL * (p.r / 5.5) ** 2, p.tint && p.tl > 0 ? p.tint : null); parts.splice(i, 1); continue; }
        if (p.y > H + 60) parts.splice(i, 1);
    }
}

// ------------------------------------------------------------------ touching things
let lastTouchEvt = 0, lastBurn = 0;
function emitTouch(x, y, r) {
    const now = performance.now();
    if (now - lastTouchEvt < 120) return;
    lastTouchEvt = now;
    window.dispatchEvent(new CustomEvent('lava:touch', { detail: { x, y, r } }));
}
function touchAt(x, y, p) {
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    for (const m of meltables) {
        if (x < m.l || x > m.r) continue;
        const t = m.t - sy, b = m.b - sy;
        if (y < t - 2 || y > b) continue;
        if (melts.has(m.el)) return;
        heat(m.el, x, y);
        return;
    }
    void p;
}
function burnAt(x, y, r) {
    const now = performance.now();
    if (now - lastBurn < 60) return;
    lastBurn = now;
    let got = 0;
    try { const E = window.__escapees; if (E && E.scorch) got += E.scorch(x, y, r) || 0; } catch (e) { /* ignore */ }
    if (got) { puff(x, y, Math.min(3, got)); emitTouch(x, y, r); }
}

// ------------------------------------------------------------------ melting
const melts = new Map();   // el -> rec
const MELT_PROPS = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'textShadow'];
function copyStyles(o, c) {
    if (!(o instanceof Element) || !(c instanceof Element)) return;
    const cs = getComputedStyle(o);
    for (const k of MELT_PROPS) c.style[k] = cs[k];
    const oc = o.children, cc = c.children;
    for (let i = 0; i < oc.length && i < cc.length; i++) copyStyles(oc[i], cc[i]);
}
function template(el) {
    const t = el.cloneNode(true);
    copyStyles(el, t);
    t.removeAttribute('id');
    t.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    t.classList.remove('lava-hot', 'pop', 'hide', 'quirk-on');
    // canvases / videos lose their pixels in a clone: paint them in as images
    const snap = (src, w, h, dw, dh, cls) => {
        const img = document.createElement('img');
        img.className = cls; img.alt = '';
        img.style.cssText = `display:block;width:${w}px;height:${h}px;object-fit:cover;`;
        try {
            const cv = document.createElement('canvas');
            const k = Math.min(1, 700 / Math.max(1, dw));
            cv.width = Math.max(1, Math.round(dw * k)); cv.height = Math.max(1, Math.round(dh * k));
            cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
            img.src = cv.toDataURL('image/webp', 0.8);
        } catch (e) { /* tainted / webgl: leave blank */ }
        return img;
    };
    const ov = el.querySelectorAll('video'), tv = t.querySelectorAll('video');
    tv.forEach((v, i) => {
        const s = ov[i];
        if (s && s.readyState >= 2 && s.videoWidth) v.replaceWith(snap(s, s.clientWidth, s.clientHeight, s.videoWidth, s.videoHeight, v.className));
        else { const img = document.createElement('img'); img.src = v.getAttribute('poster') || ''; img.className = v.className; img.alt = ''; v.replaceWith(img); }
    });
    const oc = el.querySelectorAll('canvas'), tc = t.querySelectorAll('canvas');
    tc.forEach((c, i) => { const s = oc[i]; if (!s || !s.width) { c.remove(); return; } c.replaceWith(snap(s, s.clientWidth, s.clientHeight, s.width, s.height, c.className)); });
    t.querySelectorAll('.quirk').forEach((q) => q.remove());
    return t;
}
function mainColor(el) {
    const cs = getComputedStyle(el);
    const c = (cs.getPropertyValue('--c') || '').trim();
    if (/^#|^rgb/.test(c)) return c;
    const bg = cs.backgroundColor;
    if (bg && !/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) return bg;
    return '#ff7a1a';
}
function heat(el, x, y) {
    if (melts.has(el) || still()) return;
    const rec = { el, phase: 'heat', t: 0, color: mainColor(el), prevVis: el.style.visibility, x, y, box: null, strips: [], budget: 0 };
    melts.set(el, rec);
    el.classList.add('lava-hot');
    emitTouch(x, y, 30);
    wake();
}
function startMelt(rec) {
    const el = rec.el;
    const r = el.getBoundingClientRect();
    el.classList.remove('lava-hot');
    if (r.width < 2 || r.height < 2 || r.bottom < -50 || r.top > H + 50) {   // off-screen: just gone
        el.style.visibility = 'hidden'; rec.phase = 'gone'; scan(true); return;
    }
    const tpl = template(el);
    const box = document.createElement('div');
    box.className = 'lava-melt';
    box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;
    const n = clamp(Math.round(r.width / 34), 3, 12), sw = r.width / n;
    for (let i = 0; i < n; i++) {
        const s = document.createElement('div');
        s.className = 'lava-strip';
        s.style.cssText = `left:${(i * sw).toFixed(2)}px;width:${(sw + 1).toFixed(2)}px;height:${r.height}px;`;
        const c = i === 0 ? tpl : tpl.cloneNode(true);
        c.classList.add('lava-strip-in');
        c.style.width = r.width + 'px'; c.style.height = r.height + 'px';
        c.style.left = (-i * sw).toFixed(2) + 'px'; c.style.top = '0px';
        s.appendChild(c);
        box.appendChild(s);
        rec.strips.push({ node: s, d: rand(0, 0.35), k: rand(0.7, 1.35), drip: 0 });
    }
    document.body.appendChild(box);
    requestAnimationFrame(() => box.classList.add('melting'));
    rec.box = box; rec.w = r.width; rec.h = r.height; rec.sw = sw;
    rec.budget = clamp(Math.round((r.width * r.height) / 650), 6, phone() ? 40 : 80);
    rec.phase = 'melt'; rec.t = 0;
    el.style.visibility = 'hidden';
    scan(true);
    emitTouch(r.left + r.width / 2, r.top, Math.max(r.width, r.height) / 2);
}
const MELT_T = 2.1;
function stepMelts(dt) {
    for (const rec of melts.values()) {
        if (rec.phase === 'heat') {
            rec.t += dt;
            if (rec.t > 0.55) startMelt(rec);
            continue;
        }
        if (rec.phase !== 'melt') continue;
        rec.t += dt;
        // follow the (hidden) original as the page scrolls
        const r = rec.el.getBoundingClientRect();
        rec.box.style.left = r.left + 'px'; rec.box.style.top = r.top + 'px';
        const t = rec.t;
        rec.strips.forEach((s, i) => {
            const u = Math.max(0, t - s.d);
            const sag = u * u * rec.h * 0.55 * s.k;
            const st = 1 + Math.min(1.6, sag / rec.h);
            const op = 1 - clamp((t - 1.05) / (MELT_T - 1.05), 0, 1);
            s.node.style.transform = `translateY(${(sag * 0.45).toFixed(1)}px) scaleY(${st.toFixed(3)})`;
            s.node.style.opacity = op.toFixed(3);
            // drip lava (the element's own colour) off the bottom of each strip
            if (rec.budget > 0 && u > 0.15 && Math.random() < dt * 6 * s.k) {
                rec.budget--;
                const bx = r.left + (i + 0.5) * rec.sw + rand(-rec.sw * 0.3, rec.sw * 0.3);
                const by = r.top + rec.h * st + sag * 0.45 - 2;
                const d = spawn(bx, Math.min(by, H - 4), rand(-20, 20), rand(40, 140), rand(4.5, 7), rec.color);
                if (d) d.drip = true;
            }
        });
        if (t >= MELT_T) {
            rec.box.remove(); rec.box = null; rec.strips = []; rec.phase = 'gone';
        }
    }
}

// ------------------------------------------------------------------ embers / bubbles / puffs
const embers = [], pops = [];
function puff(x, y, n) {
    for (let i = 0; i < 6 * n; i++) embers.push({ x: x + rand(-10, 10), y: y + rand(-6, 4), vx: rand(-70, 70), vy: rand(-180, -40), life: rand(0.5, 1.1), smoke: Math.random() < 0.35 });
}
function stepFx(dt, fl) {
    // pool bubbles + embers
    if (poolVol > 120 && Math.random() < dt * (4 + poolVol / 15000) * (1 - ambientCool())) {
        let x = 0, tries = 0;
        do { x = rand(0, W); tries++; } while (poolH(x) < 3 && tries < 6);
        if (poolH(x) >= 3) pops.push({ x, r: 0, max: rand(3, 7), life: rand(0.6, 1.3), t: 0 });
    }
    for (let i = pops.length - 1; i >= 0; i--) {
        const b = pops[i]; b.t += dt;
        b.r = b.max * Math.min(1, b.t / (b.life * 0.8));
        if (b.t >= b.life) { pops.splice(i, 1); const y = fl - poolH(b.x); for (let k = 0; k < 3; k++) embers.push({ x: b.x, y, vx: rand(-40, 40), vy: rand(-160, -60), life: rand(0.5, 0.9) }); }
    }
    if (poolVol > 200 && Math.random() < dt * 4) { const x = rand(0, W); if (poolH(x) > 2) embers.push({ x, y: fl - poolH(x), vx: rand(-15, 15), vy: rand(-60, -25), life: rand(0.8, 1.6) }); }
    for (let i = embers.length - 1; i >= 0; i--) {
        const e = embers[i];
        e.life -= dt; if (e.life <= 0) { embers.splice(i, 1); continue; }
        e.vy += (e.smoke ? -30 : 120) * dt; e.vx *= 1 - dt; e.x += e.vx * dt; e.y += e.vy * dt;
    }
    const EMAX = window.__quality === 'low' ? 100 : 220;
    if (embers.length > EMAX) embers.splice(0, embers.length - EMAX);
}

// ------------------------------------------------------------------ explosions
// assets/explosive.png: 4 frames of 34x40, played once at 8fps (as in the game,
// where zombies/world entities play it at scale 3). Pixelated, CSS-driven.
const boomCss = document.createElement('style');
boomCss.textContent = `.lava-boom{position:fixed;left:0;top:0;width:34px;height:40px;pointer-events:none;z-index:68;
background:url(assets/explosive.png) 0 0/136px 40px no-repeat;image-rendering:pixelated;transform-origin:50% 50%;
animation:lavaBoom .5s steps(4) forwards}@keyframes lavaBoom{from{background-position:0 0}to{background-position:-136px 0}}`;
document.head.appendChild(boomCss);
function boom(x, y, scale = 3) {
    if (still()) return;
    const d = document.createElement('div');
    d.className = 'lava-boom';
    d.style.transform = `translate(${(x - 17).toFixed(1)}px, ${(y - 20).toFixed(1)}px) scale(${scale.toFixed(2)})`;
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 560);
    // pixel debris + a small screen shake
    for (let i = 0; i < 18; i++) {
        const a = Math.random() * Math.PI * 2, sp = rand(120, 380);
        embers.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 120, life: rand(0.4, 0.9), smoke: i % 4 === 0 });
    }
    const main = document.querySelector('main');
    if (main && main.animate) main.animate([{ transform: 'translate(0,0)' }, { transform: 'translate(4px,-3px)' }, { transform: 'translate(-4px,2px)' }, { transform: 'translate(2px,1px)' }, { transform: 'translate(0,0)' }], { duration: 240 });
    wake();
}

// Shards from the anvil's pile that sit in the pool dissolve slowly: they sink
// below the lava line (the lava canvas draws over the shard layer), glow, char
// dark, shrink, smoke and bubble, then give the pool a bit more volume.
const sinking = [];
function grabSinkingShards() {
    const pile = window.__anvilPile;
    if (!pile || typeof pile.sinkInLava !== 'function' || poolVol < 40) return;
    const fl = floorY();
    const got = pile.sinkInLava((x) => (poolH(x) > 2 ? fl - poolH(x) : Infinity));
    for (const g of got) sinking.push({ ...g, t: 0, dur: rand(12, 20) });   // slow, satisfying dissolve
}
function stepSinking(dt, fl) {
    for (let i = sinking.length - 1; i >= 0; i--) {
        const d = sinking[i];
        d.t += dt;
        const k = clamp(d.t / d.dur, 0, 1);
        const sink = k * (d.h * 0.9 + 6);
        const sc = 1 - 0.45 * k;
        d.node.style.transform = `translate(${d.tx.toFixed(1)}px, ${(d.ty + sink).toFixed(1)}px) rotate(${d.a.toFixed(3)}rad) scale(${sc.toFixed(3)})`;
        d.node.style.filter = k < 0.35
            ? `sepia(${(k / 0.35).toFixed(2)}) saturate(${(1 + 3 * k / 0.35).toFixed(2)}) hue-rotate(-18deg) brightness(${(1 + 0.4 * k / 0.35).toFixed(2)})`
            : `sepia(1) saturate(${(4 - 3 * (k - 0.35)).toFixed(2)}) hue-rotate(-18deg) brightness(${(1.4 - 1.15 * (k - 0.35) / 0.65).toFixed(2)})`;
        if (Math.random() < dt * 2.2) embers.push({ x: d.x + rand(-d.w / 3, d.w / 3), y: fl - poolH(d.x) - 2, vx: rand(-15, 15), vy: rand(-70, -30), life: rand(0.6, 1.2), smoke: Math.random() < 0.6 });
        if (Math.random() < dt * 0.8) pops.push({ x: d.x + rand(-d.w / 3, d.w / 3), r: 0, max: rand(3, 6), life: rand(0.5, 1), t: 0 });
        if (k >= 1) {
            d.node.remove();
            deposit(d.x, Math.min(900, d.area * 0.04));
            sinking.splice(i, 1);
        }
    }
}
function clearSinking() { for (const d of sinking) d.node.remove(); sinking.length = 0; }

// ------------------------------------------------------------------ the anvil in the pool
const anvilHeat = { v: 0, node: null, lip: null };
function stepAnvil(dt, fl) {
    const a = window.__anvil;
    let inPool = false;
    if (a && !a.held && a.w > 0) {
        const cx = a.x + a.w / 2, bot = a.y + a.h, ph = poolH(cx);
        inPool = ph > 2 && bot >= fl - ph - 3;
    }
    if (inPool) { if (anvilHeat.v < 0.05) emitTouch(a.x + a.w / 2, a.y + a.h, a.w); anvilHeat.v = Math.min(1, anvilHeat.v + dt * 0.9); }
    else anvilHeat.v = Math.max(0, anvilHeat.v - dt / 6);
    if (anvilHeat.v <= 0.01 || !a) {
        if (anvilHeat.node) anvilHeat.node.style.display = anvilHeat.lip.style.display = 'none';
        return anvilHeat.v > 0.01;
    }
    if (!anvilHeat.node) {
        anvilHeat.node = document.createElement('div'); anvilHeat.node.className = 'lava-anvil-heat';
        anvilHeat.lip = document.createElement('div'); anvilHeat.lip.className = 'lava-anvil-lip';
        document.body.append(anvilHeat.node, anvilHeat.lip);
    }
    const n = anvilHeat.node, l = anvilHeat.lip;
    n.style.display = 'block';
    n.style.left = a.x + 'px'; n.style.top = a.y + 'px'; n.style.width = a.w + 'px'; n.style.height = a.h + 'px';
    n.style.opacity = (anvilHeat.v * (0.85 + 0.15 * Math.sin(performance.now() / 120))).toFixed(3);
    l.style.display = inPool ? 'block' : 'none';
    if (inPool) { l.style.left = (a.x - 6) + 'px'; l.style.width = (a.w + 12) + 'px'; l.style.top = (a.y + a.h * 0.78) + 'px'; l.style.height = (a.h * 0.22 + 8) + 'px'; }
    if (Math.random() < dt * 8 * anvilHeat.v) embers.push({ x: a.x + rand(0, a.w), y: a.y + rand(0, a.h * 0.6), vx: rand(-20, 20), vy: rand(-90, -40), life: rand(0.4, 0.8) });
    return true;
}

// ------------------------------------------------------------------ cooling (reset)
let cooling = 0;                       // 0 = hot; counts up to 1 during reset
function siteReset() {
    if (still()) { restoreAll(); return; }
    cooling = 0.0001;
    clearSinking();
    for (const p of parts) { p.mode = 'air'; p.plat = null; p.vx *= 0.3; }
    reformAll(true);
    if (B.mode !== 'home') goHome();
    B.level = 1;
    wake();
}
function reformAll(anim) {
    for (const rec of melts.values()) {
        if (rec.box) rec.box.remove();
        rec.el.classList.remove('lava-hot');
        rec.el.style.visibility = rec.prevVis || '';
        if (anim && rec.phase !== 'heat') {
            rec.el.classList.remove('lava-reform'); void rec.el.offsetWidth; rec.el.classList.add('lava-reform');
            setTimeout(() => rec.el.classList.remove('lava-reform'), 750);
        }
    }
    melts.clear();
    scan(true);
}
function restoreAll() {
    clearSinking();
    parts.length = 0; embers.length = 0; pops.length = 0; poolTints.length = 0;
    pool.fill(0); poolVol = 0; cooling = 0;
    reformAll(false);
    anvilHeat.v = 0; if (anvilHeat.node) anvilHeat.node.style.display = anvilHeat.lip.style.display = 'none';
    lctx.clearRect(0, 0, LW, LH);
    endDrag();
    B.mode = 'home'; B.level = 1; snapHome();
    drawBucket(performance.now());
    syncBucketOut();
}
window.addEventListener('site:reset', siteReset);
window.addEventListener('motionchange', () => { if (still()) restoreAll(); wake(); });

// ------------------------------------------------------------------ render the lava
let tick = 0;
let tileMask = null;
const ambientCool = () => clamp(((performance.now() - lastDeposit) / 1000 - 12) / 60, 0, 0.85);
function renderLava(fl, now) {
    lctx.clearRect(0, 0, LW, LH);
    const cool = cooling > 0 ? clamp(cooling, 0, 1) : 0;
    // 1) metaball field of the falling/flowing drops
    // Cheap path (low quality, or a big pour): no per-pixel metaball pass,
    // each drop is drawn as layered pixel blobs (crust / body / hot core).
    // Overlapping drops still read as one gooey stream at this pixel size.
    const cheap = parts.length > 0 && (window.__lavaCheap !== false);
    if (cheap) {
        const layers = cool
            ? [['#241b1b', 1], ['#3c302c', 0.72], ['#5a4a44', 0.38]]
            : [['#7a1a0a', 1], ['#e0430d', 0.8], ['#ff9a1f', 0.55], ['#ffe58a', 0.28]];
        for (const [col, k] of layers) {
            lctx.fillStyle = col;
            for (const p of parts) {
                const st = p.mode === 'air' ? clamp(1 + Math.abs(p.vy) / 1400, 1, 1.8) : 1;
                const r = (p.r * 1.15 * k) / S, cx = p.x / S, cy = p.y / S;
                if (r < 0.5 || cx + r < 0 || cx - r > LW || cy + r * st < 0 || cy - r * st > LH) continue;
                lctx.fillRect(Math.round(cx - r), Math.round(cy - r * st), Math.max(1, Math.round(r * 2)), Math.max(1, Math.round(r * 2 * st)));
            }
        }
    }
    if (parts.length && !cheap) {
        // perf: threshold only the tiles the drops actually touch (merged into
        // horizontal runs), instead of one bounding box that can span the
        // whole screen when two drops are far apart
        const TS = 12, tw = Math.ceil(FW / TS), th = Math.ceil(FH / TS);
        if (!tileMask || tileMask.length !== tw * th) tileMask = new Uint8Array(tw * th);
        else tileMask.fill(0);
        let any = false;
        fctx.globalCompositeOperation = 'source-over';
        fctx.clearRect(0, 0, FW, FH);
        fctx.globalCompositeOperation = 'lighter';
        for (const p of parts) {
            const rr = (p.r * 2.1) / (S * MS);
            const cx = p.x / (S * MS), cy = p.y / (S * MS);
            if (cx + rr < 0 || cx - rr > FW || cy + rr < 0 || cy - rr > FH) continue;
            // stretch fast drops along their motion a little
            const st = p.mode === 'air' ? clamp(1 + Math.abs(p.vy) / 1400, 1, 1.8) : 1;
            fctx.drawImage(blob, cx - rr, cy - rr * st, rr * 2, rr * 2 * st);
            const tx0 = clamp(Math.floor((cx - rr) / TS), 0, tw - 1), tx1 = clamp(Math.floor((cx + rr) / TS), 0, tw - 1);
            const ty0 = clamp(Math.floor((cy - rr * st) / TS), 0, th - 1), ty1 = clamp(Math.floor((cy + rr * st) / TS), 0, th - 1);
            for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) tileMask[ty * tw + tx] = 1;
            any = true;
        }
        const nt = (tick >> 2) * 31;
        if (any) for (let ty = 0; ty < th; ty++) {
            let tx = 0;
            while (tx < tw) {
                if (!tileMask[ty * tw + tx]) { tx++; continue; }
                let te = tx; while (te + 1 < tw && tileMask[ty * tw + te + 1]) te++;
                const x0 = tx * TS, y0 = ty * TS;
                const bw = Math.min(FW, (te + 1) * TS) - x0, bh = Math.min(FH, (ty + 1) * TS) - y0;
                tx = te + 1;
                if (bw <= 0 || bh <= 0) continue;
            const src = fctx.getImageData(x0, y0, bw, bh), d = src.data;
            for (let y = 0, i = 0; y < bh; y++) {
                for (let x = 0; x < bw; x++, i += 4) {
                    let v = d[i + 3];
                    if (v < 38) { d[i + 3] = 0; continue; }
                    if (v > 100) v = clamp(v + NOISE[(x0 + x + (y0 + y) * 57 + nt) & 4095], 101, 255);
                    const o = v * 4;
                    if (cool) {
                        d[i] = LUT_HOT[o] + (LUT_COLD[o] - LUT_HOT[o]) * cool;
                        d[i + 1] = LUT_HOT[o + 1] + (LUT_COLD[o + 1] - LUT_HOT[o + 1]) * cool;
                        d[i + 2] = LUT_HOT[o + 2] + (LUT_COLD[o + 2] - LUT_HOT[o + 2]) * cool;
                        d[i + 3] = LUT_HOT[o + 3] + (LUT_COLD[o + 3] - LUT_HOT[o + 3]) * cool;
                    } else {
                        d[i] = LUT_HOT[o]; d[i + 1] = LUT_HOT[o + 1]; d[i + 2] = LUT_HOT[o + 2]; d[i + 3] = LUT_HOT[o + 3];
                    }
                }
            }
            fctx.putImageData(src, x0, y0);   // back into the CPU field canvas (cheap)
            }
        }
        // one upload to the visible (GPU) canvas instead of many putImageData calls
        if (any) { fctx.globalCompositeOperation = 'source-over'; lctx.drawImage(field, 0, 0, FW * MS, FH * MS); }
        {
            // melted colour bleeding through for a moment
            if (!cool) {
                lctx.globalCompositeOperation = 'source-atop';
                lctx.globalAlpha = 0.55;
                for (const p of parts) {
                    if (!p.tint || p.tl <= 0) continue;
                    const rr = (p.r * 1.7) / S;
                    lctx.drawImage(tintBlob(p.tint), p.x / S - rr, p.y / S - rr, rr * 2, rr * 2);
                }
                lctx.globalAlpha = 1;
                lctx.globalCompositeOperation = 'source-over';
            }
        }
    }
    // 2) the pool: hot surface line, orange band, deep red body with crust plates
    if (poolVol > 1) {
        const n = pool.length, f = fl / S;
        const t = now / 1000;
        const acNow = ambientCool();   // once per frame, not per column
        // soft glow above the surface
        lctx.fillStyle = cool ? 'rgba(0,0,0,0)' : 'rgba(255,110,20,0.10)';
        for (let i = 0; i < n; i++) {
            const h = pool[i]; if (h < 0.5) continue;
            const x = (i * COL) / S, s = f - h / S, cw = COL / S + 0.5;
            if (!cool) lctx.fillRect(x, s - 4, cw, 4);
        }
        for (let i = 0; i < n; i++) {
            const h = pool[i]; if (h < 0.5) continue;
            const x = (i * COL) / S, cw = COL / S + 0.5;
            const amp = Math.min(1.1, h / 10) * (1 - acNow);
            const surf = f - h / S + (Math.sin(t * 2.2 + i * 0.45) * 0.55 + Math.sin(t * 0.9 - i * 0.12) * 0.45) * amp;
            const hh = f - surf;
            const hot = (a, b, k) => (cool ? b : a);
            lctx.fillStyle = hot('#ffe58a', '#5a4a44'); lctx.fillRect(x, surf, cw, 1);
            lctx.fillStyle = hot('#ff9a1f', '#3c302c'); lctx.fillRect(x, surf + 1, cw, Math.min(2, hh));
            if (hh > 3) { lctx.fillStyle = hot('#e0430d', '#241b1b'); lctx.fillRect(x, surf + 3, cw, hh - 3); }
            // drifting crust plates
            const ph = Math.sin(i * 0.11 + t * 0.23) * 0.6 + Math.sin(i * 0.047 - t * 0.17 + 1.3) * 0.6;
            if (hh > 5 && ph > 0.45) {
                const th = Math.min(hh - 4, 1 + Math.round((ph - 0.45) * 5));
                lctx.fillStyle = hot('#7a1a0a', '#151010'); lctx.fillRect(x, surf + 3, cw, th);
                if (ph > 0.75 && hh > 7) { lctx.fillStyle = hot('#4a0d06', '#0e0b0b'); lctx.fillRect(x, surf + 3 + th, cw, 1); }
            }
            // glowing cracks lower down
            const ck = Math.sin(i * 0.31 - t * 0.5) + Math.sin(i * 0.13 + t * 0.21);
            if (!cool && hh > 10 && ck > 1.55) { lctx.fillStyle = '#ffb347'; lctx.fillRect(x, surf + 6 + ((i * 7) % Math.max(1, hh - 8)), cw, 1); }
        }
        // cooling crust: darken the whole pool as it ages
        const ac = cool ? 0 : acNow;
        if (ac > 0.02) {
            lctx.fillStyle = `rgba(28,18,18,${(ac * 0.85).toFixed(3)})`;
            for (let i = 0; i < n; i++) { const h = pool[i]; if (h < 0.5) continue; lctx.fillRect((i * COL) / S, f - h / S + 1, COL / S + 0.5, h / S); }
        }
        // melted colours streaking the surface
        if (!cool) for (const tt of poolTints) {
            const y = f - poolH(tt.x) / S;
            lctx.globalAlpha = clamp(tt.life / 2.5, 0, 1) * 0.6;
            lctx.fillStyle = tt.c;
            lctx.fillRect(tt.x / S - 4, y + 1, 8, 2);
        }
        lctx.globalAlpha = 1;
        // bubbles
        if (!cool) for (const b of pops) {
            const y = f - poolH(b.x) / S, r = b.r / S;
            lctx.fillStyle = '#ffd36a'; lctx.fillRect(b.x / S - r, y - r, r * 2, r * 1.4);
            lctx.fillStyle = '#ff7a1a'; lctx.fillRect(b.x / S - r + 0.5, y - r + 0.5, Math.max(0.5, r * 2 - 1), Math.max(0.5, r * 1.4 - 1));
        }
        // heat shimmer: two faint wavy lines
        if (!cool) {
            lctx.fillStyle = 'rgba(255,200,120,0.07)';
            for (let k = 0; k < 2; k++) for (let i = 0; i < n; i += 2) {
                const h = pool[i]; if (h < 4) continue;
                lctx.fillRect((i * COL) / S, f - h / S - 6 - k * 5 + Math.sin(t * 3 + i * 0.3 + k) * 1.2, COL / S * 2, 1);
            }
        }
    }
    // 3) embers / smoke
    for (const e of embers) {
        lctx.fillStyle = e.smoke ? `rgba(60,50,50,${clamp(e.life, 0, 0.6)})` : (e.life > 0.4 ? '#ffd36a' : '#ff6a10');
        lctx.fillRect(e.x / S, e.y / S, e.smoke ? 2 : 1, e.smoke ? 2 : 1);
    }
}

// ------------------------------------------------------------------ pouring
const PCAP = 380;                       // particles in a full bucket
let emitAcc = 0;
function spout() {
    // rim point on the pour side, rotated by the tilt (screen, y down)
    const u = B.size / BW;                       // px per unit at current size
    const lx = Math.sign(B.tilt || 1) * R1 * u, ly = -(H1 * u);
    const c = Math.cos(B.tilt), s = Math.sin(B.tilt);
    return { x: B.x + lx * c - ly * s, y: B.y + lx * s + ly * c };
}
function pourStep(dt) {
    if (still()) return;
    const a = Math.abs(B.tilt);
    if (a < 1.05 || B.level <= 0.005) { emitAcc = 0; return; }
    const rate = 95 * clamp((a - 1.05) / 0.55, 0.25, 1);
    emitAcc += rate * dt;
    const sp = spout(), dir = Math.sign(B.tilt);
    while (emitAcc >= 1 && B.level > 0) {
        emitAcc -= 1;
        if (!spawn(sp.x + rand(-3, 3), sp.y + rand(-2, 2), dir * rand(40, 110) + B.vx * 0.35, rand(-10, 60) + B.vy * 0.35)) { emitAcc = 0; break; }
        B.level = Math.max(0, B.level - 1 / PCAP);
    }
}
function splash(dir) {
    if (still() || B.level <= 0.02) return;
    const sp = spout();
    for (let i = 0; i < 7; i++) if (spawn(sp.x, sp.y, dir * rand(160, 380) + B.vx * 0.3, rand(-220, -40))) B.level = Math.max(0, B.level - 1 / PCAP);
}

// ------------------------------------------------------------------ bucket update
function goHome() {
    B.mode = 'fly';
    B.fly = { x0: B.x, y0: B.y, s0: B.size, t0: B.tilt, t: 0 };
    wake();
}
function stepBucket(dt) {
    if (B.mode === 'held') {
        const h = B.held;
        const tx = h.px, ty = h.py + B.size * 0.38;          // hang a bit below the grab point
        const k = Math.min(1, dt * 16);
        const ox = B.x, oy = B.y;
        B.x += (tx - B.x) * k; B.y += (ty - B.y) * k;
        B.vx = B.vx * 0.7 + ((B.x - ox) / Math.max(dt, 1e-3)) * 0.3;
        B.vy = B.vy * 0.7 + ((B.y - oy) / Math.max(dt, 1e-3)) * 0.3;
        B.size += (FLY() - B.size) * Math.min(1, dt * 10);
        // pointer speed (smoothed in onMove, decays when the pointer stops)
        h.pvx *= 1 - Math.min(1, dt * 8); h.pvy *= 1 - Math.min(1, dt * 8);
        const sp = Math.hypot(h.pvx, h.pvy);
        if (Math.abs(h.pvx) > 110) B.pourDir = Math.sign(h.pvx);
        B.stillT = sp < 80 ? B.stillT + dt : 0;
        const pouring = B.stillT > 0.3 && B.level > 0.005 && !still();
        const target = pouring ? B.pourDir * 1.95 : clamp(h.pvx * 0.00055, -0.75, 0.75);
        // springy tilt
        B.tiltV += ((target - B.tilt) * 70 - B.tiltV * 11) * dt;
        B.tilt += B.tiltV * dt;
        B.splashT -= dt;
        if (Math.abs(h.pvx) > 1500 && B.splashT <= 0) { B.splashT = 0.18; splash(Math.sign(h.pvx)); }
        pourStep(dt);
        html.classList.toggle('lava-pouring', pouring);
        return true;
    }
    if (B.mode === 'fly') {
        const f = B.fly, hb = homeBox();
        f.t += dt / 0.45;
        const u = Math.min(1, f.t), e = u * u * (3 - 2 * u);
        B.x = f.x0 + (hb.x - f.x0) * e;
        B.y = f.y0 + (hb.y - f.y0) * e - Math.sin(u * Math.PI) * 70;
        B.size = f.s0 + (hb.size - f.s0) * e;
        B.tilt = f.t0 * (1 - e) + Math.sin(u * Math.PI * 2) * 0.3 * (1 - u);
        if (u >= 1) { B.mode = 'home'; B.fly = null; snapHome(); }
        return true;
    }
    // home: follow the spot (topbar is fixed; phone spot scrolls)
    const hb = homeBox();
    const moved = Math.abs(hb.x - B.x) > 0.3 || Math.abs(hb.y - B.y) > 0.3 || Math.abs(hb.size - B.size) > 0.3;
    if (moved) { B.x = hb.x; B.y = hb.y; B.size = hb.size; }
    let busy = moved;
    if (B.wiggle > 0) { B.wiggle = Math.max(0, B.wiggle - dt * 1.8); busy = true; }
    if (B.level < 1) { B.level = Math.min(1, B.level + dt * 0.12); busy = true; }
    B.tilt *= 1 - Math.min(1, dt * 10);
    if (Math.abs(B.tilt) > 0.002) busy = true;
    return busy;
}

// ------------------------------------------------------------------ pointer
let lastDown = 0, suppressClickUntil = 0, moved = 0;
function hit(x, y) {
    if (B.mode === 'home') {
        const r = homeEl().getBoundingClientRect();
        if (!r.width) return false;
        return x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 4 && y <= r.bottom + 4;
    }
    const s = B.size;
    return Math.abs(x - B.x) < s * 0.55 && y > B.y - s * 0.75 && y < B.y + s * 0.6;
}
function onDown(e) {
    if (still() || B.held) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('.corner-controls, .site-reset')) return;
    if (!hit(e.clientX, e.clientY)) return;
    e.preventDefault(); e.stopPropagation();
    suppressClickUntil = performance.now() + 600;
    const now = performance.now();
    if (now - lastDown < 320 && B.mode !== 'home') { lastDown = 0; goHome(); return; }
    lastDown = now;
    B.mode = 'held'; B.fly = null; B.stillT = 0;
    B.pourDir = B.x < W / 2 ? 1 : -1;               // default: pour toward the middle of the screen
    B.held = { id: e.pointerId, px: e.clientX, py: e.clientY, pvx: 0, pvy: 0, t: now };
    moved = 0;
    html.classList.add('lava-dragging');
    try { (e.target instanceof Element ? e.target : html).setPointerCapture?.(e.pointerId); } catch (err) { /* ok */ }
    scan(true);
    wake();
}
function onMove(e) {
    if (B.held && (e.pointerId === B.held.id || e.pointerId === undefined)) {
        const h = B.held, now = performance.now(), dt = Math.max(1, now - h.t) / 1000;
        const vx = (e.clientX - h.px) / dt, vy = (e.clientY - h.py) / dt;
        h.pvx = h.pvx * 0.6 + vx * 0.4; h.pvy = h.pvy * 0.6 + vy * 0.4;
        moved += Math.abs(e.clientX - h.px) + Math.abs(e.clientY - h.py);
        h.px = e.clientX; h.py = e.clientY; h.t = now;
        e.preventDefault();
        return;
    }
    if (still()) { html.classList.remove('lava-hover'); return; }
    const over = !(e.target instanceof Element && e.target.closest('.corner-controls, .site-reset')) && hit(e.clientX, e.clientY);
    if (over !== B.hover) {
        B.hover = over;
        html.classList.toggle('lava-hover', over);
        if (over && B.mode === 'home') { B.wiggle = 1; wake(); }
    }
}
function endDrag(e) {
    if (!B.held) return;
    if (e && e.pointerId !== undefined && e.pointerId !== B.held.id) return;
    B.held = null;
    html.classList.remove('lava-dragging', 'lava-pouring');
    if (moved > 6) suppressClickUntil = performance.now() + 400;
    goHome();
}
document.addEventListener('pointerdown', onDown, { capture: true });
window.addEventListener('pointermove', onMove, { capture: true, passive: false });
window.addEventListener('pointerup', endDrag, { capture: true });
window.addEventListener('pointercancel', endDrag, { capture: true });
window.addEventListener('blur', () => endDrag());
document.addEventListener('visibilitychange', () => { if (document.hidden) endDrag(); else wake(); });
document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (!t || still() || (e.target instanceof Element && e.target.closest('.corner-controls, .site-reset'))) return;
    if (hit(t.clientX, t.clientY)) e.preventDefault();
}, { capture: true, passive: false });
document.addEventListener('touchmove', (e) => { if (B.held) e.preventDefault(); }, { capture: true, passive: false });
document.addEventListener('click', (e) => {
    if (performance.now() < suppressClickUntil && !(e.target instanceof Element && e.target.closest('.corner-controls, .site-reset'))) { e.preventDefault(); e.stopPropagation(); suppressClickUntil = 0; }
}, { capture: true });
document.addEventListener('dblclick', (e) => { if (hit(e.clientX, e.clientY)) e.preventDefault(); }, { capture: true });
document.addEventListener('selectstart', (e) => { if (B.held) e.preventDefault(); }, { capture: true });

// ------------------------------------------------------------------ main loop
let raf = 0, last = 0, frameMs = 0, lastPoolFrame = 0;
let bucketWasOut = false;
function syncBucketOut() {
    const out = B.mode !== 'home';
    if (out === bucketWasOut) return;
    bucketWasOut = out;
    window.dispatchEvent(new CustomEvent('lava:bucket', { detail: { out } }));
}
function wake() { if (!raf && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(loop); } }
function loop(now) {
    raf = 0;
    if (document.hidden) return;
    const t0 = performance.now();
    const dt = Math.min(0.033, Math.max(0.001, (now - last) / 1000));
    last = now;
    tick++;
    const sy = (window.__sy ? window.__sy() : window.scrollY), fl = floorY();
    // perf: only melts still in progress keep the loop at full rate; fully
    // melted ('gone') elements just wait for a rebuild/reset
    let meltsActive = false;
    if (melts.size) for (const r of melts.values()) if (r.phase !== 'gone') { meltsActive = true; break; }
    const fluidBusy = parts.length > 0 || meltsActive || cooling > 0;
    // with only a resting pool (plus dissolving shards / embers), animate at ~20fps
    const poolOnly = !fluidBusy && (poolVol > 1 || sinking.length > 0 || embers.length > 0);
    const doFluid = fluidBusy || (poolOnly && now - lastPoolFrame > (window.__quality === 'low' ? 64 : 48));
    if (fluidBusy || B.mode !== 'home') scan(false);
    const bucketBusy = stepBucket(dt);
    if (doFluid) {
        const fdt = poolOnly ? Math.min(0.06, (now - lastPoolFrame) / 1000) : dt;
        lastPoolFrame = now;
        stepParts(fdt, sy);
        stepMelts(fdt);
        stepPool(fdt);
        if (tick % 4 === 0) grabSinkingShards();
        stepSinking(fdt, fl);
        stepFx(fdt, fl);
        if (cooling > 0) {
            cooling += fdt / 0.9;
            for (const p of parts) p.r *= 1 - fdt * 0.8;
            const k = 1 - fdt * 1.6;
            for (let i = 0; i < pool.length; i++) pool[i] *= cooling > 0.6 ? k : 1;
            if (cooling >= 1.6) { parts.length = 0; pool.fill(0); poolVol = 0; embers.length = 0; pops.length = 0; cooling = 0; lctx.clearRect(0, 0, LW, LH); }
        }
        // low quality (slow devices, Firefox's slow canvas readback): redraw the
        // lava every other frame; it's slow-moving goo, nobody can tell
        if (cooling >= 0 && (window.__quality !== 'low' || (tick & 1) === 0 || cooling > 0)) renderLava(fl, now);
        // burn pile shards / escapees sitting in the pool
        if (poolVol > 200 && !cooling && tick % 6 === 0) {
            for (let k = 0; k < 3; k++) { const x = rand(0, W), ph = poolH(x); if (ph > 3) burnAt(x, fl - ph, 40); }
            const esc = window.__escapees && window.__escapees.list ? window.__escapees.list() : null;
            if (esc && esc.length) for (const e of esc) {
                const ph = poolH(e.x);
                if (ph > 3 && e.y >= fl - ph - 3) { lastBurn = 0; burnAt(e.x, e.y - 4, 14); }
            }
        }
    }
    const anvilBusy = stepAnvil(dt, fl);
    if (bucketBusy || B.mode !== 'home' || B.wiggle > 0) drawBucket(now);
    else if (Math.abs(B.level - lastLevelDrawn) > 0.01) drawBucket(now);
    frameMs = frameMs * 0.9 + (performance.now() - t0) * 0.1;
    syncBucketOut();
    const more = bucketBusy || fluidBusy || poolVol > 1 || anvilBusy || embers.length > 0 || sinking.length > 0 || B.mode !== 'home';
    if (more) raf = requestAnimationFrame(loop);
    else lctx.clearRect(0, 0, LW, LH);
}

// ------------------------------------------------------------------ API
window.__lava = {
    // For the Aloft repair bot (src/escapees.js): fully melted elements, and
    // re-forming one of them.
    melted() { return [...melts.values()].filter((r) => r.phase === 'gone').map((r) => ({ el: r.el, rect: r.el.getBoundingClientRect(), color: r.color })); },
    restoreEl(el) {
        const rec = melts.get(el);
        if (!rec || rec.phase !== 'gone') return false;
        if (rec.box) rec.box.remove();
        el.classList.remove('lava-hot');
        el.style.visibility = rec.prevVis || '';
        if (!still()) { el.classList.remove('lava-reform'); void el.offsetWidth; el.classList.add('lava-reform'); setTimeout(() => el.classList.remove('lava-reform'), 750); }
        melts.delete(el);
        scan(true);
        wake();
        return true;
    },
    get bucketOut() { return B.mode !== 'home'; },
    get poolActive() { return poolVol > 1; },
    boom, puff(x, y, n = 1) { puff(x, y, n); wake(); },
    deposit(x, vol) { deposit(x, vol); wake(); },
    surfaceY(x) { return floorY() - poolH(x); },
    get poolY() { let m = 0; for (let i = 0; i < pool.length; i++) if (pool[i] > m) m = pool[i]; return floorY() - m; },
    get count() { return parts.length; },
    heatAt(x, y) {
        const fl = floorY();
        if (y >= fl - poolH(x) - 4) return 1;
        let best = 0;
        for (const p of parts) { const d = Math.hypot(p.x - x, p.y - y); if (d < 40) best = Math.max(best, 1 - d / 40); }
        return best;
    },
};
window.__lavaDebug = {
    pour(x, y, amount = 120) {
        let n = 0;
        for (let i = 0; i < amount; i++) if (spawn(x + rand(-10, 10), y + rand(-i * 1.2, 0), rand(-40, 40), rand(0, 80))) n++;
        scan(true); wake(); return n;
    },
    melt(sel) { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); heat(el, r.left + r.width / 2, r.top); return true; },
    hold(x, y) { onDown({ button: 0, clientX: B.x, clientY: B.y, pointerId: 99, target: html, preventDefault() {}, stopPropagation() {} }); B.held.px = x; B.held.py = y; },
    state() { return { mode: B.mode, x: Math.round(B.x), y: Math.round(B.y), size: Math.round(B.size), tilt: +B.tilt.toFixed(2), level: +B.level.toFixed(2), parts: parts.length, poolVol: Math.round(poolVol), melts: [...melts.values()].map((m) => m.phase), frameMs: +frameMs.toFixed(2), cooling }; },
    reset() { siteReset(); },
    restore() { restoreAll(); },
};

// ------------------------------------------------------------------ boot
resize();
window.addEventListener('resize', () => { resize(); scan(true); if (B.mode === 'home') snapHome(); wake(); });
window.addEventListener('scroll', () => { if (parts.length || melts.size) wake(); }, { passive: true });
snapHome();
drawBucket(performance.now());
bcanvas.classList.add('ready');
scan(true);
