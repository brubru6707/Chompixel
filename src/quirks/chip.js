// Hungry Chippos SAR ADC: the "pancake" view from brownopensilicon.org.
// The ten real layers of the chip (masks rendered from adc_chip_top.gds on
// GF180, the 544 x 556 um core) are stacked in CSS 3D. They start flat, which
// is the finished layout, then split apart into a stack of thin layers, with
// a label beside each one. Colors are KLayout-style, from BOS layer-themes.ts.

import { cvs as sprCvs } from './sprites.js';

const LAYERS = [
    ['nwell', '00-nwell', '#788C3C'],
    ['active', '01-active', '#3CAA50'],
    ['poly', '02-poly', '#DC3232'],
    ['contact', '03-contact', '#e8e8f0'], // BOS uses #28282A, which vanishes on a dark plate
    ['metal 1', '04-metal1', '#286EE6'],
    ['metal 2', '05-metal2', '#C878E6'],
    ['metal 3', '06-metal3', '#1EB4BE'],
    ['mim cap', '07-mimcap', '#E69628'],
    ['metal 4', '08-metal4', '#E6C828'],
    ['metal 5', '09-metal5', '#9696A0'],
];
const N = LAYERS.length;
const MW = 240, MH = 245; // mask pixel size (1200 x 1225 GDS render, box-downsampled)

const CSS = `
.qchip { position:absolute; inset:0; background:
    radial-gradient(ellipse at 40% 55%, #1b2030 0%, #0c0e14 70%);
  font-family:'Press Start 2P', monospace; color:#e8e8f0; }
.qchip::before { content:''; position:absolute; inset:0; opacity:.18;
  background-image: linear-gradient(#2a3150 1px, transparent 1px), linear-gradient(90deg, #2a3150 1px, transparent 1px);
  background-size: 16px 16px; }
.qchip-stage { position:absolute; left:0; top:0; bottom:0; perspective:1400px; }
.qchip-plane { position:absolute; left:50%; top:50%; transform-style:preserve-3d; }
.qchip-layer { position:absolute; left:0; top:0; transform-style:preserve-3d;
  transition: transform 700ms cubic-bezier(.3,.7,.2,1), filter 200ms; }
.qchip-layer canvas { position:absolute; inset:0; width:100%; height:100%; image-rendering:pixelated; }
.qchip-layer .plate { position:absolute; inset:0; transition: opacity 400ms; opacity:0; }
.qchip.open .qchip-layer .plate { opacity:1; }
.qchip-labels { position:absolute; inset:0; pointer-events:none; }
.qchip-lab { position:absolute; right:10px; font-size:7px; line-height:1; white-space:nowrap;
  display:flex; align-items:center; gap:5px; opacity:0; transition: opacity 250ms;
  text-shadow: 1px 1px 0 #000; }
.qchip-lab i { width:7px; height:7px; display:block; box-shadow:1px 1px 0 #000; }
.qchip.open .qchip-lab { opacity:1; }
.qchip-lab.hot { color:#fff; }
.qchip-lab.hot::after { content:'\\25C0'; font-size:6px; }
.qchip-lead { position:absolute; height:0; border-top:1px dashed rgba(232,232,240,.35); opacity:0; transition:opacity 250ms; }
.qchip.open .qchip-lead { opacity:1; }
.qchip-cap { position:absolute; left:10px; bottom:9px; font-size:7px; line-height:1.6; color:#9aa3c7; text-shadow:1px 1px 0 #000; }
.qchip-cap b { color:#33d6ff; font-weight:normal; }
`;

