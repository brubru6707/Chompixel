// The animated Stick Cat: a procedural three.js rig built from the traced
// drawing (assets/mascot/analysis.json, made by tools/mascot/analyze.py).
//
// One skeleton, two looks:
//   style 'smooth': red tubes and capsules, like mascot #2 (Stick Cat)
//   style 'voxel' : the same bones skinned with cubes on one 0.05 grid
//
// Skeleton (root-local: +Y up, the cat faces +Z, its left is +X):
//   root
//    └ hips ─ spine ─ chest ─ neck ─ head ─ skull / jaw (hinged) / ears
//          │          └ uArmL ─ fArmL ─ handL (+ claws)   (and R)
//          ├ thighL ─ shinL ─ footL (+ toes)              (and R)
//          └ tail0 ─ tail1 ─ … ─ tail8
// Limb bones hang along their local -Y; spine, neck and tail grow along +Y.
// Every joint is covered (capsule caps / shared voxel cells), so nothing can
// come apart when the rig bends.
//
// It imports three by URL (not the bare 'three') so it also loads on pages
// without an import map, like the landing page's quirks.
import * as THREE from '../../assets/vendor/three/three.module.min.js';

export const G = 0.05; // voxel size; every length below is a multiple of it

export const DIM = {
    hipY: 0.775,                  // hip joint height when standing straight
    spine: 0.30, chest: 0.30, neck: 0.10,
    shX: 0.05, shY: 0.15,         // shoulders, in chest space
    ua: 0.40, fa: 0.35,           // upper arm, forearm
    hipX: 0.05, th: 0.40, sh: 0.35, foot: 0.025,
    tailSeg: 0.10, tailN: 9,
    // head, in head space (origin = top of the neck)
    hc: new THREE.Vector3(0, 0.45, 0), rx: 0.5628, ry: 0.5122, rd: 0.46,
    cutY: 0.175,                  // skull/jaw split, just under the 'w' mouth
    hinge: new THREE.Vector3(0, 0.11, -0.06),     // near the top of the neck, so the neck never shows inside the open mouth
};
DIM.legLen = DIM.th + DIM.sh;
DIM.armLen = DIM.ua + DIM.fa;

const RED = '#fe0100';
const CREAM = '#fffaf0';
const VOX_CREAM = '#ecdfc8';   // a shade warmer, so white fangs read on the voxel face
const INK = '#1d1638';
const MOUTH = '#3a0710';
const TONGUE = '#ff6f8e';
const FANG = '#ffffff';

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

// ------------------------------------------------------- drawing → head ----
function drawingTools(A) {
    const [hcx, hcy] = A.head.center;
    const { hc, rx, ry, rd } = DIM;
    // drawing coords (x right, y down, 0..1) → head space (x, y), S = 2
    const toHead = ([px, py]) => [(px - hcx) * 2, hc.y - (py - hcy) * 2];
    const frontZ = (x, y) => {
        const u = x / rx, v = (y - hc.y) / ry;
        return rd * Math.sqrt(Math.max(0, 1 - u * u - v * v));
    };
    const normalAt = (p) => V3(p.x / (rx * rx), (p.y - hc.y) / (ry * ry), p.z / (rd * rd)).normalize();
    // project a drawing point onto the front of the head, lifted off it
    const onFace = (pt, lift = 0) => {
        const [x, y] = toHead(pt);
        const z = frontZ(x, y);
        const n = normalAt(V3(x, y, z));
        return V3(x, y, z).addScaledVector(n, lift);
    };
    return { toHead, frontZ, onFace, normalAt };
}

function densify(pts, step) {
    const out = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
        for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
    }
    return out;
}

