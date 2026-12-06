// Barn Owl quirk: pixel rats scurry along the bottom of the photo while a
// pixel version of the actual Barn Owl camera node (the hardware Bruno built:
// a white 3D-printed case around a Raspberry Pi night-vision camera, black
// top cap, on two black gooseneck arms) hangs in the top-right corner. It
// swivels toward a rat, its IR LEDs glow, it focuses, flashes, and a YOLO-style
// "RAT 0.97" box lands on the rat, which startles and bolts.
// Everything is drawn at a low logical resolution and scaled up pixelated.

import { cvs as sprCvs, fromRows as sprFromRows, outline as sprOutline } from './sprites.js';

const LW = 132; // logical width; height follows the thumbnail's aspect

// The camera node's head, 19x18, in the same three-quarter view as the photo:
// thick black textured top cap, the white printed case's shaded left side
// (with its vent holes, where the IR LEDs glow) and its front face holding the
// black Pi camera module. The lens is drawn on top in code so it can aim.
const CAM = [
    '....oKKKKKKKKKKKKo.',
    '...oKkKkkKkKkkKkKo.',
    '..oKkkKkkkkKkkkkKo.',
    '.oKKKKKKKKKKKKKKKKo',
    '.oKKKKKKKKKKKKKKKKo',
    '.oLLLLdwwwwwwwwwweo',
    '.oLhLLdwwwwwwwwwweo',
    '.oLLLLdwwmmmmmmwweo',
    '.oLhLLdwwmggggmwweo',
    '.oLLLLdwwmgmmgmwweo',
    '.oLhLLdwwmgmmgmwweo',
    '.oLLLLdwwmggggmwweo',
    '.oxLLLdwwmmmmmmwweo',
    '.oLLLLdwwwwwwwwwweo',
    '.oLLLLdwwwwwwwwwweo',
    '..oLLLdwwwwwwwwweo.',
    '...oKKKKKKKKKKKKo..',
    '....oKKKKKKKKKKo...',
];
const CAM_COL = {
    o: '#0b0a10', K: '#111017', k: '#2e2d36', L: '#cfc8b8', d: '#a9a190',
    w: '#efebe0', e: '#fbf8f0', h: '#2b2733', m: '#141218', g: '#1f6b46', x: '#6a6672',
};
const HOLES = [6, 8, 10]; // rows of the vent holes on the left face (col 3)

// Rat, 14x5, facing right. Tail drawn procedurally.
const RAT = [
    '.........gp...',
    '....gggggggg..',
    '..gggggggggkgp',
    '..ghhhhhhhhgg.',
];
const RAT_LEGS = ['...p..p...p.p.', '....p..p..p..p'];
const RAT_COL = { g: '#8f8378', h: '#cdbfb1', p: '#f2a0a8', k: '#111' };
const RAT_INK = { g: '#120d18', h: '#120d18', p: '#120d18', k: '#120d18' };

const FONT = {
    S: ['111', '100', '111', '001', '111'],
    N: ['1001', '1101', '1011', '1001', '1001'],
    A: ['010', '101', '111', '101', '101'],
    P: ['110', '101', '110', '100', '100'],
    R: ['110', '101', '110', '101', '101'],
    T: ['111', '010', '010', '010', '010'],
    '!': ['1', '1', '1', '0', '1'],
    '.': ['0', '0', '0', '0', '1'],
    0: ['111', '101', '101', '101', '111'], 1: ['01', '11', '01', '01', '01'],
    2: ['111', '001', '111', '100', '111'], 3: ['111', '001', '111', '001', '111'],
    4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
    6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '010', '010', '010'],
    8: ['111', '101', '111', '101', '111'], 9: ['111', '101', '111', '001', '111'],
};

const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[(Math.random() * arr.length) | 0];

