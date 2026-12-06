// Aloft quirk: a real three.js scene over the Aloft card. An abstract gray
// glove (the real one: a knit glove with a breadboard + ESP32 strapped to the
// back) points at a build plate, drops colored blocks onto it, then pinches
// and drags each one to resize it along an axis, building a small random
// structure. The desk behind it is littered with low-poly hardware: an ESP32
// dev board, a breadboard, an IMU and a power bank, all wired up.
// Rendered at a third of the card's resolution, so it reads as pixel art.
import * as THREE from '../../assets/vendor/three/three.module.min.js';

import { fromRows as sprFromRows, outline as sprOutline, isoCube as sprIsoCube } from './sprites.js';

// A tiny 2D pixel version of the glove (pointing, breadboard + ESP32 on the
// back, red LED), for when it falls out of a smashed card.
const GLOVE_ROWS = [
    '.....GG...........',
    '....GGGG..........',
    '....GGGG..........',
    '....GGGG.GG.......',
    '....GGGGGGGG......',
    '.GG.GGGGGGGG.GG...',
    'GGGGGGGGGGGGGGGG..',
    'GGGGGGGGGGGGGGGG..',
    'GGGGWWWWWWWWGGGG..',
    '.GGGWBBBBBBWGGGG.GG',
    '.GGGWBBBBRBWGGGGGGG',
    '.GGGWWWWWWWWGGGGGG.',
    '.GGGGGyGrGGGGGGGG..',
    '..GGGGGGGGGGGGGG...',
    '...GGGGGGGGGGGG....',
    '...DDDDDDDDDDDD....',
    '...DdDdDdDdDdDD....',
];
const GLOVE_COL = { G: '#8b8b97', D: '#6b6b78', d: '#55555f', W: '#f1eee6', B: '#1a1a22', R: '#ff2a2a', y: '#f2c01e', r: '#e0262b' };

const PALETTE = [0xc6ff33, 0xff4fa3, 0x33d6ff, 0xff9a3c, 0xa37bff, 0xffe14d, 0x2ee6b0];
const BG = 0x120d24;
const CELL = 0.5, N = 6, HALF = (N * CELL) / 2, MAX_H = 5;
const DOWNSCALE = 3;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
const easeOutBack = (t) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); };
const easeOutBounce = (x) => {
    const n1 = 7.5625, d1 = 2.75;
    if (x < 1 / d1) return n1 * x * x;
    if (x < 2 / d1) return n1 * (x -= 1.5 / d1) * x + 0.75;
    if (x < 2.5 / d1) return n1 * (x -= 2.25 / d1) * x + 0.9375;
    return n1 * (x -= 2.625 / d1) * x + 0.984375;
};
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const lambert = (color, extra) => new THREE.MeshLambertMaterial({ color, flatShading: true, ...extra });

// Small canvas textures, sampled with NearestFilter so they stay crisp.
function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

function edges(mesh, color = 0x000000, opacity = 0.85) {
    const l = new THREE.LineSegments(
        new THREE.EdgesGeometry(mesh.geometry, 30),
        new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
    );
    mesh.add(l);
    return l;
}

