// Cars: the Rivian / Volkswagen Experience leaf IS the garage. A pixel roll-up
// door is built into its left edge (the side facing the tree's trunk). The
// door rolls up (the first time it scrolls into view, or on click) and chunky
// low-poly 3D toy cars drive out of the box, leftward, and roam the
// page like the cat does: along the top edges of cards, buttons and tiles,
// off their edges, bouncing between the viewport walls. They crash into
// things (hard hits can smash the element via the anvil's shard system) and
// EXPLODE (big crashes, head-on collisions, lava, the anvil, landing on the
// roof, too much damage) with the Chompixel game's own explosion sprite
// (assets/explosive.png, 4 frames × 34×40 at 8fps). Destroyed cars come back
// out of the box after a cooldown. Drag a car to pick it up and throw it.
//
// Models (inspired-by toys, no real logos): an electric adventure pickup
// (R1T-ish, stadium headlights + light bar), a retro electric microbus
// (ID. Buzz-ish, two-tone), a 7th-gen mid-size sedan (2005 Accord-ish:
// wedge profile, swept headlights, chrome bar, triangular taillights, 5-spoke
// wheels) and a small hatchback (Golf-ish).
//
// Rendering: every car in ONE fixed transparent WebGL canvas (ortho camera in
// CSS px), drawn only while a car or debris exists and something is on screen.
// Events: 'cars:explode' { x, y, radius }. Uses (if present): window.__shatter,
// __cat2d.hit, __escapees.hit/list, __lava.heatAt, __anvil + 'anvil:impact'.
// Debug: window.__carsDebug = { spawn(kind), explode(i), open(), close(), state(), toss(i, vx, vy) }
import * as THREE from '../assets/vendor/three/three.module.min.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const still = () => reduceMotion || !!window.__motionStill;
const phone = () => window.innerWidth <= 640;
// Adaptive quality (src/perf-hud.js): 'low' → pixelRatio 1, ~30fps draws, ≤2 cars, less debris.
const lowQ = () => window.__quality === 'low' || document.documentElement.classList.contains('lowfx');
const html = document.documentElement;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const rand = (a, b) => a + Math.random() * (b - a);
const now = () => performance.now();
const ease = (t) => t * t * (3 - 2 * t);

const leaf = [...document.querySelectorAll('.leaf')].find((l) => /Rivian/.test(l.textContent));
if (!leaf) throw new Error('[cars] no Rivian leaf');

// ------------------------------------------------------------------ the door (DOM)
// A roll-up door flush with the leaf's left border; the leaf's text is inset
// (.has-door) so the door never covers it. --open: 0..1 rolls it up.
leaf.classList.add('has-door');
const garage = document.createElement('span');
garage.className = 'gdoor';
garage.setAttribute('role', 'button');
garage.setAttribute('tabindex', '0');
garage.setAttribute('aria-label', 'Garage door: open it and send out a toy car');
garage.innerHTML =
    '<span class="gdoor-frame"><span class="gdoor-light"></span>' +
    '<span class="gdoor-door"><b class="gdoor-handle"></b></span></span>' +
    '<span class="gdoor-glow"></span>';
leaf.prepend(garage);
const door = garage.querySelector('.gdoor-door');

const G = { open: 0, target: 0, animating: false, opened: false, auto: false };
function setOpen(v) { G.open = v; garage.style.setProperty('--open', v.toFixed(3)); garage.classList.toggle('is-open', v > 0.5); }
setOpen(0);
function animateDoor(to, done) {
    G.target = to;
    if (still()) { setOpen(to); done && done(); return; }
    if (G.animating) return;
    G.animating = true;
    garage.classList.add('rattle');
    const from = G.open, t0 = now(), dur = G.target > from ? 820 : 620;
    // one smooth swing about the top-left hinge, with a small overshoot and
    // settle when it opens (easeOutBack); closing just eases shut
    const back = (k) => { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
    const step = () => {
        const k = clamp((now() - t0) / dur, 0, 1);
        const q = G.target > from ? back(k) : ease(k);
        setOpen(from + (G.target - from) * q);
        if (k < 1) requestAnimationFrame(step);
        else { G.animating = false; garage.classList.remove('rattle'); setOpen(G.target); done && done(); }
    };
    requestAnimationFrame(step);
}
function openGarage(spawnBurst) {
    if (G.open >= 0.99 || G.target === 1) { if (spawnBurst) burst(); return; }
    G.opened = true;
    animateDoor(1, () => { if (spawnBurst) burst(); });
}
function closeGarage(instant) {
    if (instant || still()) { G.target = 0; G.animating = false; garage.classList.remove('rattle'); setOpen(0); return; }
    animateDoor(0);
}
let lastClickSpawn = 0;
function onGarage(e) {
    e.preventDefault(); e.stopPropagation();
    if (G.open < 0.99 && G.target !== 1) { openGarage(true); return; }
    if (still()) return;
    const t = now();
    if (alive() < maxCars() && t - lastClickSpawn > 2200) { lastClickSpawn = t; spawn(); }
    else { door.classList.remove('nudge'); void door.offsetWidth; door.classList.add('nudge'); }
}
// no focus-on-press: WebKit would scroll the focused door into view on tap
// (the click still fires; keyboard Tab focus still works)
garage.addEventListener('pointerdown', (e) => { e.preventDefault(); });
garage.addEventListener('click', onGarage);
garage.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') onGarage(e); });
if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((en) => {
        if (!en.some((x) => x.isIntersecting) || G.auto) return;
        G.auto = true; io.disconnect();
        if (!still()) setTimeout(() => openGarage(true), 450);
    }, { threshold: 0.6 });
    io.observe(garage);
}

