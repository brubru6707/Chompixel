// Wyzer quirk: a retail camera box drops in, shakes, pops its flaps, bursts,
// and the parts of the real Wyzer rig fly out of its edges and stack up into
// it: heatsink base, blue acrylic plate (ultrasonic "eyes" + PIR dome),
// Raspberry Pi, and the camera on top. Then the wires snake in, the camera's
// LED blinks, and a local-AI scan sweeps the rig. Every pixel is drawn in code
// on a 160×100 canvas; CSS scales it up with image-rendering: pixelated.

import { cvs as sprCvs } from './sprites.js';

const W = 160, H = 100, FLOOR = 94;

const C = {
    ink: '#120d24', panel: '#1d1638', panel2: '#2a2150', line: '#3d3270',
    lime: '#c6ff33', pink: '#ff4fa3', cyan: '#33d6ff', orange: '#ff9a3c',
    purple: '#a37bff', yellow: '#ffe14d', teal: '#2ee6b0', red: '#ff5a5a', white: '#f3efff',
};

const BOXES = [
    { front: '#c8955a', top: '#e0b07a', side: '#8a5a2e', inside: '#4a2e16', tape: '#ecdcae', label: '#f3efff', accent: C.pink, text: C.ink },
    { front: '#e6e9f3', top: '#ffffff', side: '#aeb3c6', inside: '#5a5f73', tape: C.lime, label: C.ink, accent: C.lime, text: C.white },
    { front: '#2a2536', top: '#3d3650', side: '#17131f', inside: '#0b0912', tape: C.cyan, label: C.cyan, accent: C.pink, text: C.ink },
    { front: '#ff9a3c', top: '#ffb46a', side: '#b8611c', inside: '#5a2d0a', tape: C.yellow, label: C.ink, accent: C.yellow, text: C.white },
];
const LABELS = ['CAM V3', 'PAN CAM', 'SMART', 'HOME'];

// Tiny pixel font (5 rows tall, variable width).
const GLYPHS = {
    A: ['.#.', '#.#', '###', '#.#', '#.#'], C: ['###', '#..', '#..', '#..', '###'],
    E: ['###', '#..', '##.', '#..', '###'], H: ['#.#', '#.#', '###', '#.#', '#.#'],
    I: ['###', '.#.', '.#.', '.#.', '###'], L: ['#..', '#..', '#..', '#..', '###'],
    M: ['#...#', '##.##', '#.#.#', '#...#', '#...#'], N: ['#..#', '##.#', '#.##', '#..#', '#..#'],
    O: ['###', '#.#', '#.#', '#.#', '###'], P: ['##.', '#.#', '##.', '#..', '#..'],
    R: ['##.', '#.#', '##.', '#.#', '#.#'], S: ['###', '#..', '###', '..#', '###'],
    T: ['###', '.#.', '.#.', '.#.', '.#.'], V: ['#.#', '#.#', '#.#', '#.#', '.#.'],
    D: ['##.', '#.#', '#.#', '#.#', '##.'], U: ['#.#', '#.#', '#.#', '#.#', '###'],
    3: ['###', '..#', '.##', '..#', '###'], ' ': ['..', '..', '..', '..', '..'],
};

