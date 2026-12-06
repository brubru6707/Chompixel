// jen-zombie: a tiny live round of the game. Every hover picks one of the
// game's real biomes (jenzombies/game/biomes.py), never the same twice in a
// row. The maps and monsters are the game's own Kenney Tiny art (CC0), tinted
// exactly as the game tints them. They were pre-rendered at 16 px per tile
// (see assets/quirks/jenzombie/). Biome monsters shamble at the player, who
// dodges around and slashes them.

const KEYS = ['lab', 'rocky', 'cave', 'desert', 'forest', 'meadow', 'snow', 'water', 'street', 'farm'];
const NAMES = { snow: 'winter', water: 'beach' };
const VW = 320, VH = 200, T = 16, GW = 20, GH = 13;

const CSS = `
.qjz { position:absolute; inset:0; background:#000; }
.qjz canvas { position:absolute; inset:0; width:100%; height:100%; image-rendering:pixelated; }
.qjz-tag { position:absolute; left:8px; bottom:8px; font-family:'Press Start 2P', monospace;
  font-size:9px; line-height:1; color:#120d24; background:#c6ff33; padding:5px 6px;
  border:2px solid #000; box-shadow:3px 3px 0 #000; text-transform:uppercase; }
.qjz-ko { position:absolute; right:8px; bottom:8px; font-family:'Press Start 2P', monospace;
  font-size:8px; line-height:1; color:#fff; text-shadow:2px 2px 0 #000; }
`;

import { crop as sprCrop } from './sprites.js';

const load = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });

// A white silhouette of each sprite, for hit flashes.
function whiteOf(img, sx, sy) {
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const x = c.getContext('2d');
    x.drawImage(img, sx, sy, 16, 16, 0, 0, 16, 16);
    x.globalCompositeOperation = 'source-in'; x.fillStyle = '#fff'; x.fillRect(0, 0, 16, 16);
    return c;
}