// ------------------------------------------------------------------ three.js
let renderer = null, scene, camera, canvas;
let W = window.innerWidth, H = window.innerHeight;
const PITCH = 0.36;
function ensureGL() {
    if (renderer) return true;
    try {
        canvas = document.createElement('canvas');
        canvas.className = 'cars-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        document.body.appendChild(canvas);
        renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'low-power' });
        renderer.setClearColor(0x000000, 0);
        scene = new THREE.Scene();
        scene.add(new THREE.HemisphereLight(0xfff4e6, 0x2a1f44, 1.55));
        const sun = new THREE.DirectionalLight(0xffffff, 1.6);
        sun.position.set(-0.4, 1, 0.9);
        scene.add(sun);
        const rim = new THREE.DirectionalLight(0x9d62ff, 0.55);
        rim.position.set(0.8, 0.2, -0.6);
        scene.add(rim);
        camera = new THREE.OrthographicCamera(0, W, 0, -H, -2000, 2000);
        camera.position.z = 600;
        sizeGL();
        return true;
    } catch (e) { console.warn('[cars] webgl', e); renderer = null; return false; }
}
function sizeGL() {
    W = window.innerWidth; H = window.innerHeight;
    if (!renderer) return;
    renderer.setPixelRatio(phone() || lowQ() ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setSize(W, H, false);
    camera.left = 0; camera.right = W; camera.top = 0; camera.bottom = -H;
    camera.updateProjectionMatrix();
}
window.addEventListener('resize', () => { sizeGL(); platT = 0; });
window.addEventListener('qualitychange', () => { sizeGL(); kick(); });

const MAT = new Map();
function mat(color, opts = {}) {
    const key = color + JSON.stringify(opts);
    if (!MAT.has(key)) {
        MAT.set(key, opts.basic
            ? new THREE.MeshBasicMaterial({ color, transparent: !!opts.opacity, opacity: opts.opacity ?? 1, blending: opts.add ? THREE.AdditiveBlending : THREE.NormalBlending, depthWrite: !opts.add })
            : opts.shiny
                ? new THREE.MeshPhongMaterial({ color, flatShading: true, shininess: 80, specular: 0xffffff })
                : new THREE.MeshLambertMaterial({ color, flatShading: true }));
    }
    return MAT.get(key);
}
const EDGE = new THREE.LineBasicMaterial({ color: 0x0b0710 });

// side-profile polygon (x forward, y up), extruded across the car's width
function side(points, depth, color, opts = {}) {
    const s = new THREE.Shape();
    points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
    s.closePath();
    const bevel = opts.bevel ?? 1.1;
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 6 });
    g.translate(0, 0, -depth / 2);
    const m = new THREE.Mesh(g, mat(color, opts));
    if (opts.edges !== false) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 28), EDGE));
    return m;
}
function box(w, h, d, color, x, y, z, opts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color, opts));
    m.position.set(x, y, z);
    return m;
}
function wheel(r, w, rim, spokes) {
    const g = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 12), mat(0x1b1a22));
    tire.rotation.x = Math.PI / 2;
    g.add(tire);
    tire.add(new THREE.LineSegments(new THREE.EdgesGeometry(tire.geometry, 40), EDGE));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.58, r * 0.58, w + 0.6, 10), mat(rim, { shiny: true }));
    hub.rotation.x = Math.PI / 2;
    g.add(hub);
    if (spokes) {
        for (let i = 0; i < spokes; i++) {
            const a = (i / spokes) * Math.PI * 2;
            for (const zs of [1, -1]) {
                const sp = box(r * 0.5, 1.3, 0.8, 0x2a2a33, Math.cos(a) * r * 0.3, Math.sin(a) * r * 0.3, zs * (w / 2 + 0.5));
                sp.rotation.z = a;
                g.add(sp);
            }
        }
    } else {
        for (const zs of [1, -1]) g.add(box(r * 0.5, r * 0.5, 0.6, 0x24242c, 0, 0, zs * (w / 2 + 0.45)));
    }
    return g;
}

let glowTex = null;
function glowSprite(color, size) {
    if (!glowTex) {
        const c = document.createElement('canvas'); c.width = c.height = 32;
        const g = c.getContext('2d');
        const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.fillRect(0, 0, 32, 32);
        glowTex = new THREE.CanvasTexture(c);
    }
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.scale.set(size, size, 1);
    return s;
}
function beam(len, spread, y) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, y, 0, len, y + spread * 0.25, spread, len, y + spread * 0.25, -spread, 0, y, 0, len, y - spread * 0.55, 0, len, y + spread * 0.25, spread], 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfff2c4, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    return m;
}

const KINDS = {
    // Electric adventure pickup (R1T-inspired)
    pickup: {
        len: 88, speed: 165, mass: 1.3,
        build() {
            const paint = Math.random() < 0.5 ? 0x2f63a8 : 0x5a7342;     // "Rivian blue" / "launch green"-ish
            const d = 34, body = new THREE.Group();
            body.add(side([[-44, 7], [44, 7], [45.5, 16], [44, 24], [18, 26], [7, 38], [-12, 38.5], [-16, 28], [-44, 27.5]], d, paint));
            body.add(side([[16, 26.8], [6.4, 36.8], [-11.2, 37.2], [-14.6, 28.2]], d + 1.4, 0x141826, { bevel: 0, edges: false }));
            body.add(box(26, 1.2, d - 6, 0x1e2230, -30, 27.6, 0));                        // bed liner (seen from above)
            body.add(box(1.2, 8, 3.4, 0xfff6d8, 45.8, 18.6, 12, { basic: true }));          // stadium headlights
            body.add(box(1.2, 8, 3.4, 0xfff6d8, 45.8, 18.6, -12, { basic: true }));
            body.add(box(1, 1.5, d - 4, 0xfff0c0, 45.9, 23.4, 0, { basic: true }));          // light bar
            body.add(box(1, 1.6, d - 2, 0xff2a3c, -44.9, 24.6, 0, { basic: true }));         // tail bar
            body.add(box(18, 1, 1.2, 0x15151c, -3, 39.6, 10)); body.add(box(18, 1, 1.2, 0x15151c, -3, 39.6, -10));  // roof rails
            body.add(box(4, 1.6, 22, 0x3a3a44, 30, 9, 0));                                   // skid plate hint
            return { body, d, wheels: [[28, 10, 'chunky'], [-28, 10, 'chunky']], wr: 10.5, ww: 8, lights: [[46, 18.6]] };
        },
    },
    // Retro electric microbus (ID. Buzz-inspired)
    bus: {
        len: 80, speed: 120, mass: 1.25,
        build() {
            const low = Math.random() < 0.6 ? 0xff8a2a : 0x28b3a6;
            const d = 36, body = new THREE.Group();
            body.add(side([[-40, 7], [40, 7], [41.5, 15], [41.5, 26], [39, 33], [32, 40], [-36, 40.5], [-40, 36]], d, 0xf4f1ea));
            body.add(side([[-40.4, 6.6], [40.4, 6.6], [42, 15], [42, 22.5], [-40.4, 22.5]], d + 0.8, low, { bevel: 0.8 }));
            body.add(side([[37.6, 32.6], [31.4, 38.6], [-35.2, 38.8], [-38.6, 35.4], [-38.6, 28.4], [38.8, 28.4]], d + 1.4, 0x141826, { bevel: 0, edges: false }));
            body.add(side([[42.2, 22.5], [42.2, 27.5], [40.4, 32], [38, 26]], d - 6, low, { bevel: 0.4, edges: false }));     // front "V" two-tone
            body.add(box(1.2, 1.8, 9, 0xfff6d8, 42.6, 20.4, 11, { basic: true }));
            body.add(box(1.2, 1.8, 9, 0xfff6d8, 42.6, 20.4, -11, { basic: true }));
            const badge = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 0.8, 12), mat(0xf4f1ea, { shiny: true }));
            badge.rotation.z = Math.PI / 2; badge.position.set(43, 24, 0); body.add(badge);
            body.add(box(1, 2.2, d - 4, 0xff2a3c, -40.6, 30, 0, { basic: true }));
            return { body, d, wheels: [[26, 9.5], [-26, 9.5]], wr: 9.5, ww: 7.5, lights: [[43, 20.4]] };
        },
    },
    // 7th-gen mid-size sedan (2005 Accord-inspired)
    sedan: {
        len: 86, speed: 150, mass: 1.0,
        build() {
            const paint = Math.random() < 0.5 ? 0xb8bdc6 : 0x1f2a44;     // classic silver / dark navy
            const d = 32, body = new THREE.Group();
            body.add(side([[-43, 8], [42, 8], [43.5, 13.5], [41.5, 18.5], [17, 21.5], [4.5, 31], [-15, 32], [-29, 23.8], [-42, 22.6], [-43.6, 15]], d, paint));
            body.add(side([[15.6, 22.1], [4.2, 30.2], [-14.4, 31.1], [-27.2, 23.6]], d + 1.4, 0x141826, { bevel: 0, edges: false }));
            body.add(side([[43.6, 17.6], [37, 20.3], [28.5, 20.6], [36.5, 16.4]], d + 1.6, 0xf4f6ff, { basic: true, bevel: 0, edges: false }));   // swept-back headlights
            body.add(side([[-43.7, 21.9], [-37.5, 22.2], [-43.8, 15.8]], d + 1.6, 0xd8202f, { basic: true, bevel: 0, edges: false }));          // triangular taillights
            body.add(box(1, 1.4, d * 0.55, 0xdfe3ea, 44, 15.6, 0, { shiny: true }));                  // chrome grille bar
            const badge = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 0.6, 10), mat(0xeef0f4, { shiny: true }));
            badge.rotation.z = Math.PI / 2; badge.scale.set(1, 1, 1.5); badge.position.set(44.3, 15.6, 0); body.add(badge);
            body.add(box(42, 0.8, 1, 0x8b9099, 1, 15.5, d / 2 + 1.2, { shiny: true }));                // side trim
            body.add(box(42, 0.8, 1, 0x8b9099, 1, 15.5, -d / 2 - 1.2, { shiny: true }));
            return { body, d, wheels: [[28, 8.8, 'spoke5'], [-27, 8.8, 'spoke5']], wr: 8.8, ww: 6.5, rim: 0xd9dde4, lights: [[44, 18]] };
        },
    },
    // Small hatchback (Golf-inspired)
    hatch: {
        len: 70, speed: 160, mass: 0.85,
        build() {
            const paint = Math.random() < 0.5 ? 0xd12b3a : 0xf2f2f4;
            const d = 30, body = new THREE.Group();
            body.add(side([[-35, 7], [35, 7], [36.5, 14], [34, 19.5], [12, 21.5], [1, 32], [-23, 32.5], [-34.5, 22], [-35.5, 14]], d, paint));
            body.add(side([[10.6, 22.2], [0.8, 31.1], [-22.2, 31.5], [-31.8, 22.6]], d + 1.4, 0x141826, { bevel: 0, edges: false }));
            body.add(box(1, 2.4, 6, 0xfff6d8, 36.9, 15.6, 9, { basic: true }));
            body.add(box(1, 2.4, 6, 0xfff6d8, 36.9, 15.6, -9, { basic: true }));
            body.add(box(1, 1.2, d * 0.5, 0x1a1a22, 37, 12.6, 0));
            body.add(box(1, 3, 5, 0xd8202f, -35.9, 20, 10, { basic: true }));
            body.add(box(1, 3, 5, 0xd8202f, -35.9, 20, -10, { basic: true }));
            return { body, d, wheels: [[22, 8.6], [-22, 8.6]], wr: 8.6, ww: 6.5, lights: [[37, 15.6]] };
        },
    },
};
const ORDER = ['pickup', 'bus', 'sedan', 'hatch'];
let nextKind = 0;