// Final top-left position + size of each rig part (they stack bottom-up).
const PARTS = {
    base: { x: 63, y: 78, w: 34, h: 16 },
    plate: { x: 58, y: 63, w: 44, h: 16 },
    pi: { x: 60, y: 49, w: 40, h: 14 },
    cam: { x: 69, y: 26, w: 22, h: 23 },
};
// Where a part pops out of the (burst) box, and which way it is thrown.
const EDGES = {
    left: { x: 54, y: 80, dx: -1, dy: -0.35 },
    right: { x: 106, y: 80, dx: 1, dy: -0.35 },
    flapL: { x: 68, y: 60, dx: -0.55, dy: -1 },
    flapR: { x: 92, y: 60, dx: 0.55, dy: -1 },
};
// Wires, in final canvas coordinates; they snake in after the parts land.
const WIRES = [
    { c: '#3a3550', hl: '#6a6290', thick: 2, pts: [[99, 53], [106, 51], [114, 47], [122, 50], [119, 58], [111, 57], [114, 65], [125, 68], [133, 61], [130, 53], [124, 50]] },
    { c: '#e8e8f0', hl: '#ffffff', thick: 1, pts: [[60, 57], [54, 61], [50, 70], [52, 82], [59, 89], [64, 90]] },
    { c: C.lime, thick: 1, pts: [[75, 26], [71, 19], [73, 13], [79, 12], [81, 19], [80, 26]] },
    { c: C.yellow, thick: 1, pts: [[84, 26], [86, 18], [91, 16], [93, 22], [89, 27]] },
    { c: C.orange, thick: 1, pts: [[87, 67], [94, 64], [97, 60], [96, 57]] },
    { c: C.purple, thick: 1, pts: [[89, 67], [97, 66], [100, 61], [99, 58]] },
];

const easeOutCubic = (k) => 1 - Math.pow(1 - k, 3);
const easeInOut = (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2);
const easeOutBounce = (k) => {
    const n = 7.5625, d = 2.75;
    if (k < 1 / d) return n * k * k;
    if (k < 2 / d) return n * (k -= 1.5 / d) * k + 0.75;
    if (k < 2.5 / d) return n * (k -= 2.25 / d) * k + 0.9375;
    return n * (k -= 2.625 / d) * k + 0.984375;
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
};

// Rasterize a polyline into a dense list of integer pixels (for the wire reveal).
function rasterize(pts) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) || 1;
        for (let s = 0; s < n; s++) out.push([Math.round(x0 + (x1 - x0) * s / n), Math.round(y0 + (y1 - y0) * s / n)]);
    }
    out.push(pts[pts.length - 1]);
    return out;
}
const WIRE_PIX = WIRES.map((w) => rasterize(w.pts));

