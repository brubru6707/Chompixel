// The anvil: a real 3D (three.js) blacksmith anvil that lives next to "Work"
// in the top bar (next to the "Things I've built" title on phones). Pick it up
// with the mouse or a finger, throw it, and it smashes whatever it lands on:
// the element breaks into Voronoi shards cut from its own DOM (real text,
// images and colours), they fly and bounce, then fly back and snap together.
//
// Rendering: one small transparent WebGL canvas that follows the anvil with a
// CSS transform (no full-viewport WebGL). Physics in viewport px.
//
// Contract for other scripts (the cat listens to this):
//   window.__anvil = { x, y, w, h, vx, vy, held, resting, home }
//       the anvil's bounding box (top-left x,y + size) in viewport px and its
//       velocity in px/s, updated every frame while it moves.
//   window 'anvil:impact' CustomEvent, detail { x, y, w, h, vx, vy, speed }
//       fired on every hard landing/smash (speed in px/s), box in viewport px.
// Debug/testing: window.__anvilDebug = { drop(x, y, vx, vy), home(), state() }

import * as THREE from '../assets/vendor/three/three.module.min.js';

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const still = () => reduceMotion || !!window.__motionStill;
const phone = () => window.innerWidth <= 640;

// ------------------------------------------------------------------ sizes
const CANVAS = 184;                       // CSS px of the render canvas at full size
const FLY_SIZE = () => (phone() ? 62 : 84); // anvil width while out of its home
let ASPECT = 0.64;                         // height / width of the anvil's box (calibrated below)
const G = 3400;                            // heavy gravity, px/s^2
const SMASH_V = 950;                       // impact speed that shatters an element
const THUD_V = 520;                        // impact speed that counts as "hard"

// ------------------------------------------------------------------ DOM
const homeSpots = [...document.querySelectorAll('.anvil-home')];
if (!homeSpots.length) throw new Error('[anvil] no .anvil-home spot');

const canvas = document.createElement('canvas');
canvas.className = 'anvil-canvas';
canvas.setAttribute('aria-hidden', 'true');
document.body.appendChild(canvas);

const shardLayer = document.createElement('div');
shardLayer.className = 'anvil-shards';
shardLayer.setAttribute('aria-hidden', 'true');
document.body.appendChild(shardLayer);

// ------------------------------------------------------------------ three.js
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
const DPR = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(DPR);
renderer.setSize(CANVAS, CANVAS, false);
canvas.style.width = canvas.style.height = CANVAS + 'px';
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
// Orthographic camera from slightly above and in front: chunky 3/4 view.
// The anvil model is ~1.6 units long; FRAME units fill the canvas.
const FULL_FRAC = 84 / CANVAS;            // model width / canvas width at fly size
const FRAME = 1.62 / FULL_FRAC;
const cam = new THREE.OrthographicCamera(-FRAME / 2, FRAME / 2, FRAME / 2, -FRAME / 2, 0.1, 50);
cam.position.set(0, 1.35, 4.2);
cam.lookAt(0, 0, 0);

// A tiny studio for the metal to reflect: dark room with a few bright panels.
function makeEnv() {
    const pm = new THREE.PMREMGenerator(renderer);
    const room = new THREE.Scene();
    room.add(new THREE.Mesh(new THREE.SphereGeometry(10, 24, 12),
        new THREE.MeshBasicMaterial({ color: 0x1a1530, side: THREE.BackSide })));
    const panel = (color, x, y, z, w, h, k) => {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k), side: THREE.DoubleSide }));
        m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m);
    };
    panel(0xffffff, 0, 6, 2, 8, 3, 3.2);   // big softbox overhead
    panel(0x33d6ff, -6, 1, 2, 3, 5, 1.6);  // site cyan rim
    panel(0xff4fa3, 6, 0.5, -1, 3, 5, 1.4); // site pink rim
    panel(0xffe9c0, 2, 2, 7, 4, 2, 1.4);   // warm key from the front
    const tex = pm.fromScene(room, 0.03).texture;
    pm.dispose();
    return tex;
}
scene.environment = makeEnv();
const key = new THREE.DirectionalLight(0xfff2dd, 2.4); key.position.set(2, 4, 3); scene.add(key);
const fill = new THREE.DirectionalLight(0xd8e2ff, 0.7); fill.position.set(-3, 1.5, 2.5); scene.add(fill);
const rimC = new THREE.DirectionalLight(0x33d6ff, 2.2); rimC.position.set(-3, 1, -3); scene.add(rimC);
const rimP = new THREE.DirectionalLight(0xff4fa3, 1.6); rimP.position.set(3.5, 0.5, -2.5); scene.add(rimP);
scene.add(new THREE.HemisphereLight(0xb8c6ff, 0x2a2238, 0.9));

// ------------------------------------------------------------------ the model
const steel = new THREE.MeshStandardMaterial({ color: 0x7d8699, metalness: 0.6, roughness: 0.4, envMapIntensity: 1.5, flatShading: true });
const polished = new THREE.MeshStandardMaterial({ color: 0xe9eef6, metalness: 0.85, roughness: 0.16, envMapIntensity: 2.0 });
const dark = new THREE.MeshStandardMaterial({ color: 0x0c0c12, metalness: 0.3, roughness: 0.8 });

function extrudeX(points, depth, bevel = 0.025) {
    // points: side profile (x right, y up); extruded along z, centred.
    const sh = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8 });
    g.translate(0, 0, -depth / 2);
    return g;
}

function buildAnvil() {
    const g = new THREE.Group();
    const parts = [];
    // Body: face + heel on top, a pinched waist, flared base with an arch
    // between the feet. Profile in x/y, extruded in z.
    const top = extrudeX([
        [-0.30, 0.47], [0.78, 0.47], [0.86, 0.52], [0.86, 0.66], [-0.30, 0.66],
    ], 0.40);
    const waist = extrudeX([
        [-0.06, 0.48], [0.62, 0.48], [0.50, 0.36], [0.47, 0.25], [0.60, 0.15], [-0.04, 0.15], [0.09, 0.25], [0.06, 0.36],
    ], 0.30);
    const base = extrudeX([
        [-0.20, 0.00], [-0.02, 0.00], [0.06, 0.05], [0.50, 0.05], [0.58, 0.00], [0.76, 0.00], [0.70, 0.17], [-0.14, 0.17],
    ], 0.50);
    // feet flare in z too: a second, narrower-in-x but wider-in-z slab
    const feet = extrudeX([
        [0.02, 0.00], [0.54, 0.00], [0.50, 0.12], [0.06, 0.12],
    ], 0.62, 0.02);
    // Horn: a cone pointing -x, oval in section, flush with the face.
    const horn = new THREE.ConeGeometry(0.17, 0.66, 20, 1);
    horn.rotateZ(Math.PI / 2);          // point toward -x
    horn.scale(1, 0.92, 1.05);
    horn.translate(-0.62, 0.585, 0);
    // a slight upward sweep: shear the tip up a little
    {
        const p = horn.attributes.position;
        for (let i = 0; i < p.count; i++) {
            const x = p.getX(i), t = Math.max(0, (-0.3 - x) / 0.65);
            p.setY(i, p.getY(i) + t * t * 0.07);
        }
        horn.computeVertexNormals();
    }
    // horn throat under the horn, blending into the waist
    const throat = extrudeX([[-0.30, 0.47], [-0.06, 0.47], [-0.06, 0.38], [-0.22, 0.43]], 0.26, 0.02);

    for (const geo of [top, waist, base, feet, horn, throat]) {
        const m = new THREE.Mesh(geo, steel);
        g.add(m); parts.push(m);
    }
    // polished working face + bright edge highlight
    const face = new THREE.Mesh(new THREE.BoxGeometry(1.08, 0.022, 0.38), polished);
    face.position.set(0.27, 0.676, 0); g.add(face);
    const edge = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.012, 0.012), new THREE.MeshBasicMaterial({ color: 0xdfe6f0 }));
    edge.position.set(0.27, 0.686, 0.2); g.add(edge);
    // hardy (square) and pritchel (round) holes on the heel
    const hardy = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.01, 0.075), dark);
    hardy.position.set(0.70, 0.69, 0.02); g.add(hardy);
    const pritchel = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.01, 12), dark);
    pritchel.position.set(0.57, 0.69, 0.02); g.add(pritchel);
    // "ACME" stamp on the waist (no real brand)
    {
        const c = document.createElement('canvas'); c.width = 128; c.height = 48;
        const x = c.getContext('2d');
        x.fillStyle = 'rgba(0,0,0,0)'; x.fillRect(0, 0, 128, 48);
        x.font = 'bold 34px "Press Start 2P", monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillStyle = '#9aa3b2'; x.fillText('ACME', 64, 26);
        const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
        const stamp = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.12),
            new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
        stamp.position.set(0.28, 0.31, 0.181); g.add(stamp);
    }
    // (the black outline + offset shadow come from a CSS drop-shadow on the canvas)
    // centre the model on its bounding box so it spins about its middle
    const box = new THREE.Box3().setFromObject(g);
    const c = box.getCenter(new THREE.Vector3());
    g.children.forEach((ch) => ch.position.sub(c));
    return g;
}

const pivot = new THREE.Group();   // spins/tilts
const anvil3d = buildAnvil();
pivot.add(anvil3d);
scene.add(pivot);
// resting attitude: show the horn to the left, a bit of the front face
const BASE_YAW = -0.32;

// Calibrate: project the resting model into canvas px so the physics box
// matches the visible silhouette (feet exactly on the ground).
const CAL = { cx: 0, bottom: 0, w: 84 };
(function calibrate() {
    pivot.rotation.set(0, BASE_YAW, 0, 'YXZ');
    scene.updateMatrixWorld(true);
    cam.updateMatrixWorld(true);
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    const v = new THREE.Vector3();
    anvil3d.traverse((o) => {
        if (!o.isMesh || !o.geometry.attributes.position) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(cam);
            const px = v.x * CANVAS / 2, py = -v.y * CANVAS / 2;
            if (px < x1) x1 = px; if (px > x2) x2 = px; if (py < y1) y1 = py; if (py > y2) y2 = py;
        }
    });
    CAL.cx = (x1 + x2) / 2; CAL.bottom = y2; CAL.w = x2 - x1;
    ASPECT = (y2 - y1) / (x2 - x1);
})();

