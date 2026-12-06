// Chompixel quirk: the game's own hero (assets/me-sprite.png) runs around the
// card at random with the axe gun, throwing tumbling axes (assets/axe.png) at
// the game's zombies (assets/zombie.png) as they shamble in from the edges.
// Hit zombies flash white and pop into pixel bits with a "+1".
// Everyone stays on the floor of the screenshot underneath (3d-pov.webp: the
// horizon sits at ~66% of the height), and sprites shrink toward the horizon.
// Entity x/y below are the FEET (bottom-center), not the top-left corner.
// Sprite frame layout comes from src/utils/helpers.js createAnimations():
// 0 idle, 1-4 right, 5-8 left, 9-13 up, 14-17 down (13x15 frames).

import { crop as sprCrop, cvs as sprCvs } from './sprites.js';

const FW = 13, FH = 15;          // me / zombie frame size
const SPR = 2;                    // sprites drawn at 2x internal pixels
const AXE_W = 12, AXE_H = 15;     // axe.png frames (4)
const IW = 320;                   // internal canvas width (height follows the card)
const ANIM = { idle: [0], right: [1, 2, 3, 4], left: [5, 6, 7, 8], up: [9, 10, 11, 12, 13], down: [14, 15, 16, 17] };

// 3x5 pixel font for the score popups.
const FONT = {
    '0': '111101101101111', '1': '010110010010111', '2': '111001111100111', '3': '111001111001111',
    '4': '101101111001001', '5': '111100111001111', '6': '111100111101111', '7': '111001010010010',
    '8': '111101111101111', '9': '111101111001111', '+': '000010111010000', 'x': '000101010101000',
};

const rand = (a, b) => a + Math.random() * (b - a);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const HORIZON = 0.70, FLOOR_BOTTOM = 0.975; // feet range, as a fraction of the card height

function loadImg(src) {
    return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

// A white silhouette of a sheet, for the hit flash.
function whiteSheet(img) {
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    return c;
}

// Opaque pixels of one frame (for the pixel-bits pop).
function framePixels(img, frame) {
    const c = document.createElement('canvas');
    c.width = FW; c.height = FH;
    const g = c.getContext('2d');
    g.drawImage(img, frame * FW, 0, FW, FH, 0, 0, FW, FH);
    const d = g.getImageData(0, 0, FW, FH).data, out = [];
    for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) {
        const k = (y * FW + x) * 4;
        if (d[k + 3] > 128) out.push({ x, y, c: `rgb(${d[k]},${d[k + 1]},${d[k + 2]})` });
    }
    return out;
}

function dirOf(vx, vy) {
    if (Math.abs(vx) < 0.01 && Math.abs(vy) < 0.01) return 'idle';
    return Math.abs(vx) >= Math.abs(vy) ? (vx > 0 ? 'right' : 'left') : (vy > 0 ? 'down' : 'up');
}

