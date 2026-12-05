// Mascot moves (mascot-moves.html): a little 3D playground where the animated
// Stick Cat roams on its own (walks, climbs the ledge and drops off it, crawls
// under the bench, punches boxes, bites and rips pillows, emotes), with a
// button for every move and keyboard control.
import * as THREE from '../../assets/vendor/three/three.module.min.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { StickCat, loadAnalysis, DIM } from './rig.js';
import { Animator, MOVES, CLIPS } from './anims.js';

const PI = Math.PI;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => { while (a > PI) a -= 2 * PI; while (a < -PI) a += 2 * PI; return a; };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const params = new URLSearchParams(location.search);
const STUDIO = params.has('studio');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if (STUDIO) document.body.classList.add('studio');

// ------------------------------------------------------------------ world --
const FLOOR = { x0: -7, x1: 7, z0: -5, z1: 5 };
const WALK = { x0: -6.4, x1: 6.4, z0: -4.5, z1: 4.6 };
const LEDGE = { x0: -6.6, x1: -3.4, z0: -5, z1: -3, h: 3.0 };      // front face at z1, facing +z
const BENCH = { x0: 1.8, x1: 4.6, z0: -3.4, z1: -1.6, h: 2.2 };     // crawl along x

const stage = document.getElementById('stage');
const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1c1638);
scene.fog = new THREE.Fog(0x1c1638, 18, 34);
const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.05, 80);
camera.position.set(3.2, 3.3, 7.4);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 1.2, 0);
controls.enableDamping = true;
controls.maxPolarAngle = PI * 0.48;
controls.minDistance = 2.5; controls.maxDistance = 20;

scene.add(new THREE.HemisphereLight(0xfff1e6, 0x2a2150, 1.25));
const sun = new THREE.DirectionalLight(0xffffff, 2.3);
sun.position.set(4, 9, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.02;
scene.add(sun, sun.target);
const rim = new THREE.DirectionalLight(0xa37bff, 1.2);
rim.position.set(-5, 4, -6);
scene.add(rim);

function canvasTex(w, h, draw, repeat) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = THREE.NearestFilter;
    t.anisotropy = 4;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat[0], repeat[1]); }
    return t;
}
const lam = (c, extra) => new THREE.MeshLambertMaterial({ color: c, ...extra });

const env = new THREE.Group(); scene.add(env);
const floorTex = canvasTex(32, 32, (g) => {
    g.fillStyle = '#2b2350'; g.fillRect(0, 0, 32, 32);
    g.fillStyle = '#302858'; g.fillRect(0, 0, 16, 16); g.fillRect(16, 16, 16, 16);
    g.fillStyle = '#3d3270'; g.fillRect(0, 0, 32, 1); g.fillRect(0, 0, 1, 32);
}, [14, 10]);
const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.x1 - FLOOR.x0, FLOOR.z1 - FLOOR.z0), new THREE.MeshLambertMaterial({ map: floorTex }));
floor.rotation.x = -PI / 2; floor.receiveShadow = true; scene.add(floor);
// a pixel border round the floor
for (const [w, d, x, z] of [[14.3, 0.3, 0, 5.15], [14.3, 0.3, 0, -5.15], [0.3, 10.3, 7.15, 0], [0.3, 10.3, -7.15, 0]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.3, d), lam(0xff4fa3));
    m.position.set(x, 0.15, z); m.receiveShadow = true; env.add(m);
}

// the ledge to climb: a brick block with a lime top lip
const brick = canvasTex(64, 64, (g) => {
    g.fillStyle = '#5b4a9a'; g.fillRect(0, 0, 64, 64);
    g.fillStyle = '#4a3c83';
    for (let r = 0; r < 8; r++) for (let c = 0; c < 4; c++) g.fillRect(((r % 2) * 8 + c * 16) % 64 + 1, r * 8 + 1, 14, 6);
    g.fillStyle = '#6d5bb2'; for (let r = 0; r < 8; r++) g.fillRect(0, r * 8, 64, 1);
}, [3, 3]);
const ledge = new THREE.Mesh(new THREE.BoxGeometry(LEDGE.x1 - LEDGE.x0, LEDGE.h, LEDGE.z1 - LEDGE.z0), new THREE.MeshLambertMaterial({ map: brick }));
ledge.position.set((LEDGE.x0 + LEDGE.x1) / 2, LEDGE.h / 2, (LEDGE.z0 + LEDGE.z1) / 2);
ledge.castShadow = ledge.receiveShadow = true; env.add(ledge);
const lip = new THREE.Mesh(new THREE.BoxGeometry(LEDGE.x1 - LEDGE.x0 + 0.08, 0.1, LEDGE.z1 - LEDGE.z0 + 0.08), lam(0xc6ff33));
lip.position.set(ledge.position.x, LEDGE.h + 0.05, ledge.position.z); lip.receiveShadow = true; env.add(lip);

// the bench to crawl under
const benchG = new THREE.Group(); env.add(benchG);
{
    const wood = lam(0xff9a3c), dark = lam(0xc96a1c);
    const top = new THREE.Mesh(new THREE.BoxGeometry(BENCH.x1 - BENCH.x0, 0.14, BENCH.z1 - BENCH.z0), wood);
    top.position.set((BENCH.x0 + BENCH.x1) / 2, BENCH.h - 0.07, (BENCH.z0 + BENCH.z1) / 2);
    top.castShadow = top.receiveShadow = true; benchG.add(top);
    for (const x of [BENCH.x0 + 0.1, BENCH.x1 - 0.1]) for (const z of [BENCH.z0 + 0.1, BENCH.z1 - 0.1]) {
        const leg = new THREE.Mesh(new THREE.BoxGeometry(0.14, BENCH.h - 0.14, 0.14), dark);
        leg.position.set(x, (BENCH.h - 0.14) / 2, z); leg.castShadow = true; benchG.add(leg);
    }
}