// ------------------------------------------------------------------ state
const A = {
    mode: 'home',          // home | held | air | rest | fly-home
    x: 0, y: 0,            // centre-x, bottom-y (viewport px)
    vx: 0, vy: 0,
    size: 34,              // current width in px
    plat: null, offX: 0,   // resting platform + x offset from its left
    spin: 0, spinV: 0, tilt: 0, tiltV: 0, yaw: BASE_YAW, yawV: 0,
    wiggle: 0, settle: 0,
    held: null,            // {id, dx, dy, px, py, hist:[]}
    flyFrom: null, flyT: 0,
    dirty: true,
};
let W = window.innerWidth, H = window.innerHeight;

// ------------------------------------------------------------------ home spot
function homeEl() {
    for (const el of homeSpots) if (el.offsetParent !== null && el.getBoundingClientRect().width > 0) return el;
    return homeSpots[0];
}
function homeRect() { return homeEl().getBoundingClientRect(); }
function homeSize() { const r = homeRect(); return Math.max(24, Math.min(r.width, r.height / ASPECT)); }
function topbarBottom() { const tb = document.querySelector('.topbar'); return tb ? Math.max(0, tb.getBoundingClientRect().bottom) : 0; }
function homeVisible() {
    const el = homeEl(), r = el.getBoundingClientRect();
    if (!r.width) return false;
    if (el.closest('.topbar')) return true;
    return r.top > topbarBottom() - 2 && r.bottom < H;
}
function snapHome() {
    const r = homeRect();
    A.size = homeSize();
    A.x = r.left + r.width / 2;
    A.y = r.top + r.height / 2 + (A.size * ASPECT) / 2;
    A.vx = A.vy = 0; A.spin = 0; A.spinV = 0; A.tilt = 0;
}

// ------------------------------------------------------------------ platforms
const SEL = '.project, .cabinet, .stat, .leaf, .about-card, .polaroid, .section-title, .btn, .chip-btn, .tree-when, .scope';
let plats = [], lastScan = 0;
function scanPlatforms(force) {
    const now = performance.now();
    if (!force && now - lastScan < (A.mode === 'air' || A.mode === 'held' ? 120 : 400)) return;
    lastScan = now;
    const sy = (window.__sy ? window.__sy() : window.scrollY), out = [];
    document.querySelectorAll(SEL).forEach((el) => {
        if (el.closest('.topbar, .mobile-dock, .corner-controls, .motion-toggle, .anvil-shards')) return;
        // not real ground: clones made by the anvil/lava/chomper keep classes like
        // .project/.btn; overlays; and anything hidden, melting or being eaten
        if (!el.closest('main') || el.closest('.anvil-shard, .lava-melt, .chomper-spat, .chomper-fx, .escapees-layer, .cat3d-fx')) return;
        if (el.classList.contains('lava-hot') || el.classList.contains('hide')) return;
        for (let n = el; n && n !== document.body; n = n.parentElement) {
            const st = n.style;
            if (st && (st.visibility === 'hidden' || (st.maskImage && st.maskImage !== 'none') || (st.webkitMaskImage && st.webkitMaskImage !== 'none'))) return;
        }
        if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
        if (el.offsetParent === null) return;                       // display:none (filtered)
        if (broken.has(el)) return;                                  // currently in pieces
        const rv = el.closest('.reveal');
        if (rv && !rv.classList.contains('in')) return;              // not revealed yet
        const r = (window.__inkRect ? window.__inkRect(el) : el.getBoundingClientRect());
        if (r.width < 40 || r.height < 10) return;
        out.push({ el, x1: r.left + 2, x2: r.right - 2, top: r.top + sy, bottom: r.bottom + sy });
    });
    // The fixed bottom-right controls: something to land ON (never behind, never broken).
    const cc = document.querySelector('.corner-controls');
    if (cc && getComputedStyle(cc).display !== 'none') {
        const r = cc.getBoundingClientRect();
        if (r.width) out.push({ el: cc, fixed: true, noBreak: true, x1: r.left, x2: r.right, top: r.top, bottom: r.bottom });
    }
    plats = out;
}
const pTop = (p, sy = (window.__sy ? window.__sy() : window.scrollY)) => (p.fixed ? p.top : p.top - sy);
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
    if (!dock || getComputedStyle(dock).display === 'none') return H;   // hidden on desktop
    const r = dock.getBoundingClientRect();
    return r.height > 0 && r.top > H * 0.5 ? Math.min(H, r.top) : H;
}

// ------------------------------------------------------------------ shattering
const broken = new Map();      // el -> shatter record
const SHARD_PROPS = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'borderRightColor', 'borderBottomColor', 'borderLeftColor', 'fontSize', 'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'textShadow'];

function clipPoly(poly, ax, ay, bx, by) {
    // keep points closer to site a than to site b
    const mx = (ax + bx) / 2, my = (ay + by) / 2, nx = bx - ax, ny = by - ay;
    const side = (p) => (p[0] - mx) * nx + (p[1] - my) * ny;
    const out = [];
    for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const sp = side(p), sq = side(q);
        if (sp <= 0) out.push(p);
        if ((sp <= 0) !== (sq <= 0)) {
            const t = sp / (sp - sq);
            out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
    }
    return out;
}
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

function voronoi(w, h, ix, iy, n) {
    const sites = [];
    const near = Math.round(n * 0.6);
    for (let i = 0; i < n; i++) {
        let x, y;
        if (i < near) { x = ix + gauss() * w * 0.2; y = iy + Math.abs(gauss()) * h * 0.45; }
        else { x = Math.random() * w; y = Math.random() * h; }
        sites.push([Math.min(w - 1, Math.max(1, x)), Math.min(h - 1, Math.max(1, y))]);
    }
    const cells = [];
    for (let i = 0; i < n; i++) {
        let poly = [[0, 0], [w, 0], [w, h], [0, h]];
        for (let j = 0; j < n && poly.length; j++) if (j !== i) poly = clipPoly(poly, sites[i][0], sites[i][1], sites[j][0], sites[j][1]);
        if (poly.length < 3) continue;
        let cx = 0, cy = 0;
        for (const p of poly) { cx += p[0]; cy += p[1]; }
        cx /= poly.length; cy /= poly.length;
        let rad = 0;
        for (const p of poly) rad = Math.max(rad, Math.hypot(p[0] - cx, p[1] - cy));
        cells.push({ poly, cx, cy, rad });
    }
    return cells;
}

function copyStyles(o, c) {
    if (!(o instanceof Element) || !(c instanceof Element)) return;
    const cs = getComputedStyle(o);
    for (const k of SHARD_PROPS) c.style[k] = cs[k];
    const oc = o.children, cc = c.children;
    for (let i = 0; i < oc.length && i < cc.length; i++) copyStyles(oc[i], cc[i]);
}

function makeTemplate(el) {
    // One styled clone used as the source for every shard. Canvases and videos
    // can't be cloned with their pixels, so each becomes ONE shared image
    // (a data URL decoded once, however many shards show it).
    const t = el.cloneNode(true);
    copyStyles(el, t);
    t.removeAttribute('id');
    t.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
    t.querySelectorAll('a, button').forEach((n) => { n.setAttribute('tabindex', '-1'); });
    t.classList.remove('pop', 'hide', 'quirk-on');
    const snap = (src, w, h, draw, cls) => {
        const img = document.createElement('img');
        img.className = cls;
        img.alt = '';
        img.style.cssText = `display:block;width:${w}px;height:${h}px;object-fit:cover;`;
        try {
            const cv = document.createElement('canvas');
            const s = Math.min(1, 900 / Math.max(1, draw.w));     // cap the snapshot size
            cv.width = Math.max(1, Math.round(draw.w * s)); cv.height = Math.max(1, Math.round(draw.h * s));
            cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
            img.src = cv.toDataURL('image/webp', 0.85);
        } catch (e) { img.src = draw.fallback || ''; }
        return img;
    };
    const ov = el.querySelectorAll('video'), tv = t.querySelectorAll('video');
    tv.forEach((v, i) => {
        const src = ov[i];
        const w = src ? src.clientWidth : 0, h = src ? src.clientHeight : 0;
        if (src && src.readyState >= 2 && src.videoWidth) v.replaceWith(snap(src, w, h, { w: src.videoWidth, h: src.videoHeight, fallback: v.getAttribute('poster') }, v.className));
        else { const img = document.createElement('img'); img.src = v.getAttribute('poster') || ''; img.className = v.className; img.alt = ''; v.replaceWith(img); }
    });
    const oc = el.querySelectorAll('canvas'), tc = t.querySelectorAll('canvas');
    tc.forEach((c, i) => {
        const src = oc[i];
        if (!src || !src.width || !src.height) { c.remove(); return; }
        c.replaceWith(snap(src, src.clientWidth, src.clientHeight, { w: src.width, h: src.height }, c.className));
    });
    return t;
}

// ------------------------------------------------------------------ shard pile
// Smashed elements stay smashed. Their shards are convex polygons (Voronoi
// cells of the element's own DOM, via clip-path) simulated as 2D rigid
// bodies: gravity, friction, stacking, sleeping. They pile up on the viewport
// floor (a fixed layer, so the pile stays put while you scroll), the anvil
// shoves them and breaks them into smaller pieces, tiny bits turn to dust.
// "Reset" (bottom-left, fires 'site:reset') flies everything back.
const bodies = [];
const MAX_SHARDS = () => (phone() ? 110 : 160);
const MIN_AREA = 260;          // smaller pieces turn to dust
const DENSITY = 0.001;
const REBREAK_V = 650;         // anvil speed that breaks shards further
let bodyId = 0, resetting = null;

function polyArea(p) {
    let a = 0;
    for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
    return Math.abs(a) / 2;
}
function polyCentroid(p) {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < p.length; i++) {
        const q = p[(i + 1) % p.length], cr = p[i][0] * q[1] - q[0] * p[i][1];
        a += cr; cx += (p[i][0] + q[0]) * cr; cy += (p[i][1] + q[1]) * cr;
    }
    if (Math.abs(a) < 1e-6) { let x = 0, y = 0; for (const v of p) { x += v[0]; y += v[1]; } return [x / p.length, y / p.length]; }
    return [cx / (3 * a), cy / (3 * a)];
}
function polyInertia(v, mass) {
    let num = 0, den = 0;
    for (let i = 0; i < v.length; i++) {
        const a = v[i], b = v[(i + 1) % v.length];
        const cr = Math.abs(a[0] * b[1] - b[0] * a[1]);
        num += cr * (a[0] * a[0] + a[1] * a[1] + a[0] * b[0] + a[1] * b[1] + b[0] * b[0] + b[1] * b[1]);
        den += cr;
    }
    return den ? (mass / 6) * (num / den) : mass * 100;
}
function inConvex(poly, x, y) {
    // works for either winding
    let sgn = 0;
    for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length];
        const c = (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]);
        if (Math.abs(c) < 1e-9) continue;
        const s = c > 0 ? 1 : -1;
        if (!sgn) sgn = s; else if (s !== sgn) return false;
    }
    return true;
}
function cellsInside(poly, sites) {
    const out = [];
    for (let i = 0; i < sites.length; i++) {
        let p = poly.slice();
        for (let j = 0; j < sites.length && p.length; j++) if (j !== i) p = clipPoly(p, sites[i][0], sites[i][1], sites[j][0], sites[j][1]);
        if (p.length >= 3) out.push(p);
    }
    return out;
}