export default function create(root, opts = {}) {
    const canvas = document.createElement('canvas');
    root.appendChild(canvas);
    const g = canvas.getContext('2d');
    let W = IW, H = 200;
    let me, zom, axe, zomWhite, zomBits, ready = null;
    let raf = 0, running = false, last = 0, t = 0;
    let player, zombies, axes, bits, pops, kills, spawnIn, fireIn;

    const base = opts.base ? opts.base.replace(/quirks\/?$/, '') : 'assets/';
    function load() {
        if (!ready) {
            ready = Promise.all([loadImg(base + 'me-sprite.png'), loadImg(base + 'zombie.png'), loadImg(base + 'axe.png')])
                .then(([a, b, c]) => {
                    me = a; zom = b; axe = c;
                    zomWhite = whiteSheet(zom);
                    zomBits = framePixels(zom, 0);
                });
        }
        return ready;
    }

    function resize() {
        const w = root.clientWidth || 560, h = root.clientHeight || 350;
        W = IW; H = Math.max(80, Math.round(IW * h / w));
        canvas.width = W; canvas.height = H;
        g.imageSmoothingEnabled = false;
    }

    const PW = FW * SPR, PH = FH * SPR;
    const fTop = () => H * HORIZON, fBot = () => H * FLOOR_BOTTOM;
    const clampY = (y) => Math.max(fTop(), Math.min(fBot(), y));
    // Depth: small at the horizon, full size at the bottom edge.
    const sc = (y) => 0.55 + 0.6 * clamp01((y - fTop()) / (fBot() - fTop()));
    const dims = (e) => { const k = sc(e.y); return { k, w: PW * k, h: PH * k }; };

    function newWaypoint() {
        player.tx = rand(24, W - 24);
        player.ty = rand(fTop() + 6, fBot() - 2);
        player.pause = Math.random() < 0.3 ? rand(0.2, 0.6) : 0;
    }

    function reset() {
        resize();
        player = { x: rand(W * 0.3, W * 0.65), y: rand(fTop() + 14, fBot() - 4), vx: 0, vy: 0, dir: 'down', face: 'right', frame: 0, ft: 0, hurt: 0, recoil: 0 };
        newWaypoint();
        zombies = []; axes = []; bits = []; pops = [];
        kills = 0;
        spawnIn = 0.15; fireIn = 0.4;
        for (let i = 0; i < 2; i++) spawnZombie();
    }

    function spawnZombie() {
        // In from the left or right edge, somewhere along the floor.
        const x = Math.random() < 0.5 ? -PW * 0.6 : W + PW * 0.6;
        const y = rand(fTop() + 2, fBot() - 2);
        zombies.push({ x, y, vx: 0, vy: 0, sp: rand(14, 24), dir: 'down', frame: 0, ft: rand(0, 1), hp: 2, flash: 0, wob: rand(0, 6) });
    }

    function nearestZombie() {
        let best = null, bd = 1e9;
        for (const z of zombies) {
            if (z.x < 6 || z.x > W - 6) continue; // only shoot what's on screen
            const d = Math.hypot(z.x - player.x, z.y - player.y);
            if (d < bd) { bd = d; best = z; }
        }
        return best && bd < 170 ? best : null;
    }

    function fire(z) {
        const pd = dims(player), zd = dims(z);
        const cx = player.x, cy = player.y - pd.h * 0.45;
        const tx = z.x + z.vx * 0.25, ty = z.y - zd.h * 0.5 + z.vy * 0.25;
        const a = Math.atan2(ty - cy, tx - cx);
        axes.push({ x: cx + Math.cos(a) * 10, y: cy + Math.sin(a) * 10, vx: Math.cos(a) * 190, vy: Math.sin(a) * 190, rot: 0, life: 0.9, k: pd.k });
        player.face = dirOf(Math.cos(a), Math.sin(a));
        player.recoil = 0.08;
        player.muzzle = 0.06;
    }

    function popZombie(z) {
        const { k, w, h } = dims(z);
        for (const p of zomBits) {
            if (Math.random() < 0.45) continue;
            const a = Math.atan2(p.y - FH / 2, p.x - FW / 2) + rand(-0.6, 0.6);
            const s = rand(30, 95) * k;
            bits.push({ x: z.x - w / 2 + p.x * SPR * k, y: z.y - h + p.y * SPR * k, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40 * k, c: p.c, life: rand(0.4, 0.8), floor: z.y + 2 });
        }
        pops.push({ x: z.x, y: z.y - h, life: 0.8 });
        kills++;
    }

    function update(dt) {
        // --- player: wander between random waypoints, stop to shoot ---
        const p = player;
        const target = nearestZombie();
        if (p.pause > 0) { p.pause -= dt; p.vx = p.vy = 0; }
        else {
            const dx = p.tx - p.x, dy = p.ty - p.y, d = Math.hypot(dx, dy);
            if (d < 3) newWaypoint();
            else { const sp = target ? 38 : 52; p.vx = dx / d * sp; p.vy = dy / d * sp; }
        }
        p.x += p.vx * dt; p.y = clampY(p.y + p.vy * dt);
        p.dir = dirOf(p.vx, p.vy);
        if (p.dir !== 'idle') p.face = p.dir;
        p.ft += dt;
        p.hurt = Math.max(0, p.hurt - dt);
        p.recoil = Math.max(0, p.recoil - dt);
        p.muzzle = Math.max(0, (p.muzzle || 0) - dt);

        fireIn -= dt;
        if (target && fireIn <= 0) { fire(target); fireIn = rand(0.28, 0.45); }

        // --- zombies: shamble toward the player ---
        spawnIn -= dt;
        if (spawnIn <= 0 && zombies.length < 6) { spawnZombie(); spawnIn = rand(0.6, 1.4); }
        for (const z of zombies) {
            const dx = p.x - z.x, dy = p.y - z.y, d = Math.hypot(dx, dy) || 1;
            const wob = Math.sin(t * 3 + z.wob) * 0.35;
            const k = sc(z.y);
            z.vx = (dx / d + wob * (-dy / d)) * z.sp * k;
            z.vy = (dy / d + wob * (dx / d)) * z.sp * k * 0.6; // depth moves read slower
            z.x += z.vx * dt; z.y = clampY(z.y + z.vy * dt);
            z.dir = dirOf(z.vx, z.vy);
            z.ft += dt;
            z.flash = Math.max(0, z.flash - dt);
            if (Math.abs(dx) < PW * 0.5 * k && Math.abs(dy) < 6 && !p.hurt) {
                // Bonk: the hero flinches and the zombie gets shoved back.
                p.hurt = 0.35;
                z.x -= Math.sign(dx || 1) * 26; z.y = clampY(z.y - dy / d * 8);
                newWaypoint();
            }
        }

        // --- axes: fly, tumble, hit ---
        for (const a of axes) {
            a.x += a.vx * dt; a.y += a.vy * dt; a.rot += dt * 22; a.life -= dt;
            for (const z of zombies) {
                if (z.dead) continue;
                const zd = dims(z);
                if (Math.abs(a.x - z.x) < zd.w / 2 - 1 && a.y > z.y - zd.h + 2 && a.y < z.y - 1) {
                    a.life = 0;
                    z.hp--; z.flash = 0.1;
                    z.x += a.vx * 0.03; z.y += a.vy * 0.03;
                    if (z.hp <= 0) { z.dead = true; popZombie(z); }
                    break;
                }
            }
        }
        axes = axes.filter((a) => a.life > 0 && a.x > -20 && a.x < W + 20 && a.y > -20 && a.y < H + 20);
        zombies = zombies.filter((z) => !z.dead);

        for (const b of bits) {
            b.vy += 160 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
            if (b.y > b.floor) { b.y = b.floor; b.vy *= -0.3; b.vx *= 0.6; } // bits land on the floor
        }
        bits = bits.filter((b) => b.life > 0);
        for (const q of pops) { q.y -= 22 * dt; q.life -= dt; }
        pops = pops.filter((q) => q.life > 0);
    }

    function drawText(str, x, y, color, scale = 1) {
        let cx = Math.round(x);
        for (const ch of str) {
            const f = FONT[ch];
            if (f) {
                for (let i = 0; i < 15; i++) if (f[i] === '1') {
                    g.fillStyle = '#000';
                    g.fillRect(cx + (i % 3) * scale + 1, Math.round(y) + Math.floor(i / 3) * scale + 1, scale, scale);
                }
                for (let i = 0; i < 15; i++) if (f[i] === '1') {
                    g.fillStyle = color;
                    g.fillRect(cx + (i % 3) * scale, Math.round(y) + Math.floor(i / 3) * scale, scale, scale);
                }
            }
            cx += 4 * scale;
        }
    }

    function frameOf(ent, fps) {
        const seq = ANIM[ent.dir] || ANIM.idle;
        return seq[Math.floor(ent.ft * fps) % seq.length];
    }

    // The game's axe gun, shrunk to a tiny pixel blaster held on the facing side.
    function drawGun(p) {
        const f = p.face;
        const { k: s, h } = dims(p);
        const cx = Math.round(p.x), cy = Math.round(p.y - h * 0.4);
        const k = p.recoil > 0 ? -2 : 0;
        g.save();
        g.translate(cx, cy);
        g.scale(s, s);
        const ang = f === 'right' ? 0 : f === 'left' ? Math.PI : f === 'up' ? -Math.PI / 2 : Math.PI / 2;
        g.rotate(ang);
        if (f === 'left') g.scale(1, -1);
        const ox = PW / 2 - 4 + k;
        g.fillStyle = '#000'; g.fillRect(ox - 1, -3, 12, 6);
        g.fillStyle = '#b97a4a'; g.fillRect(ox, -2, 7, 3);        // wooden stock
        g.fillStyle = '#8a5531'; g.fillRect(ox + 1, 1, 2, 3);      // grip
        g.fillStyle = '#8ea6b4'; g.fillRect(ox + 7, -2, 3, 2);     // steel barrel
        g.fillStyle = '#cfe0e8'; g.fillRect(ox + 7, -2, 3, 1);
        if (p.muzzle > 0) {
            g.fillStyle = '#ffe14d'; g.fillRect(ox + 10, -3, 4, 4);
            g.fillStyle = '#fff'; g.fillRect(ox + 11, -2, 2, 2);
        }
        g.restore();
    }

    // Drawn by its feet, scaled for depth.
    function drawSprite(img, frame, e) {
        const { w, h } = dims(e);
        g.drawImage(img, frame * FW, 0, FW, FH, Math.round(e.x - w / 2), Math.round(e.y - h), Math.round(w), Math.round(h));
    }

    function draw() {
        g.clearRect(0, 0, W, H);
        // A light dusk tint so the sprites pop off the screenshot underneath.
        g.fillStyle = 'rgba(18,13,36,0.28)';
        g.fillRect(0, 0, W, H);

        // Depth sort by feet.
        const ents = [...zombies.map((z) => ({ k: 'z', e: z })), { k: 'p', e: player }].sort((a, b) => a.e.y - b.e.y);
        for (const { k, e } of ents) {
            // Blob shadow on the floor.
            const { w } = dims(e);
            g.fillStyle = 'rgba(0,0,0,0.4)';
            g.fillRect(Math.round(e.x - w / 2 + 3), Math.round(e.y - 1), Math.round(w - 6), 2);
            if (k === 'z') {
                drawSprite(e.flash > 0 ? zomWhite : zom, frameOf(e, 6), e);
            } else {
                const p = e;
                if (p.face === 'up') drawGun(p);
                const fr = p.dir === 'idle' ? ({ right: 1, left: 5, up: 9, down: 14 }[p.face] ?? 0) : frameOf(p, 10);
                if (!(p.hurt > 0 && Math.floor(p.hurt * 20) % 2)) drawSprite(me, fr, p);
                if (p.face !== 'up') drawGun(p);
            }
        }

        for (const a of axes) {
            const f = Math.floor(a.rot / 1.6) % 4;
            g.save();
            g.translate(Math.round(a.x), Math.round(a.y));
            g.rotate(Math.round(a.rot / (Math.PI / 2)) * (Math.PI / 2)); // quarter-turn steps stay pixel-crisp
            if (a.k) g.scale(a.k, a.k);
            g.drawImage(axe, f * AXE_W, 0, AXE_W, AXE_H, -AXE_W / 2, -AXE_H / 2, AXE_W, AXE_H);
            g.restore();
        }

        for (const b of bits) {
            g.globalAlpha = Math.min(1, b.life * 2.5);
            g.fillStyle = b.c;
            g.fillRect(Math.round(b.x), Math.round(b.y), 2, 2);
        }
        g.globalAlpha = 1;

        for (const q of pops) {
            g.globalAlpha = Math.min(1, q.life * 2);
            drawText('+1', q.x - 7, q.y - 4, '#c6ff33', 2);
        }
        g.globalAlpha = 1;

        // Kill counter, top-right (the badge lives top-left).
        const s = 'x' + kills;
        drawText(s, W - 8 - s.length * 8, 8, '#ffe14d', 2);
        g.drawImage(zom, 0, 0, FW, FH, W - 22 - s.length * 8, 4, FW, FH);
    }

    function frame(now) {
        if (!running) return;
        const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
        last = now; t += dt;
        update(dt);
        draw();
        raf = requestAnimationFrame(frame);
    }

    function staticFrame() {
        reset();
        player.x = W * 0.42; player.y = H * 0.9; player.face = 'right';
        zombies = [
            { x: W * 0.78, y: H * 0.8, vx: 0, vy: 0, dir: 'left', frame: 0, ft: 0, flash: 0 },
            { x: W * 0.15, y: H * 0.94, vx: 0, vy: 0, dir: 'right', frame: 0, ft: 0.3, flash: 0 },
        ];
        axes = [{ x: W * 0.62, y: H * 0.8, rot: 0.7, life: 1, k: 1 }];
        kills = 3;
        draw();
    }

    return {
        start() {
            if (running) return;
            running = true;
            load().then(() => {
                if (!running) return;
                if (opts.reduceMotion) { running = false; staticFrame(); return; }
                reset();
                t = 0;
                last = performance.now();
                raf = requestAnimationFrame(frame);
            }).catch((err) => { running = false; console.warn('[quirk] chompixel', err); });
        },
        stop() {
            running = false;
            cancelAnimationFrame(raf);
            raf = 0;
        },
        // The card got smashed: the hero (with the axe gun) and the zombies
        // slip out. The hero keeps throwing axes at the zombies on the floor.
        async escapees(rect) {
            await load();
            if (!player) reset();
            const k = rect.width / W, ky = rect.height / H;
            const right = [1, 2, 3, 4];
            const hero = right.map((f) => {
                const c = sprCvs(FW + 6, FH), q = c.getContext('2d');
                q.drawImage(me, f * FW, 0, FW, FH, 0, 0, FW, FH);
                q.fillStyle = '#000'; q.fillRect(9, 7, 9, 4);          // gun outline
                q.fillStyle = '#b97a4a'; q.fillRect(10, 8, 4, 2);     // stock
                q.fillStyle = '#8a5531'; q.fillRect(11, 10, 1, 1);    // grip
                q.fillStyle = '#8ea6b4'; q.fillRect(14, 8, 3, 1);     // barrel
                return c;
            });
            const zf = right.map((f) => sprCrop(zom, f * FW, 0, FW, FH));
            const axes = [0, 1, 2, 3].map((f) => sprCrop(axe, f * AXE_W, 0, AXE_W, AXE_H));
            const size = PW * k;                         // full-size sprite on the page
            const hy = PH * k;
            const at = (e) => ({ x: rect.left + e.x * k, y: rect.top + e.y * ky });
            const out = [{ frames: hero, fps: 10, w: size * (FW + 6) / FW, h: hy, ...at(player), kind: 'shooter',
                facing: player.face === 'left' ? -1 : 1, bullet: axes, bulletSize: [AXE_W * SPR * k * 0.7, AXE_H * SPR * k * 0.7], hp: 5 }];
            const zs = zombies.length ? zombies : [{ x: W * 0.2, y: H * 0.9 }, { x: W * 0.8, y: H * 0.85 }];
            for (const z of zs) {
                const p = at({ x: Math.max(10, Math.min(W - 10, z.x)), y: z.y });
                out.push({ frames: zf, fps: 6, w: size, h: hy, ...p, kind: 'walker', facing: z.x > player.x ? -1 : 1 });
            }
            // a couple more stragglers so the hero has something to do
            for (let i = 0; i < 2; i++) out.push({ frames: zf, fps: 6, w: size, h: hy, x: rect.left + rand(0.1, 0.9) * rect.width, y: rect.bottom - 6, kind: 'walker', facing: Math.random() < 0.5 ? 1 : -1 });
            return out;
        },
    };
}