// ---------------------------------------------------------------- glove ----
// Palm down, fingers along -z, cuff toward +z. Each finger is a chain of
// joint groups; a pose is a set of curl angles per joint.
function buildGlove() {
    const glove = new THREE.Group();
    const knit = lambert(0x8b8b97);
    const knitDark = lambert(0x6b6b78);
    const dots = lambert(0xf2f2f2);

    const palm = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.3, 1.0, 1, 1, 1), knit);
    palm.castShadow = true;
    glove.add(palm);
    // A slightly domed back of the hand.
    const back = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.96, 7, 1, false, -Math.PI / 2, Math.PI), knit);
    back.rotation.z = Math.PI / 2; back.rotation.y = Math.PI / 2;
    back.scale.set(1, 1, 0.22); back.position.y = 0.13; back.castShadow = true;
    glove.add(back);

    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.42, 0.32, 8), knitDark);
    cuff.rotation.x = Math.PI / 2; cuff.position.set(0, 0.0, 0.64); cuff.scale.set(1.15, 1, 0.55);
    cuff.castShadow = true;
    glove.add(cuff);

    // The rig strapped to the back: a white mini breadboard + black ESP32 with
    // a red power LED, and red/yellow jumpers running to the knuckles.
    const bb = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.66), lambert(0xf1eee6));
    bb.position.set(0.08, 0.34, 0.12); bb.rotation.y = 0.12; bb.castShadow = true;
    glove.add(bb);
    edges(bb, 0x000000, 0.5);
    const esp = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.06, 0.44), lambert(0x1a1a22));
    esp.position.set(0, 0.07, 0.02); bb.add(esp);
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.04, 0.2), lambert(0xb8bcc6));
    shield.position.set(0, 0.05, -0.08); esp.add(shield);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.05), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
    led.position.set(0.09, 0.05, 0.14); esp.add(led);

    const wireMat = [lambert(0xe0262b), lambert(0xf2c01e), lambert(0xff8a1f)];
    for (let i = 0; i < 5; i++) {
        const x = -0.36 + i * 0.18;
        const curve = new THREE.CatmullRomCurve3([
            new THREE.Vector3(0.08 + (i - 2) * 0.05, 0.4, 0.2),
            new THREE.Vector3(x * 0.8, 0.62 + (i % 2) * 0.08, -0.05),
            new THREE.Vector3(x, 0.24, -0.46),
        ]);
        const w = new THREE.Mesh(new THREE.TubeGeometry(curve, 8, 0.022, 4), wireMat[i % 3]);
        glove.add(w);
    }

    const fingers = {};
    const mkFinger = (name, x, z, lens, radius, baseRotY = 0) => {
        let parent = new THREE.Group();
        parent.position.set(x, 0, z);
        parent.rotation.y = baseRotY;
        glove.add(parent);
        const joints = [parent];
        lens.forEach((len, i) => {
            const seg = new THREE.Mesh(new THREE.CylinderGeometry(radius * (1 - i * 0.08), radius * (1.04 - i * 0.08), len, 6), knit);
            seg.rotation.x = Math.PI / 2;
            seg.position.z = -len / 2;
            seg.castShadow = true;
            parent.add(seg);
            if (i === lens.length - 1) {
                // White grip dots on the fingertip, like the real glove.
                const dot = new THREE.Mesh(new THREE.BoxGeometry(radius * 0.9, 0.03, radius * 0.9), dots);
                dot.position.set(0, -radius * 0.9, -len * 0.55);
                parent.add(dot);
            }
            const next = new THREE.Group();
            next.position.z = -len;
            parent.add(next);
            if (i < lens.length - 1) joints.push(next);
            parent = next;
        });
        fingers[name] = { joints, tip: parent, cur: joints.map(() => 0) };
    };
    mkFinger('index', -0.34, -0.5, [0.34, 0.25, 0.2], 0.105);
    mkFinger('middle', -0.11, -0.5, [0.37, 0.27, 0.21], 0.108);
    mkFinger('ring', 0.13, -0.5, [0.34, 0.25, 0.2], 0.104);
    mkFinger('pinky', 0.36, -0.46, [0.26, 0.2, 0.16], 0.092);
    mkFinger('thumb', -0.5, -0.05, [0.32, 0.26], 0.115, 0.75);

    return { glove, fingers, led };
}

// Curl angles per joint (negative = curls toward the palm).
const POSES = {
    point: { index: [0.05, 0, 0], middle: [-1.35, -1.5, -1.1], ring: [-1.4, -1.5, -1.1], pinky: [-1.3, -1.5, -1.0], thumb: [-0.5, -0.6], thumbY: 0.35 },
    pinch: { index: [-0.55, -0.7, -0.5], middle: [-1.3, -1.4, -1.0], ring: [-1.35, -1.45, -1.0], pinky: [-1.25, -1.4, -1.0], thumb: [-0.15, -0.35], thumbY: -0.05 },
    open: { index: [-0.1, -0.1, -0.05], middle: [-0.12, -0.1, -0.05], ring: [-0.14, -0.12, -0.05], pinky: [-0.16, -0.12, -0.05], thumb: [-0.1, -0.1], thumbY: 0.8 },
};