// ============================================================== skeleton ===
function makeSkeleton() {
    const b = {};
    const bone = (name, parent, x, y, z) => {
        const o = new THREE.Group();
        o.name = name;
        o.position.set(x, y, z);
        if (parent) parent.add(o);
        b[name] = o;
        return o;
    };
    const root = new THREE.Group();
    root.name = 'cat';
    const hips = bone('hips', root, 0, DIM.hipY, 0);
    const spine = bone('spine', hips, 0, 0, 0);
    const chest = bone('chest', spine, 0, DIM.spine, 0);
    const neck = bone('neck', chest, 0, DIM.chest, 0);
    const head = bone('head', neck, 0, DIM.neck, 0);
    bone('skull', head, 0, 0, 0);
    bone('jaw', head, DIM.hinge.x, DIM.hinge.y, DIM.hinge.z);
    for (const [s, sg] of [['L', 1], ['R', -1]]) {
        const ua = bone('uArm' + s, chest, sg * DIM.shX, DIM.shY, 0);
        const fa = bone('fArm' + s, ua, 0, -DIM.ua, 0);
        bone('hand' + s, fa, 0, -DIM.fa, 0);
        const th = bone('thigh' + s, hips, sg * DIM.hipX, 0, 0);
        const sh = bone('shin' + s, th, 0, -DIM.th, 0);
        bone('foot' + s, sh, 0, -DIM.sh, 0);
    }
    let p = bone('tail0', hips, 0, 0.0, -0.035);
    for (let i = 1; i < DIM.tailN; i++) p = bone('tail' + i, p, 0, DIM.tailSeg, 0);
    return { root, b };
}

// ============================================================ smooth look ==
function smoothMaterials() {
    const std = (c, r = 0.5, extra) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: 0, ...extra });
    return {
        red: std(RED, 0.42),
        cream: std(CREAM, 0.62),
        ink: std(INK, 0.5),
        mouth: std(MOUTH, 0.9),
        tongue: std(TONGUE, 0.7),
        fang: std(FANG, 0.3),
    };
}

function capsuleAlong(len, r, dir, m) {
    // a capsule from the bone's origin to (0, dir*len, 0)
    const g = new THREE.CapsuleGeometry(r, len, 5, 10);
    g.translate(0, dir * len / 2, 0);
    return mesh(g, m);
}
function ball(r, m, seg = 12) { return mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg * 0.6 | 0)), m); }
function mesh(g, m) { const o = new THREE.Mesh(g, m); o.castShadow = true; return o; }

function tubeThrough(points, r, m, capEnds = true, radial = 8) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    const g = new THREE.TubeGeometry(curve, Math.max(8, points.length * 3), r, radial, false);
    const grp = new THREE.Group();
    grp.add(mesh(g, m));
    if (capEnds) {
        const a = ball(r, m, 8); a.position.copy(points[0]); grp.add(a);
        const z = ball(r, m, 8); z.position.copy(points[points.length - 1]); grp.add(z);
    }
    return grp;
}

// a pointy claw / toe: a cone that hooks a little toward +Z, tip at +Y
function clawGeometry(len, r, hook) {
    const g = new THREE.CylinderGeometry(0, r, len, 8, 6);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
        const t = (p.getY(i) + len / 2) / len; // 0 base → 1 tip
        p.setZ(i, p.getZ(i) + hook * t * t);
    }
    g.computeVertexNormals();
    g.translate(0, len / 2, 0);
    return g;
}
function aim(obj, dir) {
    obj.quaternion.setFromUnitVectors(V3(0, 1, 0), dir.clone().normalize());
}