function makeNode(rec, poly, c) {
    // A wrapper just big enough for this cell (small paint + layer), holding
    // a clone of the whole element offset so the right part shows through.
    let ax = Infinity, ay = Infinity, bx = -Infinity, by = -Infinity;
    for (const p of poly) { ax = Math.min(ax, p[0]); ay = Math.min(ay, p[1]); bx = Math.max(bx, p[0]); by = Math.max(by, p[1]); }
    ax = Math.floor(ax); ay = Math.floor(ay); bx = Math.ceil(bx); by = Math.ceil(by);
    const node = document.createElement('div');
    node.className = 'anvil-shard';
    node.style.left = (rec.r0.left + ax) + 'px';
    node.style.top = (rec.r0.top + ay) + 'px';
    node.style.width = (bx - ax) + 'px';
    node.style.height = (by - ay) + 'px';
    node.style.transformOrigin = `${(c[0] - ax).toFixed(1)}px ${(c[1] - ay).toFixed(1)}px`;
    node.style.clipPath = 'polygon(' + poly.map((p) => `${(p[0] - ax).toFixed(1)}px ${(p[1] - ay).toFixed(1)}px`).join(',') + ')';
    const inner = rec.tpl.cloneNode(true);
    inner.classList.add('anvil-shard-in');
    inner.style.left = -ax + 'px';
    inner.style.top = -ay + 'px';
    inner.style.width = rec.w + 'px';
    inner.style.height = rec.h + 'px';
    inner.style.boxSizing = 'border-box';
    node.appendChild(inner);
    shardLayer.appendChild(node);
    return node;
}

function worldVerts(b) {
    const c = Math.cos(b.a), s = Math.sin(b.a);
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (let i = 0; i < b.verts.length; i++) {
        const v = b.verts[i], w = b.wv[i];
        w[0] = b.x + v[0] * c - v[1] * s;
        w[1] = b.y + v[0] * s + v[1] * c;
        if (w[0] < x1) x1 = w[0]; if (w[0] > x2) x2 = w[0];
        if (w[1] < y1) y1 = w[1]; if (w[1] > y2) y2 = w[1];
        const n = b.norms[i], wn = b.wn[i];
        wn[0] = n[0] * c - n[1] * s; wn[1] = n[0] * s + n[1] * c;
    }
    b.bb[0] = x1; b.bb[1] = y1; b.bb[2] = x2; b.bb[3] = y2;
}
function writeBody(b) {
    const r0 = b.rec.r0;
    b.node.style.transform = `translate(${(b.x - r0.left - b.c[0]).toFixed(1)}px, ${(b.y - r0.top - b.c[1]).toFixed(1)}px) rotate(${b.a.toFixed(3)}rad)`;
}

function addBody(rec, poly, wx, wy, a, vx, vy, w) {
    const area = polyArea(poly);
    if (area < MIN_AREA) { dust(wx, wy, rec.accent, area); return null; }
    const c = polyCentroid(poly);
    const verts = poly.map((p) => [p[0] - c[0], p[1] - c[1]]);
    // outward edge normals (winding-independent)
    const norms = verts.map((p, i) => {
        const q = verts[(i + 1) % verts.length];
        let nx = q[1] - p[1], ny = -(q[0] - p[0]);
        const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
        if (nx * (p[0] + q[0]) + ny * (p[1] + q[1]) < 0) { nx = -nx; ny = -ny; }
        return [nx, ny];
    });
    const mass = area * DENSITY;
    let rad = 0; for (const v of verts) rad = Math.max(rad, Math.hypot(v[0], v[1]));
    const b = {
        id: bodyId++, rec, poly, c, verts, norms, area, rad,
        wv: verts.map(() => [0, 0]), wn: norms.map(() => [0, 0]), bb: [0, 0, 0, 0],
        x: wx, y: wy, a, vx, vy, w,
        invM: 1 / mass, invI: 1 / polyInertia(verts, mass),
        sleep: false, calm: 0, node: makeNode(rec, poly, c),
    };
    worldVerts(b);
    writeBody(b);
    b.node.style.willChange = 'transform';
    bodies.push(b);
    rec.bodies.add(b);
    return b;
}
function removeBody(b, toDust) {
    const i = bodies.indexOf(b);
    if (i >= 0) bodies.splice(i, 1);
    b.rec.bodies.delete(b);
    b.node.remove();
    if (toDust) dust(b.x, b.y, b.rec.accent, b.area);
    // whatever rested on it should notice
    for (const o of bodies) {
        if (o.sleep && o.bb[2] > b.bb[0] - 4 && o.bb[0] < b.bb[2] + 4 && o.bb[3] > b.bb[1] - 6 && o.bb[1] < b.bb[3] + 4) wakeBody(o);
    }
}
function wakeBody(b) { if (b.sleep) { b.sleep = false; b.calm = 0; b.node.style.willChange = 'transform'; } }
function capBodies() {
    while (bodies.length > MAX_SHARDS()) {
        let s = bodies[0];
        for (const b of bodies) if (b.area < s.area) s = b;
        removeBody(s, true);
    }
}
function dust(x, y, color, area) {
    if (still()) return;
    debris(x, y, color || '#9aa3b2', Math.max(3, Math.min(8, Math.round((area || 200) / 120))));
}

// Smash an element into shards.
function shatter(el, ix, speed, avx) {
    if (broken.has(el) || still()) return;
    const ch = window.__chomper;
    if (ch && ch.active && (el.id === 'avatar' || el.querySelector('#avatar'))) return;   // the chomper lives there
    const r = el.getBoundingClientRect();
    if (r.width < 20 || r.height < 10) return;
    const w = r.width, h = r.height;
    const n = Math.max(12, Math.min(28, Math.round((w * h) / 5200)));
    const lx = Math.max(4, Math.min(w - 4, ix - r.left));
    const cells = voronoi(w, h, lx, 0, n);
    const tpl = makeTemplate(el);
    const accent = getComputedStyle(el).getPropertyValue('--c').trim() || '#c6ff33';
    const rec = { el, tpl, accent, r0: { left: r.left, top: r.top }, w, h, bodies: new Set(), scope: el.classList.contains('scope'), n0: cells.length, at: performance.now() };
    broken.set(el, rec);
    const S = Math.min(1.6, speed / SMASH_V);
    for (const cell of cells) {
        const c = polyCentroid(cell.poly);
        const dx = c[0] - lx, dy = c[1], d = Math.hypot(dx, dy) || 1, f = 1 / (1 + d / 140);
        const sp = (260 + Math.random() * 380) * S * (0.45 + f);
        addBody(rec, cell.poly, r.left + c[0], r.top + c[1], 0,
            (dx / d) * sp + gauss() * 120 + avx * 0.25,
            (dy / d) * sp * 0.35 - (220 + Math.random() * 520) * S * (0.5 + (1 - f)),
            gauss() * 9);
    }
    el.style.visibility = 'hidden';
    scanPlatforms(true);
    capBodies();
    flash(r);
    debris(ix, r.top, accent, 16);
    pop(ix, r.top - 6, ['CRUNCH!', 'CLANG!', 'KRAK!', 'SMASH!', 'BONK!'][Math.floor(Math.random() * 5)], accent);
    shake(Math.min(14, 6 + speed / 220));
    window.dispatchEvent(new CustomEvent('anvil:shatter', { detail: { el, x: ix, y: r.top, rect: r } }));
    if (rec.scope) zap(ix, r.top, r, rec);
    wake();
}

// Break a shard into smaller shards around a world-space hit point.
function rebreak(b, hx, hy, speed, ivx, ivy) {
    if (!bodies.includes(b)) return;
    const c = Math.cos(-b.a), s = Math.sin(-b.a);
    const dx = hx - b.x, dy = hy - b.y;
    const lx = b.c[0] + dx * c - dy * s, ly = b.c[1] + dx * s + dy * c;
    const n = Math.max(2, Math.min(6, Math.round(b.area / 1400)));
    if (b.area < MIN_AREA * 2.2) { removeBody(b, true); return; }
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    for (const p of b.poly) { x1 = Math.min(x1, p[0]); x2 = Math.max(x2, p[0]); y1 = Math.min(y1, p[1]); y2 = Math.max(y2, p[1]); }
    const sig = Math.sqrt(b.area) * 0.35, sites = [];
    for (let k = 0, tries = 0; k < n && tries < 80; tries++) {
        const near = k < Math.ceil(n * 0.6);
        const x = near ? lx + gauss() * sig : x1 + Math.random() * (x2 - x1);
        const y = near ? ly + gauss() * sig : y1 + Math.random() * (y2 - y1);
        if (inConvex(b.poly, x, y)) { sites.push([x, y]); k++; }
    }
    if (sites.length < 2) { removeBody(b, true); return; }
    const cells = cellsInside(b.poly, sites);
    const cs = Math.cos(b.a), sn = Math.sin(b.a);
    const kick = Math.min(1.4, speed / 900);
    removeBody(b, false);
    for (const cell of cells) {
        const cc = polyCentroid(cell);
        const ox = cc[0] - b.c[0], oy = cc[1] - b.c[1];
        const wx = b.x + ox * cs - oy * sn, wy = b.y + ox * sn + oy * cs;
        const rx = wx - hx, ry = wy - hy, d = Math.hypot(rx, ry) || 1;
        const sp = (120 + Math.random() * 260) * kick;
        addBody(b.rec, cell, wx, wy, b.a,
            b.vx - b.w * (wy - b.y) + (rx / d) * sp + ivx * 0.25,
            b.vy + b.w * (wx - b.x) + (ry / d) * sp * 0.5 - (100 + Math.random() * 260) * kick + ivy * 0.1,
            b.w + gauss() * 6 * kick);
    }
    debris(hx, hy, b.rec.accent, 6);
    capBodies();
}