export default function create(root, opts) {
    const canvas = document.createElement('canvas');
    root.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let W = LW, H = 100, raf = 0, last = 0, ro = null;
    let rats = [], owl, polaroids = [], flash = 0, snapText = 0, nextSnap = 0, det = null;

    const px = (x, y, c, w = 1, h = 1) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), w, h); };

    const resize = () => {
        const r = root.getBoundingClientRect();
        const h = Math.round(LW * (r.height / Math.max(1, r.width))) || 100;
        if (h !== H || canvas.width !== W) {
            H = h; canvas.width = W; canvas.height = H;
            for (const rt of rats) rt.lane = laneY();
        }
    };
    const laneY = () => H - 6 - Math.floor(Math.random() * 7);

    const newRat = (fromEdge) => {
        const dir = Math.random() < 0.5 ? 1 : -1;
        return {
            x: fromEdge ? (dir > 0 ? -20 : W + 6) : rand(8, W - 30),
            lane: laneY(), dir,
            speed: rand(14, 30), state: 'run', t: rand(0.6, 2.5),
            frame: 0, ft: 0, hop: 0, vy: 0, scared: 0, sniff: 0, tailPh: rand(0, 6),
        };
    };

    const reset = () => {
        resize();
        const n = W > 0 ? 3 + ((Math.random() * 3) | 0) : 3;
        rats = Array.from({ length: n }, () => newRat(false));
        // 'owl' is the camera node (the project's name); x/y = its resting spot
        owl = { x: W - 24, y: 3, look: -0.5, lookY: 0.6, target: null, phase: 'idle', t: 0, bob: 0, ir: 0 };
        polaroids = []; flash = 0; snapText = 0; det = null;
        nextSnap = rand(1.0, 1.8);
    };

    // ---------- update ----------
    const updateRat = (r, dt) => {
        r.tailPh += dt * (r.state === 'run' ? 14 : 4);
        if (r.scared > 0) r.scared -= dt;
        if (r.hop > 0 || r.vy) { // startle hop
            r.vy += 260 * dt; r.hop -= r.vy * dt;
            if (r.hop <= 0) { r.hop = 0; r.vy = 0; }
        }
        r.t -= dt;
        if (r.state === 'run') {
            const sp = r.scared > 0 ? 70 : r.speed;
            r.x += r.dir * sp * dt;
            r.ft += dt * sp / 18;
            r.frame = Math.floor(r.ft * 6) % 2;
            if (r.t <= 0 && r.scared <= 0) {
                const roll = Math.random();
                if (roll < 0.45) { r.state = 'sniff'; r.t = rand(0.5, 1.6); }
                else if (roll < 0.7) { r.dir *= -1; r.t = rand(0.8, 2.4); }
                else { r.speed = rand(14, 32); r.t = rand(0.6, 2.2); }
            }
        } else if (r.state === 'sniff') {
            r.sniff += dt;
            if (r.t <= 0) { r.state = 'run'; r.t = rand(0.8, 2.5); if (Math.random() < 0.35) r.dir *= -1; }
        }
        // off the edges: come back in from a random side after a moment
        if (r.x < -30 || r.x > W + 16) {
            if (r.scared > 0 || Math.random() < 0.5) Object.assign(r, newRat(true), { t: rand(0.6, 2) });
            else r.dir *= -1;
        }
    };

    // Where the head is drawn: it leans a pixel or two toward what it watches.
    const headPos = () => ({
        x: owl.x + Math.round(owl.look * 2),
        y: owl.y + Math.round(owl.lookY) + (owl.phase === 'idle' ? Math.round(Math.sin(owl.bob * 1.3) * 0.5) : 0),
    });
    // The lens centre, shifted toward the aim direction.
    const ownCam = () => {
        const h = headPos();
        return { x: h.x + 11 + Math.round(owl.look * 1.2), y: h.y + 9 + Math.round(owl.lookY * 1.2) };
    };

    const updateOwl = (dt) => {
        owl.t -= dt;
        owl.bob += dt;
        if (owl.phase === 'idle') {
            // slow surveillance pan between shots
            owl.look += (Math.sin(owl.bob * 0.7) * 0.8 - 0.2 - owl.look) * dt * 2;
            owl.lookY += (0.6 - owl.lookY) * dt * 2;
            owl.ir = Math.max(0, owl.ir - dt * 2);
            nextSnap -= dt;
            if (nextSnap <= 0) {
                const cands = rats.filter((r) => r.x > 4 && r.x < W - 30 && r.scared <= 0);
                if (cands.length) { owl.target = pick(cands); owl.phase = 'aim'; owl.t = 0.9; }
                else nextSnap = 0.5;
            }
        } else if (owl.phase === 'aim') {
            const r = owl.target, c = ownCam();
            const dx = r.x + 7 - c.x, dy = r.lane - c.y;
            const len = Math.hypot(dx, dy) || 1;
            owl.look += (dx / len - owl.look) * dt * 8;
            owl.lookY += (dy / len - owl.lookY) * dt * 8;
            owl.ir = Math.min(1, owl.ir + dt * 3);
            if (owl.t <= 0) snap();
        } else if (owl.phase === 'after') {
            if (owl.t <= 0) { owl.phase = 'idle'; owl.target = null; nextSnap = rand(2.2, 4.5); }
        }
    };

    const snap = () => {
        const r = owl.target;
        flash = 1; snapText = 0.9;
        owl.phase = 'after'; owl.t = 1.1;
        const c = ownCam();
        polaroids.push({ x: c.x - 9, y: c.y + 9, vx: rand(-16, -8), vy: -14, life: 2.2 }); // ejected from under the case
        if (r) det = { rat: r, life: 1.3, conf: (0.91 + Math.random() * 0.08).toFixed(2) };
        if (r) {
            r.hop = 0.01; r.vy = -70; r.scared = 2.5; r.state = 'run';
            // bolt away from the camera
            r.dir = r.x + 7 < c.x ? -1 : (Math.random() < 0.5 ? -1 : 1);
        }
    };

    // ---------- draw ----------
    const drawSprite = (rows, col, x, y, flip) => {
        const w = rows[0].length;
        rows.forEach((row, j) => {
            for (let i = 0; i < w; i++) {
                const ch = row[i];
                if (col[ch]) px(flip ? x + (w - 1 - i) : x + i, y + j, col[ch]);
            }
        });
    };

    const drawRat = (r) => {
        const y = Math.round(r.lane - 4 - r.hop);
        const x = Math.round(r.x);
        const flip = r.dir < 0;
        // shadow
        ctx.globalAlpha = 0.35; px(x + 2, r.lane + 1, '#000', 11, 1); ctx.globalAlpha = 1;
        // tail: wavy, behind the body
        for (let i = 0; i < 6; i++) {
            const tx = flip ? x + 14 + i : x + 1 - i;
            const ty = y + 2 + Math.round(Math.sin(r.tailPh + i * 0.9) * (i > 2 ? 1 : 0.5));
            px(tx, ty + 1, '#120d18');
            px(tx, ty, '#e79aa3');
        }
        const body = RAT.slice();
        if (r.state === 'sniff') {
            // nose twitch: blink the nose pixel and bob the head
            const tw = Math.floor(r.sniff * 10) % 2;
            body[2] = tw ? '..gggggggggkg.' : '..gggggggggkgp';
        }
        const legs = (r.state === 'run' && RAT_LEGS[((r.frame | 0) % 2 + 2) % 2]) || RAT_LEGS[0];
        // dark outline first so the rat reads on any part of the photo
        for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
            drawSprite(body, RAT_INK, x + ox, y + oy, flip);
            drawSprite([legs], RAT_INK, x + ox, y + 4 + oy, flip);
        }
        drawSprite(body, RAT_COL, x, y, flip);
        drawSprite([legs], RAT_COL, x, y + 4, flip);
        if (r.scared > 1.6) drawText('!', x + 6, y - 8, '#ffe14d');
    };

    const drawText = (str, x, y, c, flat) => {
        let cx = x;
        for (const ch of str) {
            const g = FONT[ch];
            if (!g) { cx += 2; continue; }
            if (!flat) g.forEach((row, j) => [...row].forEach((b, i) => {
                if (b === '1') { px(cx + i + 1, y + j + 1, '#000'); }
            }));
            g.forEach((row, j) => [...row].forEach((b, i) => { if (b === '1') px(cx + i, y + j, c); }));
            cx += g[0].length + 1;
        }
    };

    // Two ribbed black goosenecks from under the head, curving down and off
    // the right edge (they never cross).
    const drawNecks = (h) => {
        const necks = [
            [h.x + 6, h.y + 18, h.x + 3, h.y + 36, W + 2, h.y + 50],
            [h.x + 12, h.y + 18, h.x + 13, h.y + 28, W + 2, h.y + 36],
        ];
        for (const pass of [0, 1]) {
            for (const [sx, sy, cx, cy, ex, ey] of necks) {
                const n = Math.ceil(Math.hypot(ex - sx, ey - sy) * 1.5);
                for (let i = 0; i <= n; i++) {
                    const t = i / n, u = 1 - t;
                    const x = Math.round(u * u * sx + 2 * u * t * cx + t * t * ex);
                    const y = Math.round(u * u * sy + 2 * u * t * cy + t * t * ey);
                    if (pass === 0) px(x - 1, y - 1, '#050409', 3, 3);          // outline
                    else px(x, y, (Math.floor(i / 3) % 2) ? '#3a3944' : '#1a1920'); // ribs
                }
            }
        }
        // the white camera cable looping out of the case's right side
        const rx = h.x + 18, ry = h.y + 7;
        px(rx, ry, '#f3f1ea', 2, 1); px(rx + 2, ry + 1, '#f3f1ea', 1, 4); px(rx + 1, ry + 5, '#f3f1ea', 1, 2);
        px(rx, ry + 7, '#f3f1ea', 1, 5);
    };

    const drawOwl = () => {
        const h = headPos();
        drawNecks(h);
        drawSprite(CAM, CAM_COL, h.x, h.y, false);
        // the lens: dark barrel, blue glass, a glint that slides toward the aim
        const c = ownCam();
        px(c.x - 2, c.y - 2, '#050409', 4, 4);
        px(c.x - 1, c.y - 1, '#2d3d63', 2, 2);
        px(c.x - 1 + (owl.look > 0.2 ? 1 : 0), c.y - 1 + (owl.lookY > 0.7 ? 1 : 0), '#9fe6ff');
        // IR LEDs in the side vents: dark at rest, glowing red while aiming
        if (owl.ir > 0.05) {
            for (const r of HOLES) {
                ctx.globalAlpha = owl.ir * 0.35; px(h.x + 2, h.y + r - 1, '#ff3b3b', 3, 3);
                ctx.globalAlpha = 1; px(h.x + 3, h.y + r, owl.ir > 0.5 ? '#ff6a6a' : '#8a2323');
            }
        }
        // status LED on the cap: slow green heartbeat, fast red while focusing
        const on = owl.phase === 'aim' ? Math.floor(owl.t * 10) % 2 : Math.floor(owl.bob * 1.5) % 2;
        if (on) px(h.x + 14, h.y + 2, owl.phase === 'aim' ? '#ff5a5a' : '#c6ff33');
    };

    // YOLO-style detection box that sticks to the snapped rat for a moment.
    const drawDetection = () => {
        if (!det || det.life <= 0) return;
        const r = det.rat;
        const x0 = Math.round(r.x) - 2, y0 = Math.round(r.lane - 7 - r.hop), w = 19, hh = 10;
        const c = '#c6ff33';
        ctx.globalAlpha = Math.min(1, det.life * 3);
        px(x0, y0, c, w, 1); px(x0, y0 + hh, c, w, 1); px(x0, y0, c, 1, hh); px(x0 + w - 1, y0, c, 1, hh + 1);
        const label = 'RAT ' + det.conf;
        px(x0, y0 - 7, c, label.length * 4, 7);
        drawText(label, x0 + 1, y0 - 6, '#120d24', true);
        ctx.globalAlpha = 1;
    };

    const drawReticle = () => {
        if (owl.phase !== 'aim' || !owl.target) return;
        const r = owl.target;
        const k = Math.max(0, owl.t / 0.9); // 1 → 0 as focus locks
        const cx = r.x + 7, cy = r.lane - 2 - r.hop;
        const hw = Math.round(9 + 10 * k), hh = Math.round(6 + 8 * k);
        const c = k < 0.25 ? '#c6ff33' : '#ffe14d';
        const L = 3;
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const x0 = Math.round(cx + sx * hw), y0 = Math.round(cy + sy * hh);
            px(sx < 0 ? x0 : x0 - L + 1, y0, c, L, 1);
            px(x0, sy < 0 ? y0 : y0 - L + 1, c, 1, L);
        }
    };

    const drawPolaroid = (p) => {
        ctx.globalAlpha = Math.min(1, p.life / 0.6);
        const x = Math.round(p.x), y = Math.round(p.y);
        px(x + 1, y + 1, '#000', 7, 8);
        px(x, y, '#fbf8ef', 7, 8);
        px(x + 1, y + 1, '#2a2340', 5, 5);
        px(x + 2, y + 4, '#9a8c80', 3, 1); px(x + 4, y + 3, '#9a8c80', 1, 1); // a blurry rat
        ctx.globalAlpha = 1;
    };

    const draw = () => {
        ctx.clearRect(0, 0, W, H);
        // soft dark strip so the rats read against any photo
        const g = ctx.createLinearGradient(0, H - 18, 0, H);
        g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.45)');
        ctx.fillStyle = g; ctx.fillRect(0, H - 18, W, 18);
        rats.forEach(drawRat);
        drawDetection();
        drawReticle();
        drawOwl();
        polaroids.forEach(drawPolaroid);
        if (snapText > 0) {
            const c = ownCam();
            drawText('SNAP!', c.x - 30, c.y + 2 - Math.round((0.9 - snapText) * 6), '#ffe14d');
        }
        if (flash > 0) {
            // flash burst from the lens + a full-frame white pop
            const c = ownCam();
            ctx.globalAlpha = flash * 0.55; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
            ctx.globalAlpha = Math.min(1, flash * 1.5);
            const R = Math.round(4 + (1 - flash) * 10);
            for (let a = 0; a < 8; a++) {
                const an = a * Math.PI / 4;
                for (let d = 2; d < R; d += 2) px(c.x + Math.cos(an) * d, c.y + Math.sin(an) * d, '#fff');
            }
            ctx.globalAlpha = 1;
        }
    };

    const loop = (now) => {
        const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
        last = now;
        rats.forEach((r) => updateRat(r, dt));
        updateOwl(dt);
        polaroids.forEach((p) => { p.vy += 40 * dt; p.vy = Math.min(p.vy, 12); p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.98; p.life -= dt; });
        polaroids = polaroids.filter((p) => p.life > 0);
        flash = Math.max(0, flash - dt * 4);
        if (det) det.life -= dt;
        snapText = Math.max(0, snapText - dt);
        draw();
        raf = requestAnimationFrame(loop);
    };

    return {
        start() {
            cancelAnimationFrame(raf);
            reset();
            if (!ro && 'ResizeObserver' in window) { ro = new ResizeObserver(resize); ro.observe(root); }
            if (opts && opts.reduceMotion) { draw(); return; }
            last = performance.now();
            raf = requestAnimationFrame(loop);
        },
        stop() {
            cancelAnimationFrame(raf); raf = 0;
            if (ro) { ro.disconnect(); ro = null; }
        },
        // The card got smashed: the rats scurry out, and the camera node
        // (the hardware) tumbles out as a loose part.
        escapees(rect) {
            if (!rats.length) reset();
            const k = rect.width / W, ky = rect.height / H;
            // a rat sprite facing right: tail (6px, waved per frame) + body + legs, inked
            const ratFrame = (legs, ph) => {
                const c = sprCvs(23, 8), q = c.getContext('2d');
                const ox = 7, oy = 1;
                const dot = (x, y, col) => { q.fillStyle = col; q.fillRect(x, y, 1, 1); };
                for (let i = 0; i < 6; i++) {
                    const ty = oy + 3 + Math.round(Math.sin(ph + i * 0.9) * (i > 2 ? 1 : 0.5));
                    dot(ox + 1 - i - 1, ty + 1, '#120d18'); dot(ox + 1 - i - 1, ty, '#e79aa3');
                }
                const rows = [...RAT, legs];
                const put = (col, dx, dy) => rows.forEach((row, j) => { for (let i = 0; i < row.length; i++) if (col[row[i]]) dot(ox + i + dx, oy + j + dy, col[row[i]]); });
                for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) put(RAT_INK, dx, dy);
                put(RAT_COL, 0, 0);
                return c;
            };
            const frames = [ratFrame(RAT_LEGS[0], 0), ratFrame(RAT_LEGS[1], 1.6)];
            const out = rats.slice(0, 5).map((r) => ({
                frames, fps: 10, w: 23 * k, h: 8 * ky,
                x: rect.left + Math.max(10, Math.min(W - 10, r.x + 7)) * k, y: rect.top + (r.lane + 2) * ky,
                kind: 'scurrier', facing: r.dir,
            }));
            const cam = sprOutline(sprFromRows(CAM, CAM_COL), '#0b0a10');
            // The camera node gets up on its two black gooseneck arms and walks
            // (src/escapees.js makes it a walker-shooter; indestructible, it's
            // Bruno's real hardware). 4 walk frames: legs bend and step in turn.
            const LEG = 11;
            const walk = [0, 1, 2, 1].map((f) => {
                const c = sprCvs(cam.width + 4, cam.height + LEG), q = c.getContext('2d');
                const bob = f === 1 ? 1 : 0;
                q.drawImage(cam, 2, bob);
                const hipY = cam.height - 2 + bob;
                const leg = (hx, phase) => {
                    // three ribbed segments: hip -> knee -> foot, bending with the step
                    const kx = hx + (phase > 0 ? 2 : phase < 0 ? -2 : 0), ky2 = hipY + 5;
                    const fx = hx + (phase > 0 ? 4 : phase < 0 ? -3 : 0), fy = hipY + LEG - 1 - (phase > 0 ? 1 : 0);
                    const seg = (x0, y0, x1, y1) => {
                        const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
                        for (let i = 0; i <= n; i++) {
                            const x = Math.round(x0 + (x1 - x0) * i / n), y = Math.round(y0 + (y1 - y0) * i / n);
                            q.fillStyle = '#0b0a10'; q.fillRect(x - 1, y, 3, 1);
                            q.fillStyle = i % 2 ? '#3a3844' : '#24222c'; q.fillRect(x, y, 1, 1);
                        }
                    };
                    seg(hx, hipY, kx, ky2); seg(kx, ky2, fx, fy);
                    q.fillStyle = '#0b0a10'; q.fillRect(fx - 2, fy, 5, 2);
                };
                leg(7, f === 0 ? 1 : f === 2 ? -1 : 0);
                leg(cam.width - 3, f === 0 ? -1 : f === 2 ? 1 : 0);
                return c;
            });
            const lens = [(2 + 13.5) / walk[0].width, 11 / walk[0].height];
            out.push({ frames: walk, fps: 8, w: walk[0].width * k * 1.15, h: walk[0].height * ky * 1.15,
                x: rect.left + (owl ? owl.x + 10 : W - 14) * k, y: rect.top + 22 * ky, kind: 'rigid',
                owlbot: true, indestructible: true, lens, ir: [(2 + 3.5) / walk[0].width, 9 / walk[0].height] });
            return out;
        },
    };
}