function buildSmooth(A, b) {
    const M = smoothMaterials();
    const R = 0.028;           // stroke radius (the drawn line width / 2)
    const tools = drawingTools(A);
    const parts = { eyes: [], ears: [] };

    // ---- pelvis knot: hips, spine root and both thighs meet in one blob, and
    // a short bar joins the two hip sockets, so the torso visibly sits on the legs
    b.hips.add(ball(0.046, M.red, 14));
    const bar = mesh(new THREE.CapsuleGeometry(R, DIM.hipX * 2, 4, 8), M.red);
    bar.rotation.z = Math.PI / 2; b.hips.add(bar);

    b.spine.add(capsuleAlong(DIM.spine, R, 1, M.red));
    b.chest.add(capsuleAlong(DIM.chest, R, 1, M.red));
    b.chest.add(ball(0.032, M.red)); // mid-torso knot
    // the neck: red up to the head's underside, then a dark throat knot
    // inside the head, which is what shows at the back of a wide-open mouth
    b.neck.add(capsuleAlong(DIM.neck - 0.05, R, 1, M.red));
    const throat = ball(0.052, M.mouth, 12); throat.position.y = DIM.neck - 0.01; b.neck.add(throat);
    for (const s of ['L', 'R']) {
        const sg = s === 'L' ? 1 : -1;
        // shoulder bar from the torso line to the shoulder socket
        const sb = mesh(new THREE.CapsuleGeometry(R, DIM.shX, 4, 8), M.red);
        sb.rotation.z = Math.PI / 2; sb.position.set(sg * DIM.shX / 2, DIM.shY, 0); b.chest.add(sb);
        b['uArm' + s].add(ball(0.034, M.red));
        b['uArm' + s].add(capsuleAlong(DIM.ua, R, -1, M.red));
        b['fArm' + s].add(ball(0.031, M.red));
        b['fArm' + s].add(capsuleAlong(DIM.fa, R, -1, M.red));
        b['hand' + s].add(ball(0.036, M.red));
        // three pointy claws, fanned in the hand plane like the drawing
        const cg = clawGeometry(0.2, 0.026, 0.035);
        for (const a of [-0.62, 0, 0.62]) {
            const c = mesh(cg, M.red);
            aim(c, V3(Math.sin(a) * sg, -Math.cos(a), 0));
            b['hand' + s].add(c);
        }
        b['thigh' + s].add(ball(0.034, M.red));
        b['thigh' + s].add(capsuleAlong(DIM.th, R, -1, M.red));
        b['shin' + s].add(ball(0.031, M.red));
        b['shin' + s].add(capsuleAlong(DIM.sh, R, -1, M.red));
        b['foot' + s].add(ball(0.034, M.red));
        const tg = clawGeometry(0.15, 0.024, -0.02);
        for (const a of [-0.5, 0, 0.5]) {
            const t = mesh(tg, M.red);
            aim(t, V3(Math.sin(a), -0.16, Math.cos(a)));
            t.position.y = -0.004;
            b['foot' + s].add(t);
        }
    }
    // thin curly tail: tapering capsules, one per bone
    for (let i = 0; i < DIM.tailN; i++) {
        const r = R * (1 - 0.42 * i / (DIM.tailN - 1));
        b['tail' + i].add(capsuleAlong(DIM.tailSeg, r, 1, M.red));
    }

    // ---- head: a cream ellipsoid cut in two under the mouth; the bottom part
    // is the jaw, hinged at the back so the mouth can open very wide
    const { hc, rx, ry, rd, cutY, hinge } = DIM;
    const c = (cutY - hc.y) / ry;          // cut height on the unit sphere
    const thC = Math.acos(c);
    const skullS = new THREE.Group(); skullS.position.copy(hc); skullS.scale.set(rx, ry, rd);
    b.skull.add(skullS);
    skullS.add(mesh(new THREE.SphereGeometry(1, 48, 30, 0, Math.PI * 2, 0, thC), M.cream));
    const roof = new THREE.Mesh(new THREE.CircleGeometry(Math.sin(thC), 40), M.mouth);
    roof.rotation.x = Math.PI / 2; roof.position.y = c; skullS.add(roof);

    const jawS = new THREE.Group(); jawS.position.copy(hc).sub(hinge); jawS.scale.set(rx, ry, rd);
    b.jaw.add(jawS);
    jawS.add(mesh(new THREE.SphereGeometry(1, 48, 18, 0, Math.PI * 2, thC, Math.PI - thC), M.cream));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(Math.sin(thC), 40), M.mouth);
    floor.rotation.x = -Math.PI / 2; floor.position.y = c + 0.002; jawS.add(floor);
    const tongue = new THREE.Mesh(new THREE.CircleGeometry(Math.sin(thC) * 0.5, 28), M.tongue);
    tongue.rotation.x = -Math.PI / 2; tongue.position.set(0, c + 0.02, 0.28); tongue.scale.set(1.1, 1.3, 1);
    jawS.add(tongue);
    // two little lower teeth on the jaw's rim, seen only when it opens
    for (const sg of [-1, 1]) {
        const t = mesh(new THREE.ConeGeometry(0.022, 0.07, 6), M.fang);
        const x = sg * 0.16, y = cutY + 0.025;
        t.position.set(x, y, tools.frontZ(x, y) - 0.03).sub(hinge);
        b.jaw.add(t);
    }

    // the drawn outline around the face, split with the head
    const t0 = Math.asin(c);
    const ring = (a0, a1) => {
        const pts = [];
        for (let i = 0; i <= 48; i++) {
            const t = a0 + (a1 - a0) * i / 48;
            pts.push(V3(rx * Math.cos(t), hc.y + ry * Math.sin(t), 0));
        }
        return pts;
    };
    b.skull.add(tubeThrough(ring(t0, Math.PI - t0), R, M.red));
    const jr = tubeThrough(ring(Math.PI - t0, Math.PI * 2 + t0), R, M.red);
    jr.position.copy(hinge).negate(); b.jaw.add(jr);

    // face: brows and the 'w' mouth as tubes on the skull, dot eyes, fangs
    const stroke = (pts, r, lift = 0.014) =>
        tubeThrough(densify(pts, 0.01).map((p) => tools.onFace(p, lift)), r, M.red);
    for (const br of A.brows) b.skull.add(stroke(br, 0.025));
    b.skull.add(stroke(A.mouth, 0.025));
    for (const e of A.eyes) {
        const p = tools.onFace(e.center, 0.0);
        const n = tools.normalAt(p);
        const g = new THREE.Group(); g.position.copy(p);
        g.quaternion.setFromUnitVectors(V3(0, 0, 1), n);
        const s = ball(e.radius * 2, M.red, 16); s.scale.set(1, 1, 0.45);
        g.add(s); b.skull.add(g); parts.eyes.push(g);
    }
    for (const f of A.fangs) {
        const b0 = tools.onFace(f.base[0]), b1 = tools.onFace(f.base[1]);
        const tip = tools.onFace(f.tip, 0.05);
        const base = b0.clone().add(b1).multiplyScalar(0.5);
        const len = tip.distanceTo(base);
        const g = new THREE.CylinderGeometry(0, Math.max(0.026, b0.distanceTo(b1) / 2), len, 10);
        g.translate(0, len / 2, 0);
        const m = mesh(g, M.fang); m.position.copy(base);
        aim(m, tip.clone().sub(base));
        b.skull.add(m);
    }
    // whiskers: three per cheek
    for (const sg of [-1, 1]) {
        const base = tools.onFace([A.head.center[0] + sg * 0.13, A.head.center[1] + 0.07], -0.01);
        for (const dv of [0.112, -0.02, -0.152]) {
            const tip = base.clone().add(V3(sg * 0.42, dv, 0.08));
            const mid = base.clone().lerp(tip, 0.5).add(V3(0, 0.02, 0.03));
            b.skull.add(tubeThrough([base, mid, tip], 0.008, M.ink, false, 5));
        }
    }

    // ears: the scribble-filled outlines, extruded, each on a pivot at the
    // head's edge so it can twitch and fold back
    for (const e of A.ears) {
        const { poly, pivot, side } = earPolygon(A, e, tools);
        const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x - pivot[0], y - pivot[1])));
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 2, curveSegments: 4 });
        g.translate(0, 0, -0.05);
        const ear = b['ear' + side] || new THREE.Group();
        ear.name = 'ear' + side; ear.position.set(pivot[0], pivot[1], -0.02);
        ear.rotation.y = side === 'L' ? 0.28 : -0.28;
        ear.userData.restY = ear.rotation.y;
        ear.add(mesh(g, M.red));
        b.skull.add(ear); b['ear' + side] = ear; parts.ears.push(ear);
    }
    return parts;
}