// ---- pile surface: the top of the shards at a screen x (or the floor)
function pileTopAt(x) {
    let top = Infinity;
    for (const b of bodies) {
        if (x < b.bb[0] || x > b.bb[2]) continue;
        const v = b.wv;
        for (let i = 0; i < v.length; i++) {
            const p = v[i], q = v[(i + 1) % v.length];
            if ((p[0] <= x && q[0] >= x) || (q[0] <= x && p[0] >= x)) {
                const t = q[0] === p[0] ? 0 : (x - p[0]) / (q[0] - p[0]);
                const y = p[1] + (q[1] - p[1]) * t;
                if (y < top) top = y;
            }
        }
    }
    return top;
}
function pileTopUnder(xa, xb) {
    let top = Infinity;
    for (let k = 0; k <= 4; k++) top = Math.min(top, pileTopAt(xa + ((xb - xa) * k) / 4));
    return top;
}
window.__anvilPile = {
    surfaceY(x) { const f = floorY(); return Math.min(f, pileTopAt(x)); },
    // For lava.js: hand over the shards touching the lava (lavaY(x) = the lava
    // surface at x, or Infinity where there's none). They leave the physics; the
    // caller animates the returned nodes (dissolving) and removes them.
    sinkInLava(lavaY) {
        const out = [];
        for (const b of bodies.slice()) {
            const ly = lavaY(b.x);
            if (!(ly < Infinity) || b.bb[3] < ly + 2) continue;
            const i = bodies.indexOf(b); if (i >= 0) bodies.splice(i, 1);
            b.rec.bodies.delete(b);
            out.push({ node: b.node, x: b.x, y: b.y, a: b.a, area: b.area, w: b.bb[2] - b.bb[0], h: b.bb[3] - b.bb[1],
                tx: b.x - b.rec.r0.left - b.c[0], ty: b.y - b.rec.r0.top - b.c[1] });
            for (const o of bodies) if (o.sleep && o.bb[2] > b.bb[0] - 4 && o.bb[0] < b.bb[2] + 4 && o.bb[3] > b.bb[1] - 6 && o.bb[1] < b.bb[3] + 4) wakeBody(o);
        }
        if (out.length) wake();
        return out;
    },
    get count() { return bodies.length; },
    // For the Aloft repair bot (src/escapees.js): what's broken, where the shards
    // are, and restoring one element at a time.
    broken() {
        return [...broken.values()].map((rec) => ({ el: rec.el, rect: rec.el.getBoundingClientRect(), n0: rec.n0 || 12, left: rec.bodies.size, accent: rec.accent, at: rec.at || 0 }));
    },
    shards() { return bodies.map((b) => ({ x: b.x, y: b.y, el: b.rec.el, area: b.area })); },
    restore(el) {
        const rec = broken.get(el);
        if (!rec) return false;
        for (const b of [...rec.bodies]) removeBody(b, false);
        rec.el.style.visibility = '';
        broken.delete(el);
        if (!still()) {
            rec.el.classList.remove('anvil-snap'); void rec.el.offsetWidth; rec.el.classList.add('anvil-snap');
            setTimeout(() => rec.el.classList.remove('anvil-snap'), 400);
        }
        scanPlatforms(true);
        wake();
        return true;
    },
    // For the chomper: take shards near a point (opaque items), and put them back later.
    takeNear(x, y, r) {
        const out = [];
        for (const b of bodies.slice()) {
            if (Math.hypot(b.x - x, b.y - y) > r + b.rad * 0.5) continue;
            out.push({ __shard: true, rec: b.rec, poly: b.poly, area: b.area });
            removeBody(b, false);
        }
        return out;
    },
    put(items, x, y, vx = 0, vy = 0) {
        if (!Array.isArray(items)) return 0;
        let n = 0;
        for (const it of items) {
            if (!it || !it.__shard || !broken.has(it.rec.el) || broken.get(it.rec.el) !== it.rec) continue;  // reset since
            const sp = 0.25 + Math.random() * 0.5;
            if (addBody(it.rec, it.poly, x + gauss() * 10, y + gauss() * 8, Math.random() * 6.28,
                vx + gauss() * Math.abs(vx || 300) * sp, vy + gauss() * Math.abs(vy || 300) * sp, gauss() * 10)) n++;
        }
        capBodies();
        wake();
        return n;
    },
};

// ---- rigid body solver
const contacts = [];
function addContact(A, B, nx, ny, px, py, depth, kin, mu = 0.55) {
    contacts.push({ A, B, nx, ny, px, py, depth, kin, jn: 0, jt: 0, mu });
}
function collide(A, B) {
    // SAT between two convex polygons (world verts / normals cached)
    let bestA = -Infinity, iA = -1;
    for (let i = 0; i < A.wn.length; i++) {
        const n = A.wn[i], p = A.wv[i];
        let m = Infinity;
        for (const v of B.wv) { const d = (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1]; if (d < m) m = d; }
        if (m > 0) return;
        if (m > bestA) { bestA = m; iA = i; }
    }
    let bestB = -Infinity, iB = -1;
    for (let i = 0; i < B.wn.length; i++) {
        const n = B.wn[i], p = B.wv[i];
        let m = Infinity;
        for (const v of A.wv) { const d = (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1]; if (d < m) m = d; }
        if (m > 0) return;
        if (m > bestB) { bestB = m; iB = i; }
    }
    let ref, inc, ri, flip;
    if (bestB > bestA + 0.1) { ref = B; inc = A; ri = iB; flip = false; } else { ref = A; inc = B; ri = iA; flip = true; }
    const n = ref.wn[ri], p = ref.wv[ri];
    const found = [];
    for (const v of inc.wv) {
        const d = (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1];
        if (d < 0.5 && inConvex(ref.wv, v[0], v[1])) found.push([v[0], v[1], -d]);
    }
    if (!found.length) {
        // edge-edge overlap with no vertex inside: use the incident's deepest vertex
        let dv = null, dd = Infinity;
        for (const v of inc.wv) { const d = (v[0] - p[0]) * n[0] + (v[1] - p[1]) * n[1]; if (d < dd) { dd = d; dv = v; } }
        if (!dv || dd > 0.5) return;
        found.push([dv[0], dv[1], -dd]);
    }
    found.sort((a, b) => b[2] - a[2]);
    // normal points from B toward A (pushes A along +n)
    const nx = flip ? -n[0] : n[0], ny = flip ? -n[1] : n[1];
    for (let k = 0; k < Math.min(2, found.length); k++) addContact(A, B, nx, ny, found[k][0], found[k][1], Math.max(0, found[k][2]), null);
}
function collideBox(A, x1, y1, x2, y2, kvx, kvy) {
    // body A vs a kinematic axis-aligned box (the anvil / the cat)
    if (A.bb[2] < x1 || A.bb[0] > x2 || A.bb[3] < y1 || A.bb[1] > y2) return;
    for (const v of A.wv) {
        if (v[0] <= x1 || v[0] >= x2 || v[1] <= y1 || v[1] >= y2) continue;
        // push out along the shallowest side
        const dl = v[0] - x1, dr = x2 - v[0], dt = v[1] - y1, db = y2 - v[1];
        const m = Math.min(dl, dr, dt, db);
        let nx = 0, ny = 0;
        if (m === dt) ny = -1; else if (m === db) ny = 1; else if (m === dl) nx = -1; else nx = 1;
        addContact(A, null, nx, ny, v[0], v[1], m, { vx: kvx, vy: kvy });
    }
}
function solveContact(c, h) {
    const A = c.A, B = c.B;
    const rax = c.px - A.x, ray = c.py - A.y;
    let vax = A.vx - A.w * ray, vay = A.vy + A.w * rax;
    let vbx = 0, vby = 0, rbx = 0, rby = 0;
    const bDyn = B && !B.sleep;
    if (B) { rbx = c.px - B.x; rby = c.py - B.y; vbx = B.sleep ? 0 : B.vx - B.w * rby; vby = B.sleep ? 0 : B.vy + B.w * rbx; }
    else if (c.kin) { vbx = c.kin.vx; vby = c.kin.vy; }
    const rvx = vax - vbx, rvy = vay - vby;
    const vn = rvx * c.nx + rvy * c.ny;
    const raN = rax * c.ny - ray * c.nx, rbN = rbx * c.ny - rby * c.nx;
    let k = A.invM + raN * raN * A.invI;
    if (bDyn) k += B.invM + rbN * rbN * B.invI;
    const e = vn < -220 ? 0.1 : 0;
    let dj = (-(1 + e) * vn) / k;
    const nj = Math.max(c.jn + dj, 0); dj = nj - c.jn; c.jn = nj;
    let ix = dj * c.nx, iy = dj * c.ny;
    // friction
    const tx = -c.ny, ty = c.nx;
    const vt = rvx * tx + rvy * ty;
    const raT = rax * ty - ray * tx, rbT = rbx * ty - rby * tx;
    let kt = A.invM + raT * raT * A.invI;
    if (bDyn) kt += B.invM + rbT * rbT * B.invI;
    let djt = -vt / kt;
    const lim = c.mu * c.jn;
    const nt = Math.max(-lim, Math.min(lim, c.jt + djt)); djt = nt - c.jt; c.jt = nt;
    ix += djt * tx; iy += djt * ty;
    A.vx += ix * A.invM; A.vy += iy * A.invM; A.w += (rax * iy - ray * ix) * A.invI;
    if (bDyn) { B.vx -= ix * B.invM; B.vy -= iy * B.invM; B.w -= (rbx * iy - rby * ix) * B.invI; }
}