// ------------------------------------------------------------ hardware ----
function buildDesk(scene) {
    const desk = new THREE.Group();
    scene.add(desk);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(40, 40), lambert(0x1c1636));
    floor.rotation.x = -Math.PI / 2; floor.position.y = -0.62; floor.receiveShadow = true;
    desk.add(floor);

    // Build plate: a dark panel with a lime grid.
    const plateTex = canvasTex(N * 8, N * 8, (g, w, h) => {
        g.fillStyle = '#241b47'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#2d2358';
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if ((i + j) % 2) g.fillRect(i * 8, j * 8, 8, 8);
        g.fillStyle = 'rgba(198,255,51,0.55)';
        for (let i = 0; i <= N; i++) { g.fillRect(Math.min(i * 8, w - 1), 0, 1, h); g.fillRect(0, Math.min(i * 8, h - 1), w, 1); }
    });
    const plate = new THREE.Mesh(new THREE.BoxGeometry(N * CELL + 0.16, 0.2, N * CELL + 0.16),
        [lambert(0x3d3270), lambert(0x3d3270), new THREE.MeshLambertMaterial({ map: plateTex }), lambert(0x3d3270), lambert(0x3d3270), lambert(0x3d3270)]);
    plate.position.y = -0.1; plate.receiveShadow = true;
    desk.add(plate);
    edges(plate, 0x000000, 0.9);

    const hw = new THREE.Group();
    desk.add(hw);
    const place = (mesh, x, z, ry, y = -0.62) => { mesh.position.set(x, y, z); mesh.rotation.y = ry; hw.add(mesh); return mesh; };

    // ESP32 dev board: black PCB, silver RF shield, antenna strip, pin rows.
    const esp = new THREE.Group();
    const pcb = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 2.1), lambert(0x15151c)); pcb.position.y = 0.04; esp.add(pcb); edges(pcb, 0x3a3a48, 1);
    const can = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.8), lambert(0xc0c4ce)); can.position.set(0, 0.14, -0.35); esp.add(can); edges(can, 0x55586a, 1);
    const ant = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.03, 0.34), lambert(0x22222c)); ant.position.set(0, 0.1, -0.88); esp.add(ant);
    const usb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.2), lambert(0x9aa0ad)); usb.position.set(0, 0.14, 1.0); esp.add(usb);
    const pinMat = lambert(0xe0c25a);
    for (let s = -1; s <= 1; s += 2) for (let i = 0; i < 15; i++) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 0.05), pinMat);
        p.position.set(s * 0.48, 0.12, -0.9 + i * 0.13); esp.add(p);
    }
    const espLed = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.05, 0.07), new THREE.MeshBasicMaterial({ color: 0xff2a2a }));
    espLed.position.set(0.3, 0.1, 0.6); esp.add(espLed);
    esp.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    place(esp, -2.5, -2.4, 0.5);

    // Breadboard: white body with a hole grid and red/blue rails.
    const bbTex = canvasTex(64, 32, (g, w, h) => {
        g.fillStyle = '#f1eee6'; g.fillRect(0, 0, w, h);
        g.fillStyle = '#e0262b'; g.fillRect(1, 1, w - 2, 1);
        g.fillStyle = '#2a5bd7'; g.fillRect(1, h - 2, w - 2, 1);
        g.fillStyle = '#8e8a80';
        for (let x = 3; x < w - 2; x += 2) for (let y = 4; y < h - 4; y += 2) if (y !== 15 && y !== 16) g.fillRect(x, y, 1, 1);
        g.fillStyle = '#d8d4ca'; g.fillRect(0, 15, w, 2);
    });
    const bb = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.22, 1.5),
        [lambert(0xe4e0d6), lambert(0xe4e0d6), new THREE.MeshLambertMaterial({ map: bbTex }), lambert(0xe4e0d6), lambert(0xe4e0d6), lambert(0xe4e0d6)]);
    bb.position.y = 0.11; bb.castShadow = true; bb.receiveShadow = true;
    const bbG = new THREE.Group(); bbG.add(bb); edges(bb, 0x000000, 0.5);
    place(bbG, 0.4, -3.4, -0.08);

    // IMU breakout: small blue board with a black chip.
    const imu = new THREE.Group();
    const imuB = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.06, 0.45), lambert(0x2c56c9)); imuB.position.y = 0.03; imu.add(imuB); edges(imuB, 0x0b1a44, 1);
    const imuC = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.18), lambert(0x111111)); imuC.position.y = 0.09; imu.add(imuC);
    imu.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    place(imu, 2.6, -1.4, 0.7);

    // Power bank.
    const bank = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.5, 2.0), lambert(0x1d1d24));
    bank.position.y = 0.25; bank.castShadow = true;
    const bankG = new THREE.Group(); bankG.add(bank); edges(bank, 0x40404e, 1);
    const port = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.1, 0.04), lambert(0x5a5a66)); port.position.set(0, 0.28, 1.0); bankG.add(port);
    place(bankG, 2.9, -3.0, -0.4);

    // Cables snaking between boards (black USB + red/yellow jumpers).
    const tube = (pts, r, color) => {
        const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 24, r, 5), lambert(color));
        m.castShadow = true; hw.add(m);
    };
    tube([[-3.0, -0.5, -1.1], [-2.5, -0.55, 0.2], [-3.6, -0.55, 1.6], [-5, -0.55, 2.4]], 0.07, 0x141418);
    tube([[2.9, -0.3, -2.4], [3.6, -0.55, -0.6], [4.8, -0.55, 0.6]], 0.07, 0x141418);
    tube([[-2.6, -0.45, -2.6], [-1.6, 0.4, -3.2], [-0.6, -0.36, -3.3]], 0.035, 0xe0262b);
    tube([[-2.6, -0.45, -2.0], [-1.4, 0.2, -2.6], [0.0, -0.36, -3.0]], 0.035, 0xf2c01e);
    tube([[1.6, -0.36, -3.2], [2.2, 0.1, -2.2], [2.6, -0.5, -1.4]], 0.035, 0xff8a1f);

    return { espLed };
}

