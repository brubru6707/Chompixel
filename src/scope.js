// Hero name as an oscilloscope in X-Y mode. There's no timebase and no sweep:
// each word is a vector figure the beam keeps retracing, driven by an X and a
// Y signal (three X-Y pairs, one per word: "Bruno", "Rodriguez-", "Mendez").
// Like a real X-Y display without Z-axis blanking, you can faintly see the
// beam's jumps between letters and its retrace back to the start; corners
// glow a little hotter because the beam slows there. On load each channel
// starts as a Lissajous figure (what a pair of sine generators draws) and
// morphs into its word.
//
// Drawn into a low-res canvas that CSS scales up with image-rendering:
// pixelated, so the phosphor glow comes out chunky. Letters are single-stroke
// paths in a tiny vector font (baseline y=0, x-height 4, cap height 6,
// descender -2). Plain script, no modules. Honors prefers-reduced-motion and
// the page's "stop animations" switch (window.__motionStill + 'motionchange').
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
    // Screen is 10 x 8 divisions; each word is centered horizontally (X-Y
    // figures sit around the screen's origin). One font scale for all three.
    const DIV_X = 10, DIV_Y = 8;
    const CHANNELS = [
        { word: 'Bruno', color: [255, 178, 46], base: 2.25, liss: [3, 2, 0.5] },       // XY1 amber
        { word: 'Rodriguez-', color: [79, 149, 255], base: 4.8, liss: [2, 3, 0.6] },  // XY2 blue
        { word: 'Mendez', color: [232, 64, 158], base: 7.35, liss: [3, 4, 0.2] },     // XY3 magenta
    ];
    const UNIT = 8.95 / wordWidth('Rodriguez-'); // divisions per font unit

    // A channel's figure: its strokes in order, in divisions (y down). Between
    // strokes, and from the last stroke back to the first, the beam jumps.
    function buildFigure(ch) {
        const ww = wordWidth(ch.word) * UNIT;
        const x0 = (DIV_X - ww) / 2;
        const strokes = [];
        let x = 0;
        for (const c of ch.word) {
            const g = FONT[c];
            for (const poly of g.s) strokes.push(poly.map(([px, py]) => [x0 + (x + px) * UNIT, ch.base - py * UNIT]));
            x += g.w + SPACE;
        }
        return { strokes, cx: DIV_X / 2, cy: ch.base - 2 * UNIT, ax: ww / 2, ay: 4.2 * UNIT };
    }

    // ---------------- sizing ----------------
    let W = 0, H = 0, PX = 2, dw = 0, dh = 0;
    let bg = null;
    let traces = [];

    // Resample a figure into internal-pixel points with cumulative "beam time"
    // (arc length; jumps count at 1/6 since the beam slews across them fast).
    // Each point knows whether the segment ending there is a stroke or a jump,
    // and whether it is a corner (beam dwells → brighter).
    function sample(fig) {
        const pts = [];
        let s = 0, last = null;
        const push = (x, y, kind, corner) => {
            if (last) s += Math.hypot(x - last.x, y - last.y) * (kind === 'jump' ? 1 / 6 : 1);
            last = { x, y, s, kind, corner };
            pts.push(last);
        };
        const seg = (a, b, kind) => {
            const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const n = Math.max(1, Math.ceil(len / (kind === 'jump' ? 3 : 0.75)));
            for (let k = 1; k <= n; k++) push(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n, kind, false);
        };
        const strokes = fig.strokes.map((poly) => poly.map(([x, y]) => [x * dw, y * dh]));
        strokes.forEach((poly, si) => {
            if (si === 0) push(poly[0][0], poly[0][1], 'jump', true);
            else seg([last.x, last.y], poly[0], 'jump');
            for (let i = 1; i < poly.length; i++) {
                seg(poly[i - 1], poly[i], 'stroke');
                // sharp direction change → corner
                if (i < poly.length - 1) {
                    const ax = poly[i][0] - poly[i - 1][0], ay = poly[i][1] - poly[i - 1][1];
                    const bx = poly[i + 1][0] - poly[i][0], by = poly[i + 1][1] - poly[i][1];
                    const cos = (ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1);
                    if (cos < 0.5) last.corner = true;
                } else last.corner = true;
            }
        });
        // retrace back to the start of the figure
        const p0 = strokes[0][0];
        seg([last.x, last.y], p0, 'jump');
        const len = s;
        // Lissajous "source" position for each point (intro morph): the same
        // beam time through a sine pair X=sin(a·u+δ), Y=sin(b·u).
        const [a, b, d] = fig.liss;
        for (const p of pts) {
            const u = (p.s / len) * Math.PI * 2;
            p.lx = (fig.cx + fig.ax * Math.sin(a * u + d)) * dw;
            p.ly = (fig.cy + fig.ay * Math.sin(b * u)) * dh;
        }
        return { pts, len };
    }

    // Perf: once a word has settled, its glowing figure never changes shape,
    // only drifts by a pixel or so. So it's rendered once (shadowBlur is the
    // expensive bit) and stamped each frame with drawImage at the drift offset.
    let caches = [];
    function buildCaches() {
        caches = traces.map((tr) => {
            const c = document.createElement('canvas');
            c.width = W; c.height = H;
            const g = c.getContext('2d');
            g.globalCompositeOperation = 'lighter';
            strokeFigure(tr, 1, 0, 0, 0, 1, g);
            return c;
        });
    }

    function layout() {
        const r = screen.getBoundingClientRect();
        if (!r.width) return false;
        PX = r.width < 330 ? 1.5 : 2;
        W = Math.max(60, Math.round(r.width / PX));
        H = Math.max(48, Math.round(r.height / PX));
        canvas.width = W; canvas.height = H;
        dw = W / DIV_X; dh = H / DIV_Y;
        traces = CHANNELS.map((ch) => {
            const fig = buildFigure(ch);
            fig.liss = ch.liss;
            return { ch, ...sample(fig) };
        });
        bg = drawBackground();
        buildCaches();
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
        g.fillStyle = 'rgba(160, 170, 230, 0.20)';
        for (let i = 1; i < DIV_X; i++) {
            const x = Math.round(i * dw);
            for (let y = 0; y < H; y += 3) g.fillRect(x, y, 1, 1);
        }
        for (let j = 1; j < DIV_Y; j++) {
            const y = Math.round(j * dh);
            for (let x = 0; x < W; x += 3) g.fillRect(x, y, 1, 1);
        }
        // center axes (the X-Y origin) with minor ticks every 1/5 division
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
    const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

    // Position of point p for morph m (0 = Lissajous, 1 = word) plus a small
    // per-channel signal drift (dx, dy) and a hint of 60 Hz ripple.
    const pos = (p, m, dx, dy, rip) => {
        const x = p.lx + (p.x - p.lx) * m + dx;
        const y = p.ly + (p.y - p.ly) * m + dy + rip * Math.sin(p.s * 0.21);
        return [x, y];
    };

    function strokeFigure(tr, m, dx, dy, rip, bright, g = ctx) {
        const ctx = g;
        const pts = tr.pts, c = tr.ch.color;
        const strokes = new Path2D(), jumps = new Path2D(), corners = [];
        let prev = null;
        for (const p of pts) {
            const [x, y] = pos(p, m, dx, dy, rip);
            // While morphing everything is one continuous beam; once settled
            // the jumps are the faint, fast slews between strokes.
            const kind = m < 0.98 ? 'stroke' : p.kind;
            if (prev) {
                const path = kind === 'jump' ? jumps : strokes;
                path.moveTo(prev[0], prev[1]); path.lineTo(x, y);
            }
            if (p.corner && m > 0.98) corners.push([x, y]);
            prev = [x, y];
        }
        ctx.lineJoin = 'round'; ctx.lineCap = 'round';
        // the unblanked slews: dim, thin
        ctx.strokeStyle = rgba(c, 0.13 * bright); ctx.lineWidth = 0.8; ctx.stroke(jumps);
        // the figure: glow, body, hot core
        ctx.shadowColor = rgba(c, 0.9);
        ctx.shadowBlur = 5;
        ctx.strokeStyle = rgba(c, 0.32 * bright); ctx.lineWidth = 3.2; ctx.stroke(strokes);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = rgba(c, 0.95 * bright); ctx.lineWidth = 1.6; ctx.stroke(strokes);
        ctx.strokeStyle = rgba(hot(c), 0.85 * bright); ctx.lineWidth = 0.7; ctx.stroke(strokes);
        // dwell spots where the beam turns
        ctx.fillStyle = rgba(hot(c), 0.55 * bright);
        for (const [x, y] of corners) ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
    }

    // The beam head racing around the figure, with a short phosphor trail.
    function drawBeam(tr, head, m, dx, dy, rip) {
        const pts = tr.pts, c = tr.ch.color, h = hot(c);
        const TRAIL = Math.min(tr.len * 0.12, 46);
        let lo = 0, hi = pts.length - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (pts[mid].s < head) lo = mid + 1; else hi = mid; }
        let headPt = null;
        ctx.lineCap = 'round';
        for (let i = lo; i > 0; i--) {
            const p = pts[i], q = pts[i - 1];
            const age = head - p.s;
            if (age > TRAIL) break;
            const [px, py] = pos(p, m, dx, dy, rip), [qx, qy] = pos(q, m, dx, dy, rip);
            if (!headPt) headPt = [px, py];
            const k = 1 - age / TRAIL;
            ctx.strokeStyle = rgba(h, (p.kind === 'jump' && m > 0.98 ? 0.3 : 0.8) * k * k);
            ctx.lineWidth = 1 + 1.6 * k;
            ctx.beginPath(); ctx.moveTo(qx, qy); ctx.lineTo(px, py); ctx.stroke();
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

    const LISS = 0.9;     // seconds showing the raw Lissajous figure
    const MORPH = 1.3;    // seconds morphing into the word
    const STAGGER = 0.35; // XY2/XY3 lock on a beat after XY1
    const LAP = 1.6;      // seconds for the visible beam to lap a word
    let t0 = 0, raf = 0, visible = true, settled = false;

    function frame(now, live) {
        const t = live ? (now - t0) / 1000 : 0;
        ctx.globalCompositeOperation = 'source-over';
        ctx.shadowBlur = 0;
        ctx.drawImage(bg, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        let allSettled = true;
        traces.forEach((tr, i) => {
            const local = t - i * STAGGER;
            const m = live && !settled ? ease(Math.max(0, Math.min(1, (local - LISS) / MORPH))) : 1;
            if (m < 1) allSettled = false;
            // slow drift of the X/Y inputs + a whisker of mains ripple + refresh flicker
            const dx = live ? 0.35 * Math.sin(t * 0.7 + i * 2.1) + (Math.random() - 0.5) * 0.25 : 0;
            const dy = live ? 0.3 * Math.sin(t * 0.53 + i * 1.3) + (Math.random() - 0.5) * 0.25 : 0;
            const rip = live ? 0.18 : 0;
            const bright = live ? 0.9 + 0.1 * Math.sin(t * 2 * Math.PI * 7.3 + i) : 1;
            if (local < 0 && !settled && live) return; // this channel hasn't come on yet
            if (m >= 1 && caches[i]) {
                ctx.globalAlpha = bright;
                ctx.drawImage(caches[i], Math.round(dx), Math.round(dy));
                ctx.globalAlpha = 1;
            } else strokeFigure(tr, m, dx, dy, rip, bright);
            if (live) drawBeam(tr, ((local / LAP) % 1) * tr.len, m, dx, dy, rip);
        });
        if (live && allSettled) settled = true;
        ctx.globalCompositeOperation = 'source-over';
        ctx.fillStyle = 'rgba(0,0,0,0.16)';
        for (let y = 1; y < H; y += 2) ctx.fillRect(0, y, W, 1);
    }

    let lastDraw = 0;
    function loop(now) {
        raf = 0;
        if (!visible || still() || document.hidden) return;
        const gap = window.__quality === 'low' ? 48 : 31;   // ~20fps on low quality, ~30 otherwise
        if (!settled || now - lastDraw > gap) { frame(now, true); lastDraw = now; }
        raf = requestAnimationFrame(loop);
    }

    function kick() {
        if (still()) { cancelAnimationFrame(raf); raf = 0; frame(0, false); root.classList.add('ready'); return; }
        if (!raf && visible && !document.hidden) raf = requestAnimationFrame(loop);
    }

    let rt = 0, lastSize = '';
    function init() {
        if (!layout()) return;
        const r = screen.getBoundingClientRect();
        lastSize = Math.round(r.width) + 'x' + Math.round(r.height);
        root.classList.add('ready');
        t0 = performance.now();
        if (still()) frame(0, false);
        kick();
    }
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
    window.addEventListener('motionchange', () => { if (!still()) settled = true; kick(); });

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