function buildCar(kind) {
    const K = KINDS[kind];
    const spec = K.build();
    const outer = new THREE.Group(), yaw = new THREE.Group(), tilt = new THREE.Group(), susp = new THREE.Group();
    outer.add(yaw); yaw.add(tilt); tilt.add(susp); susp.add(spec.body);
    outer.rotation.x = PITCH;
    const wheels = [];
    for (const [x, r, style] of spec.wheels) {
        for (const zs of [1, -1]) {
            const w = wheel(spec.wr, spec.ww, spec.rim || 0x9aa0ab, style === 'spoke5' ? 5 : 0);
            if (style === 'chunky') w.scale.set(1.04, 1.04, 1.1);
            w.position.set(x, r, zs * (spec.d / 2 + spec.ww * 0.3));
            tilt.add(w); wheels.push(w);
        }
    }
    // headlight glows + beam
    const fx = new THREE.Group();
    for (const [lx, ly] of spec.lights) {
        for (const zs of [1, -1]) { const s = glowSprite(0xfff1c2, 16); s.position.set(lx + 1, ly, zs * (spec.d / 2 - 3)); fx.add(s); }
        const b = beam(70, 16, ly); b.position.set(lx + 1, 0, 0); fx.add(b);
    }
    tilt.add(fx);
    const S = phone() ? 0.72 : 0.92;
    outer.scale.setScalar(S);
    return { kind, K, spec, outer, yaw, tilt, susp, wheels, fx, S, len: K.len * S, h: 40 * S };
}

// ------------------------------------------------------------------ platforms
const SEL = '.project, .cabinet, .stat, .leaf, .about-card, .polaroid, .section-title, .btn, .tree-when, .scope';
const NO = '.topbar, .mobile-dock, .corner-controls, .site-reset, .perf-hud';
let plats = [], platT = 0;
const OVERLAY = '.anvil-shards, .anvil-shard, .lava-melt, .chomper-spat, .chomper-fx, .escapees-layer, .cat3d-fx';
function usable(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest(NO) || el.closest('.hide')) return false;
    // clones of page elements (anvil shards, lava melts, spat-out copies) keep
    // classes like .project/.btn: not real ground
    if (!el.closest('main') || el.closest(OVERLAY)) return false;
    if (el.classList.contains('lava-hot')) return false;
    for (let n = el; n && n !== document.body; n = n.parentElement) {
        const st = n.style;
        if (st && (st.visibility === 'hidden' || (st.maskImage && st.maskImage !== 'none') || (st.webkitMaskImage && st.webkitMaskImage !== 'none'))) return false;
    }
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    if (getComputedStyle(el).visibility === 'hidden') return false;
    return true;
}
function refreshPlats(force) {
    const t = now();
    if (!force && t - platT < 450) return;
    platT = t;
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    plats = [];
    for (const el of document.querySelectorAll(SEL)) {
        if (!usable(el)) continue;
        const r = (window.__inkRect ? window.__inkRect(el) : el.getBoundingClientRect());
        if (r.width < 40 || r.height < 12) continue;
        plats.push({ el, left: r.left, right: r.right, docTop: r.top + sy, bottomOff: r.height });
    }
}
const topOf = (p) => p.docTop - (window.__sy ? window.__sy() : window.scrollY);
function ceiling() { const tb = document.querySelector('.topbar'); return tb ? tb.getBoundingClientRect().bottom : 0; }
function floorY() {
    const dock = (window.__dock ? window.__dock() : document.querySelector('.mobile-dock.show'));
    if (dock) { const r = dock.getBoundingClientRect(); if (r.height && r.top < H) return r.top; }
    return H;
}
window.addEventListener('anvil:shatter', () => refreshPlats(true));
window.addEventListener('lava:touch', () => { platT = 0; });