// an ear's hull in head space, plus a pivot on the head's rim toward it
function earPolygon(A, e, tools) {
    const { hc, rx, ry } = DIM;
    let poly = e.hull.map((p) => tools.toHead(p));
    // keep it counter-clockwise for THREE.Shape
    let area = 0;
    for (let i = 0; i < poly.length; i++) {
        const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
        area += ax * by - bx * ay;
    }
    if (area < 0) poly = poly.reverse();
    const cx = poly.reduce((s, p) => s + p[0], 0) / poly.length;
    const cy = poly.reduce((s, p) => s + p[1], 0) / poly.length;
    const dx = cx - hc.x, dy = cy - hc.y;
    const k = 1 / Math.hypot(dx / rx, dy / ry) * 0.9;
    const side = cx > 0 ? 'L' : 'R';
    return { poly, pivot: [hc.x + dx * k, hc.y + dy * k], side };
}

// ============================================================= voxel look ==
// A voxel set: Map "i,j,k" → color. Meshed with only the faces that touch
// air, vertex-colored, one mesh per bone. All cells sit on the same G grid
// in their bone's space, so the cat stays one clean pixel object.
class Vox {
    constructor() { this.m = new Map(); }
    key(i, j, k) { return i + ',' + j + ',' + k; }
    set(i, j, k, c) { this.m.set(this.key(i, j, k), [i, j, k, c]); return this; }
    has(i, j, k) { return this.m.has(this.key(i, j, k)); }
    get(i, j, k) { const v = this.m.get(this.key(i, j, k)); return v && v[3]; }
    del(i, j, k) { this.m.delete(this.key(i, j, k)); }
    get size() { return this.m.size; }
    // origin: where cell (0,0,0)'s center sits in the bone's space
    mesh(origin = V3(0, 0, 0), faceColor = null) {
        const pos = [], nor = [], col = [];
        const F = [
            [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
            [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
            [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]],
        ];
        const h = G / 2, color = new THREE.Color();
        for (const [i, j, k, c] of this.m.values()) {
            const cx = origin.x + i * G, cy = origin.y + j * G, cz = origin.z + k * G;
            for (const [n, u, v] of F) {
                if (this.has(i + n[0], j + n[1], k + n[2])) continue;
                color.set(faceColor ? faceColor(i, j, k, c, n) : c);
                const corner = (su, sv) => [
                    cx + (n[0] + su * u[0] + sv * v[0]) * h,
                    cy + (n[1] + su * u[1] + sv * v[1]) * h,
                    cz + (n[2] + su * u[2] + sv * v[2]) * h,
                ];
                const q = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
                for (const idx of [0, 1, 2, 0, 2, 3]) {
                    pos.push(...q[idx]); nor.push(...n); col.push(color.r, color.g, color.b);
                }
            }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        return g;
    }
}

// 4-connected (face-connected) raster of a 2D segment in cell units: no
// diagonal-only steps, so a line can never break into separate pixels
function raster2(x0, y0, x1, y1, put) {
    let i = Math.round(x0), j = Math.round(y0);
    const ie = Math.round(x1), je = Math.round(y1);
    put(i, j);
    let guard = 0;
    while ((i !== ie || j !== je) && guard++ < 400) {
        // step along whichever axis keeps us closest to the true line
        const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1;
        const dist = (a, b) => {
            const t = Math.max(0, Math.min(1, ((a - x0) * dx + (b - y0) * dy) / L2));
            return Math.hypot(a - (x0 + dx * t), b - (y0 + dy * t));
        };
        const si = Math.sign(ie - i), sj = Math.sign(je - j);
        const ci = si ? dist(i + si, j) : Infinity, cj = sj ? dist(i, j + sj) : Infinity;
        if (ci <= cj) i += si; else j += sj;
        put(i, j);
    }
}

function pointInPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi) inside = !inside;
    }
    return inside;
}