export default function create(root, opts = {}) {
    const base = (opts.base || 'assets/quirks/') + 'chip/';
    if (!document.getElementById('qchip-css')) {
        const st = document.createElement('style');
        st.id = 'qchip-css'; st.textContent = CSS;
        document.head.appendChild(st);
    }

    const wrap = document.createElement('div');
    wrap.className = 'qchip';
    wrap.innerHTML = `<div class="qchip-stage"><div class="qchip-plane"></div></div>
        <div class="qchip-labels"></div>
        <div class="qchip-cap"><b>8-BIT SAR ADC</b><br>GF180 · 544×556 µm · 10 layers</div>`;
    root.appendChild(wrap);
    const stage = wrap.querySelector('.qchip-stage');
    const plane = wrap.querySelector('.qchip-plane');
    const labels = wrap.querySelector('.qchip-labels');

    // One canvas per layer: the white GDS mask, tinted to the layer's color.
    const layers = LAYERS.map(([name, file, color], i) => {
        const el = document.createElement('div');
        el.className = 'qchip-layer';
        const plate = document.createElement('div');
        plate.className = 'plate';
        plate.style.background = color + '1f';
        plate.style.outline = `1px solid ${color}88`;
        const cv = document.createElement('canvas');
        cv.width = MW; cv.height = MH;
        el.append(plate, cv);
        plane.appendChild(el);
        const img = new Image();
        img.onload = () => {
            const c = cv.getContext('2d');
            c.drawImage(img, 0, 0);
            c.globalCompositeOperation = 'source-in';
            c.fillStyle = color;
            c.fillRect(0, 0, MW, MH);
        };
        img.src = base + file + '.webp';
        const lab = document.createElement('div');
        lab.className = 'qchip-lab';
        lab.innerHTML = `<i style="background:${color}"></i><span>${name}</span>`;
        const lead = document.createElement('div');
        lead.className = 'qchip-lead';
        labels.append(lead, lab);
        return { el, lab, lead, i };
    });

    let W = 0, H = 0, size = 0, gap = 0;
    let raf = 0, timers = [], t0 = 0, running = false;
    let spin = 1, phase = 0, hot = -1, tilt = 56, baseRot = -42;

    const layout = () => {
        W = root.clientWidth; H = root.clientHeight;
        // The stack sits in the left ~62%, labels in the right column.
        const stageW = W * 0.64;
        stage.style.width = stageW + 'px';
        size = Math.min(H * 0.6, stageW * 0.62);
        gap = H * 0.052;
        for (const l of layers) {
            l.el.style.width = size + 'px';
            l.el.style.height = size * (MH / MW) + 'px';
            l.el.style.marginLeft = -size / 2 + 'px';
            l.el.style.marginTop = -(size * MH / MW) / 2 + 'px';
        }
    };

    const setPlane = (t) => {
        const wob = Math.sin(t * 0.0011 * spin + phase) * 7;
        const bob = Math.sin(t * 0.0017 + phase) * 3;
        const open = wrap.classList.contains('open');
        // Lift the plane so an open stack is centered vertically.
        const rise = open ? (N - 1) * gap * Math.sin(tilt * Math.PI / 180) / 2 : 0;
        plane.style.transform = `translate(0, ${rise + bob}px) rotateX(${tilt}deg) rotateZ(${baseRot + wob}deg)`;
    };

    const setLayers = (open, instant) => {
        layers.forEach((l, i) => {
            const z = open ? i * gap + (i === hot ? gap * 0.6 : 0) : i * 0.6;
            l.el.style.transition = instant ? 'none'
                : `transform 700ms cubic-bezier(.3,.7,.2,1) ${open ? 120 + i * 70 : (N - 1 - i) * 30}ms, filter 200ms`;
            l.el.style.transform = `translateZ(${z}px)`;
            l.el.style.filter = i === hot && open ? `drop-shadow(0 0 6px ${LAYERS[i][2]})` : 'none';
            l.lab.classList.toggle('hot', i === hot);
        });
    };

    // Labels follow each layer's projected position on screen.
    const placeLabels = () => {
        const rr = root.getBoundingClientRect();
        const labX = W - 10;
        const rects = layers.map((l) => l.el.getBoundingClientRect());
        // Bottom layer first; each label sits at its layer's projected center,
        // but never closer than 11px to the one below it.
        const ys = [];
        for (let i = 0; i < N; i++) {
            let y = rects[i].top - rr.top + rects[i].height * 0.5 - 4;
            if (i > 0) y = Math.min(y, ys[i - 1] - 11);
            ys.push(y);
        }
        const lift = Math.max(0, 4 - ys[N - 1]);
        layers.forEach((l, i) => {
            const r = rects[i];
            const y = Math.round(ys[i] + lift);
            const lw = l.lab.offsetWidth;
            l.lab.style.top = y + 'px';
            const x0 = Math.round(r.right - rr.left - r.width * 0.18);
            const x1 = Math.round(labX - lw - 4);
            l.lead.style.top = (y + 4) + 'px';
            l.lead.style.left = x0 + 'px';
            l.lead.style.width = Math.max(0, x1 - x0) + 'px';
        });
    };

    const frame = (now) => {
        if (!running) return;
        setPlane(now - t0);
        placeLabels();
        raf = requestAnimationFrame(frame);
    };

    const ro = 'ResizeObserver' in window ? new ResizeObserver(() => { layout(); placeLabels(); }) : null;
    if (ro) ro.observe(root);
    layout();
    setLayers(false, true);
    setPlane(0);

    return {
        start() {
            layout();
            // A different take every hover: spin direction, view angle, and
            // which layer gets pulled out and highlighted.
            spin = Math.random() < 0.5 ? -1 : 1;
            phase = Math.random() * Math.PI * 2;
            tilt = 50 + Math.random() * 12;
            baseRot = -42 + (Math.random() * 16 - 8);
            hot = Math.floor(Math.random() * N);
            running = true;
            t0 = performance.now();
            if (opts.reduceMotion) {
                wrap.classList.add('open');
                setLayers(true, true);
                setPlane(0);
                requestAnimationFrame(placeLabels);
                running = false;
                return;
            }
            wrap.classList.remove('open');
            setLayers(false, true);
            void wrap.offsetWidth;
            // Hold the finished layout flat for a beat, then split it apart.
            timers.push(setTimeout(() => { wrap.classList.add('open'); setLayers(true, false); }, 380));
            // Every few seconds, pull out a different layer.
            timers.push(setInterval(() => {
                let n = hot;
                while (n === hot) n = Math.floor(Math.random() * N);
                hot = n;
                if (wrap.classList.contains('open')) setLayers(true, false);
            }, 2600));
            raf = requestAnimationFrame(frame);
        },
        stop() {
            running = false;
            cancelAnimationFrame(raf);
            timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
            timers = [];
            wrap.classList.remove('open');
            hot = -1;
            setLayers(false, false);
        },
        // The card got smashed: a handful of the chip's layers come loose and
        // flutter down like little plates (each its own tinted GDS mask).
        escapees(rect) {
            const pickN = layers.slice().sort(() => Math.random() - 0.5).slice(0, 5);
            const u = Math.max(26, Math.min(52, rect.width * 0.1));
            return pickN.map((L, n) => {
                const [, , color] = LAYERS[L.i];
                const src = L.el.querySelector('canvas');
                const c = sprCvs(24, 24), q = c.getContext('2d');
                q.fillStyle = '#0c0e14'; q.fillRect(0, 0, 24, 24);
                q.fillStyle = color + '2a'; q.fillRect(1, 1, 22, 22);
                q.imageSmoothingEnabled = true; q.drawImage(src, 1, 1, 22, 22);
                q.fillStyle = color; q.fillRect(0, 0, 24, 1); q.fillRect(0, 23, 24, 1); q.fillRect(0, 0, 1, 24); q.fillRect(23, 0, 1, 24);
                return { frames: [c], fps: 0, w: u, h: u, x: rect.left + rect.width * (0.25 + 0.12 * n), y: rect.top + rect.height * (0.3 + Math.random() * 0.4), kind: 'flyer' };
            });
        },
    };
}