let lastFloor = 0, lastPileSY = (window.__sy ? window.__sy() : window.scrollY);
function stepPile(dt) {
    if (!bodies.length) return;
    if (resetting) { stepReset(dt); return; }
    const fy = floorY();
    if (Math.abs(fy - lastFloor) > 1 || W !== stepPile.W) { bodies.forEach(wakeBody); lastFloor = fy; stepPile.W = W; }
    // a fast scroll jostles the pile
    const sy = (window.__sy ? window.__sy() : window.scrollY), ds = sy - lastPileSY; lastPileSY = sy;
    if (Math.abs(ds) > 40 && !still()) {
        const kick = Math.min(280, Math.abs(ds) * 1.6);
        for (const b of bodies) {
            if (Math.random() < 0.5) continue;
            wakeBody(b); b.vy -= kick * (0.4 + Math.random() * 0.6); b.vx += gauss() * kick * 0.3; b.w += gauss() * 3;
        }
    }
    // kinematic movers: the anvil (and the cat, if it says where it is)
    const movers = [];
    if (A.mode !== 'home' && A.mode !== 'fly-home') {
        const bx = box();
        const moving = A.mode === 'held' || A.mode === 'air';
        movers.push([bx.x1 + bx.w * 0.06, bx.y1 + bx.h * 0.12, bx.x2 - bx.w * 0.06, bx.y2, moving ? A.vx : 0, moving ? A.vy : 0, moving && Math.hypot(A.vx, A.vy) > 40]);
    }
    const cat = window.__cat2d && window.__cat2d.cat;
    if (cat && Number.isFinite(cat.x) && Number.isFinite(cat.y) && cat.y > 0) {
        const k = (window.__cat2d.k || 1), cw = 22 * k, ch = 58 * k;
        movers.push([cat.x - cw / 2, cat.y - ch, cat.x + cw / 2, cat.y - 2, cat.vx || 0, cat.vy || 0, Math.hypot(cat.vx || 0, cat.vy || 0) > 60]);
    }
    for (const m of movers) {
        if (!m[6]) continue;
        for (const b of bodies) if (b.sleep && b.bb[2] > m[0] && b.bb[0] < m[2] && b.bb[3] > m[1] && b.bb[1] < m[3]) wakeBody(b);
    }
    const SUB = 2, h = dt / SUB;
    const landCrack = [];
    for (let s = 0; s < SUB; s++) {
        for (const b of bodies) {
            if (b.sleep) continue;
            b.vy += G * 0.9 * h;
            b.vx *= 1 - 0.4 * h; b.w *= 1 - 1.2 * h;
        }
        contacts.length = 0;
        // floor + walls
        for (const b of bodies) {
            if (b.sleep) continue;
            for (const v of b.wv) {
                if (v[1] > fy) addContact(b, null, 0, -1, v[0], v[1], v[1] - fy, { vx: 0, vy: 0 });
                if (v[0] < 0) { addContact(b, null, 1, 0, v[0], v[1], -v[0], { vx: 0, vy: 0 }, 0.05); if (b.bb[1] < fy - H * 0.15) b.vx += 260 * h; }
                else if (v[0] > W) { addContact(b, null, -1, 0, v[0], v[1], v[0] - W, { vx: 0, vy: 0 }, 0.05); if (b.bb[1] < fy - H * 0.15) b.vx -= 260 * h; }
            }
        }
        // body pairs: sweep and prune on x
        const order = bodies.slice().sort((p, q) => p.bb[0] - q.bb[0]);
        for (let i = 0; i < order.length; i++) {
            const a = order[i];
            for (let j = i + 1; j < order.length; j++) {
                const b = order[j];
                if (b.bb[0] > a.bb[2]) break;
                if (a.sleep && b.sleep) continue;
                if (b.bb[1] > a.bb[3] || b.bb[3] < a.bb[1]) continue;
                // the awake one is A; a sleeping partner acts as static
                if (a.sleep) collide(b, a); else collide(a, b);
            }
        }
        for (const m of movers) for (const b of bodies) if (!b.sleep) collideBox(b, m[0], m[1], m[2], m[3], m[4], m[5]);
        // big pieces crack when they land hard, so the rubble lies flatter
        for (const c of contacts) {
            if (c.A.area > 6500 && !c.A.cracked && (c.A.vx * c.nx + c.A.vy * c.ny) < -320 && (!c.B || c.B.sleep)) { c.A.cracked = true; landCrack.push([c.A, c.px, c.py]); }
        }
        // wake sleepers that get hit hard
        for (const c of contacts) {
            if (c.B && c.B.sleep) {
                const vn = (c.A.vx * c.nx + c.A.vy * c.ny);
                if (vn < -90) wakeBody(c.B);
            }
        }
        for (let it = 0; it < 9; it++) for (const c of contacts) solveContact(c, h);
        // resting contact: bleed off the jitter
        for (const c of contacts) { c.A.nc = (c.A.nc || 0) + 1; }
        for (const b of bodies) {
            if (b.sleep) continue;
            if (b.nc >= 2 && Math.hypot(b.vx, b.vy) < 70) { b.vx *= 0.86; b.vy *= 0.86; b.w *= 0.8; }
            b.nc = 0;
        }
        // position projection (no energy added): push overlapping pieces apart
        for (const c of contacts) {
            const pen = c.depth - 0.6;
            if (pen <= 0) continue;
            const A = c.A, B = c.B, bDyn = B && !B.sleep;
            const tot = A.invM + (bDyn ? B.invM : 0);
            const m = Math.min(pen * 0.45, 6) / tot;
            A.x += c.nx * m * A.invM; A.y += c.ny * m * A.invM;
            if (bDyn) { B.x -= c.nx * m * B.invM; B.y -= c.ny * m * B.invM; }
        }
        for (const b of bodies) {
            if (b.sleep) continue;
            const sp = Math.hypot(b.vx, b.vy);
            if (sp > 2600) { b.vx *= 2600 / sp; b.vy *= 2600 / sp; }
            b.w = Math.max(-30, Math.min(30, b.w));
            b.x += b.vx * h; b.y += b.vy * h; b.a += b.w * h;
            worldVerts(b);
        }
    }
    // sleep + draw
    const crumble = [];
    for (const b of bodies.slice()) {
        if (b.sleep) continue;
        if (Math.hypot(b.vx, b.vy) < 30 && Math.abs(b.w) < 0.7) {
            b.calm += dt;
            if (b.calm > 0.35) {
                // keep the pile low: pieces that come to rest too high crumble further
                if (b.bb[1] < fy - H * 0.3 && !still()) { crumble.push(b); continue; }
                b.sleep = true; b.vx = b.vy = b.w = 0; writeBody(b); b.node.style.willChange = '';
            }
        }
        else b.calm = 0;
        // anything that escaped (shouldn't happen) is recovered as dust
        if (b.y > H + 400 || b.x < -400 || b.x > W + 400) { removeBody(b, false); continue; }
        writeBody(b);
    }
    // anything that stays above the pile's height cap for a moment crumbles
    const cap = fy - H * 0.3;
    for (const b of bodies) {
        if (b.bb[1] < cap) { b.highT = (b.highT || 0) + dt; if (b.highT > 0.6 && !crumble.includes(b)) crumble.push(b); }
        else b.highT = 0;
    }
    if (!still()) {
        crumble.sort((p, q) => p.bb[1] - q.bb[1]);    // highest first
        for (const b of crumble.slice(0, 3)) {
            if (b.area < MIN_AREA * 3) removeBody(b, true);
            else { rebreak(b, b.x + gauss() * 6, b.bb[1] + 4, 420, 0, 0); }
        }
        for (const [b, x, y] of landCrack.slice(0, 2)) if (bodies.includes(b)) rebreak(b, x, y, 520, 0, 0);
        // there's only so much room in the bottom band: crush the oldest pieces to dust
        let total = 0;
        for (const b of bodies) total += b.area;
        const budget = W * H * 0.3 * 0.6;
        for (let k = 0; k < 4 && total > budget && bodies.length; k++) {
            let old = null;
            for (const b of bodies) if (!old || b.id < old.id) old = b;
            total -= old.area;
            removeBody(old, true);
        }
    }
}
function pileAwake() { return bodies.some((b) => !b.sleep) || !!resetting; }