export default function create(root, opts = {}) {
    const base = (opts.base || 'assets/quirks/') + 'jenzombie/';
    if (!document.getElementById('qjz-css')) {
        const st = document.createElement('style'); st.id = 'qjz-css'; st.textContent = CSS;
        document.head.appendChild(st);
    }
    const wrap = document.createElement('div'); wrap.className = 'qjz';
    const cv = document.createElement('canvas'); cv.width = VW; cv.height = VH;
    const tag = document.createElement('div'); tag.className = 'qjz-tag';
    const ko = document.createElement('div'); ko.className = 'qjz-ko';
    wrap.append(cv, tag, ko); root.appendChild(wrap);
    const ctx = cv.getContext('2d');
    ctx.imageSmoothingEnabled = false;

    // Assets: shared sprites now, each biome lazily on first use.
    let meta = null;
    const shared = Promise.all([
        fetch(base + 'biomes.json').then((r) => r.json()).then((m) => { meta = m; }),
        load(base + 'player.png'), load(base + 'slash.png'),
    ]).then(([, p, s]) => ({ player: p, slash: s, playerW: p && whiteOf(p, 0, 0) }));
    const biomes = {};
    const getBiome = (k) => biomes[k] || (biomes[k] = Promise.all([load(base + k + '.png'), load(base + k + '-mobs.png')])
        .then(([map, mobs]) => {
            const m = meta[k];
            const solid = m.solid.map((row) => [...row].map((c) => c === '1'));
            const n = m.enemies + m.critters;
            const white = [];
            for (let j = 0; j < n; j++) white.push(whiteOf(mobs, j * 16, 0));
            return { key: k, map, mobs, solid, enemies: m.enemies, critters: m.critters, white };
        }));

    let last = null, raf = 0, running = false, gen = 0;
    let S = null, B = null, ents = [], fx = [], player = null, kills = 0, tLast = 0;

    const rnd = (a, b) => a + Math.random() * (b - a);
    const solidAt = (px, py) => {
        const gx = Math.floor(px / T), gy = Math.floor((py + 4) / T); // map drawn 4px up
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) return true;
        return B.solid[gy][gx];
    };
    // Feet box test: the sprite's lower half has to fit on open floor.
    const blocked = (x, y) => solidAt(x + 3, y + 10) || solidAt(x + 13, y + 10) || solidAt(x + 3, y + 15) || solidAt(x + 13, y + 15);
    const freeSpot = (near) => {
        for (let k = 0; k < 200; k++) {
            const x = near ? rnd(near[0], near[1]) : rnd(16, VW - 32);
            const y = rnd(16, VH - 32);
            if (!blocked(x, y)) return [x, y];
        }
        return [VW / 2 - 8, VH / 2 - 8];
    };
    const spawnMob = (critter) => {
        const fromLeft = Math.random() < 0.5;
        const [x, y] = freeSpot(fromLeft ? [10, 70] : [VW - 90, VW - 26]);
        const idx = critter ? B.enemies + Math.floor(Math.random() * B.critters) : Math.floor(Math.random() * B.enemies);
        return { x, y, idx, critter, hp: 2, flash: 0, face: fromLeft ? 1 : -1, step: Math.random() * 10,
            speed: critter ? rnd(10, 16) : rnd(13, 22), wx: rnd(-1, 1), wy: rnd(-1, 1), wt: 0, dead: 0, spawn: 0.35 };
    };

    const move = (e, dx, dy) => {
        if (!blocked(e.x + dx, e.y)) e.x += dx; else e.wt = 0;
        if (!blocked(e.x, e.y + dy)) e.y += dy; else e.wt = 0;
    };

    const burst = (x, y, color) => {
        for (let i = 0; i < 10; i++) {
            const a = Math.random() * Math.PI * 2, s = rnd(30, 80);
            fx.push({ kind: 'px', x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 20, life: rnd(0.3, 0.6), c: color });
        }
    };

    const update = (dt) => {
        const p = player;
        // Player: wander to random points, but sidestep away from close mobs.
        let nearest = null, nd = 1e9;
        for (const e of ents) {
            if (e.critter || e.dead) continue;
            const d = Math.hypot(e.x - p.x, e.y - p.y);
            if (d < nd) { nd = d; nearest = e; }
        }
        p.cool -= dt; p.swing -= dt;
        if (nearest && nd < 22 && p.cool <= 0) {
            // Slash.
            p.cool = rnd(0.35, 0.6); p.swing = 0.18;
            p.face = nearest.x >= p.x ? 1 : -1;
            fx.push({ kind: 'slash', x: p.x + p.face * 11, y: p.y, face: p.face, life: 0.18 });
            nearest.hp -= 1; nearest.flash = 0.12;
            nearest.x += p.face * 6;
            if (nearest.hp <= 0) {
                nearest.dead = 0.01;
                burst(nearest.x + 8, nearest.y + 8, '#ff4fa3');
                burst(nearest.x + 8, nearest.y + 8, '#fff');
                fx.push({ kind: 'pop', x: nearest.x + 8, y: nearest.y, life: 0.7, text: Math.random() < 0.5 ? '+1' : 'KO' });
                kills++; ko.textContent = 'KO ' + kills;
            }
        }
        if (!p.tx || Math.hypot(p.tx - p.x, p.ty - p.y) < 4 || (p.retarget -= dt) <= 0) {
            [p.tx, p.ty] = freeSpot([60, VW - 76]);
            p.retarget = rnd(1.2, 2.4);
        }
        let vx = p.tx - p.x, vy = p.ty - p.y;
        if (nearest && nd < 40 && nd > 14) { vx -= (nearest.x - p.x) * 1.5; vy -= (nearest.y - p.y) * 1.5; }
        const vl = Math.hypot(vx, vy) || 1;
        const ps = p.swing > 0 ? 8 : 34;
        move(p, vx / vl * ps * dt, vy / vl * ps * dt);
        if (Math.abs(vx) > 2 && p.swing <= 0) p.face = vx > 0 ? 1 : -1;
        p.step += dt * 10;

        for (const e of ents) {
            if (e.dead) { e.dead += dt; continue; }
            e.flash -= dt; e.spawn -= dt; e.step += dt * 7;
            if ((e.wt -= dt) <= 0) { e.wx = rnd(-1, 1); e.wy = rnd(-1, 1); e.wt = rnd(0.6, 1.6); }
            let dx, dy;
            if (e.critter) { dx = e.wx; dy = e.wy; }
            else {
                // Shamble: mostly toward the player, with a drunk wobble.
                const tx = p.x - e.x, ty = p.y - e.y, tl = Math.hypot(tx, ty) || 1;
                dx = tx / tl + e.wx * 0.7; dy = ty / tl + e.wy * 0.7;
                if (tl < 12) { dx *= 0.1; dy *= 0.1; }
            }
            const dl = Math.hypot(dx, dy) || 1;
            const sp = e.speed * (0.7 + 0.3 * Math.abs(Math.sin(e.step * 0.5)));
            move(e, dx / dl * sp * dt, dy / dl * sp * dt);
            if (Math.abs(dx) > 0.2) e.face = dx > 0 ? 1 : -1;
        }
        // Respawn the fallen so the horde keeps coming.
        for (let i = 0; i < ents.length; i++) if (ents[i].dead > 0.9) ents[i] = spawnMob(ents[i].critter);
        for (const f of fx) {
            f.life -= dt;
            if (f.kind === 'px') { f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 160 * dt; }
            if (f.kind === 'pop') f.y -= 18 * dt;
        }
        fx = fx.filter((f) => f.life > 0);
    };

    const drawSprite = (img, sx, x, y, face, white) => {
        x = Math.round(x); y = Math.round(y);
        if (face < 0) {
            ctx.save(); ctx.translate(x + 16, y); ctx.scale(-1, 1);
            ctx.drawImage(white || img, white ? 0 : sx, 0, 16, 16, 0, 0, 16, 16);
            ctx.restore();
        } else ctx.drawImage(white || img, white ? 0 : sx, 0, 16, 16, x, y, 16, 16);
    };
    const shadow = (x, y) => { ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(Math.round(x) + 3, Math.round(y) + 14, 10, 2); };

    const draw = () => {
        ctx.drawImage(B.map, 0, -4);
        // Y-sort everyone so feet overlap properly.
        const list = ents.filter((e) => !e.dead).map((e) => ({ e, y: e.y }));
        list.push({ e: player, y: player.y, pl: true });
        list.sort((a, b) => a.y - b.y);
        for (const { e, pl } of list) {
            const bob = Math.floor(e.step) % 2;
            shadow(e.x, e.y);
            if (pl) {
                const fl = player.hurt > 0;
                drawSprite(S.player, 0, e.x, e.y - bob, e.face, fl ? S.playerW : null);
            } else {
                if (e.spawn > 0 && Math.floor(e.spawn * 20) % 2) continue; // blink in
                drawSprite(B.mobs, e.idx * 16, e.x, e.y - bob, e.face, e.flash > 0 ? B.white[e.idx] : null);
            }
        }
        for (const f of fx) {
            if (f.kind === 'px') { ctx.fillStyle = f.c; ctx.fillRect(Math.round(f.x), Math.round(f.y), 2, 2); }
            else if (f.kind === 'slash' && S.slash) drawSprite(S.slash, 0, f.x, f.y, f.face);
            else if (f.kind === 'pop') {
                ctx.font = '8px "Press Start 2P", monospace'; ctx.textAlign = 'center';
                ctx.fillStyle = '#000'; ctx.fillText(f.text, Math.round(f.x) + 1, Math.round(f.y) + 1);
                ctx.fillStyle = '#ffe14d'; ctx.fillText(f.text, Math.round(f.x), Math.round(f.y));
            }
        }
    };

    const frame = (now) => {
        if (!running) return;
        const dt = Math.min(0.05, (now - tLast) / 1000); tLast = now;
        update(dt); draw();
        raf = requestAnimationFrame(frame);
    };

    return {
        start() {
            running = true;
            const my = ++gen;
            let k;
            do { k = KEYS[Math.floor(Math.random() * KEYS.length)]; } while (k === last);
            last = k;
            tag.textContent = NAMES[k] || k;
            kills = 0; ko.textContent = '';
            shared.then((s) => { S = s; return getBiome(k); }).then((b) => {
                if (!running || my !== gen) return;
                B = b;
                const [px, py] = freeSpot([120, 190]);
                player = { x: px, y: py, face: 1, step: 0, cool: 0.5, swing: 0, hurt: 0, retarget: 0 };
                ents = []; fx = [];
                const nE = 4 + Math.floor(Math.random() * 3);
                for (let i = 0; i < nE; i++) ents.push(spawnMob(false));
                const nC = 1 + Math.floor(Math.random() * 2);
                for (let i = 0; i < nC; i++) ents.push(spawnMob(true));
                if (opts.reduceMotion) { ents.forEach((e) => { e.spawn = 0; }); draw(); return; }
                tLast = performance.now();
                raf = requestAnimationFrame(frame);
            }).catch((err) => console.warn('[quirk jen-zombie]', err));
        },
        stop() {
            running = false;
            gen++;
            cancelAnimationFrame(raf);
        },
        // The card got smashed: this round's biome monsters and the player
        // slip out as walkers (critters hop), using the biome's tinted sprites.
        async escapees(rect) {
            const s = await shared;
            const k = last || KEYS[Math.floor(Math.random() * KEYS.length)];
            const b = await getBiome(k);
            const sx = rect.width / VW, sy = rect.height / VH;
            const at = (x, y) => ({ x: rect.left + (x + 8) * sx, y: rect.top + (y + 16) * sy });
            const live = B && B.key === k && player && ents.length;
            const mobs = live ? ents.filter((e) => !e.dead).map((e) => ({ x: e.x, y: e.y, idx: e.idx, critter: e.critter, face: e.face }))
                : Array.from({ length: 5 }, (_, i) => {
                    const critter = i >= 4;
                    return { x: rnd(16, VW - 32), y: rnd(40, VH - 32), critter,
                        idx: critter ? b.enemies + Math.floor(Math.random() * b.critters) : Math.floor(Math.random() * b.enemies),
                        face: Math.random() < 0.5 ? 1 : -1 };
                });
            const p = live ? player : { x: rnd(120, 190), y: rnd(60, 150), face: 1 };
            const sprite = (img, sxx) => sprCrop(img, sxx, 0, 16, 16);
            const out = mobs.map((m) => ({ frames: [sprite(b.mobs, m.idx * 16)], fps: 0, w: 16 * sx, h: 16 * sy,
                ...at(m.x, m.y), kind: m.critter ? 'hopper' : 'walker', facing: m.face }));
            if (s.player) out.push({ frames: [sprite(s.player, 0)], fps: 0, w: 16 * sx, h: 16 * sy, ...at(p.x, p.y), kind: 'walker', facing: p.face, friendly: true });
            return out;
        },
    };
}
