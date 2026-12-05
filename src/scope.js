// Hero name as an oscilloscope: three channels, each a beam that writes one
// word (CH1 "Bruno", CH2 "Rodriguez-", CH3 "Mendez") as a vector stroke
// riding on a noisy baseline. Drawn into a low-res canvas that CSS scales up
// with image-rendering: pixelated, so the phosphor glow comes out chunky.
//
// Letters are single-stroke paths in a tiny vector font (units: baseline y=0,
// x-height 4, cap height 6, descender -2). Pen-up moves between strokes are
// "blanked" (Z-axis off), like a real XY display, so you don't see retrace.
// Plain script, no modules. Honors prefers-reduced-motion and the page's
// "stop animations" switch (window.__motionStill + 'motionchange' event).
(function () {
    const root = document.querySelector('.scope');
    if (!root) return;
    const canvas = root.querySelector('.scope-canvas');
    const screen = root.querySelector('.scope-screen');
    const ctx = canvas.getContext('2d');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const still = () => reduce || !!window.__motionStill;

    // ---------------- stroke font ----------------
    const arc = (cx, cy, rx, ry, a0, a1, n = 18) => {
        const pts = [];
        for (let i = 0; i <= n; i++) {
            const a = (a0 + (a1 - a0) * (i / n)) * Math.PI / 180;
            pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
        }
        return pts;
    };
    const FONT = {
        B: { w: 3.3, s: [[[0, 0], [0, 6], [2.2, 6], [3, 5.3], [3, 3.75], [2.2, 3], [0, 3], [2.4, 3], [3.3, 2.3], [3.3, 0.7], [2.4, 0], [0, 0]]] },
        R: { w: 3.2, s: [[[0, 0], [0, 6], [2.2, 6], [3, 5.3], [3, 3.75], [2.2, 3], [0, 3], [1.3, 3], [3.2, 0]]] },
        M: { w: 4.2, s: [[[0, 0], [0, 6], [2.1, 2.4], [4.2, 6], [4.2, 0]]] },
        r: { w: 2.6, s: [[[0, 0], [0, 4], [0, 2.5], [0.5, 3.4], [1.4, 3.95], [2.6, 3.75]]] },
        n: { w: 3, s: [[[0, 0], [0, 4], [0, 2.6], ...arc(1.5, 2.6, 1.5, 1.4, 180, 0, 10), [3, 0]]] },
        u: { w: 3, s: [[[0, 4], [0, 1.4], ...arc(1.5, 1.4, 1.5, 1.4, 180, 360, 10), [3, 4], [3, 0]]] },
        o: { w: 3.2, s: [arc(1.6, 2, 1.6, 2, -90, 270, 22)] },
        d: { w: 3, s: [[[3, 6], [3, 0]], arc(1.5, 2, 1.5, 2, -35, -325, 18)] },
        g: { w: 3, s: [arc(1.5, 2, 1.5, 2, 35, 325, 18), [[3, 4], [3, -1.1], [2.5, -1.85], [1.5, -2.1], [0.4, -1.75]]] },
        e: { w: 3.2, s: [[[0, 2], [3.2, 2], ...arc(1.6, 2, 1.6, 2, 0, 315, 18)]] },
        i: { w: 0, s: [[[0, 0], [0, 4]], [[0, 5.3], [0, 5.8]]] },
        z: { w: 3, s: [[[0, 4], [3, 4], [0, 0], [3, 0]]] },
        '-': { w: 2.2, s: [[[0.1, 2.1], [2.2, 2.1]]] },
    };
    const SPACE = 1.25;
    const wordWidth = (w) => [...w].reduce((a, c) => a + FONT[c].w, 0) + SPACE * (w.length - 1);

    // ---------------- channels ----------------
    // Screen is 10 x 8 divisions. Words are left-aligned at the trigger point
    // X0; one font scale for all three so they read as one name.
    const DIV_X = 10, DIV_Y = 8;
    const X0 = 0.55;
    const CHANNELS = [
        { word: 'Bruno', color: [255, 225, 77], base: 2.25 },       // CH1 yellow
        { word: 'Rodriguez-', color: [51, 214, 255], base: 4.8 },  // CH2 cyan
        { word: 'Mendez', color: [255, 79, 163], base: 7.35 },     // CH3 magenta
    ];
    const UNIT = 8.95 / wordWidth('Rodriguez-'); // divisions per font unit

    // Build each channel's trace as a list of runs: { pts:[[x,y]...] in
    // divisions (y down), noisy:bool }. Consecutive runs are joined by a
    // blanked move unless the beam is already there.
    function buildTrace(ch) {
        const runs = [];
        const toDiv = (x, ux, uy) => [X0 + (x + ux) * UNIT, ch.base - uy * UNIT];
        let x = 0;
        const letters = [];
        for (const c of ch.word) {
            const g = FONT[c];
            letters.push(g.s.map((poly) => poly.map(([px, py]) => toDiv(0, x + px, py))));
            x += g.w + SPACE;
        }
        const endX = X0 + (x - SPACE) * UNIT;
        // lead-in baseline (noisy) from the left edge to the first stroke
        const first = letters[0][0][0];
        runs.push({ pts: [[0, ch.base], [first[0], ch.base]], noisy: true });
        let cur = [first[0], ch.base];
        for (const strokes of letters) {
            for (const poly of strokes) {
                const p0 = poly[0];
                const onBase = Math.abs(p0[1] - ch.base) < 1e-3 && Math.abs(cur[1] - ch.base) < 1e-3;
                // Beam rides the baseline between letters when both ends sit on it.
                if (onBase && p0[0] > cur[0] + 1e-3) runs.push({ pts: [cur, p0], noisy: true, link: true });
                runs.push({ pts: poly, noisy: false, blankBefore: !onBase });
                cur = poly[poly.length - 1];
            }
        }
        // lead-out: drop to baseline (blanked if not there) and run to the right edge
        // (skipped when the word nearly fills the screen: a stub of baseline
        // after "Rodriguez-" just reads as a stray underscore)
        const tailStart = [Math.max(cur[0], endX) + 0.12, ch.base];
        if (DIV_X - tailStart[0] > 0.8) {
            if (Math.abs(cur[1] - ch.base) < 1e-3) runs.push({ pts: [cur, [DIV_X, ch.base]], noisy: true });
            else runs.push({ pts: [tailStart, [DIV_X, ch.base]], noisy: true, blankBefore: true });
        }
        return runs;
    }

    // ---------------- sizing ----------------
    let W = 0, H = 0, PX = 2, dw = 0, dh = 0; // internal px, css px per internal px, px per div
    let bg = null;
    let traces = [];

    // Resample runs into internal-pixel points with cumulative arc length,
    // so the beam can travel at constant speed and noise can be per-pixel.
    function sample(runs) {
        const out = []; // {x,y,s,draw,noisy}
        let s = 0, last = null;
        for (const r of runs) {
            const pts = r.pts.map(([x, y]) => [x * dw, y * dh]);
            for (let i = 0; i < pts.length; i++) {
                const p = pts[i];
                if (i === 0) {
                    // jumps (blanked) cost no beam time; continuous joins do
                    if (last && !r.blankBefore) s += Math.hypot(p[0] - last.x, p[1] - last.y);
                    out.push({ x: p[0], y: p[1], s, draw: false, noisy: r.noisy });
                    last = out[out.length - 1];
                    continue;
                }
                const a = pts[i - 1];
                const len = Math.hypot(p[0] - a[0], p[1] - a[1]);
                const n = Math.max(1, Math.ceil(len / (r.noisy ? 1 : 0.75)));
                for (let k = 1; k <= n; k++) {
                    const t = k / n;
                    s += len / n;
                    out.push({ x: a[0] + (p[0] - a[0]) * t, y: a[1] + (p[1] - a[1]) * t, s, draw: true, noisy: r.noisy });
                }
                last = out[out.length - 1];
            }
        }
        return { pts: out, len: s };
    }

    function layout() {
        const r = screen.getBoundingClientRect();
        if (!r.width) return false;
        // ~2 css px per phosphor pixel; a touch finer on small screens so the
        // letters keep enough pixels to read.
        PX = r.width < 330 ? 1.5 : 2;
        W = Math.max(60, Math.round(r.width / PX));
        H = Math.max(48, Math.round(r.height / PX));
        canvas.width = W; canvas.height = H;
        dw = W / DIV_X; dh = H / DIV_Y;
        traces = CHANNELS.map((ch) => ({ ch, ...sample(buildTrace(ch)) }));
        bg = drawBackground();
        return true;
    }

    function drawBackground() {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const g = c.getContext('2d');
        const grad = g.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
        grad.addColorStop(0, '#15112b');
        grad.addColorStop(1, '#06050d');
        g.fillStyle = grad;
        g.fillRect(0, 0, W, H);
        // dotted major grid
        g.fillStyle = 'rgba(160, 170, 230, 0.20)';
        for (let i = 1; i < DIV_X; i++) {
            const x = Math.round(i * dw);
            for (let y = 0; y < H; y += 3) g.fillRect(x, y, 1, 1);
        }
        for (let j = 1; j < DIV_Y; j++) {
            const y = Math.round(j * dh);
            for (let x = 0; x < W; x += 3) g.fillRect(x, y, 1, 1);
        }
        // center axes with minor ticks every 1/5 division
        g.fillStyle = 'rgba(175, 185, 240, 0.38)';
        const cx = Math.round(W / 2), cy = Math.round(H / 2);
        for (let k = 0; k <= DIV_X * 5; k++) {
            const x = Math.round(k * dw / 5);
            g.fillRect(x, cy - (k % 5 ? 1 : 2), 1, k % 5 ? 3 : 5);
        }
        for (let k = 0; k <= DIV_Y * 5; k++) {
            const y = Math.round(k * dh / 5);
            g.fillRect(cx - (k % 5 ? 1 : 2), y, k % 5 ? 3 : 5, 1);
        }
        // edge ticks
        for (let k = 0; k <= DIV_X * 5; k++) {
            const x = Math.round(k * dw / 5);
            g.fillRect(x, 0, 1, k % 5 ? 1 : 2); g.fillRect(x, H - (k % 5 ? 1 : 2), 1, 2);
        }
        for (let k = 0; k <= DIV_Y * 5; k++) {
            const y = Math.round(k * dh / 5);
            g.fillRect(0, y, k % 5 ? 1 : 2, 1); g.fillRect(W - (k % 5 ? 1 : 2), y, 2, 1);
        }
        return c;
    }

    // ---------------- rendering ----------------
    const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
    const hot = (c) => [Math.round(c[0] + (255 - c[0]) * 0.55), Math.round(c[1] + (255 - c[1]) * 0.55), Math.round(c[2] + (255 - c[2]) * 0.55)];

    // Smooth-ish noise for the baselines: a few summed sines whose phases
    // drift every frame, plus a pinch of per-pixel fuzz.
    let phase = 0;
    const noise = (x, i, live) => {
        if (!live) return 0.35 * Math.sin(x * 0.9) + 0.25 * Math.sin(x * 2.3 + 1);
        return 0.45 * Math.sin(x * 0.9 + phase * 3.1 + i) +
            0.3 * Math.sin(x * 2.3 - phase * 5.3 + i * 2) +
            (Math.random() - 0.5) * 0.55;
    };

    function strokeTrace(tr, upto, live, jx, jy) {
        const pts = tr.pts;
        ctx.beginPath();
        let pen = false;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i];
            if (p.s > upto) break;
            const y = p.y + (p.noisy ? noise(p.x, tr.ch.base, live) : jy);
            const x = p.x + (p.noisy ? 0 : jx);
            if (!p.draw || !pen) { ctx.moveTo(x, y); pen = true; if (!p.draw) continue; }
            ctx.lineTo(x, y);
        }
        const c = tr.ch.color;
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        // glow, body, hot core
        ctx.shadowColor = rgba(c, 0.9);
        ctx.shadowBlur = 5;
        ctx.strokeStyle = rgba(c, 0.32); ctx.lineWidth = 3.2; ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = rgba(c, 0.95); ctx.lineWidth = 1.6; ctx.stroke();
        ctx.strokeStyle = rgba(hot(c), 0.85); ctx.lineWidth = 0.7; ctx.stroke();
    }

    // The bright, decaying comet just behind the beam head.
    function drawBeam(tr, head, live) {
        const pts = tr.pts, c = tr.ch.color, h = hot(c);
        const TRAIL = Math.min(tr.len * 0.16, 60);
        let lo = 0, hi = pts.length - 1;
        while (lo < hi) { const m = (lo + hi) >> 1; if (pts[m].s < head) lo = m + 1; else hi = m; }
        const end = lo;
        let headPt = null;
        ctx.lineCap = 'round';
        for (let i = end; i > 0; i--) {
            const p = pts[i], q = pts[i - 1];
            const age = head - p.s;
            if (age > TRAIL) break;
            if (!p.draw) continue;
            const k = 1 - age / TRAIL;
            const py = p.y + (p.noisy ? noise(p.x, tr.ch.base, live) : 0);
            const qy = q.y + (q.noisy ? noise(q.x, tr.ch.base, live) : 0);
            if (!headPt) headPt = [p.x, py];
            ctx.strokeStyle = rgba(h, 0.75 * k * k);
            ctx.lineWidth = 1 + 1.6 * k;
            ctx.beginPath(); ctx.moveTo(q.x, qy); ctx.lineTo(p.x, py); ctx.stroke();
        }
        if (headPt) {
            const r = 7;
            const g = ctx.createRadialGradient(headPt[0], headPt[1], 0, headPt[0], headPt[1], r);
            g.addColorStop(0, 'rgba(255,255,255,0.95)');
            g.addColorStop(0.25, rgba(h, 0.7));
            g.addColorStop(1, rgba(c, 0));
            ctx.fillStyle = g;
            ctx.fillRect(headPt[0] - r, headPt[1] - r, r * 2, r * 2);
        }
    }

    const INTRO = 1.7;      // seconds for each channel's first write-on
    const STAGGER = 0.45;   // CH2/CH3 start a beat after CH1, so it reads in order
    const SWEEP = 3.2;      // seconds per sweep after the intro
    let t0 = 0, raf = 0, visible = true, introDone = false;

    function frame(now, live) {
        const t = live ? (now - t0) / 1000 : 1e6;
        phase = t;
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
        ctx.drawImage(bg, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        let allIn = true;
        traces.forEach((tr, i) => {
            const local = t - i * STAGGER;
            const k = Math.max(0, Math.min(1, local / INTRO));
            if (k < 1) allIn = false;
            const ease = 1 - Math.pow(1 - k, 1.6);
            const upto = introDone || !live ? Infinity : tr.len * ease;
            const jx = live ? (Math.random() - 0.5) * 0.35 : 0;
            const jy = live ? (Math.random() - 0.5) * 0.35 : 0;
            if (upto > 0) strokeTrace(tr, upto, live, jx, jy);
            if (!live) return;
            if (!introDone) { if (k > 0 && k < 1) drawBeam(tr, tr.len * ease, live); }
            else {
                const sweepT = ((t - INTRO - STAGGER * 2) / SWEEP) % 1;
                drawBeam(tr, tr.len * (sweepT < 0 ? sweepT + 1 : sweepT), live);
            }
        });
        if (live && allIn && !introDone) introDone = true;
        // scanlines
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        for (let y = 1; y < H; y += 2) ctx.fillRect(0, y, W, 1);
    }

    function loop(now) {
        raf = 0;
        if (!visible || still() || document.hidden) return;
        frame(now, true);
        raf = requestAnimationFrame(loop);
    }

    function kick() {
        if (still()) { cancelAnimationFrame(raf); raf = 0; frame(0, false); root.classList.add('ready'); return; }
        if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop);
    }

    function init() {
        if (!layout()) return;
        const r = screen.getBoundingClientRect();
        lastSize = Math.round(r.width) + 'x' + Math.round(r.height);
        root.classList.add('ready');
        t0 = performance.now();
        if (still()) frame(0, false);
        kick();
    }

    let rt = 0, lastSize = '';
    const onResize = () => {
        clearTimeout(rt);
        rt = setTimeout(() => {
            const r = screen.getBoundingClientRect();
            const key = Math.round(r.width) + 'x' + Math.round(r.height);
            if (key === lastSize) return;
            lastSize = key;
            if (layout()) { if (still()) frame(0, false); kick(); }
        }, 80);
    };
    if ('ResizeObserver' in window) new ResizeObserver(onResize).observe(screen);
    else window.addEventListener('resize', onResize);
    if ('IntersectionObserver' in window) {
        new IntersectionObserver(([en]) => { visible = en.isIntersecting; kick(); }).observe(root);
    }
    document.addEventListener('visibilitychange', kick);
    window.addEventListener('motionchange', () => { if (!still()) { introDone = true; } kick(); });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