export default function create(root, opts = {}) {
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    root.appendChild(cv);
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // ---------- primitive pixel helpers ----------
    const R = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };
    const disc = (cx, cy, r, c) => {
        ctx.fillStyle = c;
        for (let dy = -r; dy <= r; dy++) {
            const half = Math.floor(Math.sqrt(r * r - dy * dy) + 0.35);
            ctx.fillRect(Math.round(cx - half), Math.round(cy + dy), half * 2 + 1, 1);
        }
    };
    // Scanline polygon fill on whole pixels, so edges stay crisp (no AA).
    const poly = (pts, c) => {
        ctx.fillStyle = c;
        const ys = pts.map((p) => p[1]);
        const y0 = Math.floor(Math.min(...ys)), y1 = Math.ceil(Math.max(...ys));
        for (let y = y0; y <= y1; y++) {
            const yc = y + 0.5, xs = [];
            for (let i = 0; i < pts.length; i++) {
                const [ax, ay] = pts[i], [bx, by] = pts[(i + 1) % pts.length];
                if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) xs.push(ax + (yc - ay) * (bx - ax) / (by - ay));
            }
            xs.sort((a, b) => a - b);
            for (let i = 0; i + 1 < xs.length; i += 2) {
                const a = Math.round(xs[i]), b = Math.round(xs[i + 1]);
                if (b > a) ctx.fillRect(a, y, b - a, 1);
            }
        }
    };
    const textWidth = (s) => [...s].reduce((w, ch) => w + (GLYPHS[ch] ? GLYPHS[ch][0].length : 3) + 1, -1);
    const text = (s, x, y, c) => {
        ctx.fillStyle = c;
        let cx = Math.round(x);
        for (const ch of s) {
            const g = GLYPHS[ch];
            if (!g) { cx += 4; continue; }
            g.forEach((row, ry) => { for (let rx = 0; rx < row.length; rx++) if (row[rx] === '#') ctx.fillRect(cx + rx, Math.round(y) + ry, 1, 1); });
            cx += g[0].length + 1;
        }
    };

    // ---------- backdrop (rendered once) ----------
    const bg = document.createElement('canvas');
    bg.width = W; bg.height = H;
    {
        const b = bg.getContext('2d');
        b.fillStyle = 'rgba(18, 13, 36, 0.93)';
        b.fillRect(0, 0, W, H);
        // Dithered spotlight behind the rig.
        for (let y = 0; y < FLOOR; y++) for (let x = 0; x < W; x++) {
            const d = ((x - 80) / 58) ** 2 + ((y - 58) / 44) ** 2;
            if (d < 1 && (x + y) % 2 === 0) { b.fillStyle = d < 0.45 ? '#2f2559' : '#241c47'; b.fillRect(x, y, 1, 1); }
        }
        b.fillStyle = C.panel; b.fillRect(0, FLOOR, W, H - FLOOR);
        b.fillStyle = C.line; b.fillRect(0, FLOOR, W, 1);
        for (let x = 0; x < W; x += 8) { b.fillStyle = '#2a2150'; b.fillRect(x, FLOOR + 2 + ((x / 8) % 2) * 2, 4, 1); }
        // Floor shadow under the rig.
        b.fillStyle = '#0e0a1c'; b.fillRect(56, FLOOR - 1, 48, 2);
    }

    // ---------- rig parts (x, y = top-left) ----------
    const drawBase = (x, y) => {
        x = Math.round(x); y = Math.round(y);
        R(x, y + 4, 34, 12, '#000');
        R(x + 1, y + 5, 32, 10, '#24314f');
        R(x + 1, y + 5, 32, 1, '#9fd8ff');
        R(x + 1, y + 5, 1, 10, '#6fa8c8'); R(x + 32, y + 5, 1, 10, '#6fa8c8');
        R(x + 2, y + 14, 30, 1, C.cyan);
        R(x + 6, y, 22, 13, '#000');
        R(x + 7, y + 1, 20, 11, '#2a2a34');
        for (let i = 0; i < 10; i++) R(x + 8 + i * 2, y + 1, 1, 11, '#4c4c60');
        R(x + 7, y + 1, 20, 1, '#5c5c74');
    };
    const drawPlate = (x, y) => {
        x = Math.round(x); y = Math.round(y);
        R(x, y, 44, 16, '#000');
        R(x + 1, y + 1, 42, 14, '#2b3fb0');
        R(x + 1, y + 1, 42, 1, '#7084ff');
        R(x + 1, y + 14, 42, 1, '#1b2878');
        R(x + 3, y + 10, 1, 3, C.yellow); R(x + 5, y + 10, 2, 3, C.yellow); R(x + 6, y + 11, 0, 0, C.yellow);
        // Ultrasonic module: blue PCB with two silver "eyes".
        R(x + 7, y + 3, 24, 10, '#000');
        R(x + 8, y + 4, 22, 8, '#1f6fd0');
        for (const ex of [13, 25]) {
            disc(x + ex, y + 8, 4, '#d4d8e2');
            disc(x + ex, y + 8, 3, '#3a3a48');
            R(x + ex - 1, y + 7, 1, 1, '#5a5a6e'); R(x + ex + 1, y + 9, 1, 1, '#5a5a6e'); R(x + ex - 2, y + 6, 1, 1, '#ffffff');
        }
        // PIR dome: white, faceted.
        disc(x + 37, y + 9, 4, '#000');
        disc(x + 37, y + 9, 3, '#f3f3f3');
        R(x + 38, y + 10, 2, 2, '#c8c8d4'); R(x + 36, y + 8, 1, 1, '#d8d8e2'); R(x + 38, y + 7, 1, 1, '#d8d8e2');
        R(x + 35, y + 7, 1, 1, '#ffffff');
    };
    const drawPi = (x, y) => {
        x = Math.round(x); y = Math.round(y);
        R(x, y, 40, 9, '#000');
        R(x + 1, y + 1, 38, 7, '#22222c');
        R(x + 1, y + 1, 38, 1, '#3c3c4e');
        for (let i = 0; i < 12; i++) for (let j = 0; j < 2; j++) R(x + 3 + i * 3, y + 3 + j * 2, 1, 1, '#4a4a62');
        R(x - 1, y + 9, 42, 5, '#000');
        R(x, y + 9, 40, 4, '#1e8a4a');
        R(x, y + 12, 40, 1, '#156b38');
        for (let i = 0; i < 16; i++) R(x + 4 + i * 2, y + 9, 1, 1, C.yellow);
        R(x + 36, y + 10, 5, 3, '#c9ced8'); R(x + 36, y + 10, 5, 1, '#eef0f6');
        R(x - 2, y + 10, 2, 2, '#9a9aaa');
        R(x + 12, y + 10, 4, 2, '#111');
    };
    const drawCam = (x, y, led) => {
        x = Math.round(x); y = Math.round(y);
        R(x + 7, y + 19, 8, 4, '#000');
        R(x + 8, y + 19, 6, 3, '#2b5fd0'); R(x + 8, y + 19, 6, 1, '#5a8ff0');
        R(x, y, 22, 20, '#000');
        R(x + 1, y + 1, 20, 18, '#eef0f6');
        R(x + 17, y + 1, 4, 18, '#c9ccd8');
        R(x + 1, y + 1, 19, 1, '#ffffff');
        R(x + 3, y + 4, 14, 13, '#000');
        R(x + 4, y + 5, 12, 11, '#2a2a3a');
        disc(x + 10, y + 10, 4, '#5a5a70');
        disc(x + 10, y + 10, 3, '#0b0b14');
        R(x + 9, y + 8, 1, 1, '#8fd8ff'); R(x + 11, y + 11, 1, 1, C.cyan);
        R(x + 13, y + 6, 2, 2, C.yellow);
        R(x + 5, y + 6, 1, 1, led ? '#ff3b3b' : '#5a1a1a');
        if (led) { R(x + 4, y + 6, 1, 1, '#7a2020'); R(x + 6, y + 6, 1, 1, '#7a2020'); }
    };
    const DRAW = { base: drawBase, plate: drawPlate, pi: drawPi, cam: drawCam };

    // ---------- the box (front 40×28, 6px of depth) ----------
    const BX = 58, BY = 66;
    const drawBox = (ox, oy, flap, pal, label) => {
        const x = BX + Math.round(ox), y = BY + Math.round(oy);
        // Side + front.
        for (let j = 0; j < 6; j++) R(x + 40 + j, y - j, 1, 28, j === 5 ? '#000' : pal.side);
        R(x - 1, y - 1, 42, 30, '#000');
        R(x, y, 40, 28, pal.front);
        R(x, y + 27, 40, 1, pal.side);
        // Label panel: little camera icon + product name.
        R(x + 3, y + 3, 34, 21, '#000');
        R(x + 4, y + 4, 32, 19, pal.label);
        const ix = x + 14, iy = y + 6;
        R(ix, iy, 12, 9, pal.text); R(ix + 1, iy + 1, 10, 7, pal.accent);
        disc(ix + 6, iy + 4, 2, pal.text); R(ix + 6, iy + 3, 1, 1, '#ffffff');
        R(ix + 5, iy + 9, 2, 2, pal.text);
        text(label, x + 20 - Math.floor(textWidth(label) / 2), y + 16, pal.text);
        // Top: closed lid, or two flaps hinged on the side edges.
        const tl = [x, y], tr = [x + 40, y], br = [x + 46, y - 6], bl = [x + 6, y - 6];
        if (flap <= 0) {
            poly([tl, tr, br, bl], pal.top);
            R(x + 17, y - 6, 1, 1, pal.tape);
            poly([[x + 17, y], [x + 23, y], [x + 29, y - 6], [x + 23, y - 6]], pal.tape);
            R(x, y - 1, 40, 1, '#000');
        } else {
            poly([tl, tr, br, bl], pal.inside);
            R(x + 8, y - 5, 30, 2, '#000');
            // Each flap swings up around its hinge edge (the box's left / right top edge).
            const th = flap * 2.05, len = 20;
            const flapPoly = (h1, h2, sgn, fill) => {
                const v = [sgn * len * Math.cos(th), -len * Math.sin(th) * 0.85];
                const q = [h1, h2, [h2[0] + v[0], h2[1] + v[1]], [h1[0] + v[0], h1[1] + v[1]]];
                poly(q, fill);
                for (let i = 0; i < 4; i++) rasterize([q[i], q[(i + 1) % 4]]).forEach(([px, py]) => R(px, py, 1, 1, '#000'));
            };
            flapPoly([x, y], [x + 6, y - 6], 1, pal.top);
            flapPoly([x + 40, y], [x + 46, y - 6], -1, pal.side);        }
    };

    // ---------- particles ----------
    let parts = [];
    const spawnShards = (pal) => {
        const cols = [pal.front, pal.top, pal.side, pal.tape, pal.label, '#000'];
        for (let i = 0; i < 56; i++) {
            const x = rand(BX, BX + 44), y = rand(BY - 6, BY + 28);
            const a = Math.atan2(y - 78, x - 80) + rand(-0.4, 0.4), sp = rand(40, 110);
            parts.push({ kind: 'shard', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - rand(40, 90), life: rand(0.9, 1.6), age: 0, c: pick(cols), s: pick([1, 1, 2, 2, 3]) });
        }
        for (let i = 0; i < 4; i++) {
            const a = -Math.PI / 2 + (i - 1.5) * 0.7;
            parts.push({ kind: 'shard', x: 80, y: 74, vx: Math.cos(a) * 95, vy: Math.sin(a) * 95, life: 1.3, age: 0, c: pal.front, s: 5, edge: pal.side });
        }
        parts.push({ kind: 'ring', x: 80, y: 78, life: 0.28, age: 0 });
    };
    const spawnSparkles = (x, y, n = 9) => {
        const cols = [C.lime, C.yellow, C.cyan, C.white, C.pink];
        for (let i = 0; i < n; i++) {
            const a = rand(0, Math.PI * 2), sp = rand(18, 55);
            parts.push({ kind: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.35, 0.6), age: 0, c: pick(cols) });
        }
    };
    const spawnPuff = (x, y, pal) => {
        for (let i = 0; i < 6; i++) parts.push({ kind: 'shard', x: x + rand(-3, 3), y: y + rand(-2, 2), vx: rand(-25, 25), vy: rand(-40, -10), life: rand(0.3, 0.5), age: 0, c: pick([pal.front, pal.top, '#ffffff']), s: 1 });
    };
    const stepParticles = (dt) => {
        for (const p of parts) {
            p.age += dt;
            if (p.kind === 'ring') continue;
            p.vy += (p.kind === 'spark' ? 40 : 190) * dt;
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.kind === 'shard' && p.y > FLOOR - p.s) { p.y = FLOOR - p.s; p.vy *= -0.35; p.vx *= 0.6; }
        }
        parts = parts.filter((p) => p.age < p.life);
    };
    const drawParticles = () => {
        for (const p of parts) {
            const k = p.age / p.life;
            if (p.kind === 'ring') {
                const r = Math.round(4 + k * 30);
                ctx.globalAlpha = 1 - k;
                for (let i = 0; i < 16; i++) {
                    const a = i / 16 * Math.PI * 2;
                    R(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r * 0.7, 2, 2, i % 2 ? C.white : C.yellow);
                }
                ctx.globalAlpha = 1;
            } else if (p.kind === 'spark') {
                if (k < 0.5) { R(p.x - 1, p.y, 3, 1, p.c); R(p.x, p.y - 1, 1, 3, p.c); } else R(p.x, p.y, 1, 1, p.c);
            } else {
                ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
                R(p.x, p.y, p.s, p.s, p.c);
                if (p.edge) { R(p.x, p.y + p.s - 1, p.s, 1, p.edge); }
                ctx.globalAlpha = 1;
            }
        }
    };

    // ---------- one randomized run ----------
    let plan = null;
    const newPlan = () => {
        const j = () => rand(0.88, 1.12);
        const sc = rand(0.92, 1.08);
        const edges = shuffle(Object.keys(EDGES));
        const order = ['base', 'plate', 'pi', 'cam'];
        const p = {
            pal: pick(BOXES), label: pick(LABELS),
            tShake: 0.8 * sc, tOpen: 1.5 * sc, tBurst: 2.05 * sc,
            parts: [], wires: [], fired: new Set(), rigShake: 0,
        };
        let t = 2.25 * sc;
        order.forEach((name) => {
            const e = EDGES[edges[order.indexOf(name)]];
            const f = PARTS[name];
            const E = [f.x + f.w / 2, f.y + f.h / 2];
            const S = [e.x, e.y];
            const Cx = Math.max(8, Math.min(W - 8, S[0] + e.dx * rand(30, 42)));
            const Cy = Math.max(4, Math.min(FLOOR - 10, S[1] + e.dy * rand(26, 36) - 14));
            const dur = 0.72 * j();
            p.parts.push({ name, S, C: [Cx, Cy], E, t0: t, t1: t + dur });
            t += 0.46 * j() * sc;
        });
        let tw = p.parts[p.parts.length - 1].t1 + 0.15;
        WIRES.forEach((w, i) => {
            const dur = (i === 0 ? 0.9 : 0.55) * j();
            p.wires.push({ i, t0: tw, t1: tw + dur });
            tw += 0.17 * j();
        });
        p.tDone = Math.max(...p.wires.map((w) => w.t1));
        p.tEnd = p.tDone + 3.4;
        return p;
    };

    const bez = (a, b, c, u) => (1 - u) * (1 - u) * a + 2 * (1 - u) * u * b + u * u * c;
    const partPos = (pp, k) => {
        const u = easeOutCubic(k);
        return [bez(pp.S[0], pp.C[0], pp.E[0], u), bez(pp.S[1], pp.C[1], pp.E[1], u)];
    };

    // HUD after assembly: corner brackets tightening around the rig, a scan
    // line, REC and a "LOCAL AI" tag (no video leaves the house).
    const drawHud = (t, p, staticFrame) => {
        const k = staticFrame ? 1 : clamp01((t - p.tDone - 0.15) / 0.35);
        if (k <= 0) return;
        const pad = Math.round((1 - easeOutCubic(k)) * 14);
        const x0 = 50 - pad, y0 = 9 - pad, x1 = 110 + pad, y1 = 92 + Math.min(pad, 2);
        const L = 6, col = C.lime;
        R(x0, y0, L, 1, col); R(x0, y0, 1, L, col);
        R(x1 - L + 1, y0, L, 1, col); R(x1, y0, 1, L, col);
        R(x0, y1, L, 1, col); R(x0, y1 - L + 1, 1, L, col);
        R(x1 - L + 1, y1, L, 1, col); R(x1, y1 - L + 1, 1, L, col);
        if (k >= 1) {
            text('LOCAL AI', 120, 18, col);
            text('NO CLOUD', 120, 25, '#b9b0dd');
            if (!staticFrame) {
                const s = (t - p.tDone - 0.5) / 1.6;
                if (s > 0 && s < 1) {
                    const sy = Math.round(y0 + 2 + s * (y1 - y0 - 4));
                    ctx.globalAlpha = 0.18; R(x0 + 1, sy - 6, x1 - x0 - 1, 6, col);
                    ctx.globalAlpha = 0.8; R(x0 + 1, sy, x1 - x0 - 1, 1, col);
                    ctx.globalAlpha = 1;
                }
            }
            const on = staticFrame || Math.floor(t * 2.2) % 2 === 0;
            if (on) disc(139, 8, 2, C.red);
            text('REC', 143, 6, C.white);
        }
    };

    const render = (t, dt) => {
        const p = plan;
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(bg, 0, 0);

        // Fire one-shot events.
        const fire = (id, at, fn) => { if (t >= at && !p.fired.has(id)) { p.fired.add(id); fn(); } };
        fire('land', 0.62 * (p.tShake / 0.8), () => { for (let i = 0; i < 8; i++) parts.push({ kind: 'shard', x: rand(58, 104), y: FLOOR - 1, vx: rand(-30, 30), vy: rand(-30, -8), life: 0.4, age: 0, c: '#5a4d8a', s: 1 }); });
        fire('open', p.tOpen + 0.1, () => spawnPuff(80, 60, p.pal));
        fire('burst', p.tBurst, () => spawnShards(p.pal));
        p.parts.forEach((pp) => {
            fire('emerge-' + pp.name, pp.t0, () => spawnPuff(pp.S[0], pp.S[1], p.pal));
            fire('snap-' + pp.name, pp.t1, () => { spawnSparkles(pp.E[0], pp.E[1] - PARTS[pp.name].h / 2); p.rigShake = 0.12; });
        });
        fire('done', p.tDone, () => { spawnSparkles(80, 40, 14); spawnSparkles(80, 80, 10); });
        stepParticles(dt);
        if (p.rigShake > 0) p.rigShake -= dt;
        const jx = p.rigShake > 0 ? (Math.random() < 0.5 ? -1 : 1) : 0;

        // The box: drop, shake, flaps, then gone.
        if (t < p.tBurst) {
            const kd = clamp01(t / (p.tShake * 0.8));
            let oy = -(1 - easeOutBounce(kd)) * 80, ox = 0;
            if (t > p.tShake && t < p.tOpen) {
                const amp = 0.5 + 2 * (t - p.tShake) / (p.tOpen - p.tShake);
                ox = Math.round(Math.sin(t * 70) * amp); oy += Math.round(Math.abs(Math.cos(t * 55)) * -amp * 0.5);
            }
            const flap = t > p.tOpen ? easeOutBounce(clamp01((t - p.tOpen) / 0.4)) : 0;
            const swell = t > p.tBurst - 0.15 ? Math.round(Math.sin(t * 90)) : 0;
            drawBox(ox + swell, oy, flap, p.pal, p.label);
        }

        // Parts: landed ones sit in place (z-order bottom-up), flying ones on top.
        const led = t > p.tDone && Math.floor(t * 2.5) % 2 === 0;
        const flying = [];
        for (const pp of p.parts) {
            const f = PARTS[pp.name];
            if (t >= pp.t1) DRAW[pp.name](f.x + jx, f.y, led);
            else if (t >= pp.t0) flying.push(pp);
        }
        // Wires snake in from their first pixel.
        p.wires.forEach((wv) => {
            if (t < wv.t0) return;
            const w = WIRES[wv.i], pix = WIRE_PIX[wv.i];
            const k = clamp01((t - wv.t0) / (wv.t1 - wv.t0));
            const n = Math.max(1, Math.floor(easeInOut(k) * pix.length));
            for (let i = 0; i < n; i++) {
                const [x, y] = pix[i];
                R(x + jx, y, w.thick, w.thick, w.c);
                if (w.hl && w.thick > 1) R(x + jx, y, 1, 1, w.hl);
            }
            if (k < 1) { const [x, y] = pix[n - 1]; R(x - 1, y - 1, 3, 3, C.white); R(x, y, 1, 1, C.yellow); }
        });
        for (const pp of flying) {
            const k = (t - pp.t0) / (pp.t1 - pp.t0), f = PARTS[pp.name];
            for (const [lag, a] of [[0.14, 0.15], [0.07, 0.3]]) {
                if (k - lag <= 0) continue;
                const [gx, gy] = partPos(pp, k - lag);
                ctx.globalAlpha = a; DRAW[pp.name](gx - f.w / 2, gy - f.h / 2, false); ctx.globalAlpha = 1;
            }
            const [x, y] = partPos(pp, k);
            DRAW[pp.name](x - f.w / 2, y - f.h / 2, false);
        }

        drawParticles();
        drawHud(t, p, false);

        // Fade out before the next run.
        const fadeAt = p.tEnd - 0.55;
        if (t > fadeAt) { ctx.globalAlpha = clamp01((t - fadeAt) / 0.5); ctx.drawImage(bg, 0, 0); ctx.globalAlpha = 1; }
        // Fade in at the very start of a loop.
        if (t < 0.15) { ctx.globalAlpha = 1 - t / 0.15; ctx.drawImage(bg, 0, 0); ctx.globalAlpha = 1; }
    };

    const renderStatic = () => {
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(bg, 0, 0);
        for (const name of ['base', 'plate', 'pi', 'cam']) DRAW[name](PARTS[name].x, PARTS[name].y, true);
        WIRES.forEach((w, i) => WIRE_PIX[i].forEach(([x, y]) => { R(x, y, w.thick, w.thick, w.c); if (w.hl && w.thick > 1) R(x, y, 1, 1, w.hl); }));
        drawHud(0, { tDone: 0 }, true);
    };

    let raf = 0, t0 = 0, last = 0;
    const frame = (now) => {
        const t = (now - t0) / 1000;
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        if (t > plan.tEnd) { plan = newPlan(); parts = []; t0 = now; render(0, 0); }
        else render(t, dt);
        raf = requestAnimationFrame(frame);
    };

    renderStatic();
    return {
        start() {
            this.stop();
            if (opts.reduceMotion) { renderStatic(); return; }
            plan = newPlan();
            parts = [];
            t0 = last = performance.now();
            render(0, 0);
            raf = requestAnimationFrame(frame);
        },
        stop() {
            if (raf) cancelAnimationFrame(raf);
            raf = 0;
        },
        // The card got smashed: the rig comes apart and its parts tumble out
        // (heatsink base, sensor plate with the ultrasonic eyes + PIR dome,
        // the Pi, the camera, and the coiled cable). Each part is snapshotted
        // from the same draw code, then the canvas is put back as it was.
        escapees(rect) {
            const keep = ctx.getImageData(0, 0, W, H);
            const k = rect.width / W, ky = rect.height / H;
            const snap = (name, pad = 2) => {
                const P = PARTS[name];
                ctx.clearRect(0, 0, W, H);
                DRAW[name](P.x, P.y, true);
                const x0 = P.x - pad, y0 = P.y - pad, w = P.w + pad * 2, h = P.h + pad * 2;
                const c = sprCvs(w, h); c.getContext('2d').putImageData(ctx.getImageData(x0, y0, w, h), 0, 0);
                return { c, x: P.x + P.w / 2, y: P.y + P.h + pad };
            };
            const out = [];
            for (const name of ['base', 'plate', 'pi', 'cam']) {
                const s = snap(name);
                const d = { frames: [s.c], fps: 0, w: s.c.width * k, h: s.c.height * ky, x: rect.left + s.x * k, y: rect.top + s.y * ky, kind: 'rigid' };
                // The camera can't be destroyed: once its box breaks it becomes a
                // laser turret (src/escapees.js). lens/led are fractions of the
                // sprite (the lens is drawn at +10,+10 and the LED at +5,+6 of the
                // 22x23 part, plus the 2px snapshot pad).
                if (name === 'cam') Object.assign(d, { turret: true, indestructible: true, lens: [12 / s.c.width, 12 / s.c.height], led: [7 / s.c.width, 8 / s.c.height] });
                out.push(d);
            }
            // the black coiled cable, as its own little part
            const wp = WIRE_PIX[0];
            const xs = wp.map((p) => p[0]), ys = wp.map((p) => p[1]);
            const x0 = Math.min(...xs) - 2, y0 = Math.min(...ys) - 2;
            const cw = Math.max(...xs) - x0 + 3, ch = Math.max(...ys) - y0 + 3;
            const cab = sprCvs(cw, ch), q = cab.getContext('2d');
            for (const [x, y] of wp) { q.fillStyle = '#000'; q.fillRect(x - x0 - 1, y - y0 - 1, 4, 4); }
            for (const [x, y] of wp) { q.fillStyle = WIRES[0].c; q.fillRect(x - x0, y - y0, 2, 2); }
            for (const [x, y] of wp) { q.fillStyle = WIRES[0].hl; q.fillRect(x - x0, y - y0, 1, 1); }
            out.push({ frames: [cab], fps: 0, w: cw * k, h: ch * ky, x: rect.left + (x0 + cw / 2) * k, y: rect.top + (y0 + ch) * ky, kind: 'rigid' });
            ctx.putImageData(keep, 0, 0);
            return out;
        },
    };
}