// ------------------------------------------------------------------ cars
const cars = [], debris = [];
let carSeq = 0;
const maxCars = () => (phone() || lowQ() ? 2 : 3);
const alive = () => cars.filter((c) => c.mode !== 'dead').length;
let respawnAt = [];
let lastBoom = null;
let lastShatter = 0;

function doorPoint() {
    const r = garage.querySelector('.gdoor-frame').getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.bottom - 2, left: leaf.getBoundingClientRect().left };
}
function spawn(kind) {
    if (!ensureGL() || still()) return null;
    if (alive() >= maxCars()) return null;
    kind = kind && KINDS[kind] ? kind : ORDER[nextKind++ % ORDER.length];
    const c = buildCar(kind);
    const d = doorPoint();
    Object.assign(c, {
        id: ++carSeq, x: d.x + c.len * 0.35, y: d.y, vx: 0, vy: 0, dir: -1, mode: 'emerge', t: 0, plat: null, hp: 3,
        wheelA: 0, suspY: 0, suspV: 0, spin: 0, spinV: 0, edgeDecided: null, jumpT: rand(3, 7), hitT: 0, born: now(),
    });
    c.outer.scale.setScalar(c.S * 0.55);
    c.yawA = yawFor(-1);
    scene.add(c.outer);
    cars.push(c);
    lastClickSpawn = now();
    kick();
    return c;
}
function burst() {
    let n = 0;
    const go = () => { if (n < maxCars() && alive() < maxCars() && G.open > 0.9 && !still()) { spawn(); n++; setTimeout(go, 1350); } };
    go();
}
function yawFor(dir) { return dir > 0 ? -0.5 : Math.PI + 0.5; }

function damage(c, n, from) {
    if (still() || c.mode === 'dead') return;
    c.hp -= n;
    c.hitT = 0.25;
    if (c.hp <= 0) explode(c, from || 'crash');
}

function landOn(c, p) {
    const impact = c.vy;
    c.vy = 0; c.mode = 'drive'; c.plat = p; c.edgeDecided = null;
    c.suspV -= Math.min(220, impact * 0.18);
    // landed on its roof or on its nose after a tumble
    const up = Math.cos(c.spin);
    if (up < -0.2 && impact > 250) { explode(c, 'roof'); return; }
    if (Math.abs(c.spin) > 0.6) { c.spin = 0; c.spinV = 0; damage(c, 1); }
    c.spin = 0; c.spinV = 0;
    if (impact > 1050) damage(c, impact > 1400 ? 2 : 1, 'crash');
    if (impact > 380) dust(c.x, c.y, Math.min(10, impact / 90));
}

function update(c, dt) {
    if (c.mode === 'dead') return;
    const half = c.len / 2;
    c.hitT = Math.max(0, c.hitT - dt);
    if (c.mode === 'emerge') {
        c.t += dt;
        // from deep inside the box (small, behind the opening) out through
        // the door, leftward over the branch; then it simply drives off.
        const p = clamp(c.t / 1.3, 0, 1), d = doorPoint();
        const x0 = d.x + c.len * 0.35, x1 = d.left - half * 0.35;
        c.x = x0 + (x1 - x0) * ease(p);
        c.y = d.y;
        c.outer.scale.setScalar(c.S * (0.55 + 0.45 * ease(clamp(p * 1.25, 0, 1))));
        c.yawA = yawFor(-1);
        c.wheelA += -(c.len * 1.2 / 1.3) / (c.spec.wr * c.S) * dt;
        if (p >= 1) { c.mode = 'air'; c.plat = null; c.vx = -c.K.speed * 0.85; c.vy = -60; c.spinV = 0.4; }
        return;
    }
    if (c.mode === 'held') return;
    const sp = c.K.speed * (phone() ? 0.8 : 1);
    if (c.mode === 'drive') {
        // validate the ground
        let top, left, right;
        if (c.plat === 'floor') { top = floorY(); left = 0; right = W; }
        else {
            const p = c.plat;
            if (!p || !usable(p.el)) { c.mode = 'air'; c.vy = 0; c.plat = null; return; }
            const r = window.__inkRect ? window.__inkRect(p.el) : p.el.getBoundingClientRect();
            top = r.top; left = r.left; right = r.right;
            // way off-screen: keep riding it (scroll with the page) but don't
            // drive. (Returning before updating y left cars frozen mid-screen.)
            if (r.bottom < -400 || r.top > H + 400) { c.y = top; c.vx = 0; return; }
        }
        c.y = top;
        // accelerate to cruise (faster while chasing someone)
        if (!still()) chase(c, dt, sp);
        const cruise = sp * ((c.chaseT || 0) > 0 ? 1.75 : 1);
        c.vx += (c.dir * cruise - c.vx) * Math.min(1, dt * 3);
        c.x += c.vx * dt;
        // viewport walls
        if (c.x < half * 0.9) { c.x = half * 0.9; c.dir = 1; c.vx = Math.abs(c.vx) * 0.3; c.suspV -= 30; }
        if (c.x > W - half * 0.9) { c.x = W - half * 0.9; c.dir = -1; c.vx = -Math.abs(c.vx) * 0.3; c.suspV -= 30; }
        if (c.plat !== 'floor') {
            const ahead = c.dir > 0 ? right - c.x : c.x - left;
            if (ahead < half * 0.6 && c.edgeDecided === null) c.edgeDecided = Math.random() < 0.28 ? 'turn' : 'go';
            if (c.edgeDecided === 'turn' && ahead < half * 0.5) { c.dir *= -1; c.vx *= -0.3; c.edgeDecided = null; }
            if (c.x - half * 0.15 > right || c.x + half * 0.15 < left) { c.mode = 'air'; c.vy = -40; c.spinV = c.dir * -0.6; c.plat = null; }
            if (ahead > half) c.edgeDecided = null;
        }
        // jump now and then (ramp feeling: nose up), mostly from the floor
        c.jumpT -= dt;
        if (c.jumpT <= 0) {
            c.jumpT = rand(4, 9);
            const tgt = plats.filter((p) => { const t = topOf(p); return t < c.y - 30 && t > c.y - 260 && t > ceiling() + 40 && (c.dir > 0 ? p.left > c.x - 20 && p.left < c.x + 320 : p.right < c.x + 20 && p.right > c.x - 320); });
            if (tgt.length || c.plat === 'floor') {
                const dy = tgt.length ? c.y - topOf(tgt[0]) + 40 : rand(60, 160);
                c.mode = 'air'; c.plat = null;
                c.vy = -Math.min(1150, Math.sqrt(2 * GRAV * dy));
                c.vx = c.dir * sp * rand(1.3, 1.8);
                c.spinV = c.dir * -1.1;
            }
        }
        c.wheelA += (c.vx / (c.spec.wr * c.S)) * dt;
        return;
    }
    // ---- air
    const prevY = c.y, prevX = c.x;
    c.vy += GRAV * dt;
    c.x += c.vx * dt; c.y += c.vy * dt;
    c.spin += c.spinV * dt;
    if (!c.thrown) { // gentle nose follow when just falling/jumping
        const target = Math.atan2(-c.vy, Math.abs(c.vx) + 1) * 0.35 * Math.sign(c.vx || c.dir);
        c.spin += (target - c.spin) * Math.min(1, dt * 3);
    }
    c.wheelA += c.dir * dt * 14;
    if (c.x < half * 0.6) { c.x = half * 0.6; if (Math.abs(c.vx) > 650) damage(c, 1, 'wall'); c.vx = Math.abs(c.vx) * 0.45; c.dir = 1; c.spinV *= -0.6; }
    if (c.x > W - half * 0.6) { c.x = W - half * 0.6; if (Math.abs(c.vx) > 650) damage(c, 1, 'wall'); c.vx = -Math.abs(c.vx) * 0.45; c.dir = -1; c.spinV *= -0.6; }
    if (c.mode === 'dead') return;
    // landing (swept)
    if (c.vy > 0) {
        let best = null, bt = Infinity;
        const ceil = ceiling() + c.h * 0.6;
        for (const p of plats) {
            const t = topOf(p);
            if (t < ceil || prevY > t + 1 || c.y < t) continue;
            if (c.x < p.left + 4 || c.x > p.right - 4) continue;
            if (t < bt) { bt = t; best = p; }
        }
        const fl = floorY();
        if (best && c.vy > 1300 && usable(best.el) && now() - lastShatter > 2200 && window.__shatter && !still()) {
            // slams straight through it
            lastShatter = now();
            try { window.__shatter(best.el, c.x, bt, c.vx, c.vy); } catch (e) {}
            c.vy *= 0.55; damage(c, 1, 'crash');
            refreshPlats(true);
        } else if (best) { c.y = bt; landOn(c, best); }
        else if (c.y >= fl) { c.y = fl; landOn(c, 'floor'); }
    }
    if (c.mode !== 'air') return;
    // side impacts with cards while flying
    const speed = Math.hypot(c.vx, c.vy);
    if (speed > 300) {
        const x1 = c.x - half * 0.8, x2 = c.x + half * 0.8, y1 = c.y - c.h, y2 = c.y;
        for (const p of plats) {
            const t = topOf(p), b = t + p.bottomOff;
            if (x2 < p.left || x1 > p.right || y2 < t + 6 || y1 > b) continue;
            if (prevY <= t + 2) continue;                       // came from above: that's a landing
            if (!usable(p.el)) continue;
            // hit its side or underside
            if (speed > 900 && now() - lastShatter > 2200 && window.__shatter && !still()) {
                lastShatter = now();
                try { window.__shatter(p.el, c.x, c.y - c.h / 2, c.vx, c.vy); } catch (e) {}
                refreshPlats(true);
                damage(c, speed > 1300 ? 2 : 1, 'crash');
                c.vx *= 0.5;
            } else {
                if (speed > 650) damage(c, 1, 'crash');
                const fromLeft = prevX < p.left, fromRight = prevX > p.right;
                if (fromLeft || fromRight) { c.x = fromLeft ? p.left - half * 0.8 - 1 : p.right + half * 0.8 + 1; c.vx = -c.vx * 0.4; c.dir = Math.sign(c.vx) || c.dir; }
                else { c.y = b + c.h + 1; c.vy = Math.abs(c.vy) * 0.3; }
                c.spinV += rand(-3, 3);
                dust(c.x, c.y - c.h / 2, 4);
            }
            break;
        }
    }
    if (c.y > H + 600 || c.y < -1600) { c.mode = 'dead'; removeCar(c); queueRespawn(); }
}
const GRAV = 1900;
function platFor(el) { return plats.find((p) => p.el === el) || (usable(el) ? (() => { const r = el.getBoundingClientRect(); return { el, left: r.left, right: r.right, docTop: r.top + (window.__sy ? window.__sy() : window.scrollY), bottomOff: r.height }; })() : null); }