// ------------------------------------------------------------------ props --
const props = [];
const pillowGeo = (() => {
    const g = new THREE.BoxGeometry(0.72, 0.3, 0.52, 6, 3, 5);
    const p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const k = 1 - 0.55 * Math.pow(Math.max(Math.abs(v.x) / 0.36, Math.abs(v.z) / 0.26), 3);
        v.y *= Math.max(0.25, k);
        p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    return g;
})();
const pillowMat = new THREE.MeshLambertMaterial({ color: 0xffd6e4 });
const boxMat = [lam(0xc8955c), lam(0xc8955c), lam(0xd9a86e), lam(0xb3824c), lam(0xc8955c), lam(0xc8955c)];
const BOX = 0.85;
const boxGeo = new THREE.BoxGeometry(BOX, BOX, BOX);

class Prop {
    constructor(kind, x, z) {
        this.kind = kind;
        this.home = new THREE.Vector3(x, 0, z);
        this.half = kind === 'box' ? BOX / 2 : 0.15;
        this.mesh = kind === 'box' ? new THREE.Mesh(boxGeo, boxMat) : new THREE.Mesh(pillowGeo, pillowMat);
        if (kind === 'box') {
            const tape = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.012, BOX + 0.01), lam(0x8a5a2b));
            tape.position.y = BOX / 2 + 0.002; this.mesh.add(tape);
        }
        this.mesh.castShadow = true; this.mesh.receiveShadow = true;
        scene.add(this.mesh);
        this.vel = new THREE.Vector3(); this.spin = new THREE.Vector3();
        this.reset();
        props.push(this);
    }
    reset() {
        this.state = 'rest'; this.lock = null; this.restT = 0; this.squash = 0;
        this.mesh.position.copy(this.home); this.mesh.position.y = this.half;
        this.mesh.rotation.set(0, rand(-0.5, 0.5), 0);
        this.mesh.scale.setScalar(1); this.mesh.visible = true;
        this.vel.set(0, 0, 0); this.spin.set(0, 0, 0);
    }
    hit(dir, power, up = 0.45) {
        this.state = 'fly'; this.restT = 0;
        this.vel.copy(dir).setY(0).normalize().multiplyScalar(power).setY(power * up);
        this.spin.set(rand(-6, 6), rand(-5, 5), rand(-6, 6));
    }
    update(dt) {
        const m = this.mesh;
        if (this.state === 'fly') {
            this.vel.y -= 9.8 * dt;
            m.position.addScaledVector(this.vel, dt);
            m.rotation.x += this.spin.x * dt; m.rotation.y += this.spin.y * dt; m.rotation.z += this.spin.z * dt;
            if (m.position.y < this.half) {
                m.position.y = this.half;
                if (Math.abs(this.vel.y) > 1.2) { this.vel.y *= -0.35; this.vel.x *= 0.7; this.vel.z *= 0.7; this.spin.multiplyScalar(0.5); dust(m.position, 0.5); }
                else { this.vel.set(0, 0, 0); this.spin.set(0, 0, 0); this.state = 'down'; m.rotation.x = Math.round(m.rotation.x / (PI / 2)) * PI / 2; m.rotation.z = Math.round(m.rotation.z / (PI / 2)) * PI / 2; }
            }
            // walls of the world and the ledge
            m.position.x = clamp(m.position.x, FLOOR.x0 + 0.4, FLOOR.x1 - 0.4);
            m.position.z = clamp(m.position.z, FLOOR.z0 + 0.4, FLOOR.z1 - 0.4);
            if (inRect(m.position, LEDGE, 0.25) && m.position.y < LEDGE.h) { this.vel.x *= -0.4; this.vel.z *= -0.4; pushOut(m.position, LEDGE, 0.26); }
        }
        if (this.state === 'down' || this.state === 'gone') {
            this.restT += dt;
            if (this.restT > (this.state === 'gone' ? 3.5 : 3)) { this.reset(); this.mesh.scale.setScalar(0.01); this.popT = 0; }
        }
        if (this.popT !== undefined) {
            this.popT += dt;
            const k = clamp(this.popT / 0.35, 0, 1), c = 1.9;
            const s = 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2);
            this.mesh.scale.setScalar(Math.max(0.01, s));
            if (k >= 1) this.popT = undefined;
        }
        if (this.squash > 0) {
            this.squash = Math.max(0, this.squash - dt * 2.2);
            const s = Math.sin(this.squash * 9) * this.squash * 0.35;
            m.scale.set(1 + s * 0.6, 1 - s, 1 + s * 0.6);
        }
    }
}
new Prop('box', 0.4, 1.6); new Prop('box', -1.8, 2.8); new Prop('box', 4.6, 2.2); new Prop('box', -0.6, -2.4);
new Prop('pillow', -3.6, 1.2); new Prop('pillow', 2.0, 3.4); new Prop('pillow', 5.6, -0.4);

function inRect(p, r, pad = 0) { return p.x > r.x0 - pad && p.x < r.x1 + pad && p.z > r.z0 - pad && p.z < r.z1 + pad; }
function pushOut(p, r, pad) {
    const d = [[p.x - (r.x0 - pad), 'x', r.x0 - pad], [(r.x1 + pad) - p.x, 'x', r.x1 + pad], [p.z - (r.z0 - pad), 'z', r.z0 - pad], [(r.z1 + pad) - p.z, 'z', r.z1 + pad]];
    d.sort((a, b) => a[0] - b[0]);
    p[d[0][1]] = d[0][2];
}

