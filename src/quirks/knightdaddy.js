// Knight-Daddy quirk: a little stock panel over the card. Left: Datadog,
// Volkswagen and Rivian with logo, ticker, price, change and a sparkline.
// Right: what a (deliberately dumb) Knight-Daddy momentum model says about
// each one. Prices start from the real close below and then wander with a
// small random walk, so the panel ticks while you watch.

// Real Yahoo Finance 5-minute closes from the last session (Fri 2026-12-04),
// downsampled, plus the previous close each change % is measured against.
const SESSION = '2026-12-04';
const STOCKS = [
    {
        sym: 'DDOG', name: 'Datadog', logo: 'ddog.webp', dec: 2, prev: 190.53, vol: 0.00055,
        hist: [188.52, 183.78, 186.35, 179.93, 179.69, 182.8, 183.69, 185.39, 185.82, 185.93, 185.8, 186.64, 186.96, 187.35, 187.52, 186.77, 186.49, 185.57, 185.21, 184.6, 184.88, 184.12, 183.44, 183.88, 184.04, 184.11, 183.69, 182.96, 184.04, 184.18, 183.92, 183.03, 183.48, 182.62, 182.84, 183.73, 184.43, 184.77, 186.65, 186.54],
    },
    {
        sym: 'VWAGY', name: 'Volkswagen', logo: 'vw.webp', dec: 3, prev: 6.94, vol: 0.0006,
        hist: [6.9, 6.92, 6.91, 6.91, 6.89, 6.89, 6.89, 6.89, 6.88, 6.9, 6.9, 6.91, 6.89, 6.9, 6.89, 6.88, 6.88, 6.87, 6.89, 6.87, 6.91, 6.9, 6.9, 6.89, 6.89, 6.88, 6.88, 6.91, 6.88],
    },
    {
        sym: 'RIVN', name: 'Rivian', logo: 'rivn.webp', dec: 2, prev: 12.21, vol: 0.0009,
        hist: [12.41, 12.59, 12.64, 12.52, 12.5, 12.53, 12.52, 12.68, 12.68, 12.67, 12.65, 12.68, 12.65, 12.68, 12.76, 12.74, 12.7, 12.64, 12.63, 12.56, 12.48, 12.46, 12.35, 12.32, 12.31, 12.34, 12.34, 12.3, 12.41, 12.39, 12.35, 12.35, 12.32, 12.24, 12.24, 12.2, 12.27, 12.27, 12.23, 12.31],
    },
];
const KEEP = 64; // points kept per series (history + walk)

// Walk state lives at module level so prices keep their place between hovers.
for (const s of STOCKS) {
    s.series = s.hist.slice();
    s.anchor = s.hist[s.hist.length - 1];
    s.mom = 0;
}