// ------------------------------------------------------------------ characters
// Targets the cars chase and ram: the cat, escaped characters, the chomper.
function targets() {
    const out = [];
    const cat = window.__cat2d;
    if (cat && cat.cat && typeof cat.hit === 'function' && !cat.swallowed) {
        const b = cat.cat.bbox;
        if (b && b.x2 > b.x1) out.push({ key: 'cat', x: (b.x1 + b.x2) / 2, y: b.y2, x1: b.x1, x2: b.x2, y1: b.y1, y2: b.y2 });
    }
    const E = window.__escapees;
    if (E && typeof E.list === 'function' && typeof E.hit === 'function') {
        try {
            for (const it of E.list()) {
                if (it.dead) continue;
                out.push({ key: 'esc:' + it.id, item: it, x: it.x, y: it.y, x1: it.x - it.w / 2, x2: it.x + it.w / 2, y1: it.y - it.h, y2: it.y });
            }
        } catch (e) {}
    }
    const ch = window.__chomper;
    if (ch && ch.body && ch.state && !['home', 'wake', 'homing'].includes(ch.state.mode)) {
        const B = ch.body, h = (B.s || 60) / 2;
        out.push({ key: 'chomp', x: B.x, y: B.y + h, x1: B.x - h, x2: B.x + h, y1: B.y - h, y2: B.y + h });
    }
    return out;
}
function ram(c, t) {
    const n = now();
    c.rammed = c.rammed || new Map();
    if (n - (c.rammed.get(t.key) || 0) < 1200) return;
    c.rammed.set(t.key, n);
    const sign = Math.sign(c.vx) || c.dir || 1, sp = Math.abs(c.vx) + Math.abs(c.vy) * 0.4;
    const from = { x: c.x, y: c.y - c.h / 2 };
    if (t.key === 'cat') {
        try { window.__cat2d.hit({ vx: c.vx * 1.2 + sign * 200, vy: -350 - Math.abs(c.vx) * 0.3, kind: 'blast', from }); } catch (e) {}
    } else if (t.key === 'chomp') {
        if (sp < 200) return;
        try { window.__chomper.hit(700 + sp); } catch (e) {}
    } else {
        try { window.__escapees.hit(t.item, sign * (Math.abs(c.vx) * 1.1 + 150), -(280 + Math.abs(c.vx) * 0.25), 'blast'); } catch (e) {}
    }
    fxEl('car-pop', (c.x + t.x) / 2, c.y - c.h - 16, 900).textContent = ['BONK!', 'THUD!', 'WHAM!', 'BONK!'][Math.floor(Math.random() * 4)];
    c.vx *= 0.65; c.suspV -= 45; c.chaseT = 0;
    dust((c.x + t.x) / 2, c.y, 4);
}
// drive toward a character that's on the same ground level, a bit ahead
function chase(c, dt, sp) {
    c.chaseT = Math.max(0, (c.chaseT || 0) - dt);
    c.lookT = (c.lookT || 0) - dt;
    if (c.lookT > 0) return;
    c.lookT = 0.35;
    let best = null, bd = Infinity;
    for (const t of targets()) {
        if (Math.abs(t.y - c.y) > 34) continue;
        const dx = t.x - c.x, ad = Math.abs(dx);
        if (ad > 300 || ad < 8) continue;
        const last = c.rammed && c.rammed.get(t.key);
        if (last && now() - last < 1200) continue;
        if (ad < bd) { bd = ad; best = { t, dx }; }
    }
    if (!best) return;
    const ahead = Math.sign(best.dx) === c.dir;
    if (!ahead) {
        if (Math.random() < 0.35 && best.t && Math.abs(best.dx) < 220) { c.dir *= -1; c.vx *= -0.3; } else return;
    }
    if (c.chaseT <= 0) fxEl('car-pop', c.x, c.y - c.h - 18, 800).textContent = 'VROOM!';
    c.chaseT = 1.4;
}