// ---------------------------------------------------------------- effects --
const fx = [];
function textSprite(text, color = '#ffe14d') {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64;
    const g = c.getContext('2d');
    g.font = '22px "Press Start 2P", monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 8; g.strokeStyle = '#000'; g.strokeText(text, 128, 34);
    g.fillStyle = color; g.fillText(text, 128, 32);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.NearestFilter;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthWrite: false }));
    s.scale.set(1.6, 0.4, 1);
    return s;
}
function pop(text, pos, color) {
    const s = textSprite(text, color); s.position.copy(pos); scene.add(s);
    fx.push({ o: s, t: 0, life: 1.3, up: 0.9, kind: 'text' });
}
function dust(pos, size = 0.8) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.3, 20), new THREE.MeshBasicMaterial({ color: 0xd8d0f0, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -PI / 2; m.position.set(pos.x, 0.02, pos.z); scene.add(m);
    fx.push({ o: m, t: 0, life: 0.45, grow: size * 4, kind: 'ring' });
}
function slash(ag, side) {
    const g = new THREE.Group();
    for (let i = -1; i <= 1; i++) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.75, 0.02), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }));
        m.position.x = i * 0.13; g.add(m);
    }
    g.position.copy(ag.local(0, 1.25, 0.95));
    g.rotation.set(0, ag.yaw, side === 'R' ? -0.7 : 0.7);
    scene.add(g);
    fx.push({ o: g, t: 0, life: 0.4, kind: 'slash' });
}
function halfPillow(pos, vel) {
    const m = new THREE.Mesh(pillowGeo, pillowMat.clone());
    m.material.transparent = true;
    m.scale.set(0.5, 1, 1); m.position.copy(pos); m.castShadow = true; scene.add(m);
    fx.push({ o: m, t: 0, life: 2.6, vel, spin: new THREE.Vector3(rand(-8, 8), rand(-6, 6), rand(-8, 8)), kind: 'half', half: 0.12 });
}
function updateFx(dt) {
    for (let i = fx.length - 1; i >= 0; i--) {
        const f = fx[i]; f.t += dt;
        const k = f.t / f.life;
        if (f.kind === 'text') { f.o.position.y += f.up * dt; f.o.material.opacity = 1 - Math.max(0, k - 0.6) / 0.4; f.o.scale.set(1.6 * (1 + 0.15 * Math.sin(Math.min(1, k * 6) * PI)), 0.4 * (1 + 0.15 * Math.sin(Math.min(1, k * 6) * PI)), 1); }
        if (f.kind === 'ring') { f.o.scale.setScalar(1 + f.grow * k); f.o.material.opacity = 0.7 * (1 - k); }
        if (f.kind === 'slash') { f.o.children.forEach((m) => { m.material.opacity = 0.95 * (1 - k); m.scale.y = 0.4 + k; }); }
        if (f.kind === 'half') {
            f.vel.y -= 9.8 * dt; f.o.position.addScaledVector(f.vel, dt);
            const floorY = f.half || 0.055;
            if (f.o.position.y < floorY) { f.o.position.y = floorY; f.vel.y *= -0.3; f.vel.x *= 0.6; f.vel.z *= 0.6; if (f.spin) f.spin.multiplyScalar(0.5); }
            if (f.spin) { f.o.rotation.x += f.spin.x * dt; f.o.rotation.y += f.spin.y * dt; f.o.rotation.z += f.spin.z * dt; }
            else f.o.rotation.x += 6 * dt;
            f.o.material.opacity = 1 - Math.max(0, k - 0.7) / 0.3;
        }
        if (k >= 1) {
            scene.remove(f.o);
            f.o.traverse((o) => { if (o.material) { o.material.map?.dispose?.(); o.material.dispose(); } });
            fx.splice(i, 1);
        }
    }
}

// --------------------------------------------------------------- the cats --
const A = await loadAnalysis();
document.getElementById('loading')?.remove();