function gauss() {
    let u = 0, v = 0;
    while (!u) u = Math.random();
    while (!v) v = Math.random();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function stepWalk(s) {
    const p = s.series[s.series.length - 1];
    // A little momentum so trends happen, a little pull back toward the close
    // so nothing runs away over a long hover.
    s.mom = 0.35 * s.mom + s.vol * gauss();
    const pull = 0.015 * (s.anchor - p) / s.anchor;
    const next = Math.max(0.01, p * (1 + s.mom + pull));
    s.series.push(next);
    if (s.series.length > KEEP) s.series.shift();
}

const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

// The "model": short vs long moving average, scaled by recent volatility.
function verdict(s) {
    const a = s.series;
    const short = mean(a.slice(-5)), long = mean(a.slice(-20));
    const rets = [];
    for (let i = Math.max(1, a.length - 20); i < a.length; i++) rets.push(a[i] / a[i - 1] - 1);
    const m = mean(rets);
    const sd = Math.sqrt(mean(rets.map((r) => (r - m) ** 2))) || 1e-6;
    const z = (short - long) / long / (sd * 1.5);
    const call = z > 0.45 ? 'BUY' : z < -0.45 ? 'SELL' : 'HOLD';
    const conf = call === 'HOLD' ? 0.5 + 0.4 * (1 - Math.min(1, Math.abs(z) / 0.45)) : 0.55 + 0.4 * Math.min(1, (Math.abs(z) - 0.45) / 1.5);
    return { call, conf };
}

const CSS = `
.kd { position: absolute; inset: 0; display: flex; flex-direction: column;
  padding: 10px 3.2cqw 2.4cqw; gap: 1.2cqw;
  background: linear-gradient(180deg, #120d24, #1d1638);
  color: #f3efff; font-family: 'Space Grotesk', system-ui, sans-serif; }
.kd-top { display: flex; justify-content: flex-end; align-items: center; gap: 1.6cqw;
  min-height: 34px; padding-left: 46%; }
.kd-brand { text-align: right; }
.kd-brand b { display: block; font-family: 'Press Start 2P', monospace; font-weight: 400;
  font-size: clamp(7px, 2.3cqw, 12px); color: #ffe14d; text-shadow: 2px 2px 0 #000; line-height: 1.3; }
.kd-brand span { font-size: clamp(9px, 2.4cqw, 13px); color: #b9b0dd; }
.kd .kd-knight { width: clamp(22px, 7cqw, 40px); height: auto; image-rendering: pixelated; flex: none; }
.kd-rows { flex: 1; display: grid; grid-template-rows: repeat(3, 1fr); gap: 1cqw; min-height: 0; }
.kd-row { display: grid; grid-template-columns: 1.55fr 1fr; align-items: center;
  background: rgba(255,255,255,.04); border: 2px solid #000; box-shadow: 2px 2px 0 rgba(0,0,0,.6); min-height: 0; }
.kd-left { display: flex; align-items: center; gap: 1.6cqw; padding: 0 1.6cqw; min-width: 0; height: 100%; }
.project-thumb .kd img.kd-logo { width: clamp(18px, 6.4cqw, 38px); height: clamp(18px, 6.4cqw, 38px);
  object-fit: contain; transform: none; transition: none; border: 2px solid #000; flex: none; }
.kd-id { min-width: 0; flex: none; width: 33%; }
.kd-sym { font-family: 'Press Start 2P', monospace; font-size: clamp(7px, 2.2cqw, 12px); line-height: 1.5; }
.kd-sym i { display: inline-block; width: .7em; height: .7em; margin-left: .45em; background: #c6ff33;
  vertical-align: .1em; animation: kdPulse 1.2s steps(2) infinite; }
.kd-px { font-size: clamp(10px, 2.9cqw, 16px); font-weight: 700; font-variant-numeric: tabular-nums;
  white-space: nowrap; transition: color .5s; }
.kd-px.up { color: #c6ff33; transition: none; } .kd-px.down { color: #ff5a5a; transition: none; }
.kd-chg { font-size: clamp(9px, 2.3cqw, 13px); font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.kd-chg.pos { color: #2ee6b0; } .kd-chg.neg { color: #ff5a5a; }
.kd .kd-spark { flex: 1; width: auto; min-width: 0; height: 70%; }
.kd-right { height: 100%; display: flex; flex-direction: column; justify-content: center; gap: .8cqw;
  padding: 0 1.8cqw; border-left: 3px dashed rgba(185,176,221,.35); }
.kd-call { font-family: 'Press Start 2P', monospace; font-size: clamp(8px, 2.8cqw, 15px); text-shadow: 2px 2px 0 #000; }
.kd-call.BUY { color: #c6ff33; } .kd-call.SELL { color: #ff5a5a; } .kd-call.HOLD { color: #ffe14d; }
.kd-call.flip { animation: kdFlip .35s steps(3); transform-origin: 0 50%; }
.kd-bar { height: clamp(4px, 1.3cqw, 8px); background: rgba(0,0,0,.55); border: 1px solid #000; position: relative; }
.kd .kd-bar b { position: absolute; inset: 0 auto 0 0; background: var(--kdc, #ffe14d); transition: width .6s steps(6); }
.kd-conf { font-size: clamp(8px, 2cqw, 12px); color: #b9b0dd; font-variant-numeric: tabular-nums; }
.kd-nfa { align-self: flex-end; font-size: clamp(8px, 2.1cqw, 12px); color: #b9b0dd; font-style: italic; }
@keyframes kdPulse { 50% { opacity: .15; } }
@keyframes kdFlip { 0% { transform: scale(1.6); } 100% { transform: none; } }
@container (max-width: 330px) { .kd-chg { display: none; } }
`;

import { cvs as sprCvs, outline as sprOutline } from './sprites.js';

// 10x12 pixel knight: plumed helmet, visor slit.
const KNIGHT = [
    '....pp....',
    '...ppp....',
    '..pp......',
    '..ssssss..',
    '.sllllllk.',
    '.slkkkklk.',
    '.sllllllk.',
    '.slklklkk.',
    '.sllllllk.',
    '..kkkkkk..',
    '.yyyyyyyy.',
    'yyyyyyyyyy',
];
const KCOL = { p: '#ff4fa3', s: '#e8e6f5', l: '#b7b4cc', k: '#3b3756', y: '#ffe14d' };

function knightCanvas() {
    const c = document.createElement('canvas');
    c.width = 10; c.height = 12;
    const x = c.getContext('2d');
    KNIGHT.forEach((row, j) => [...row].forEach((ch, i) => {
        if (KCOL[ch]) { x.fillStyle = KCOL[ch]; x.fillRect(i, j, 1, 1); }
    }));
    c.className = 'kd-knight';
    return c;
}

export default function create(root, opts) {
    if (!document.getElementById('kd-style')) {
        const st = document.createElement('style');
        st.id = 'kd-style';
        st.textContent = CSS;
        document.head.appendChild(st);
    }
    root.style.containerType = 'size';
    const base = (opts && opts.base) || 'assets/quirks/';

    const panel = document.createElement('div');
    panel.className = 'kd';
    panel.innerHTML = `
      <div class="kd-top">
        <div class="kd-brand"><b>KNIGHT-DADDY</b><span>model says</span></div>
      </div>
      <div class="kd-rows"></div>
      <div class="kd-nfa">Not financial advice.</div>`;
    panel.querySelector('.kd-top').appendChild(knightCanvas());
    const rowsEl = panel.querySelector('.kd-rows');
    const rows = STOCKS.map((s) => {
        const row = document.createElement('div');
        row.className = 'kd-row';
        row.innerHTML = `
          <div class="kd-left">
            <img class="kd-logo" alt="" src="${base}knightdaddy/${s.logo}">
            <div class="kd-id">
              <div class="kd-sym">${s.sym}<i></i></div>
              <div class="kd-px"></div>
              <div class="kd-chg"></div>
            </div>
            <canvas class="kd-spark"></canvas>
          </div>
          <div class="kd-right">
            <div class="kd-call"></div>
            <div class="kd-bar"><b></b></div>
            <div class="kd-conf"></div>
          </div>`;
        rowsEl.appendChild(row);
        return {
            s,
            px: row.querySelector('.kd-px'), chg: row.querySelector('.kd-chg'),
            spark: row.querySelector('.kd-spark'), call: row.querySelector('.kd-call'),
            bar: row.querySelector('.kd-bar b'), barWrap: row.querySelector('.kd-bar'),
            conf: row.querySelector('.kd-conf'), last: null, lastCall: null,
        };
    });
    root.appendChild(panel);

    const drawSpark = (r) => {
        const c = r.spark, dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(1, Math.round(c.clientWidth * dpr)), h = Math.max(1, Math.round(c.clientHeight * dpr));
        if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
        const x = c.getContext('2d');
        x.clearRect(0, 0, w, h);
        const a = r.s.series.slice(-48);
        let lo = Math.min(...a, r.s.prev), hi = Math.max(...a, r.s.prev);
        const pad = (hi - lo) * 0.12 || hi * 0.001;
        lo -= pad; hi += pad;
        const X = (i) => (i / (a.length - 1)) * (w - 4 * dpr) + 1 * dpr;
        const Y = (v) => h - ((v - lo) / (hi - lo)) * h;
        // previous close, dashed
        x.strokeStyle = 'rgba(185,176,221,.45)';
        x.lineWidth = dpr;
        x.setLineDash([3 * dpr, 3 * dpr]);
        x.beginPath(); x.moveTo(0, Math.round(Y(r.s.prev)) + .5); x.lineTo(w, Math.round(Y(r.s.prev)) + .5); x.stroke();
        x.setLineDash([]);
        const up = a[a.length - 1] >= r.s.prev;
        const col = up ? '#2ee6b0' : '#ff5a5a';
        // fill under the line
        x.beginPath();
        a.forEach((v, i) => (i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v))));
        x.lineTo(X(a.length - 1), h); x.lineTo(X(0), h); x.closePath();
        x.fillStyle = up ? 'rgba(46,230,176,.14)' : 'rgba(255,90,90,.14)';
        x.fill();
        x.beginPath();
        a.forEach((v, i) => (i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v))));
        x.strokeStyle = col; x.lineWidth = 2 * dpr; x.lineJoin = 'round';
        x.stroke();
        const lx = X(a.length - 1), ly = Y(a[a.length - 1]), d = 3 * dpr;
        x.fillStyle = '#fff';
        x.fillRect(Math.round(lx - d / 2), Math.round(ly - d / 2), d, d);
    };

    const render = (flash) => {
        for (const r of rows) {
            const s = r.s, p = s.series[s.series.length - 1];
            r.px.textContent = '$' + p.toFixed(s.dec);
            if (flash && r.last !== null && p.toFixed(s.dec) !== r.last.toFixed(s.dec)) {
                r.px.classList.remove('up', 'down');
                void r.px.offsetWidth;
                r.px.classList.add(p > r.last ? 'up' : 'down');
                setTimeout(() => r.px.classList.remove('up', 'down'), 350);
            }
            r.last = p;
            const ch = (p / s.prev - 1) * 100;
            r.chg.textContent = (ch >= 0 ? '▲ ' : '▼ ') + Math.abs(ch).toFixed(2) + '%';
            r.chg.className = 'kd-chg ' + (ch >= 0 ? 'pos' : 'neg');
            const v = verdict(s);
            if (v.call !== r.lastCall) {
                r.call.textContent = v.call;
                r.call.className = 'kd-call ' + v.call + (flash && r.lastCall ? ' flip' : '');
                r.barWrap.style.setProperty('--kdc', v.call === 'BUY' ? '#c6ff33' : v.call === 'SELL' ? '#ff5a5a' : '#ffe14d');
                r.lastCall = v.call;
            }
            r.bar.style.width = Math.round(v.conf * 100) + '%';
            r.conf.textContent = Math.round(v.conf * 100) + '% sure';
            drawSpark(r);
        }
    };

    let timer = 0, kick = 0, ro = null;
    const tick = () => {
        // Each symbol moves on its own beat so the rows don't change in lockstep.
        for (const s of STOCKS) if (Math.random() < 0.8) stepWalk(s);
        render(true);
    };

    return {
        start() {
            render(false);
            requestAnimationFrame(() => render(false)); // sizes settle after the fade-in starts
            if (!ro && 'ResizeObserver' in window) { ro = new ResizeObserver(() => render(false)); ro.observe(root); }
            if (opts && opts.reduceMotion) return;
            clearInterval(timer); clearTimeout(kick);
            // A couple of quick ticks right away so it feels awake, then ~1/s.
            kick = setTimeout(tick, 250);
            timer = setInterval(tick, 900 + Math.random() * 250);
        },
        stop() {
            clearInterval(timer); clearTimeout(kick); timer = kick = 0;
            if (ro) { ro.disconnect(); ro = null; }
        },
        session: SESSION,
        // The card got smashed: the knight hops out, the three logo tiles
        // tumble out, and a few gold "$" coins spill with them.
        async escapees(rect) {
            const loadImg = (src) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
            const imgs = await Promise.all(STOCKS.map((st) => loadImg(base + 'knightdaddy/' + st.logo)));
            const u = Math.max(18, Math.min(40, rect.width * 0.075));       // logo tile size on the page
            const out = [];
            imgs.forEach((img, i) => {
                if (!img) return;
                // a pixel tile: the logo downsampled to 16px, with a dark frame
                const c = sprCvs(18, 18), q = c.getContext('2d');
                q.fillStyle = '#0b0a10'; q.fillRect(0, 0, 18, 18);
                q.imageSmoothingEnabled = true; q.drawImage(img, 1, 1, 16, 16);
                out.push({ frames: [c], fps: 0, w: u, h: u, x: rect.left + rect.width * (0.15 + 0.12 * i), y: rect.top + rect.height * (0.35 + 0.25 * i), kind: 'rigid' });
            });
            const kn = sprOutline(knightCanvas(), '#0b0a10');
            out.push({ frames: [kn], fps: 0, w: u * 0.9, h: u * 0.9 * kn.height / kn.width, x: rect.right - rect.width * 0.12, y: rect.top + rect.height * 0.25, kind: 'hopper', facing: -1, hp: 3 });
            // spinning coins: 4 frames (face, narrowing, edge, narrowing)
            const coinW = [7, 5, 2, 5];
            const coins = coinW.map((w, f) => {
                const c = sprCvs(9, 9), q = c.getContext('2d');
                const x0 = Math.floor((9 - w) / 2);
                q.fillStyle = '#0b0a10'; q.fillRect(x0 - 1, 0, w + 2, 9);
                q.fillStyle = '#ffb81c'; q.fillRect(x0, 1, w, 7);
                q.fillStyle = '#ffe14d'; q.fillRect(x0, 1, Math.max(1, w - 1), 6);
                if (f === 0) { q.fillStyle = '#b8780a'; q.fillRect(4, 2, 1, 5); q.fillRect(3, 3, 3, 1); q.fillRect(3, 5, 3, 1); }
                return c;
            });
            for (let i = 0; i < 5; i++) out.push({ frames: coins, fps: 10, w: u * 0.5, h: u * 0.5, x: rect.left + rect.width * (0.3 + Math.random() * 0.5), y: rect.top + rect.height * (0.3 + Math.random() * 0.5), kind: 'rigid' });
            return out;
        },
    };
}