// car vs car, lava, anvil
function interactions() {
    for (let i = 0; i < cars.length; i++) {
        const a = cars[i];
        if (a.mode === 'dead' || a.mode === 'emerge' || a.mode === 'held') continue;
        for (let j = i + 1; j < cars.length; j++) {
            const b = cars[j];
            if (b.mode === 'dead' || b.mode === 'emerge' || b.mode === 'held') continue;
            const dx = b.x - a.x, need = (a.len + b.len) / 2 * 0.78;
            if (Math.abs(dx) > need || Math.abs(a.y - b.y) > Math.max(a.h, b.h) * 0.8) continue;
            const closing = (a.vx - b.vx) * Math.sign(dx) + Math.max(0, (a.vy - b.vy) * Math.sign(b.y - a.y || 1));
            const rel = Math.hypot(a.vx - b.vx, a.vy - b.vy);
            if (closing > 70 && rel > 150 && !still()) {
                // head-on (or rear-ended hard): big boom
                const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
                explode(a, 'headon'); explode(b, 'headon', true);
                boom(mx, my - 30, 4.4, true);
            } else {
                const push = (need - Math.abs(dx)) / 2 + 1, s = Math.sign(dx) || 1;
                a.x -= push * s; b.x += push * s;
                if (closing > 0) { a.dir = -s; b.dir = s; a.vx = a.dir * 40; b.vx = b.dir * 40; a.suspV -= 25; b.suspV -= 25; }
            }
        }
        if (a.mode === 'dead') continue;
        // lava pool
        const L = window.__lava;
        if (L && typeof L.surfaceY === 'function') {
            // only a real pool counts: heatAt() also reports "hot" anywhere
            // below the lava module's floor line (e.g. behind the phone dock)
            let sy = Infinity;
            try { sy = L.surfaceY(a.x); } catch (e) {}
            const depth = floorY() - sy;
            if (depth > 4 && a.y >= sy - 2 && a.y <= floorY() + 2 && a.mode !== 'held' && !still()) { explode(a, 'lava'); continue; }
        }
        // anvil falling on it
        const A = window.__anvil;
        if (A && !A.held && !A.home && A.vy > 350 && overlaps(a, A.x, A.y, A.w, A.h)) explode(a, 'anvil');
        if (a.mode === 'dead' || still()) continue;
        // ramming characters (never explodes the car)
        if (Math.abs(a.vx) + Math.abs(a.vy) > 60) {
            const half = a.len / 2;
            const x1 = a.x - half * 0.85, x2 = a.x + half * 0.85, y1 = a.y - a.h, y2 = a.y;
            for (const t of targets()) {
                if (t.x2 < x1 || t.x1 > x2 || t.y2 < y1 + 4 || t.y1 > y2) continue;
                ram(a, t);
            }
        }
    }
}
function overlaps(c, x, y, w, h) {
    const half = c.len / 2;
    return x < c.x + half && x + w > c.x - half && y < c.y && y + h > c.y - c.h;
}
window.addEventListener('anvil:impact', (e) => {
    const d = e.detail || {};
    for (const c of cars) if (c.mode !== 'dead' && c.mode !== 'emerge' && overlaps(c, d.x - 6, d.y - 6, (d.w || 40) + 12, (d.h || 30) + 12)) explode(c, 'anvil');
});

// ------------------------------------------------------------------ effects (DOM)
const fxLayer = document.createElement('div');
fxLayer.className = 'cars-fx';
fxLayer.setAttribute('aria-hidden', 'true');
document.body.appendChild(fxLayer);
function fxEl(cls, x, y, life, style = '') {
    const el = document.createElement('span');
    el.className = cls;
    el.style.cssText = `left:${x.toFixed(0)}px;top:${y.toFixed(0)}px;${style}`;
    fxLayer.appendChild(el);
    setTimeout(() => el.remove(), life);
    return el;
}
function dust(x, y, n) {
    if (still()) return;
    for (let i = 0; i < n; i++) fxEl('car-dust', x + rand(-20, 20), y - rand(0, 6), 700, `--dx:${rand(-30, 30).toFixed(0)}px;--dy:${rand(-26, -6).toFixed(0)}px`);
}
// The Chompixel explosion: assets/explosive.png, 4 frames of 34×40 at 8fps.
function boom(x, y, scale, big) {
    const w = 34 * scale, h = 40 * scale;
    fxEl('car-boom', x - w / 2, y - h * 0.72, 560, `width:${w}px;height:${h}px`);
    if (big) setTimeout(() => fxEl('car-boom', x - w * 0.3 + rand(-30, 30), y - h * 0.9 + rand(-20, 10), 560, `width:${w * 0.7}px;height:${h * 0.7}px`), 140);
}
function shake(px) {
    const m = document.querySelector('main');
    if (!m || still() || !m.animate) return;
    const k = []; for (let i = 0; i < 6; i++) k.push({ transform: `translate(${rand(-px, px).toFixed(1)}px, ${rand(-px, px).toFixed(1)}px)` });
    k.push({ transform: 'none' });
    m.animate(k, { duration: 320, easing: 'linear' });
}