function buildVoxel(A, b) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0 });
    const parts = { eyes: [], ears: [] };
    const add = (bone, vox, origin, faceColor) => {
        const m = new THREE.Mesh(vox.mesh(origin, faceColor), mat);
        m.castShadow = true;
        b[bone].add(m);
        return m;
    };
    const n = (len) => Math.round(len / G);
    const column = (len, dir, from = 1) => {
        const v = new Vox();
        for (let i = from; i <= n(len); i++) v.set(0, dir * i, 0, RED);
        return v;
    };

    // hips own the pelvis cells: spine root and both hip sockets
    add('hips', new Vox().set(0, 0, 0, RED).set(1, 0, 0, RED).set(-1, 0, 0, RED));
    add('spine', column(DIM.spine, 1));
    const chest = column(DIM.chest, 1);
    chest.set(1, n(DIM.shY), 0, RED).set(-1, n(DIM.shY), 0, RED); // shoulder sockets
    add('chest', chest);
    // the neck sits inside the head's underside: dark, so it reads as the throat when the mouth opens
    add('neck', new Vox().set(0, 1, 0, MOUTH).set(0, 2, 0, MOUTH));
    for (const s of ['L', 'R']) {
        const sg = s === 'L' ? 1 : -1;
        add('uArm' + s, column(DIM.ua, -1));
        add('fArm' + s, column(DIM.fa, -1));
        // claws: three 4-connected rays fanned in the hand plane
        const claws = new Vox();
        for (const a of [-0.62, 0, 0.62]) {
            raster2(0, 0, Math.sin(a) * sg * 4.2, -Math.cos(a) * 4.2, (i, j) => { if (i || j) claws.set(i, j, 0, RED); });
        }
        add('hand' + s, claws);
        add('thigh' + s, column(DIM.th, -1));
        add('shin' + s, column(DIM.sh, -1));
        // a little 3-toed paw on the ground layer, pointing forward
        const paw = new Vox();
        for (const [i, k] of [[-1, 1], [0, 1], [1, 1], [-1, 2], [0, 2], [1, 2], [0, 3]]) paw.set(i, 0, k, RED);
        add('foot' + s, paw);
    }
    for (let i = 0; i < DIM.tailN; i++) add('tail' + i, column(DIM.tailSeg, 1));

    // ---- head ----
    const { hc, rx, ry, rd, hinge } = DIM;
    const tools = drawingTools(A);
    const J0 = Math.round(hc.y / G);         // head center row
    const RI = Math.ceil(rx / G) + 1, RJ = Math.ceil(ry / G) + 1, RK = Math.ceil(rd / G) + 1;
    // the front is sliced flat at KF: a face plate, so the drawn face is
    // painted on one plane of pixels instead of across curved terraces
    const KF = 4;
    const inEll = (i, j, k) => {
        const x = i * G / rx, y = (j - J0) * G / ry, z = k * G / rd;
        return x * x + y * y + z * z <= 1;
    };
    const inside = (i, j, k) => k <= KF && inEll(i, j, k);
    const cutJ = Math.floor(DIM.cutY / G);     // rows ≤ cutJ belong to the jaw
    const skull = new Vox(), jaw = new Vox();
    const put = (i, j, k, c) => (j <= cutJ ? jaw : skull).set(i, j, k, c);
    const front = new Map();                  // (i,j) → front-most k
    for (let i = -RI; i <= RI; i++) for (let j = J0 - RJ; j <= J0 + RJ; j++) for (let k = -RK; k <= RK; k++) {
        if (!inside(i, j, k)) continue;
        put(i, j, k, VOX_CREAM);
        const key = i + ',' + j;
        if (!front.has(key) || front.get(key) < k) front.set(key, k);
    }
    // the face: a hand-drawn pixel template after the drawing (the same one
    // the static v3 model uses), on a fixed integer grid around the head's
    // centre so it is symmetric: angry 2-thick brows, 3x3 eyes, a boxy
    // 1-thick 'w', two white fangs. It only recolours cells of the flat
    // plate, so nothing sticks out and nothing wraps round the sides.
    // rows: blocks above (+) / below (-) the head centre; columns: blocks right of centre
    const FACE = {
        6: { r: [-6, -5, 5, 6] },
        5: { r: [-6, -5, -4, -3, 3, 4, 5, 6] },
        4: { r: [-4, -3, -2, 2, 3, 4] },
        2: { e: [-6, -5, -4, 4, 5, 6] },
        1: { e: [-6, -5, -4, 4, 5, 6] },
        0: { e: [-6, -5, -4, 4, 5, 6] },
        [-2]: { r: [-6, 6] },
        [-3]: { r: [-6, 0, 6] },
        [-4]: { r: [-6, 0, 6] },
        [-5]: { r: [-5, -4, -3, -2, -1, 1, 2, 3, 4, 5] },
        [-6]: { f: [-5, -4, -3, 3, 4, 5] },     // fangs hang off the mouth line
        [-7]: { f: [-4, 4] },
    };
    const onPlate = (i, j) => front.get(i + ',' + j) === KF;
    const eyeCells = { L: [], R: [] };
    let skipped = 0;
    for (const [dk, row] of Object.entries(FACE)) {
        const j = J0 + Number(dk);
        for (const [kind, cols] of Object.entries(row)) for (const i of cols) {
            if (!onPlate(i, j)) { skipped++; continue; }
            if (kind === 'r') put(i, j, KF, RED);
            else if (kind === 'e') { (j <= cutJ ? jaw : skull).del(i, j, KF); eyeCells[i > 0 ? 'L' : 'R'].push([i, j]); }
            else {
                // fangs stay on the skull, so they hang over the open mouth
                jaw.del(i, j, KF); skull.del(i, j, KF);
                skull.set(i, j, KF, FANG);
            }
        }
    }
    if (skipped) console.warn('[mascot] voxel face cells off the plate:', skipped);
    // eyes: their own meshes (centred on the 3x3) so they can blink; a cream
    // cell sits behind each one, so a squashed eye reads as shut
    for (const s of ['R', 'L']) {
        const cs = eyeCells[s];
        if (!cs.length) continue;
        const ci = Math.round(cs.reduce((a, c) => a + c[0], 0) / cs.length);
        const cj = Math.round(cs.reduce((a, c) => a + c[1], 0) / cs.length);
        const eye = new Vox();
        for (const [i, j] of cs) eye.set(i - ci, j - cj, KF, RED);
        const g = new THREE.Group(); g.position.set(ci * G, cj * G, 0); b.skull.add(g);
        const m = new THREE.Mesh(eye.mesh(), mat); m.castShadow = true; g.add(m);
        parts.eyes.push(g);
    }
    // mouth insides: the cut faces are dark, the jaw floor has a pink tongue
    const inner = (lowerSide) => (i, j, k, c, nrm) => {
        if (!lowerSide && nrm[1] === -1 && j === cutJ + 1) return MOUTH;
        if (lowerSide && nrm[1] === 1 && j === cutJ) return (Math.abs(i) <= 3 && k >= 0 && k <= 6) ? TONGUE : MOUTH;
        return c;
    };
    add('skull', skull, V3(0, 0, 0), inner(false));
    add('jaw', jaw, V3(-hinge.x, -hinge.y, -hinge.z), inner(true));

    // ears: the hull polygon filled with cells, two deep, minus whatever is
    // inside the head, on a grid-aligned pivot at the rim
    for (const e of A.ears) {
        const { poly, pivot, side } = earPolygon(A, e, tools);
        const pi = Math.round(pivot[0] / G), pj = Math.round(pivot[1] / G);
        const pc = poly.map(([x, y]) => [x / G, y / G]);
        const ear = new Vox();
        let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
        for (const [x, y] of pc) { i0 = Math.min(i0, x); i1 = Math.max(i1, x); j0 = Math.min(j0, y); j1 = Math.max(j1, y); }
        for (let i = Math.floor(i0); i <= Math.ceil(i1); i++) for (let j = Math.floor(j0); j <= Math.ceil(j1); j++) {
            if (!pointInPoly(i, j, pc)) continue;
            for (const k of [0, -1]) {
                if (inside(i, j, k) || skull.has(i, j, k) || jaw.has(i, j, k)) continue;
                ear.set(i - pi, j - pj, k, RED);
            }
        }
        const g = new THREE.Group(); g.name = 'ear' + side; g.position.set(pi * G, pj * G, 0);
        g.rotation.y = side === 'L' ? 0.2 : -0.2; g.userData.restY = g.rotation.y;
        const m = new THREE.Mesh(ear.mesh(), mat); m.castShadow = true; g.add(m);
        b.skull.add(g); b['ear' + side] = g; parts.ears.push(g);
    }
    return parts;
}