const OBST = [LEDGE, BENCH];
function segHitsRect(a, b, r, pad) {
    // sample the segment: cheap and plenty for a few rectangles
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.1);
    for (let i = 1; i < n; i++) {
        const t = i / n, p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
        if (inRect(p, r, pad)) return true;
    }
    return false;
}
// shortest path round the obstacles (visibility graph on padded corners)
function route(from, to, skip = []) {
    const pad = 0.75, obs = OBST.filter((o) => !skip.includes(o));
    const clear = (a, b) => obs.every((r) => !segHitsRect(a, b, r, pad - 0.05));
    if (clear(from, to)) return [to];
    const nodes = [from, to];
    for (const r of obs) for (const [x, z] of [[r.x0 - pad, r.z0 - pad], [r.x1 + pad, r.z0 - pad], [r.x0 - pad, r.z1 + pad], [r.x1 + pad, r.z1 + pad]]) {
        if (x > WALK.x0 && x < WALK.x1 && z > WALK.z0 && z < WALK.z1) nodes.push({ x, z });
    }
    const dist = nodes.map(() => Infinity), prev = nodes.map(() => -1), done = nodes.map(() => false);
    dist[0] = 0;
    for (;;) {
        let u = -1;
        for (let i = 0; i < nodes.length; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
        if (u < 0 || dist[u] === Infinity) break;
        done[u] = true;
        if (u === 1) break;
        for (let v = 0; v < nodes.length; v++) {
            if (done[v] || !clear(nodes[u], nodes[v])) continue;
            const d = dist[u] + Math.hypot(nodes[u].x - nodes[v].x, nodes[u].z - nodes[v].z);
            if (d < dist[v]) { dist[v] = d; prev[v] = u; }
        }
    }
    if (prev[1] < 0) return [to];
    const path = []; for (let v = 1; v > 0; v = prev[v]) path.unshift(nodes[v]);
    return path;
}
function randomSpot() {
    for (let i = 0; i < 40; i++) {
        const p = { x: rand(WALK.x0 + 0.4, WALK.x1 - 0.4), z: rand(WALK.z0 + 0.4, WALK.z1 - 0.4) };
        if (OBST.every((r) => !inRect(p, r, 0.9))) return p;
    }
    return { x: 0, z: 1 };
}

const locks = new Map(); // resource → agent
const take = (res, ag) => { if (locks.has(res) && locks.get(res) !== ag) return false; locks.set(res, ag); return true; };
const free = (ag) => { for (const [k, v] of locks) if (v === ag) locks.delete(k); };

class Agent {
    constructor(style, x, z) {
        this.cat = new StickCat(A, style);
        this.anim = new Animator(this.cat);
        this.style = style;
        scene.add(this.cat.root);
        this.pos = new THREE.Vector3(x, 0, z);
        this.yaw = rand(-PI, PI);
        this.task = null; this.taskName = '';
        this.manual = 0; this.queue = null;
        this.held = null;
        this.dt = 0;
        this.active = true;
        this.sync();
    }
    local(x, y, z) {
        return new THREE.Vector3(x, y, z).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw).add(this.pos);
    }
    fwd() { return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
    onTop() { return this.pos.y > LEDGE.h - 0.5; }
    sync() { this.cat.root.position.copy(this.pos); this.cat.root.rotation.y = this.yaw; }
    setTask(gen, name, force = false) {
        if (this.task && this.locked && !force) { this.queue = [gen, name]; return; }
        if (this.held) this.dropHeld();
        free(this);
        this.locked = false;
        this.task = gen; this.taskName = name;
    }
    dropHeld() {
        const p = this.held; this.held = null;
        if (p) { p.state = 'fly'; p.vel.set(0, 0, 0); p.spin.set(0, 0, 0); }
    }
    update(dt) {
        this.dt = dt;
        if (this.task) {
            const r = this.task.next();
            if (r.done) { this.task = null; this.locked = false; free(this); }
        }
        if (!this.task && this.queue) { const [g, n] = this.queue; this.queue = null; this.task = g; this.taskName = n; }
        if (!this.task && state.auto && performance.now() > this.manual && !STUDIO) this.setTask(brain(this), 'roam');
        const out = this.anim.update(dt);
        const m = out.move;
        const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
        this.pos.x += m[0] * c + m[2] * s;
        this.pos.z += -m[0] * s + m[2] * c;
        this.pos.y += m[1];
        this.yaw = wrap(this.yaw + m[3]);
        const c2 = this.anim.cur.clip;
        const ownsY = c2.ownsY || c2.name === 'climb' || c2.name === 'mantle' || c2.name === 'jump' || c2.name === 'meow' || c2.name === 'hangdrop';
        if (!ownsY) {
            const g = this.onTop() && inRect(this.pos, LEDGE, 0.05) ? LEDGE.h : 0;
            this.pos.y += (g - this.pos.y) * Math.min(1, dt * 14);
        }
        if (!this.locked) {
            this.pos.x = clamp(this.pos.x, WALK.x0, WALK.x1);
            this.pos.z = clamp(this.pos.z, WALK.z0, WALK.z1);
            if (!this.onTop() && inRect(this.pos, LEDGE, 0.35)) pushOut(this.pos, LEDGE, 0.36);
            if (this.onTop()) { this.pos.x = clamp(this.pos.x, LEDGE.x0 + 0.3, LEDGE.x1 - 0.3); this.pos.z = clamp(this.pos.z, LEDGE.z0 + 0.3, LEDGE.z1 - 0.1); }
            if (inRect(this.pos, BENCH, 0.45) && c2.name !== 'crawl') pushOut(this.pos, BENCH, 0.46);
        }
        this.sync();
        for (const e of out.events) this.onEvent(e);
        if (this.held) this.carry();
    }
    onEvent(e) {
        const head = this.local(0, 2.6, 0.3);
        if (e.name === 'hit') {
            const fist = this.local(e.data === 'R' ? -0.15 : 0.15, 0, 0.8);
            const p = nearest(fist, (q) => q.state !== 'gone' && q.state !== 'held' && flat(q.mesh.position, fist) < 0.85, true);
            if (p) {
                const side = new THREE.Vector3(e.data === 'R' ? 1 : -1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
                const dir = this.fwd().addScaledVector(side, 0.6);
                p.hit(dir, e.data === 'R' ? 3.2 : 6.5, 0.6);
                pop(pick(['POW!', 'BAM!', 'WHAM!']), p.mesh.position.clone().setY(1.4), '#ffe14d');
            }
        } else if (e.name === 'bite') {
            const mouth = this.local(0, 0, 0.95);
            const p = nearest(mouth, (q) => q.state !== 'gone' && q.state !== 'held' && flat(q.mesh.position, mouth) < 0.9, true);
            if (p) { p.squash = 1; if (p.kind === 'box') p.hit(this.fwd(), 1.6, 0.8); }
            pop('CHOMP!', head, '#ff4fa3');
        } else if (e.name === 'grab') {
            const hands = this.local(0, 0, 0.55);
            const p = nearest(hands, (q) => q.kind === 'pillow' && q.state === 'rest' && flat(q.mesh.position, hands) < 0.8, true);
            if (p) { p.state = 'held'; this.held = p; }
            else { // nothing to grab: tear up a sheet of cardboard instead
                const sheet = new Prop('pillow', this.pos.x, this.pos.z);
                sheet.temp = true; sheet.state = 'held'; this.held = sheet;
            }
        } else if (e.name === 'rip' && this.held) {
            const p = this.held; this.held = null;
            const b = this.cat.b, hl = new THREE.Vector3(), hr = new THREE.Vector3();
            b.handL.getWorldPosition(hl); b.handR.getWorldPosition(hr);
            const out = hr.clone().sub(hl).setY(0).normalize();
            halfPillow(hl, out.clone().multiplyScalar(-2.6).setY(3.2));
            halfPillow(hr, out.clone().multiplyScalar(2.6).setY(3.2));
            dust(hl.clone().lerp(hr, 0.5), 0.6);
            p.mesh.visible = false;
            if (p.temp) { scene.remove(p.mesh); props.splice(props.indexOf(p), 1); }
            else { p.state = 'gone'; p.restT = 0; }
            pop('RIIIP!', head, '#c6ff33');
        } else if (e.name === 'swipe') {
            slash(this, e.data);
        } else if (e.name === 'land' || e.name === 'thud') {
            dust(this.pos, e.name === 'thud' ? 1.1 : 0.8);
        } else if (e.name === 'say') {
            pop(e.data, this.local(0, 2.8, 0.4), e.data === 'AWOO' ? '#33d6ff' : '#ffe14d');
        }
    }
    carry() {
        const b = this.cat.b, hl = new THREE.Vector3(), hr = new THREE.Vector3();
        b.handL.getWorldPosition(hl); b.handR.getWorldPosition(hr);
        const m = this.held.mesh;
        m.position.copy(hl).lerp(hr, 0.5); m.position.y -= 0.02;
        m.rotation.set(0, this.yaw, 0);
        const w = hl.distanceTo(hr);
        m.scale.set(clamp(w / 0.62, 0.8, 1.9), clamp(1.1 - (w - 0.62) * 0.8, 0.6, 1.1), 1);
    }
}
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
function nearest(pt, ok, flatOnly) {
    let best = null, bd = Infinity;
    for (const p of props) { if (!ok(p)) continue; const d = flatOnly ? flat(p.mesh.position, pt) : p.mesh.position.distanceTo(pt); if (d < bd) { bd = d; best = p; } }
    return best;
}

// ------------------------------------------------------------------ tasks --
// generator tasks: each `yield` waits one frame
function* playClip(ag, name, opts = {}) {
    const slot = ag.anim.play(name, { ...opts, restart: true });
    while (!slot.done && ag.anim.cur === slot) yield;
}
function* idleFor(ag, s) { ag.anim.play('idle'); let t = 0; while (t < s) { t += ag.dt; yield; } }
function* face(ag, yaw) {
    const err = wrap(yaw - ag.yaw);
    if (Math.abs(err) > 0.5) { yield* playClip(ag, 'turn', { angle: err }); return; }
    ag.anim.play('idle');
    let t = 0;
    while (Math.abs(wrap(yaw - ag.yaw)) > 0.01 && t < 0.6) { const e = wrap(yaw - ag.yaw); ag.yaw += clamp(e, -2.5 * ag.dt, 2.5 * ag.dt); t += ag.dt; yield; }
}
function* walkTo(ag, x, z, run = false, skip = []) {
    const path = route({ x: ag.pos.x, z: ag.pos.z }, { x, z }, skip);
    for (let i = 0; i < path.length; i++) {
        const last = i === path.length - 1;
        yield* walkStraight(ag, path[i], run, last ? 0.1 : 0.4);
    }
}
function* walkStraight(ag, p, run, tol) {
    let t = 0;
    for (;;) {
        const dx = p.x - ag.pos.x, dz = p.z - ag.pos.z, d = Math.hypot(dx, dz);
        if (d < tol || t > 20) return;
        const err = wrap(Math.atan2(dx, dz) - ag.yaw);
        if (Math.abs(err) > 1.5) { yield* playClip(ag, 'turn', { angle: err }); continue; }
        const rate = run ? 4.2 : 3.0;
        ag.yaw = wrap(ag.yaw + clamp(err, -rate * ag.dt, rate * ag.dt));
        ag.anim.play(run && d > 1.3 ? 'run' : 'walk');
        t += ag.dt;
        yield;
    }
}
function* getDown(ag) {
    if (!ag.onTop()) return;
    yield* dropTask(ag);
}
function* wander(ag, run = Math.random() < 0.3) {
    yield* getDown(ag);
    const p = randomSpot();
    yield* walkTo(ag, p.x, p.z, run);
    yield* idleFor(ag, rand(0.4, 1.2));
}
function* climbTask(ag) {
    yield* getDown(ag);
    if (!take('ledge', ag)) { yield* wander(ag); return; }
    const x = clamp(ag.pos.x, LEDGE.x0 + 0.7, LEDGE.x1 - 0.7), z = LEDGE.z1 + 0.6;
    yield* walkTo(ag, x, z);
    yield* face(ag, PI);
    ag.locked = true;
    ag.pos.x = x; ag.pos.z = z;
    ag.anim.play('climb', { wall: 0.6, fade: 0.3 });
    while (ag.pos.y + 1.5 < LEDGE.h) yield;
    yield* playClip(ag, 'mantle', { up: LEDGE.h - ag.pos.y, wall: 0.6, fade: 0.2 });
    ag.pos.y = LEDGE.h;
    yield* idleFor(ag, 0.8);
    yield* playClip(ag, pick(['howl', 'wave', 'meow', 'stretch']));
    yield* idleFor(ag, 0.4);
    yield* dropTask(ag);
}
function* dropTask(ag) {
    ag.locked = true;
    // stand with your heels 0.12 from the front edge, back to the drop
    const z = LEDGE.z1 - 0.12;
    if (Math.abs(ag.pos.z - z) > 0.05 || Math.abs(wrap(ag.yaw - PI)) > 0.1) {
        yield* face(ag, 0);
        ag.anim.play('walk');
        while (ag.pos.z < z - 0.02) yield;
        yield* playClip(ag, 'turn', { angle: wrap(PI - ag.yaw) });
        ag.pos.z = z;
    }
    yield* playClip(ag, 'hangdrop', { h: LEDGE.h });
    ag.pos.y = 0;
    ag.locked = false;
    free(ag);
}
function* crawlTask(ag) {
    yield* getDown(ag);
    if (!take('bench', ag)) { yield* wander(ag); return; }
    const zc = (BENCH.z0 + BENCH.z1) / 2;
    const fromLeft = ag.pos.x < (BENCH.x0 + BENCH.x1) / 2;
    const x0 = fromLeft ? BENCH.x0 - 1.1 : BENCH.x1 + 1.1, x1 = fromLeft ? BENCH.x1 + 1.3 : BENCH.x0 - 1.3;
    yield* walkTo(ag, x0, zc);
    yield* face(ag, fromLeft ? PI / 2 : -PI / 2);
    ag.locked = true;
    ag.anim.play('crawl', { fade: 0.5 });
    while (fromLeft ? ag.pos.x < x1 : ag.pos.x > x1) { ag.pos.z += (zc - ag.pos.z) * Math.min(1, ag.dt * 3); yield; }
    ag.anim.play('idle', { fade: 0.5 });
    ag.locked = false;
    yield* idleFor(ag, 0.8);
    free(ag);
}
function* approach(ag, p, dist) {
    const v = new THREE.Vector3().subVectors(ag.pos, p.mesh.position).setY(0);
    if (v.lengthSq() < 1e-4) v.set(0, 0, 1);
    v.normalize();
    const spot = p.mesh.position.clone().addScaledVector(v, dist);
    spot.x = clamp(spot.x, WALK.x0, WALK.x1); spot.z = clamp(spot.z, WALK.z0, WALK.z1);
    yield* walkTo(ag, spot.x, spot.z);
    const d = new THREE.Vector3().subVectors(p.mesh.position, ag.pos);
    yield* face(ag, Math.atan2(d.x, d.z));
}
function* propTask(ag, kinds, dist, clipName) {
    yield* getDown(ag);
    const p = nearest(ag.pos, (q) => kinds.includes(q.kind) && q.state === 'rest' && !q.temp && (!q.lock || q.lock === ag));
    if (!p) { yield* playClip(ag, clipName); return; }
    p.lock = ag;
    yield* approach(ag, p, dist);
    if (p.state === 'rest') yield* playClip(ag, clipName);
    else yield* idleFor(ag, 0.5);
    if (p.lock === ag) p.lock = null;
}
const punchTask = (ag) => propTask(ag, ['box'], 1.15, 'punch');
const biteTask = (ag) => propTask(ag, ['box'], 1.05, 'bite');
const ripTask = (ag) => propTask(ag, ['pillow'], 0.62, 'rip');
function* emote(ag, name) {
    if (name === 'dance') { ag.anim.play('dance'); let t = 0; while (t < 4) { t += ag.dt; yield; } ag.anim.play('idle'); return; }
    if (name === 'idle') { yield* idleFor(ag, 3); return; }
    if (['walk', 'run'].includes(name)) { yield* wander(ag, name === 'run'); return; }
    if (name === 'crawl') { yield* crawlTask(ag); return; }
    yield* playClip(ag, name);
}
function taskFor(ag, name) {
    switch (name) {
        case 'climb': return climbTask(ag);
        case 'hangdrop': return ag.onTop() ? dropTask(ag) : climbTask(ag);
        case 'crawl': return crawlTask(ag);
        case 'punch': return punchTask(ag);
        case 'bite': return biteTask(ag);
        case 'rip': return ripTask(ag);
        default: return emote(ag, name);
    }
}
function* brain(ag) {
    const r = Math.random();
    if (r < 0.28) yield* wander(ag);
    else if (r < 0.38) yield* punchTask(ag);
    else if (r < 0.45) yield* biteTask(ag);
    else if (r < 0.53) yield* ripTask(ag);
    else if (r < 0.62) yield* climbTask(ag);
    else if (r < 0.71) yield* crawlTask(ag);
    else {
        yield* getDown(ag);
        yield* emote(ag, pick(['wave', 'sit', 'stretch', 'yawn', 'dance', 'howl', 'meow', 'swipe', 'jump', 'fall']));
    }
}

// ---------------------------------------------------------------- control --
const state = { style: params.get('style') || 'smooth', auto: !STUDIO, follow: !STUDIO, speed: 1, lowres: false };
const agents = {
    smooth: new Agent('smooth', 0.8, 0.6),
    voxel: new Agent('voxel', -0.9, 0.9),
};
function active() {
    return state.style === 'both' ? [agents.smooth, agents.voxel] : [agents[state.style]];
}
function setStyle(s) {
    state.style = s;
    for (const k of ['smooth', 'voxel']) {
        const on = s === 'both' || s === k;
        agents[k].active = on; agents[k].cat.root.visible = on;
    }
    document.querySelectorAll('[data-style]').forEach((b) => {
        b.classList.toggle('on', b.dataset.style === s); b.setAttribute('aria-pressed', String(b.dataset.style === s));
    });
}
setStyle(state.style);
function command(name) {
    for (const ag of active()) { ag.manual = performance.now() + 9000; ag.setTask(taskFor(ag, name), name, false); }
    showNow(name);
}

// move buttons
const GROUPS = [
    ['Get around', ['idle', 'walk', 'run', 'turn', 'crawl', 'climb', 'hangdrop', 'jump']],
    ['Fight', ['punch', 'bite', 'rip', 'swipe']],
    ['Moods', ['wave', 'sit', 'stretch', 'yawn', 'dance', 'fall', 'howl', 'meow']],
];
const label = Object.fromEntries(MOVES);
const colors = ['c-lime', 'c-pink', 'c-cyan', 'c-orange', 'c-purple'];
const movesEl = document.getElementById('moves');
GROUPS.forEach(([title, names], gi) => {
    const g = document.createElement('div'); g.className = 'group';
    g.innerHTML = `<b>${title}</b><div class="move-grid"></div>`;
    const grid = g.querySelector('.move-grid');
    names.forEach((n, i) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = `chip-btn ${colors[(gi * 3 + i) % colors.length]}`;
        btn.textContent = label[n] || n; btn.dataset.move = n;
        btn.addEventListener('click', () => command(n));
        grid.appendChild(btn);
    });
    movesEl.appendChild(g);
});
document.querySelectorAll('[data-style]').forEach((b) => b.addEventListener('click', () => setStyle(b.dataset.style)));
const toggle = (id, key, after) => {
    const b = document.getElementById(id);
    const paint = () => { b.classList.toggle('on', state[key]); b.setAttribute('aria-pressed', String(state[key])); };
    paint();
    b.addEventListener('click', () => { state[key] = !state[key]; paint(); after && after(); });
};
toggle('auto', 'auto');
toggle('follow', 'follow');
toggle('lowres', 'lowres', () => { stage.classList.toggle('lowres', state.lowres); resize(); });
const speed = document.getElementById('speed'), speedOut = document.getElementById('speed-out');
speed.addEventListener('input', () => { state.speed = +speed.value; speedOut.textContent = (+speed.value).toFixed(2).replace(/\.?0+$/, '') + '×'; });

const nowEl = document.getElementById('now');
let nowT = 0;
function showNow(name) { nowEl.hidden = false; nowEl.textContent = (label[name] || name).toUpperCase(); nowT = 2.2; }

// keyboard: drive the first visible cat
const keys = new Set();
let crawlMode = false;
window.addEventListener('keydown', (e) => {
    if (e.target.closest && e.target.closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
    keys.add(k);
    const ag = active()[0];
    const act = { j: 'punch', k: 'bite', l: 'rip', ' ': 'jump' }[k];
    if (act && !e.repeat) {
        for (const a of active()) { a.manual = performance.now() + 9000; a.setTask(act === 'rip' || act === 'bite' || act === 'punch' ? nearbyOrInPlace(a, act) : emote(a, act), act); }
        showNow(act);
    }
    if (k === 'c' && !e.repeat) { crawlMode = !crawlMode; showNow(crawlMode ? 'crawl' : 'walk'); }
    void ag;
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
function nearbyOrInPlace(ag, act) {
    const kinds = act === 'rip' ? ['pillow'] : ['box'];
    const p = nearest(ag.pos, (q) => kinds.includes(q.kind) && q.state === 'rest');
    if (p && p.mesh.position.distanceTo(ag.pos) < 2.4) return propTask(ag, kinds, act === 'rip' ? 0.62 : act === 'punch' ? 1.15 : 1.05, act);
    return playClip(ag, act);
}
function* driveTask(ag) {
    // a task that just follows the keyboard until the keys are released
    for (;;) {
        const v = keyVector();
        if (!v) { ag.anim.play('idle', { fade: 0.25 }); return; }
        const want = Math.atan2(v.x, v.z);
        const run = keys.has('shift') && !crawlMode;
        const err = wrap(want - ag.yaw);
        ag.yaw = wrap(ag.yaw + clamp(err, -6 * ag.dt, 6 * ag.dt));
        ag.anim.play(crawlMode ? 'crawl' : run ? 'run' : 'walk', { fade: crawlMode ? 0.4 : 0.2 });
        yield;
    }
}
function keyVector() {
    let f = 0, r = 0;
    if (keys.has('w') || keys.has('arrowup')) f += 1;
    if (keys.has('s') || keys.has('arrowdown')) f -= 1;
    if (keys.has('d') || keys.has('arrowright')) r += 1;
    if (keys.has('a') || keys.has('arrowleft')) r -= 1;
    if (!f && !r) return null;
    const cf = new THREE.Vector3(); camera.getWorldDirection(cf); cf.y = 0; cf.normalize();
    const cr = new THREE.Vector3(-cf.z, 0, cf.x);
    return cf.multiplyScalar(f).addScaledVector(cr, r);
}

// ------------------------------------------------------------------- loop --
function resize() {
    const w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h) return;
    renderer.setPixelRatio(state.lowres ? 0.35 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h; camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
const followT = new THREE.Vector3(0, 1.2, 0);
let running = true;
document.addEventListener('visibilitychange', () => { running = !document.hidden; clock.getDelta(); });
function step(dtRaw) {
    const dt = Math.min(0.05, dtRaw) * state.speed;
    // keyboard takes over the first cat while keys are down
    const v = keyVector();
    if (v) for (const ag of active()) {
        if (ag.taskName !== 'drive' && !ag.locked && !ag.onTop()) { ag.setTask(driveTask(ag), 'drive'); }
        ag.manual = performance.now() + 8000;
    }
    for (const ag of Object.values(agents)) if (ag.active) ag.update(dt);
    // keep two cats from walking through each other
    if (state.style === 'both') {
        const a = agents.smooth, b = agents.voxel;
        const d = new THREE.Vector3().subVectors(a.pos, b.pos).setY(0), L = d.length();
        if (L < 1.0 && L > 1e-4 && !a.locked && !b.locked && Math.abs(a.pos.y - b.pos.y) < 0.5) {
            d.multiplyScalar((1.0 - L) / L * 0.5);
            a.pos.add(d); b.pos.sub(d); a.sync(); b.sync();
        }
    }
    for (const p of props) p.update(dt);
    updateFx(dt);
    if (nowT > 0) { nowT -= dtRaw; if (nowT <= 0) nowEl.hidden = true; }
    if (state.follow) {
        const ags = active();
        const c = new THREE.Vector3();
        for (const ag of ags) { const h = new THREE.Vector3(); ag.cat.b.hips.getWorldPosition(h); c.add(h); }
        c.divideScalar(ags.length); c.y += 0.45;
        const prevT = followT.clone();
        followT.lerp(c, 1 - Math.exp(-dtRaw * 3));
        const delta = followT.clone().sub(prevT);
        controls.target.add(delta); camera.position.add(delta);
    }
    controls.update();
}
function loop() {
    requestAnimationFrame(loop);
    if (!running || STUDIO) return;
    step(clock.getDelta());
    renderer.render(scene, camera);
}
requestAnimationFrame(loop);
if (reduceMotion) { state.speed = 0.5; speed.value = '0.5'; speedOut.textContent = '0.5×'; }

// ------------------------------------------------------------ test hooks ---
// __cat.studio(style) → a bare stage; __cat.pose(clip, t) → that frame
const studioWall = new THREE.Mesh(new THREE.BoxGeometry(2.4, 4, 0.2), new THREE.MeshLambertMaterial({ color: 0x5b4a9a }));
studioWall.castShadow = true;
studioWall.receiveShadow = true; studioWall.visible = false; scene.add(studioWall);
const studioPillow = new THREE.Mesh(pillowGeo, pillowMat); studioPillow.visible = false; scene.add(studioPillow);
window.__cat = {
    agents, CLIPS, MOVES, scene, camera, renderer,
    style: setStyle,
    command,
    studio(style = 'smooth', view = 'three') {
        setStyle(style);
        state.auto = false; state.follow = false;
        env.visible = false; props.forEach((p) => { p.mesh.visible = false; });
        for (const ag of active()) { ag.task = null; ag.locked = false; }
        this.view = view;
    },
    pose(name, t, opts = {}, view) {
        const ags = active();
        view = view || this.view || 'three';
        const yaw0 = { three: 0.62, front: 0, side: PI / 2, back: PI }[view] ?? view;
        const Y = new THREE.Vector3(0, 1, 0);
        // where the clip starts, and the ledge it needs (in root space)
        let y0 = 0, block = null;
        if (name === 'climb') block = { z0: 0.6, z1: 2.6, top: LEDGE.h };
        if (name === 'mantle') { y0 = LEDGE.h - (opts.up ?? 1.45); block = { z0: 0.6, z1: 2.6, top: LEDGE.h }; }
        if (name === 'hangdrop') { y0 = LEDGE.h; block = { z0: -0.12, z1: 2.0, top: LEDGE.h }; }
        ags.forEach((ag, i) => {
            const x0 = ags.length > 1 ? (i ? 1.0 : -1.0) : 0;
            ag.anim.frozen = true;
            const base = new THREE.Vector3(x0, 0, 0).applyAxisAngle(Y, yaw0);
            ag.yaw = yaw0; ag.pos.set(base.x, y0, base.z); ag.sync();
            const r = ag.anim.freezeAt(name, t, opts);
            const off = new THREE.Vector3(r[0], 0, r[2]).applyAxisAngle(Y, yaw0);
            ag.pos.set(base.x + off.x, y0 + r[1], base.z + off.z);
            ag.yaw = yaw0 + r[3]; ag.sync();
            ag.anim.apply(0);
        });
        studioWall.visible = !!block;
        if (block) {
            const w = ags.length > 1 ? 4.6 : 2.6;
            studioWall.scale.set(w / 2.4, block.top / 4, (block.z1 - block.z0) / 0.2);
            studioWall.position.copy(new THREE.Vector3(0, block.top / 2, (block.z0 + block.z1) / 2).applyAxisAngle(Y, yaw0));
            studioWall.rotation.y = yaw0;
        }
        const ag = ags[0];
        studioPillow.visible = name === 'rip' && t >= 0.45 && t < 1.78;
        if (studioPillow.visible) {
            const hl = new THREE.Vector3(), hr = new THREE.Vector3();
            ag.cat.b.handL.getWorldPosition(hl); ag.cat.b.handR.getWorldPosition(hr);
            studioPillow.position.copy(hl).lerp(hr, 0.5); studioPillow.rotation.set(0, ag.yaw, 0);
            const w = hl.distanceTo(hr); studioPillow.scale.set(clamp(w / 0.62, 0.8, 1.9), 1, 1);
        }
        // frame the cat(s)
        const c = new THREE.Vector3();
        ags.forEach((a) => { const h = new THREE.Vector3(); a.cat.b.chest.getWorldPosition(h); c.add(h); });
        c.divideScalar(ags.length);
        const z = this.zoom || 1;
        const dist = (ags.length > 1 ? 6.2 : 4.6) / z;
        const look = this.look || [0, 0.35, 0];
        camera.position.set(c.x + look[0], c.y + 0.9 / z + look[1] - 0.35, c.z + dist);
        camera.lookAt(c.x + look[0], c.y + look[1], c.z);
        renderer.render(scene, camera);
    },
    clipDur: (n) => CLIPS[n].dur,
};
window.__catReady = true;