// ---- Reset: fly every shard home, restore the elements, anvil goes home
function siteReset() {
    if (still() || !bodies.length) { restoreAll(); goHome(); return; }
    const recs = [...broken.values()];
    const items = [];
    for (const b of bodies) {
        const r0 = b.rec.r0;
        const tx0 = b.x - r0.left - b.c[0], ty0 = b.y - r0.top - b.c[1];
        const a0 = b.a - Math.round(b.a / (Math.PI * 2)) * Math.PI * 2;
        items.push({ b, tx0, ty0, a0, delay: Math.random() * 0.25 });
    }
    resetting = { t: 0, t0: performance.now(), items, recs };
    goHome();
    wake();
}
function stepReset(dt) {
    const R = resetting;
    R.t = (performance.now() - R.t0) / 1000;   // wall clock: always finishes on time
    const DUR = 0.7;
    let done = true;
    for (const it of R.items) {
        const rec = it.b.rec, r = rec.el.getBoundingClientRect();
        const tx = r.left - rec.r0.left, ty = r.top - rec.r0.top;
        const u = Math.max(0, Math.min(1, (R.t - it.delay) / DUR));
        if (u < 1) done = false;
        const e = backOut(u), lift = Math.sin(u * Math.PI) * -60;
        const x = it.tx0 + (tx - it.tx0) * e, y = it.ty0 + (ty - it.ty0) * e + lift, a = it.a0 * (1 - e);
        it.b.node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${a.toFixed(3)}rad)`;
    }
    if (done) { resetting = null; restoreAll(true); }
}
function backOut(u) { const c = 1.5; return 1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2); }
function restoreAll(snap) {
    for (const b of bodies) b.node.remove();
    bodies.length = 0;
    resetting = null;
    for (const rec of broken.values()) {
        rec.el.style.visibility = '';
        if (snap && !still()) {
            rec.el.classList.remove('anvil-snap'); void rec.el.offsetWidth; rec.el.classList.add('anvil-snap');
            setTimeout(() => rec.el.classList.remove('anvil-snap'), 400);
            const r = rec.el.getBoundingClientRect();
            if (r.bottom > 0 && r.top < H) debris(r.left + r.width / 2, r.top + r.height / 2, '#ffffff', 10, true);
        }
    }
    broken.clear();
    scanPlatforms(true);
    zaps.length = 0; sparks.length = 0;
}
window.addEventListener('site:reset', siteReset);

// ------------------------------------------------------------------ electricity
// When the anvil hits the oscilloscope: branching lightning arcs out to nearby
// things and the anvil, sparks spray and bounce, BZZZT!, and the scope glitches.
const fx = document.createElement('canvas');
fx.className = 'anvil-fx';
fx.setAttribute('aria-hidden', 'true');
document.body.appendChild(fx);
const fxc = fx.getContext('2d');
let fxOn = false;
const zaps = [], sparks = [];
function sizeFx() {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    fx.width = Math.round(W * d); fx.height = Math.round(H * d);
    fx.style.width = W + 'px'; fx.style.height = H + 'px';
    fxc.setTransform(d, 0, 0, d, 0, 0);
}
function zap(x, y, rect, rec) {
    if (still()) return;
    if (!fxOn) { sizeFx(); fx.style.display = 'block'; fxOn = true; }
    zaps.push({ x, y, rect, rec, t: 0, dur: 1.9, bolts: [], next: 0 });
    for (let i = 0; i < 46; i++) spark(x + gauss() * 20, y + gauss() * 8, 1.4);
    const scope = document.querySelector('.scope');
    if (scope) { scope.classList.remove('scope-zap'); void scope.offsetWidth; scope.classList.add('scope-zap'); setTimeout(() => scope.classList.remove('scope-zap'), 1100); }
    window.dispatchEvent(new CustomEvent('scope:zap', { detail: { x, y } }));
    window.dispatchEvent(new CustomEvent('anvil:zap', { detail: { x, y, radius: 240 } }));
    pop(x, y - 18, 'BZZZT!', '#33d6ff');
    const f = document.createElement('div');
    f.className = 'anvil-zapflash';
    document.body.appendChild(f);
    f.animate([{ opacity: 0.55 }, { opacity: 0 }, { opacity: 0.3 }, { opacity: 0 }], { duration: 320, easing: 'steps(4)' }).onfinish = () => f.remove();
    shake(8);
    wake();
}
function spark(x, y, power = 1) {
    const a = -Math.PI / 2 + gauss() * 1.6, sp = (220 + Math.random() * 560) * power;
    sparks.push({ x, y, px: x, py: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.35 + Math.random() * 0.6, t: 0,
        col: ['#ffffff', '#33d6ff', '#ffe14d', '#bff4ff'][Math.floor(Math.random() * 4)] });
}
function jagged(x1, y1, x2, y2, rough, depth, out) {
    if (depth === 0) { out.push([x2, y2]); return; }
    const mx = (x1 + x2) / 2 + gauss() * rough, my = (y1 + y2) / 2 + gauss() * rough;
    jagged(x1, y1, mx, my, rough / 2, depth - 1, out);
    jagged(mx, my, x2, y2, rough / 2, depth - 1, out);
}
function makeBolts(z) {
    const bolts = [];
    const src = [[z.x, z.y]];
    if (z.rect) {
        const r = z.rect;
        for (let i = 0; i < 3; i++) src.push([r.left + Math.random() * r.width, Math.random() < 0.5 ? r.top : r.top + Math.random() * r.height]);
    }
    if (z.rec && z.rec.bodies.size) {
        const arr = [...z.rec.bodies];
        for (let i = 0; i < 3; i++) { const b = arr[Math.floor(Math.random() * arr.length)]; src.push([b.x, b.y]); }
    }
    const targets = [];
    const bx = box();
    if (A.mode !== 'home') targets.push([bx.x1 + bx.w * (0.2 + Math.random() * 0.6), bx.y1 + bx.h * 0.3]);
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    for (const p of plats) {
        const t = pTop(p, sy);
        if (t < 0 || t > H) continue;
        const px = Math.max(p.x1, Math.min(p.x2, z.x));
        if (Math.hypot(px - z.x, t - z.y) < 360) targets.push([p.x1 + Math.random() * (p.x2 - p.x1), t + Math.random() * 20]);
    }
    for (let i = 0; i < 3; i++) { const a = Math.random() * Math.PI * 2, d = 90 + Math.random() * 180; targets.push([z.x + Math.cos(a) * d, z.y + Math.sin(a) * d]); }
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
        const s = src[Math.floor(Math.random() * src.length)], t = targets[Math.floor(Math.random() * targets.length)];
        const len = Math.hypot(t[0] - s[0], t[1] - s[1]);
        const pts = [[s[0], s[1]]];
        jagged(s[0], s[1], t[0], t[1], Math.min(70, len * 0.22), 5, pts);
        const branches = [];
        for (let k = 0; k < 2; k++) {
            const m = pts[2 + Math.floor(Math.random() * (pts.length - 4))];
            if (!m) continue;
            const a = Math.atan2(t[1] - s[1], t[0] - s[0]) + gauss() * 1.2, d = len * (0.15 + Math.random() * 0.25);
            const bp = [[m[0], m[1]]];
            jagged(m[0], m[1], m[0] + Math.cos(a) * d, m[1] + Math.sin(a) * d, d * 0.25, 3, bp);
            branches.push(bp);
        }
        bolts.push({ pts, branches, w: 1.2 + Math.random() * 1.6, col: Math.random() < 0.5 ? '#33d6ff' : (Math.random() < 0.5 ? '#ffe14d' : '#bff4ff') });
        // a spark where it lands
        if (Math.random() < 0.6) spark(t[0], t[1], 0.6);
    }
    return bolts;
}
function strokePath(pts) {
    fxc.beginPath(); fxc.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) fxc.lineTo(pts[i][0], pts[i][1]);
    fxc.stroke();
}
function stepFx(dt) {
    if (!fxOn) return;
    const fy = floorY();
    fxc.clearRect(0, 0, W, H);
    fxc.lineCap = 'round'; fxc.lineJoin = 'round';
    for (let i = zaps.length - 1; i >= 0; i--) {
        const z = zaps[i];
        z.t += dt; z.next -= dt;
        if (z.t > z.dur) { zaps.splice(i, 1); continue; }
        const life = 1 - z.t / z.dur;
        if (z.next <= 0) { z.next = 0.045 + Math.random() * 0.05; z.bolts = Math.random() < 0.25 + life * 0.75 ? makeBolts(z) : []; }
        if (Math.random() < 0.15 * life) spark(z.x + gauss() * 30, z.y, 0.8);
        if (z.rec && Math.random() < 0.3 * life && z.rec.bodies.size) { const arr = [...z.rec.bodies]; const b = arr[Math.floor(Math.random() * arr.length)]; spark(b.x, b.y, 0.5); }
        for (const bolt of z.bolts) {
            // glow, then a white core
            fxc.globalAlpha = 0.35 + 0.65 * life;
            fxc.strokeStyle = bolt.col; fxc.lineWidth = bolt.w * 4; fxc.shadowColor = bolt.col; fxc.shadowBlur = 14;
            strokePath(bolt.pts);
            for (const br of bolt.branches) strokePath(br);
            fxc.shadowBlur = 0;
            fxc.strokeStyle = '#ffffff'; fxc.lineWidth = bolt.w;
            strokePath(bolt.pts);
            fxc.lineWidth = bolt.w * 0.6;
            for (const br of bolt.branches) strokePath(br);
        }
        fxc.globalAlpha = 1;
    }
    // sparks: gravity, bounce on the floor and on platform tops
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.t += dt;
        if (s.t > s.life) { sparks.splice(i, 1); continue; }
        s.px = s.x; s.py = s.y;
        s.vy += G * 0.45 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt;
        if (s.y > fy) { s.y = fy; s.vy = -Math.abs(s.vy) * 0.45; s.vx *= 0.7; }
        else if (s.vy > 0) {
            for (const p of plats) {
                const t = pTop(p, sy);
                if (s.x > p.x1 && s.x < p.x2 && s.py <= t && s.y >= t) { s.y = t; s.vy = -Math.abs(s.vy) * 0.45; s.vx *= 0.75; break; }
            }
        }
        if (s.x < 0 || s.x > W) s.vx = -s.vx;
        const k = 1 - s.t / s.life;
        fxc.globalAlpha = k;
        fxc.strokeStyle = s.col; fxc.lineWidth = 2;
        fxc.beginPath(); fxc.moveTo(s.px - s.vx * 0.012, s.py - s.vy * 0.012); fxc.lineTo(s.x, s.y); fxc.stroke();
        fxc.fillStyle = '#ffffff'; fxc.fillRect(s.x - 1, s.y - 1, 2, 2);
    }
    fxc.globalAlpha = 1;
    if (!zaps.length && !sparks.length) { fxc.clearRect(0, 0, W, H); fx.style.display = 'none'; fxOn = false; }
}

// ------------------------------------------------------------------ juice
function pop(x, y, text, color) {
    const d = document.createElement('div');
    d.className = 'anvil-pop';
    d.textContent = text;
    d.style.left = x + 'px'; d.style.top = y + 'px';
    d.style.color = color || '#ffe14d';
    document.body.appendChild(d);
    d.animate([
        { transform: 'translate(-50%, -50%) scale(0.4) rotate(-8deg)', opacity: 1 },
        { transform: 'translate(-50%, -120%) scale(1.25) rotate(4deg)', opacity: 1, offset: 0.25 },
        { transform: 'translate(-50%, -190%) scale(1) rotate(-2deg)', opacity: 0 },
    ], { duration: 900, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = () => d.remove();
}
function debris(x, y, color, n, sparkle) {
    for (let i = 0; i < n; i++) {
        const p = document.createElement('div');
        p.className = 'anvil-bit';
        const c = sparkle ? ['#ffffff', '#c6ff33', '#33d6ff'][i % 3] : (i % 3 === 0 ? '#9aa3b2' : i % 3 === 1 ? color : '#3b3f4a');
        p.style.background = c;
        const s = sparkle ? 4 : 4 + (i % 3) * 2;
        p.style.width = p.style.height = s + 'px';
        p.style.left = x + 'px'; p.style.top = y + 'px';
        document.body.appendChild(p);
        const a = sparkle ? (i / n) * Math.PI * 2 : -Math.PI / 2 + gauss() * 1.4;
        const d = (sparkle ? 30 : 40) + Math.random() * 70;
        p.animate([
            { transform: 'translate(-50%,-50%)', opacity: 1 },
            { transform: `translate(${Math.cos(a) * d - 3}px, ${Math.sin(a) * d + (sparkle ? 0 : 40)}px)`, opacity: 0 },
        ], { duration: 420 + Math.random() * 260, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => p.remove();
    }
}
function flash(r) {
    const f = document.createElement('div');
    f.className = 'anvil-flash';
    Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    document.body.appendChild(f);
    f.animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 180, easing: 'ease-out' }).onfinish = () => f.remove();
}
let shakeT = 0, shakeAmp = 0;
const mainEl = document.querySelector('main');
function shake(amp) { if (still()) return; shakeAmp = Math.max(shakeAmp, amp); shakeT = 0.32; }
function stepShake(dt) {
    if (!mainEl) return;
    if (shakeT <= 0) { if (mainEl.style.translate) mainEl.style.translate = ''; return; }
    shakeT -= dt;
    const k = Math.max(0, shakeT / 0.32) * shakeAmp;
    mainEl.style.translate = `${(Math.random() * 2 - 1) * k}px ${(Math.random() * 2 - 1) * k}px`;
    if (shakeT <= 0) { mainEl.style.translate = ''; shakeAmp = 0; }
}

// ------------------------------------------------------------------ physics
function box() {
    const w = A.size, h = A.size * ASPECT;
    return { x1: A.x - w / 2, y1: A.y - h, x2: A.x + w / 2, y2: A.y, w, h };
}
function impact(speed) {
    const b = box();
    window.dispatchEvent(new CustomEvent('anvil:impact', {
        detail: { x: b.x1, y: b.y1, w: b.w, h: b.h, vx: A.vx, vy: A.vy, speed },
    }));
}
function land(plat, speed) {
    A.plat = plat;
    A.mode = 'rest';
    A.vy = 0; A.vx *= 0.2;
    A.offX = plat && plat !== PILE ? A.x - plat.x1 : 0;
    A.spinV = 0; A.settle = 1;
    if (speed > THUD_V) {
        impact(speed);
        const b = box();
        debris(A.x, b.y2, '#9aa3b2', 8);
        shake(Math.min(9, 3 + speed / 300));
        if (speed > 900) pop(A.x, b.y1 - 4, ['CLANG!', 'THUD!', 'DONK!'][Math.floor(Math.random() * 3)], '#ffe14d');
    }
}

const PILE = { pile: true };
let prevSY = (window.__sy ? window.__sy() : window.scrollY);
function stepPhysics(dt) {
    const sy = (window.__sy ? window.__sy() : window.scrollY);
    const psy = prevSY;        // scroll position last frame (for swept collision)
    prevSY = sy;
    const fy = floorY();
    const target = FLY_SIZE();
    if (A.mode !== 'home' && A.mode !== 'fly-home') A.size += (target - A.size) * Math.min(1, dt * 10);

    if (A.mode === 'held') {
        const h = A.held;
        const tx = h.px - h.dx, ty = h.py - h.dy;
        const k = 170, c = 15;
        A.vx += ((tx - A.x) * k - A.vx * c) * dt;
        A.vy += ((ty - A.y) * k - A.vy * c) * dt;
        A.x += A.vx * dt; A.y += A.vy * dt;
        // swing like a heavy pendulum, a slow turn in 3D
        A.tiltV += (-A.vx * 0.0011 - A.tilt) * 30 * dt - A.tiltV * 6 * dt;
        A.tilt += A.tiltV * dt;
        A.yaw += dt * 0.6;
        clampView(true);
        A.dirty = true;
        return;
    }

    if (A.mode === 'air') {
        const b0 = box();
        A.vy += G * dt;
        A.vy = Math.min(A.vy, 4200);
        const nx = A.x + A.vx * dt, ny = A.y + A.vy * dt;
        A.spin += A.spinV * dt;
        A.tilt *= Math.pow(0.2, dt);
        // walls
        const half = A.size / 2;
        let x = nx;
        if (x - half < 0) { x = half; A.vx = Math.abs(A.vx) * 0.35; A.spinV *= -0.6; }
        if (x + half > W) { x = W - half; A.vx = -Math.abs(A.vx) * 0.35; A.spinV *= -0.6; }
        // ceiling: never leave the top of the viewport
        const h = A.size * ASPECT;
        let y = ny;
        if (y - h < 2 && A.vy < 0) { y = h + 2; A.vy = Math.abs(A.vy) * 0.15; }
        // the chomper (Bruno's avatar come alive) is a solid body: bounce off it
        const ch = window.__chomper;
        if (ch && ch.active && ch.w > 0) {
            const nx1 = x - half, nx2 = x + half, ny1 = y - h, ny2 = y;
            if (nx2 > ch.x && nx1 < ch.x + ch.w && ny2 > ch.y && ny1 < ch.y + ch.h) {
                const speed = Math.hypot(A.vx, A.vy);
                if (b0.y2 <= ch.y + 6 && A.vy > 0) {
                    y = ch.y;
                    if (A.vy > 420) { A.vy = -A.vy * 0.38; A.vx *= 0.7; }
                    else { A.vy = -140; A.vx = (A.x < ch.x + ch.w / 2 ? -1 : 1) * 260; }   // slow: roll off the nearer side
                }
                else if (b0.y1 >= ch.y + ch.h - 6 && A.vy < 0) { y = ch.y + ch.h + h; A.vy = Math.abs(A.vy) * 0.3; }
                else if (A.x < ch.x + ch.w / 2) { x = ch.x - half; A.vx = -Math.abs(A.vx) * 0.45 - 120; }
                else { x = ch.x + ch.w + half; A.vx = Math.abs(A.vx) * 0.45 + 120; }
                A.spinV += gauss() * 3;
                if (speed > 200) { A.x = x; A.y = y; impact(speed); shake(Math.min(8, 2 + speed / 400)); }
            }
        }
        // swept platform collision (falling only): crossed a platform top this frame?
        if (A.vy > 0) {
            let hit = null, hitTop = Infinity;
            const tbB = topbarBottom();
            for (const p of plats) {
                const t1 = pTop(p, sy), t0 = pTop(p, psy);
                if (t1 < tbB + 4 || t1 > fy) continue;
                const ox = Math.min(x + half * 0.7, p.x2) - Math.max(x - half * 0.7, p.x1);
                if (ox < Math.min(A.size * 0.35, (p.x2 - p.x1) * 0.6)) continue;
                if (b0.y2 <= t0 + 1 && y >= t1 && t1 < hitTop) { hit = p; hitTop = t1; }
            }
            if (hit) {
                const speed = A.vy;
                if (speed >= SMASH_V && !still() && !hit.noBreak) {
                    // smash it and keep falling through, slowed down
                    A.x = x; A.y = hitTop;
                    impact(speed);
                    shatter(hit.el, x, speed, A.vx);
                    A.vy = speed * 0.42; A.spinV += gauss() * 3;
                    A.dirty = true;
                    return;
                }
                A.x = x; A.y = hitTop;
                if (hit.el.classList.contains('scope') && speed > 260) zap(x, hitTop, hit.el.getBoundingClientRect(), null);
                if (speed > 700) { // a small heavy bounce before settling
                    A.vy = -speed * 0.12; A.vx *= 0.5;
                    impact(speed);
                    debris(A.x, A.y, '#9aa3b2', 6);
                    shake(3 + speed / 400);
                    A.dirty = true; return;
                }
                land(hit, speed);
                A.dirty = true;
                return;
            }
        }
        // the shard pile
        if (A.vy > 0 && bodies.length) {
            const pt = pileTopUnder(x - half * 0.6, x + half * 0.6);
            if (pt < fy && b0.y2 <= pt + 8 && y >= pt) {
                const speed = A.vy;
                if (speed >= REBREAK_V && !still()) {
                    // crunch into the pile: break what's under it, keep sinking
                    const under = bodies.filter((b) => b.bb[2] > x - half * 0.6 && b.bb[0] < x + half * 0.6 && b.bb[1] < pt + 30);
                    under.sort((p, q) => p.bb[1] - q.bb[1]);
                    for (const b of under.slice(0, 3)) rebreak(b, Math.max(b.bb[0], Math.min(b.bb[2], x)), pt + 4, speed, A.vx, A.vy);
                    A.x = x; A.y = pt;
                    A.vy = speed * 0.45;
                    impact(speed);
                    shake(Math.min(10, 4 + speed / 300));
                    if (Math.random() < 0.5) pop(x, pt - A.size * ASPECT, ['CRUNCH!', 'KRSH!', 'CRACK!'][Math.floor(Math.random() * 3)], '#ffe14d');
                    A.dirty = true;
                    return;
                }
                A.x = x; A.y = pt;
                land(PILE, speed);
                A.dirty = true;
                return;
            }
        }
        // floor
        if (y >= fy) {
            const speed = A.vy;
            A.x = x; A.y = fy;
            if (speed > 900) { A.vy = -speed * 0.14; A.vx *= 0.5; impact(speed); shake(4 + speed / 350); debris(A.x, fy, '#9aa3b2', 10); pop(A.x, fy - A.size * ASPECT - 6, 'THUD!', '#ffe14d'); }
            else land(null, speed);
            A.dirty = true;
            return;
        }
        A.x = x; A.y = y;
        A.dirty = true;
    }

    if (A.mode === 'rest') {
        // settle the spin back upright
        A.spin += (Math.round(A.spin / (Math.PI * 2)) * Math.PI * 2 - A.spin) * Math.min(1, dt * 14);
        A.tilt += (0 - A.tilt) * Math.min(1, dt * 10);
        if (A.plat === PILE) {
            // sit on the shards; if they slide away, fall
            const half = A.size / 2, t = pileTopUnder(A.x - half * 0.6, A.x + half * 0.6);
            if (!Number.isFinite(t) || t >= fy - 0.5) { A.plat = null; A.y = fy; }
            else if (t > A.y + 3) startFall();
            else A.y = t;
            A.x = Math.max(half, Math.min(W - half, A.x));
        } else if (A.plat) {
            if (broken.has(A.plat.el) || A.plat.el.offsetParent === null) { startFall(); return; }
            // ride the element as the page scrolls
            const p = plats.find((q) => q.el === A.plat.el) || A.plat;
            A.plat = p;
            const t = pTop(p, sy);
            A.y = t;
            A.x = Math.max(p.x1 + 4, Math.min(p.x2 - 4, p.x1 + A.offX));
            // scrolled off the bottom: drop onto the floor; off the top / under the bar: fall
            if (t > fy) { A.plat = null; A.y = fy; }
            else if (t - A.size * ASPECT < topbarBottom()) { startFall(); }
        } else {
            A.y = fy;
            // don't hide behind the bottom-right controls: slide out from under them
            for (const ob of document.querySelectorAll('.corner-controls, .site-reset')) {
                const r = ob.getBoundingClientRect(), half = A.size / 2;
                if (r.width && A.x + half > r.left && A.x - half < r.right && fy > r.top) {
                    const tx = (A.x < r.left + r.width / 2) ? r.left - half - 4 : r.right + half + 4;
                    A.x += (tx - A.x) * Math.min(1, dt * 8);
                    A.dirty = true;
                }
            }
            A.x = Math.max(A.size / 2, Math.min(W - A.size / 2, A.x));
        }
        if (sy !== psy) A.dirty = true;
    }
}
function startFall(vy = 0) { A.mode = 'air'; A.plat = null; A.vy = vy; wake(); }
function clampView(soft) {
    const half = A.size / 2, h = A.size * ASPECT;
    if (A.x < half) { A.x = half; if (soft) A.vx = 0; }
    if (A.x > W - half) { A.x = W - half; if (soft) A.vx = 0; }
    if (A.y - h < 2) { A.y = h + 2; if (soft) A.vy = Math.max(0, A.vy); }
    if (A.y > floorY()) { A.y = floorY(); if (soft) A.vy = Math.min(0, A.vy); }
}

// fly back home along an arc
function goHome() {
    if (A.mode === 'home') return;
    A.held = null;
    document.documentElement.classList.remove('anvil-dragging');
    A.flyFrom = { x: A.x, y: A.y, size: A.size, spin: A.spin };
    A.flyT = 0;
    A.mode = 'fly-home';
    A.plat = null;
    wake();
}
function stepFlyHome(dt) {
    A.flyT += dt / 0.75;
    const u = Math.min(1, A.flyT);
    const e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
    const r = homeRect(), hs = homeSize();
    const tx = r.left + r.width / 2, ty = r.top + r.height / 2 + hs * ASPECT / 2;
    const f = A.flyFrom;
    A.x = f.x + (tx - f.x) * e;
    A.y = f.y + (ty - f.y) * e - Math.sin(u * Math.PI) * Math.min(260, 80 + Math.abs(tx - f.x) * 0.3);
    A.size = f.size + (hs - f.size) * e;
    A.spin = f.spin + e * Math.PI * 2;
    A.dirty = true;
    if (u >= 1) { A.mode = 'home'; A.spin = 0; snapHome(); }
}

// ------------------------------------------------------------------ input
const html = document.documentElement;
function hit(x, y) {
    if (A.mode === 'fly-home') return false;
    if (A.mode === 'home' && !homeVisible()) return false;
    const b = box(), pad = A.mode === 'home' ? 4 : 6;
    return x >= b.x1 - pad && x <= b.x2 + pad && y >= b.y1 - pad - 4 && y <= b.y2 + pad;
}
let lastDown = 0, lastDownXY = [0, 0], suppressClickUntil = 0, moved = 0;

function onDown(e) {
    if (still() || A.held) return;
    if (e.button !== undefined && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('.corner-controls, .site-reset')) return;
    if (!hit(e.clientX, e.clientY)) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickUntil = performance.now() + 600;
    const now = performance.now();
    if (now - lastDown < 320 && Math.hypot(e.clientX - lastDownXY[0], e.clientY - lastDownXY[1]) < 24 && A.mode !== 'home') {
        lastDown = 0; goHome(); return;   // double-click / double-tap: back home
    }
    lastDown = now; lastDownXY = [e.clientX, e.clientY];
    if (A.mode === 'home') {
        // pop out of the bar: grow around the grab point
        A.mode = 'held';
    }
    A.mode = 'held';
    A.plat = null;
    A.held = { id: e.pointerId, dx: e.clientX - A.x, dy: e.clientY - A.y, px: e.clientX, py: e.clientY };
    // keep the grab offset sensible as the anvil grows from its small home size
    A.held.dx = Math.max(-FLY_SIZE() * 0.4, Math.min(FLY_SIZE() * 0.4, A.held.dx));
    A.held.dy = Math.max(-FLY_SIZE() * ASPECT, Math.min(0, A.held.dy));
    moved = 0;
    html.classList.add('anvil-dragging');
    try { (e.target instanceof Element ? e.target : html).setPointerCapture?.(e.pointerId); } catch (err) { /* ok */ }
    wake();
}
function onMove(e) {
    if (A.held && (e.pointerId === A.held.id || e.pointerId === undefined)) {
        moved += Math.abs(e.clientX - A.held.px) + Math.abs(e.clientY - A.held.py);
        A.held.px = e.clientX; A.held.py = e.clientY;
        e.preventDefault();
        return;
    }
    if (still()) { html.classList.remove('anvil-hover'); return; }
    const over = !(e.target instanceof Element && e.target.closest('.corner-controls, .site-reset')) && hit(e.clientX, e.clientY);
    if (over !== html.classList.contains('anvil-hover')) {
        html.classList.toggle('anvil-hover', over);
        if (over && A.mode === 'home') { A.wiggle = 1; wake(); }
    }
}
function release(e) {
    if (!A.held) return;
    if (e && e.pointerId !== undefined && e.pointerId !== A.held.id) return;
    A.held = null;
    html.classList.remove('anvil-dragging');
    // throw with the spring's velocity (it tracks the pointer); clamp the silly stuff
    const sp = Math.hypot(A.vx, A.vy), max = 3600;
    if (sp > max) { A.vx *= max / sp; A.vy *= max / sp; }
    A.spinV = -A.vx * 0.006 + gauss() * 1.2;
    A.mode = 'air';
    if (moved > 6) suppressClickUntil = performance.now() + 400;
    wake();
}
document.addEventListener('pointerdown', onDown, { capture: true });
window.addEventListener('pointermove', onMove, { capture: true, passive: false });
window.addEventListener('pointerup', release, { capture: true });
window.addEventListener('pointercancel', release, { capture: true });
window.addEventListener('blur', () => release());
document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
// No page scroll while a finger is dragging the anvil; nothing else is touched.
document.addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    if (!t || still() || (e.target instanceof Element && e.target.closest('.corner-controls, .site-reset'))) return;
    if (hit(t.clientX, t.clientY)) e.preventDefault();
}, { capture: true, passive: false });
document.addEventListener('touchmove', (e) => { if (A.held) e.preventDefault(); }, { capture: true, passive: false });
// a tap/drag on the anvil must not click the link under it
document.addEventListener('click', (e) => {
    if (performance.now() < suppressClickUntil && !(e.target instanceof Element && e.target.closest('.corner-controls, .site-reset'))) { e.preventDefault(); e.stopPropagation(); suppressClickUntil = 0; }
}, { capture: true });
document.addEventListener('dblclick', (e) => { if (hit(e.clientX, e.clientY)) e.preventDefault(); }, { capture: true });
document.addEventListener('selectstart', (e) => { if (A.held) e.preventDefault(); }, { capture: true });

// ------------------------------------------------------------------ render
function place() {
    // A.size is the visible width; CAL maps the model's silhouette to the canvas
    const s = A.size / CAL.w;
    const tx = A.x - CANVAS / 2 - CAL.cx * s, ty = A.y - CANVAS / 2 - CAL.bottom * s;
    canvas.style.transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(4)})`;
}
let lastRender = 0;
function render(now, force) {
    // idle at home: 12 fps is plenty for a slow turn
    if (!force && A.mode === 'home' && A.wiggle <= 0 && now - lastRender < 83) return;
    lastRender = now;
    const t = now / 1000;
    let yaw = BASE_YAW, roll = 0, pitch = 0;
    if (A.mode === 'home') {
        yaw = BASE_YAW + Math.sin(t * 0.7) * 0.35;
        roll = A.wiggle > 0 ? Math.sin(A.wiggle * 26) * 0.22 * A.wiggle : 0;
    } else if (A.mode === 'held') {
        yaw = BASE_YAW + A.yaw * 0.6;
        roll = A.tilt + Math.sin(t * 9) * 0.02;
        pitch = Math.sin(t * 2.2) * 0.12;
    } else {
        const rem = A.spin - Math.round(A.spin / (Math.PI * 2)) * Math.PI * 2;
        yaw = BASE_YAW + Math.sin(A.spin) * 0.3;
        roll = A.tilt - rem;
    }
    if (still()) { yaw = BASE_YAW; roll = 0; pitch = 0; }
    pivot.rotation.set(pitch, yaw, roll, 'YXZ');
    renderer.render(scene, cam);
}

