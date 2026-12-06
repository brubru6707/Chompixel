// Performance HUD (top left, under the topbar). A small pill shows FPS and
// frame time; click it to expand a panel with a frame-time graph, main-thread
// cost per script, long tasks, memory, and live entity counts (shards,
// escapees, lava, the cat, the chomper...).
//
// Loaded as a classic script at the top of <head> so it can wrap
// requestAnimationFrame before any other module starts its loop: every rAF
// callback is timed, and (only while the panel is expanded) attributed to the
// script that registered it via a stack trace, so the overhead stays ~0 when
// collapsed. Expanded state is remembered in localStorage.perfHud.
(function () {
    'use strict';
    if (window.__perf) return;

    // Shared by every "stand on page elements" module (cat, anvil, cars, lava,
    // chomper): the box an element visibly occupies. Headings like
    // .section-title are full-width rows whose text only covers the left part,
    // so measure their actual content instead of the whole row (otherwise
    // things rest on an invisible ledge to the right of "Things I've built").
    window.__inkRect = function (el) {
        const r = el.getBoundingClientRect();
        if (!el.classList || !el.classList.contains('section-title')) return r;
        try {
            // union of the heading's own text + badge, skipping the anvil/bucket
            // parking spots that live inside it on phones (empty = invisible)
            let L = Infinity, R = -Infinity;
            const rg = document.createRange();
            for (const n of el.childNodes) {
                if (n.nodeType === 1 && (n.classList.contains('anvil-home') || n.classList.contains('lava-home'))) continue;
                rg.selectNodeContents(n.nodeType === 1 ? n : n);
                if (n.nodeType === 3) rg.selectNode(n);
                const k = n.nodeType === 1 ? n.getBoundingClientRect() : rg.getBoundingClientRect();
                if (k.width > 0) { L = Math.min(L, k.left); R = Math.max(R, k.right); }
            }
            if (R > L) return { left: L, right: R, top: r.top, bottom: r.bottom, width: R - L, height: r.height };
        } catch (e) { /* fall through */ }
        return r;
    };
    const nativeRAF = window.requestAnimationFrame.bind(window);
    const nativeCAF = window.cancelAnimationFrame.bind(window);
    const now = () => performance.now();

    const S = {
        detail: false,          // per-script attribution on?
        cbTime: 0,              // ms of rAF callback work this second
        cbCount: 0,             // rAF callbacks run this second
        byScript: new Map(),    // file -> ms this second
        frames: 0,
        frameTimes: [],         // recent frame deltas (ms)
        longN: 0, longMs: 0,    // long tasks this second
        hist: [],               // per-second snapshots for the graph
    };
    window.__perf = S;

    // ---------- adaptive quality ----------
    // window.__quality is 'high' or 'low'. Modules read it (cheaply, per frame
    // or on the 'qualitychange' event) to lower redraw rates, render
    // resolution and particle counts. Start low on small/low-memory touch
    // devices; afterwards drop to low after ~4s under 45fps and come back up
    // after ~10s at 57fps+ (hysteresis so it doesn't flap).
    const coarse = window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches;
    const weak = (navigator.deviceMemory && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4);
    window.__quality = coarse && weak ? 'low' : 'high';
    let lowSecs = 0, highSecs = 0;
    const setQuality = (q) => {
        if (window.__quality === q) return;
        window.__quality = q;
        document.documentElement.classList.toggle('lowfx', q === 'low');
        window.dispatchEvent(new CustomEvent('qualitychange', { detail: { quality: q } }));
    };
    const bootT = performance.now();
    S.feedQuality = (fps) => {
        if (document.hidden) return;
        if (performance.now() - bootT < 6000) return;   // page still loading (three.js etc.): not a real measure
        if (fps < 45) { lowSecs++; highSecs = 0; } else if (fps >= 57) { highSecs++; lowSecs = 0; } else { lowSecs = 0; highSecs = 0; }
        if (lowSecs >= 4) setQuality('low');
        if (highSecs >= 10 && !(coarse && weak)) setQuality('high');
    };
    if (window.__quality === 'low') document.documentElement.classList.add('lowfx');
    try { S.detail = localStorage.getItem('perfHud') === 'open'; } catch (e) {}

    const fileOf = (stack) => {
        // first frame that isn't this file
        const lines = String(stack || '').split('\n');
        for (const l of lines) {
            const m = l.match(/(https?:\/\/[^\s)]+?\.(?:m?js|html))(?::\d+){0,2}/);
            if (m && !/perf-hud\.js/.test(m[1])) {
                const u = m[1].replace(location.origin + '/', '');
                return u.split('/').pop().replace(/\.min\.js$/, '.js');
            }
        }
        return '(other)';
    };

    window.requestAnimationFrame = function (cb) {
        const src = S.detail ? fileOf(new Error().stack) : null;
        return nativeRAF(function (t) {
            const a = now();
            try { cb(t); } finally {
                const d = now() - a;
                S.cbTime += d; S.cbCount++;
                if (src) S.byScript.set(src, (S.byScript.get(src) || 0) + d);
            }
        });
    };
    window.cancelAnimationFrame = nativeCAF;

    try {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) { S.longN++; S.longMs += e.duration; }
        }).observe({ type: 'longtask', buffered: true });
    } catch (e) { /* Safari: no longtask */ }

    // Per-frame shared reads. This script's frame clock is the first rAF
    // callback every frame, so it reads window.scrollY while layout is still
    // clean; the cat/anvil/lava/cars/escapees/chomper loops then use
    // __sy() instead of window.scrollY, which would otherwise force a
    // synchronous layout after another module has just written styles.
    let cachedSy = window.scrollY, syAt = 0;
    window.__sy = () => {
        const t = now();
        if (t - syAt > 20) { cachedSy = window.scrollY; syAt = t; }
        return cachedSy;
    };
    let dockEl;
    window.__dock = () => {
        if (dockEl === undefined) dockEl = document.querySelector('.mobile-dock');
        return dockEl && dockEl.classList.contains('show') ? dockEl : null;
    };

    // Frame clock (its own loop, uses the native rAF so it isn't counted).
    let last = now();
    const tick = (t) => {
        cachedSy = window.scrollY; syAt = now();
        const d = t - last; last = t;
        if (d < 1000) { S.frames++; S.frameTimes.push(d); if (S.frameTimes.length > 240) S.frameTimes.shift(); }
        nativeRAF(tick);
    };
    nativeRAF(tick);

    // ---------- UI ----------
    const css = `
.perf-hud{position:fixed;left:10px;top:74px;z-index:80;font:9px/1.5 "Press Start 2P",monospace;color:#f3efff;
  background:rgba(13,10,23,.86);border:3px solid #000;box-shadow:3px 3px 0 #000;user-select:none;max-width:calc(100vw - 20px)}
.perf-hud button{all:unset;cursor:pointer;display:flex;gap:8px;align-items:center;padding:5px 8px;white-space:nowrap}
.perf-hud .dot{width:8px;height:8px;background:#4f95ff;box-shadow:0 0 6px currentColor}
.perf-hud .body{display:none;padding:2px 8px 8px;min-width:236px}
.perf-hud.open .body{display:block}
.perf-hud canvas{display:block;width:220px;height:40px;image-rendering:pixelated;margin:4px 0 6px;background:#06050d;border:2px solid #000}
.perf-hud table{border-collapse:collapse;width:100%}
.perf-hud td{padding:1px 0;vertical-align:top}
.perf-hud td+td{text-align:right;padding-left:10px;color:#ffb22e}
.perf-hud .sec{color:#9d62ff;margin-top:6px}
.perf-hud .bar{display:inline-block;height:6px;background:#ff5a3c;vertical-align:middle;margin-left:4px}
@media (max-width:640px){.perf-hud{top:66px;left:6px;font-size:8px}.perf-hud .body{min-width:200px}.perf-hud canvas{width:190px}}
html.still .perf-hud .dot{animation:none}`;

    function mount() {
        const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
        const el = document.createElement('div');
        el.className = 'perf-hud' + (S.detail ? ' open' : '');
        el.setAttribute('role', 'status');
        el.innerHTML = '<button type="button" aria-expanded="' + S.detail + '" title="Performance metrics"><i class="dot"></i><span class="pill">-- FPS</span></button>' +
            '<div class="body"><canvas width="110" height="20"></canvas><div class="rows"></div></div>';
        document.body.appendChild(el);
        const btn = el.querySelector('button'), pill = el.querySelector('.pill'), dot = el.querySelector('.dot');
        const rows = el.querySelector('.rows'), cv = el.querySelector('canvas'), g = cv.getContext('2d');
        btn.addEventListener('click', () => {
            S.detail = !S.detail;
            el.classList.toggle('open', S.detail);
            btn.setAttribute('aria-expanded', String(S.detail));
            try { localStorage.setItem('perfHud', S.detail ? 'open' : 'closed'); } catch (e) {}
            S.byScript.clear();
        });

        const pct = (arr, p) => { if (!arr.length) return 0; const s = arr.slice().sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
        const color = (fps) => fps >= 55 ? '#4f95ff' : fps >= 40 ? '#ffb22e' : '#ff3b52';
        let lastSec = now();
        let domN = 0, domT = 0;

        setInterval(() => {
            const t = now(), secs = (t - lastSec) / 1000; lastSec = t;
            const fps = Math.round(S.frames / secs);
            const ft = S.frameTimes.slice(-Math.max(1, S.frames));
            const p50 = pct(ft, 0.5), p95 = pct(ft, 0.95);
            const jsPerFrame = S.frames ? S.cbTime / S.frames : 0;
            const cpuPerSec = (S.cbTime + S.longMs * 0) / secs; // rAF work; long tasks shown separately
            S.hist.push({ fps, jsPerFrame, p95 }); if (S.hist.length > 110) S.hist.shift();
            S.feedQuality(fps);
            pill.textContent = `${fps} FPS · ${jsPerFrame.toFixed(1)}ms`;
            dot.style.background = color(fps); dot.style.color = color(fps);

            if (S.detail) {
                // graph: bars = JS ms per frame (16.7ms = top), line = fps
                g.fillStyle = '#06050d'; g.fillRect(0, 0, 110, 20);
                g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, 10, 110, 1);
                S.hist.forEach((h, i) => {
                    const x = 110 - S.hist.length + i;
                    const bh = Math.min(20, Math.round(h.jsPerFrame / 16.7 * 20));
                    g.fillStyle = h.jsPerFrame > 8 ? '#ff3b52' : h.jsPerFrame > 4 ? '#ffb22e' : '#ff8a2a';
                    g.fillRect(x, 20 - bh, 1, bh);
                    g.fillStyle = color(h.fps);
                    g.fillRect(x, Math.round(20 - Math.min(60, h.fps) / 60 * 19) - 1, 1, 1);
                });
                if (t - domT > 3000) { domN = document.getElementsByTagName('*').length; domT = t; }
                const mem = performance.memory ? (performance.memory.usedJSHeapSize / 1048576).toFixed(0) + ' MB' : 'n/a';
                const scripts = [...S.byScript.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7);
                const maxMs = scripts.length ? scripts[0][1] / Math.max(1, S.frames) : 1;
                const pile = window.__anvilPile, esc = window.__escapees, lava = window.__lava, ch = window.__chomper, cat = window.__cat2d;
                const ents = [
                    ['rAF callbacks/s', S.cbCount],
                    ['quirks playing', document.querySelectorAll('main .project-thumb.quirk-on').length],
                    ['canvases', document.getElementsByTagName('canvas').length],
                    ['DOM nodes', domN],
                    ['shards', pile && pile.count != null ? pile.count : '-'],
                    ['escapees', esc && esc.count != null ? esc.count : '-'],
                    ['lava particles', lava && lava.count != null ? lava.count : '-'],
                    ['cat', cat ? (cat.state || '-') : '-'],
                    ['chomper', ch && ch.state ? (ch.state.mode || ch.state) : 'asleep'],
                ];
                rows.innerHTML =
                    `<table><tr><td>FPS</td><td>${fps}</td></tr>` +
                    `<tr><td>frame p50 / p95</td><td>${p50.toFixed(1)} / ${p95.toFixed(1)}ms</td></tr>` +
                    `<tr><td>JS per frame</td><td>${jsPerFrame.toFixed(2)}ms</td></tr>` +
                    `<tr><td>JS per second</td><td>${cpuPerSec.toFixed(0)}ms</td></tr>` +
                    `<tr><td>long tasks</td><td>${S.longN} (${S.longMs.toFixed(0)}ms)</td></tr>` +
                    `<tr><td>JS heap</td><td>${mem}</td></tr>` +
                    `<tr><td>quality</td><td>${window.__quality}</td></tr></table>` +
                    `<div class="sec">JS ms/frame by script</div><table>` +
                    (scripts.length ? scripts.map(([f, ms]) => {
                        const per = ms / Math.max(1, S.frames);
                        return `<tr><td>${f}</td><td>${per.toFixed(2)}<span class="bar" style="width:${Math.max(1, Math.round(per / maxMs * 30))}px"></span></td></tr>`;
                    }).join('') : '<tr><td>(collecting…)</td><td></td></tr>') +
                    `</table><div class="sec">live</div><table>` +
                    ents.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('') + '</table>';
            }
            S.cbTime = 0; S.cbCount = 0; S.frames = 0; S.longN = 0; S.longMs = 0; S.byScript.clear();
        }, 1000);
    }
    if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount);
})();