// ================================================================ the cat ==
export class StickCat {
    constructor(A, style = 'smooth') {
        this.A = A;
        this.style = style;
        const { root, b } = makeSkeleton();
        this.root = root;
        this.b = b;
        const parts = style === 'voxel' ? buildVoxel(A, b) : buildSmooth(A, b);
        this.eyes = parts.eyes;
        this.ears = parts.ears;
        this.boneNames = Object.keys(b).filter((k) => !['skull'].includes(k));
        this._q = new THREE.Quaternion();
        this._e = new THREE.Euler();
    }

    setEyes(closed) {
        const s = Math.max(0.12, 1 - closed);
        for (const e of this.eyes) e.scale.y = s;
    }
}

// =============================================================== two-bone IK
// Rotate `upper` and `lower` (limbs that hang along local -Y) so the end of
// `lower` reaches `target` (world), bending toward `pole` (world direction).
const _s = new THREE.Vector3(), _d = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _t = new THREE.Vector3();
const _m = new THREE.Matrix4(), _qu = new THREE.Quaternion(), _ql = new THREE.Quaternion(), _qp = new THREE.Quaternion();
const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
export function solveTwoBone(upper, lower, l1, l2, target, pole, weight = 1) {
    if (weight <= 0.001) return;
    upper.parent.updateWorldMatrix(true, false);
    upper.getWorldPosition(_s);
    _d.copy(target).sub(_s);
    let L = _d.length();
    const maxL = (l1 + l2) * 0.999, minL = Math.abs(l1 - l2) + 0.01;
    L = Math.min(maxL, Math.max(minL, L));
    _d.normalize();
    _p.copy(pole).addScaledVector(_d, -pole.dot(_d));
    if (_p.lengthSq() < 1e-6) _p.set(0, 0, 1).addScaledVector(_d, -_d.z);
    _p.normalize();
    const a = (l1 * l1 - l2 * l2 + L * L) / (2 * L);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
    _e.copy(_s).addScaledVector(_d, a).addScaledVector(_p, h);       // elbow / knee
    _t.copy(_s).addScaledVector(_d, L);                               // reachable end
    _x.crossVectors(_d, _p).normalize();                              // hinge axis
    // upper: +Y points from the elbow back to the shoulder
    _y.copy(_s).sub(_e).normalize(); _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z); _qu.setFromRotationMatrix(_m);
    _y.copy(_e).sub(_t).normalize(); _z.crossVectors(_x, _y);
    _m.makeBasis(_x, _y, _z); _ql.setFromRotationMatrix(_m);
    upper.parent.getWorldQuaternion(_qp);
    _q1.copy(_qp).invert().multiply(_qu);         // upper, local
    _q2.copy(_qu).invert().multiply(_ql);         // lower, local (parent = upper)
    if (weight >= 0.999) { upper.quaternion.copy(_q1); lower.quaternion.copy(_q2); }
    else { upper.quaternion.slerp(_q1, weight); lower.quaternion.slerp(_q2, weight); }
}

export async function loadAnalysis(url = new URL('../../assets/mascot/analysis.json', import.meta.url)) {
    const r = await fetch(url);
    return r.json();
}