// ------------------------------------------------------------------ loop
let raf = 0, last = 0, pileMs = 0;
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } }
function idle() {
    // nothing to do: at home and off-screen (or frozen), no shards, no shake
    return A.mode === 'home' && A.wiggle <= 0 && !pileAwake() && !fxOn && shakeT <= 0 && (!homeVisible() || still());
}
function loop(now) {
    raf = 0;
    if (document.hidden) return;
    const dt = Math.min(1 / 30, Math.max(0, (now - last) / 1000));
    last = now;
    scanPlatforms(false);
    if (A.mode === 'home' || A.mode === 'fly-home') prevSY = (window.__sy ? window.__sy() : window.scrollY);
    if (A.mode === 'home') {
        snapHome();
        canvas.style.visibility = homeVisible() ? '' : 'hidden';
        if (A.wiggle > 0) A.wiggle = Math.max(0, A.wiggle - dt * 2.2);
    } else {
        canvas.style.visibility = '';
        if (A.mode === 'fly-home') stepFlyHome(dt);
        else stepPhysics(dt);
    }
    const tp0 = performance.now();
    stepPile(dt);
    pileMs = pileMs * 0.9 + (performance.now() - tp0) * 0.1;
    stepFx(dt);
    stepShake(dt);
    place();
    render(now, A.mode !== 'home' || A.wiggle > 0);
    const b = box();
    window.__anvil = { x: b.x1, y: b.y1, w: b.w, h: b.h, vx: A.vx, vy: A.vy, held: A.mode === 'held', resting: A.mode === 'rest' || A.mode === 'home', home: A.mode === 'home' };
    if (!idle()) raf = requestAnimationFrame(loop);
    else render(now, true);
}