export default function create(root, opts = {}) {
    let renderer = null, scene, camera, glove, fingers, gloveLed, espLed, ro = null;
    let raf = 0, running = false, last = 0, clock = 0;
    const canvas = document.createElement('canvas');
    root.appendChild(canvas);

    // Structure state.
    let H, blocks, plan, st, camAngle0;
    const tipTarget = new THREE.Vector3(0, 2, 0);
    let pose = 'open';
    const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

    function init() {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
        renderer.setPixelRatio(1);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.BasicShadowMap;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        scene = new THREE.Scene();
        scene.background = new THREE.Color(BG);
        scene.fog = new THREE.Fog(BG, 8, 15);
        camera = new THREE.PerspectiveCamera(34, 16 / 10, 0.1, 50);

        scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x2a1d4a, 1.4));
        const sun = new THREE.DirectionalLight(0xffffff, 2.2);
        sun.position.set(-3, 7, 4);
        sun.castShadow = true;
        sun.shadow.mapSize.set(512, 512);
        Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
        scene.add(sun);
        const rim = new THREE.DirectionalLight(0xff4fa3, 0.8);
        rim.position.set(4, 3, -5);
        scene.add(rim);

        ({ espLed } = buildDesk(scene));
        const g = buildGlove();
        glove = g.glove; fingers = g.fingers; gloveLed = g.led;
        glove.rotation.order = 'YXZ'; // yaw in world space, then tilt the fingers down
        glove.rotation.set(-0.55, 0.0, 0);
        glove.scale.setScalar(0.88);
        scene.add(glove);

        resize();
        if ('ResizeObserver' in window) { ro = new ResizeObserver(resize); ro.observe(root); }
    }

    function resize() {
        if (!renderer) return;
        const w = Math.max(1, root.clientWidth), h = Math.max(1, root.clientHeight);
        renderer.setSize(Math.max(1, Math.round(w / DOWNSCALE)), Math.max(1, Math.round(h / DOWNSCALE)), false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }

    // ------------------------------------------------------ structure ----
    const cellCenter = (i) => -HALF + (i + 0.5) * CELL;
    function resetStructure() {
        if (blocks) blocks.forEach((b) => scene.remove(b.mesh));
        H = Array.from({ length: N }, () => new Array(N).fill(0));
        blocks = [];
        plan = Math.floor(rand(6, 10));
        camAngle0 = rand(-0.6, 0.6);
    }

    function newBlock() {
        // Prefer cells near the middle and next to existing blocks, so it builds
        // a little structure instead of scattering.
        let best = null, bestScore = -Infinity;
        for (let k = 0; k < 24; k++) {
            const i = Math.floor(rand(0.5, N - 0.5)), j = Math.floor(rand(0.5, N - 0.5));
            if (H[i][j] >= MAX_H - 1) continue;
            let near = 0;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (H[i + di]?.[j + dj]) near++;
            const score = near * 1.2 + H[i][j] * 0.4 - Math.hypot(i - 2.5, j - 2.5) * 0.5 + Math.random() * 1.5;
            if (score > bestScore) { bestScore = score; best = [i, j]; }
        }
        if (!best) return null;
        const [i, j] = best;
        const color = pick(PALETTE);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), lambert(color));
        mesh.castShadow = true; mesh.receiveShadow = true;
        edges(mesh, 0x000000, 0.9);
        mesh.scale.setScalar(0.001);
        scene.add(mesh);
        const b = { mesh, x0: i, z0: j, w: 1, d: 1, h: 1, base: H[i][j] };
        blocks.push(b);
        return b;
    }

    // World-space box for a block's current (possibly fractional) extents.
    function applyBlock(b, squash = 0) {
        const gap = 0.035;
        const sx = b.w * CELL - gap, sz = b.d * CELL - gap, sy = b.h * CELL - gap;
        b.mesh.scale.set(sx * (1 + squash * 0.5), sy * (1 - squash), sz * (1 + squash * 0.5));
        b.mesh.position.set(-HALF + (b.x0 + b.w / 2) * CELL, b.base * CELL + (b.h * CELL) / 2 - (sy * squash) / 2, -HALF + (b.z0 + b.d / 2) * CELL);
    }

    function scaleOptions(b) {
        const opts = [];
        if (b.base + 2 <= MAX_H) opts.push({ axis: 'y', dir: 1, to: Math.min(MAX_H - b.base, Math.random() < 0.4 ? 3 : 2) });
        const free = (i, j) => i >= 0 && j >= 0 && i < N && j < N && H[i][j] === b.base;
        if (free(b.x0 + 1, b.z0)) opts.push({ axis: 'x', dir: 1, to: free(b.x0 + 2, b.z0) && Math.random() < 0.4 ? 3 : 2 });
        if (free(b.x0 - 1, b.z0)) opts.push({ axis: 'x', dir: -1, to: free(b.x0 - 2, b.z0) && Math.random() < 0.4 ? 3 : 2 });
        if (free(b.x0, b.z0 + 1)) opts.push({ axis: 'z', dir: 1, to: free(b.x0, b.z0 + 2) && Math.random() < 0.4 ? 3 : 2 });
        if (free(b.x0, b.z0 - 1)) opts.push({ axis: 'z', dir: -1, to: free(b.x0, b.z0 - 2) && Math.random() < 0.4 ? 3 : 2 });
        return opts;
    }

    // Where the fingertip grabs during a resize: the top edge of the growing face.
    function grabPoint(b, s, out) {
        const top = (b.base + b.h) * CELL;
        const cx = -HALF + (b.x0 + b.w / 2) * CELL, cz = -HALF + (b.z0 + b.d / 2) * CELL;
        if (s.axis === 'y') return out.set(cx, top + 0.08, cz);
        if (s.axis === 'x') return out.set(s.dir > 0 ? -HALF + (b.x0 + b.w) * CELL : -HALF + b.x0 * CELL, top + 0.06, cz);
        return out.set(cx, top + 0.06, s.dir > 0 ? -HALF + (b.z0 + b.d) * CELL : -HALF + b.z0 * CELL);
    }

    function commit(b) {
        for (let i = b.x0; i < b.x0 + b.w; i++) for (let j = b.z0; j < b.z0 + b.d; j++) H[i][j] = b.base + b.h;
    }

    // ------------------------------------------------------ state machine ----
    function go(phase, dur, extra = {}) { st = { phase, t: 0, dur, ...extra }; }

    function nextBlock() {
        if (blocks.length >= plan) return go('admire', 1.6);
        const b = newBlock();
        if (!b) return go('admire', 1.2);
        const from = new THREE.Vector3().copy(tipTarget);
        const to = new THREE.Vector3(cellCenter(b.x0), (b.base + 1) * CELL + 1.0, cellCenter(b.z0));
        pose = 'point';
        go('move', rand(0.7, 1.0), { b, from, to });
    }

    function step(dt) {
        st.t += dt;
        const k = clamp(st.t / st.dur, 0, 1);
        const b = st.b;
        switch (st.phase) {
            case 'move':
                tipTarget.lerpVectors(st.from, st.to, easeInOut(k));
                tipTarget.y += Math.sin(k * Math.PI) * 0.35;
                if (k >= 1) go('spawn', 0.32, { b, y0: st.to.y - 0.32 });
                break;
            case 'spawn': {
                const s = Math.max(0.001, easeOutBack(k));
                b.mesh.scale.setScalar(s * (CELL - 0.035));
                b.mesh.position.set(cellCenter(b.x0), st.y0, cellCenter(b.z0));
                if (k >= 1) go('drop', 0.5, { b, y0: st.y0 });
                break;
            }
            case 'drop': {
                const rest = b.base * CELL + CELL / 2;
                b.mesh.position.y = st.y0 + (rest - st.y0) * easeOutBounce(k);
                tipTarget.y += (rest + 0.9 - tipTarget.y) * 0.08;
                if (k >= 1) {
                    applyBlock(b);
                    const opts = scaleOptions(b);
                    if (!opts.length || Math.random() < 0.15) { commit(b); go('squash', 0.22, { b, then: 'next' }); }
                    else {
                        const s = pick(opts);
                        const from = tipTarget.clone(), to = grabPoint(b, s, new THREE.Vector3());
                        go('grab', 0.45, { b, s, from, to });
                    }
                }
                break;
            }
            case 'grab':
                tipTarget.lerpVectors(st.from, st.to, easeInOut(k));
                if (k > 0.55) pose = 'pinch';
                if (k >= 1) go('scale', 0.55 + 0.25 * (st.s.to - 1), { b, s: st.s, x00: b.x0, z00: b.z0 });
                break;
            case 'scale': {
                const s = st.s, v = 1 + (s.to - 1) * easeInOut(k);
                if (s.axis === 'y') b.h = v;
                else if (s.axis === 'x') { b.w = v; if (s.dir < 0) b.x0 = st.x00 + 1 - v; }
                else { b.d = v; if (s.dir < 0) b.z0 = st.z00 + 1 - v; }
                applyBlock(b);
                grabPoint(b, s, tipTarget);
                if (k >= 1) {
                    b.x0 = Math.round(b.x0); b.z0 = Math.round(b.z0);
                    b.w = Math.round(b.w); b.d = Math.round(b.d); b.h = Math.round(b.h);
                    applyBlock(b);
                    commit(b);
                    pose = 'open';
                    go('squash', 0.28, { b, then: 'lift' });
                }
                break;
            }
            case 'squash':
                applyBlock(b, Math.sin(k * Math.PI) * 0.12);
                if (k >= 1) {
                    applyBlock(b);
                    if (st.then === 'lift') go('lift', 0.3, { from: tipTarget.clone() });
                    else nextBlock();
                }
                break;
            case 'lift':
                tipTarget.copy(st.from); tipTarget.y += 0.5 * easeInOut(k);
                if (k >= 1) nextBlock();
                break;
            case 'admire':
                pose = 'open';
                tipTarget.y += (2.2 - tipTarget.y) * 0.03;
                tipTarget.x += (1.4 - tipTarget.x) * 0.03;
                if (k >= 1) go('clear', 0.7);
                break;
            case 'clear':
                blocks.forEach((bl, i) => {
                    const kk = clamp(k * 1.6 - (i / blocks.length) * 0.6, 0, 1);
                    const s = 1 - easeInOut(kk);
                    applyBlock(bl);
                    bl.mesh.scale.multiplyScalar(Math.max(0.001, s));
                    bl.mesh.position.y += kk * 0.6;
                });
                if (k >= 1) { resetStructure(); nextBlock(); }
                break;
        }
    }

    // Fingers ease toward the current pose; the glove is moved so that the
    // index fingertip lands on tipTarget.
    function animateGlove(dt, t) {
        const p = POSES[pose];
        const a = 1 - Math.exp(-dt * 14);
        for (const name of ['index', 'middle', 'ring', 'pinky', 'thumb']) {
            const f = fingers[name], target = p[name];
            f.joints.forEach((j, i) => {
                f.cur[i] += ((target[i] || 0) - f.cur[i]) * a;
                j.rotation.x = f.cur[i];
            });
        }
        fingers.thumb.joints[0].rotation.y += (p.thumbY - fingers.thumb.joints[0].rotation.y) * a;
        fingers.thumb.joints[0].rotation.z = -0.5;

        // Seen in three-quarter profile: fingers point across the screen to the
        // left (and a bit away), so the hand body never hides the block.
        glove.rotation.z = Math.sin(t * 1.3) * 0.06;
        glove.rotation.y = camAngle + Math.PI / 2 - 0.55 + Math.sin(t * 0.7) * 0.1;
        glove.updateMatrixWorld(true);
        fingers.index.tip.getWorldPosition(tmp);
        tmp2.copy(tipTarget).sub(tmp).add(glove.position);
        tmp2.y += Math.sin(t * 2.1) * 0.03;
        glove.position.lerp(tmp2, 1 - Math.exp(-dt * 12));

        const blink = (Math.sin(t * 6) > 0.2);
        gloveLed.material.color.setHex(blink ? 0xff2a2a : 0x551111);
        espLed.material.color.setHex(Math.sin(t * 3.3 + 1) > 0 ? 0xff2a2a : 0x551111);
    }

    let camAngle = 0;
    function placeCamera(t) {
        const a = camAngle = camAngle0 + Math.sin(t * 0.18) * 0.5;
        camera.position.set(Math.sin(a) * 6.6, 4.4, Math.cos(a) * 6.6);
        camera.lookAt(0, 0.55, 0);
    }

    function frame(now) {
        if (!running) return;
        const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
        last = now; clock += dt;
        step(dt);
        animateGlove(dt, clock);
        placeCamera(clock);
        renderer.render(scene, camera);
        raf = requestAnimationFrame(frame);
    }

    // Reduced motion: a finished little structure, rendered once.
    function staticFrame() {
        resetStructure();
        const layout = [[2, 2, 1, 1, 3], [3, 2, 2, 1, 1], [2, 3, 1, 2, 1], [3, 3, 1, 1, 2], [1, 2, 1, 1, 1]];
        layout.forEach(([i, j, w, d, h]) => {
            const b = { mesh: null, x0: i, z0: j, w, d, h, base: H[i][j] };
            b.mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), lambert(pick(PALETTE)));
            b.mesh.castShadow = b.mesh.receiveShadow = true;
            edges(b.mesh, 0x000000, 0.9);
            scene.add(b.mesh); blocks.push(b); applyBlock(b); commit(b);
        });
        pose = 'pinch';
        tipTarget.set(cellCenter(3) + 0.25, 0.75, cellCenter(3));
        for (let i = 0; i < 40; i++) animateGlove(0.05, 1);
        placeCamera(0);
        renderer.render(scene, camera);
    }

    return {
        start() {
            if (!renderer) init();
            resize();
            if (opts.reduceMotion) { staticFrame(); return; }
            if (running) return;
            resetStructure();
            tipTarget.set(rand(-1, 1), 2.2, rand(-1, 1));
            glove.position.copy(tipTarget);
            clock = rand(0, 20);
            pose = 'open';
            go('lift', 0.25, { from: tipTarget.clone() });
            running = true;
            last = performance.now();
            raf = requestAnimationFrame(frame);
        },
        stop() {
            running = false;
            cancelAnimationFrame(raf);
            raf = 0;
        },
        // The card got smashed: the blocks it built tumble out (in their real
        // colors when it has built some), and so does the gray glove.
        escapees(rect) {
            const cols = (blocks && blocks.length ? blocks.map((b) => '#' + b.mesh.material.color.getHexString()) : [])
                .concat(PALETTE.map((c) => '#' + c.toString(16).padStart(6, '0')).sort(() => Math.random() - 0.5));
            const u = Math.max(18, Math.min(36, rect.width * 0.065));
            const out = cols.slice(0, 6).map((hex, i) => {
                const c = sprIsoCube(hex, 7);
                return { frames: [c], fps: 0, w: u, h: u, x: rect.left + rect.width * (0.3 + 0.08 * i), y: rect.top + rect.height * (0.45 + 0.05 * (i % 3)), kind: 'rigid' };
            });
            const glove = sprOutline(sprFromRows(GLOVE_ROWS, GLOVE_COL), '#0b0a10');
            // The glove doesn't just lie there: it becomes the repair bot that
            // scours the floor for chunks with a sack and rebuilds what's broken
            // (src/escapees.js). Indestructible, like the Wyzer turret.
            out.push({ frames: [glove], fps: 0, w: u * 1.6, h: u * 1.6 * glove.height / glove.width, x: rect.left + rect.width * 0.55, y: rect.top + rect.height * 0.4, kind: 'rigid', rebuilder: true, indestructible: true });
            return out;
        },
    };
}