function explode(c, cause, quiet) {
    if (c.mode === 'dead' || still()) return;
    c.mode = 'dead';
    lastBoom = cause;
    const cx = c.x, cy = c.y - c.h * 0.45;
    const big = cause === 'headon' || cause === 'anvil';
    if (!quiet) boom(cx, cy + 10, phone() ? 2.6 : 3.6, big);
    // smoke, KABOOM, scorch
    for (let i = 0, n = lowQ() ? 3 : 7; i < n; i++) fxEl('car-smoke', cx + rand(-26, 26), cy + rand(-10, 14), 1700, `--dx:${rand(-30, 30).toFixed(0)}px;--d:${rand(0, 0.35).toFixed(2)}s`);
    if (!quiet) fxEl('car-pop', cx, cy - 46, 1100).textContent = ['KABOOM!', 'KRAKOOM!', 'BOOM!', 'KA-BLAM!'][Math.floor(Math.random() * 4)];
    if (c.y > ceiling() && c.y < H + 10) fxEl('car-scorch', cx - 46, c.y - 9, 6200);
    shake(big ? 9 : 6);
    // debris: wheels + body chunks fly off as 3D pieces
    c.outer.updateMatrixWorld(true);
    const parts = [];
    for (const [i, w] of c.wheels.entries()) if (!lowQ() || i % 2 === 0) parts.push(w);
    const chunkColors = [];
    c.spec.body.traverse((o) => { if (o.isMesh && o.material && o.material.color && !o.material.isMeshBasicMaterial) chunkColors.push(o.material.color.getHex()); });
    for (let i = 0, n = lowQ() ? 1 : 4; i < n; i++) {
        const col = chunkColors[i % Math.max(1, chunkColors.length)] || 0x888888;
        const m = new THREE.Mesh(new THREE.BoxGeometry(rand(10, 22), rand(4, 9), rand(8, 18)), mat(col));
        m.position.set(rand(-25, 25), rand(12, 30), 0);
        c.tilt.add(m); parts.push(m);
    }
    for (const p of parts) {
        const wp = new THREE.Vector3(); p.getWorldPosition(wp);
        const wq = new THREE.Quaternion(); p.getWorldQuaternion(wq);
        const ws = new THREE.Vector3(); p.getWorldScale(ws);
        scene.attach(p);
        p.position.copy(wp); p.quaternion.copy(wq); p.scale.copy(ws);
        debris.push({ o: p, vx: rand(-420, 420) + c.vx * 0.3, vy: -rand(420, 900), vr: new THREE.Vector3(rand(-9, 9), rand(-9, 9), rand(-9, 9)), t: 0, life: rand(2, 2.8), bounced: 0 });
    }
    removeCar(c);
    window.dispatchEvent(new CustomEvent('cars:explode', { detail: { x: cx, y: cy, radius: big ? 190 : 140 } }));
    // knock nearby things around
    const R = big ? 190 : 140;
    const cat = window.__cat2d;
    if (cat && typeof cat.hit === 'function' && cat.cat) {
        const kx = cat.cat.x, ky = cat.cat.y;
        const d = Math.hypot(kx - cx, ky - cy);
        if (d < R) { const s = Math.sign(kx - cx) || 1; try { cat.hit({ vx: s * (520 + (R - d) * 3), vy: -(620 + (R - d) * 2), kind: 'blast', from: { x: cx, y: cy } }); } catch (e) {} }
    }
    const E = window.__escapees;
    if (E && typeof E.list === 'function' && (typeof E.hit === 'function' || typeof E.hitNear === 'function')) {
        try {
            if (typeof E.hitNear === 'function') E.hitNear(cx, cy, R, 'blast');
            else E.list().forEach((it, i) => { const d = Math.hypot(it.x - cx, it.y - cy); if (d < R) { const s = Math.sign(it.x - cx) || 1; E.hit(it, s * 520, -560, 'blast'); } });
        } catch (e) {}
    }
    for (const o of cars) {
        if (o === c || o.mode === 'dead' || o.mode === 'emerge') continue;
        const d = Math.hypot(o.x - cx, o.y - cy);
        if (d < R) { const s = Math.sign(o.x - cx) || 1; o.mode = 'air'; o.plat = null; o.vx = s * (420 + (R - d) * 3); o.vy = -(520 + (R - d) * 2.4); o.spinV = s * rand(-12, -6); o.thrown = true; damage(o, 1, 'blast'); }
    }
    queueRespawn();
}
function removeCar(c) {
    if (c.outer.parent) c.outer.parent.remove(c.outer);
    const i = cars.indexOf(c);
    if (i >= 0) cars.splice(i, 1);
}
function queueRespawn() { respawnAt.push(now() + 8000); }

// ------------------------------------------------------------------ drag & throw
const drag = { on: false, car: null, id: 0, hist: [], ox: 0, oy: 0 };
function carAt(x, y) {
    for (const c of cars) {
        if (c.mode === 'dead' || c.mode === 'emerge') continue;
        const half = c.len / 2 + 4;
        if (x > c.x - half && x < c.x + half && y > c.y - c.h - 6 && y < c.y + 6) return c;
    }
    return null;
}
document.addEventListener('pointerdown', (e) => {
    if (still() || e.button > 0) return;
    if (e.target.closest && e.target.closest(NO)) return;
    const c = carAt(e.clientX, e.clientY);
    if (!c) return;
    e.preventDefault(); e.stopPropagation();
    drag.on = true; drag.car = c; drag.id = e.pointerId; drag.hist = [[e.clientX, e.clientY, now()]];
    drag.ox = c.x - e.clientX; drag.oy = c.y - e.clientY;
    c.mode = 'held'; c.plat = null; c.thrown = false;
    html.classList.add('car-dragging');
    try { html.setPointerCapture(e.pointerId); } catch (err) {}
    kick();
}, true);
document.addEventListener('pointermove', (e) => {
    if (drag.on && e.pointerId === drag.id) {
        drag.hist.push([e.clientX, e.clientY, now()]);
        if (drag.hist.length > 10) drag.hist.shift();
        return;
    }
    if (!drag.on) html.classList.toggle('car-grab', !!carAt(e.clientX, e.clientY));
}, { passive: true });
function release(e) {
    if (!drag.on || (e && e.pointerId !== undefined && e.pointerId !== drag.id)) return;
    const c = drag.car;
    drag.on = false; drag.car = null;
    html.classList.remove('car-dragging');
    try { html.releasePointerCapture(drag.id); } catch (err) {}
    if (!c || c.mode !== 'held') return;
    const t = now(), h = drag.hist.filter((p) => t - p[2] < 110);
    let vx = 0, vy = 0;
    if (h.length >= 2) { const a = h[0], b = h[h.length - 1], dt = Math.max(0.016, (b[2] - a[2]) / 1000); vx = (b[0] - a[0]) / dt; vy = (b[1] - a[1]) / dt; }
    c.vx = clamp(vx, -2600, 2600); c.vy = clamp(vy, -2600, 2600);
    c.dir = c.vx > 30 ? 1 : c.vx < -30 ? -1 : c.dir;
    c.spinV = clamp(c.vx * 0.006, -14, 14);
    c.thrown = Math.hypot(c.vx, c.vy) > 400;
    c.mode = 'air';
}
document.addEventListener('pointerup', release, true);
document.addEventListener('pointercancel', release, true);
html.addEventListener('lostpointercapture', (e) => { if (drag.on && e.pointerId === drag.id) release(e); });
window.addEventListener('blur', () => release());
document.addEventListener('touchmove', (e) => { if (drag.on) e.preventDefault(); }, { passive: false });
document.addEventListener('selectstart', (e) => { if (drag.on) e.preventDefault(); });