// wake up on anything that can change what's on screen
window.addEventListener('scroll', wake, { passive: true });
window.addEventListener('resize', () => {
    W = window.innerWidth; H = window.innerHeight;
    if (fxOn) sizeFx();
    bodies.forEach(wakeBody);
    scanPlatforms(true);
    if (A.mode === 'rest' || A.mode === 'air') clampView(false);
    wake();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
window.addEventListener('motionchange', () => {
    if (still()) { release(); restoreAll(false); zaps.length = 0; sparks.length = 0; stepFx(0); A.mode = 'home'; A.plat = null; snapHome(); html.classList.remove('anvil-hover'); }
    wake();
});

// ------------------------------------------------------------------ boot
snapHome();
scanPlatforms(true);
place();
render(performance.now(), true);
canvas.classList.add('ready');
wake();

// Public: let other modules (src/cars.js) smash an element through the same shard/pile system.
window.__shatter = (el, x, y, vx = 0, vy = 0) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    shatter(el, x ?? r.left + r.width / 2, Math.max(SMASH_V, Math.hypot(vx, vy)), vx);
    return broken.has(el);
};

window.__anvilDebug = {
    drop(x, y, vx = 0, vy = 0) {
        A.mode = 'air'; A.plat = null; A.x = x; A.y = y; A.vx = vx; A.vy = vy; A.size = FLY_SIZE(); prevSY = (window.__sy ? window.__sy() : window.scrollY); scanPlatforms(true); wake();
    },
    home() { goHome(); },
    state() { return { mode: A.mode, x: A.x, y: A.y, size: A.size, plat: A.plat === PILE ? 'pile' : (A.plat && A.plat.el.className), broken: broken.size, shards: bodies.length, awake: bodies.filter((b) => !b.sleep).length }; },
    get pileMs() { return pileMs; },
    bodies() { return bodies.map((b) => [Math.round(b.x), Math.round(b.y), Math.round(b.vx), Math.round(b.vy), +b.w.toFixed(2), b.sleep]); },
    shatter(sel, x) { const el = document.querySelector(sel); const r = el.getBoundingClientRect(); shatter(el, x ?? r.left + r.width / 2, 1300, 0); },
};