// ------------------------------------------------------------------ loop
let raf = 0, last = 0, frameMs = 0, lastDraw = 0;
function kick() { if (!raf && !document.hidden) { last = 0; raf = requestAnimationFrame(frame); } }
function frame(t) {
    raf = 0;
    const t0 = now();
    let dt = (t - (last || t)) / 1000; last = t;
    dt = clamp(dt, 0.001, 0.05);
    refreshPlats(false);
    // respawns from the open garage
    if (respawnAt.length && G.open > 0.9 && !still()) {
        const n = now();
        respawnAt = respawnAt.filter((r) => { if (r <= n && alive() < maxCars()) { spawn(); return false; } return true; });
    }
    if (!still()) {
        if (drag.on && drag.car) {
            const c = drag.car, p = drag.hist[drag.hist.length - 1];
            const tx = p[0] + drag.ox, ty = p[1] + drag.oy;
            c.x += (tx - c.x) * Math.min(1, dt * 18); c.y += (ty - c.y) * Math.min(1, dt * 18);
            const vx = (tx - c.x) * 10;
            c.spin += (clamp(-vx * 0.0015, -0.6, 0.6) - c.spin) * Math.min(1, dt * 8);
            c.wheelA += dt * 30;
            if (Math.abs(vx) > 40) c.dir = vx > 0 ? 1 : -1;
        }
        for (const c of cars.slice()) update(c, dt);
        interactions();
    } else {
        // parked: ride whatever they're on, no driving, no explosions
        for (const c of cars) {
            if (c.mode === 'emerge') { c.mode = 'drive'; c.plat = platFor(leaf) || 'floor'; c.outer.scale.setScalar(c.S); }
            if (c.mode === 'air' || c.mode === 'held') { c.mode = 'drive'; c.plat = 'floor'; c.spin = 0; }
            if (c.mode === 'drive') {
                if (c.plat !== 'floor' && !(c.plat && usable(c.plat.el))) c.plat = 'floor';
                c.y = c.plat === 'floor' ? floorY() : c.plat.el.getBoundingClientRect().top;
            }
            c.vx = 0;
        }
    }
    // debris
    for (let i = debris.length - 1; i >= 0; i--) {
        const d = debris[i];
        d.t += dt;
        d.vy += GRAV * dt;
        d.o.position.x += d.vx * dt; d.o.position.y -= d.vy * dt;
        d.o.rotation.x += d.vr.x * dt; d.o.rotation.y += d.vr.y * dt; d.o.rotation.z += d.vr.z * dt;
        const fl = -floorY() + 4;
        if (d.o.position.y < fl && d.vy > 0 && d.bounced < 2) { d.o.position.y = fl; d.vy *= -0.45; d.vx *= 0.6; d.bounced++; }
        if (d.t > d.life - 0.4) d.o.scale.multiplyScalar(Math.max(0.6, 1 - dt * 4));
        if (d.t > d.life || d.o.position.y < -H - 300) { scene.remove(d.o); debris.splice(i, 1); }
    }
    // pose + draw
    let anyVisible = debris.length > 0;
    for (const c of cars) {
        const half = c.len / 2;
        c.suspV += (-c.suspY * 260 - c.suspV * 14) * dt;
        c.suspY += c.suspV * dt;
        if (c.mode === 'drive' && !still()) c.suspY += Math.sin(t / 70 + c.born) * 0.06;
        c.susp.position.y = clamp(c.suspY, -6, 5);
        if (c.mode !== 'emerge') c.yawA = (c.yawA ?? yawFor(c.dir)) + (yawFor(c.dir) - (c.yawA ?? yawFor(c.dir))) * Math.min(1, dt * 7);
        c.yaw.rotation.y = c.yawA;
        // roll/tumble in screen plane (z of the outer group) so a flip reads at any yaw
        // roll / tumble in the screen plane, about the car's middle while airborne
        const airborne = c.mode === 'air' || c.mode === 'held';
        c.outer.rotation.z = airborne ? -c.spin : 0;
        c.outer.position.set(c.x, -c.y, 0);
        for (const w of c.wheels) w.rotation.z = -c.wheelA;
        const lit = c.mode === 'drive' || c.mode === 'emerge';
        c.fx.visible = lit;
        const tint = c.hitT > 0 && Math.floor(c.hitT * 30) % 2 === 0;
        c.outer.visible = !tint;
        if (c.x + half > -40 && c.x - half < W + 40 && c.y > -60 && c.y - c.h < H + 60) anyVisible = true;
    }
    const drawDue = !lowQ() || drag.on || t - lastDraw >= 31;
    if (renderer && anyVisible && drawDue) { renderer.render(scene, camera); lastDraw = t; }
    else if (renderer && !cars.length && !debris.length) renderer.clear();
    frameMs = frameMs * 0.92 + (now() - t0) * 0.08;
    if ((cars.length || debris.length || respawnAt.length) && !document.hidden) raf = requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
window.addEventListener('scroll', () => { if (cars.length) kick(); }, { passive: true });

// ------------------------------------------------------------------ reset / still
function poofAll() {
    for (const c of cars.slice()) { fxEl('car-poof', c.x - 20, c.y - c.h, 600); removeCar(c); }
    for (const d of debris.splice(0)) scene && scene.remove(d.o);
    respawnAt = [];
    if (renderer) renderer.clear();
}
window.addEventListener('site:reset', () => { poofAll(); closeGarage(still()); G.auto = true; });
window.addEventListener('motionchange', () => {
    if (still()) { if (G.animating) { G.animating = false; garage.classList.remove('rattle'); setOpen(G.target); } }
    kick();
});

window.__cars = {
    get lastBoom() { return lastBoom; }, get count() { return alive(); },
    // x = center, y = wheels/ground line (viewport px)
    list: () => cars.map((c) => ({ id: c.id, kind: c.kind, x: Math.round(c.x), y: Math.round(c.y), len: Math.round(c.len), h: Math.round(c.h), mode: c.mode, hp: c.hp })),
    get frameMs() { return frameMs; },
    // knock a car (id or index) with velocity (vx, vy) and dmg hit points; 3 hp per car
    // (the Wyzer turret's lasers use this: 3 hits explode a car)
    hit(ref, vx = 0, vy = -200, dmg = 1) {
        const c = cars.find((o) => o.id === ref) || (Number.isInteger(ref) && ref >= 0 && ref < cars.length && !cars.some((o) => o.id === ref) ? cars[ref] : null);
        if (!c || c.mode === 'dead' || c.mode === 'emerge' || c.mode === 'held' || still()) return false;
        c.mode = 'air'; c.plat = null; c.edgeDecided = null;
        c.vx += vx; c.vy = Math.min(c.vy, vy); c.spinV = (c.spinV || 0) + vx * 0.003;
        if (vx) c.dir = Math.sign(vx);
        damage(c, dmg, 'laser');
        kick();
        return true;
    },
};
window.__carsDebug = {
    spawn: (kind) => { if (G.open < 0.99) setOpen(1); G.target = 1; const c = spawn(kind); return !!c; },
    explode: (i = 0) => { const c = cars[i]; if (c) explode(c, 'debug'); },
    open: () => openGarage(true),
    close: () => closeGarage(),
    toss: (i = 0, vx = 900, vy = -700) => { const c = cars[i]; if (!c) return; c.mode = 'air'; c.plat = null; c.vx = vx; c.vy = vy; c.spinV = vx * 0.006; c.thrown = true; c.dir = Math.sign(vx) || 1; kick(); },
    place: (i, x, y) => { const c = cars[i]; if (!c) return; c.x = x; c.y = y; c.mode = 'air'; c.vx = 0; c.vy = 0; c.plat = null; kick(); },
    state: () => ({ open: G.open, cars: window.__cars.list(), debris: debris.length, respawn: respawnAt.length, plats: plats.length, frameMs: +frameMs.toFixed(2) }),
};
refreshPlats(true);
