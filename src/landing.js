// Landing page (index.html) behavior: the pixelating avatar, hero pixel
// confetti, the Play-button pixel burst, stat count-ups, project filters,
// scroll reveals, the phone dock, and the live player count.
// Plain script, no modules: it has to run on any browser a recruiter has.
(function () {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // window.__motionStill is the "stop animations" switch (set early in <head>
    // from localStorage, toggled by the button at the bottom right).
    const still = () => reduceMotion || !!window.__motionStill;
    const track = (name, props) => {
        if (window.posthog && typeof window.posthog.capture === 'function') window.posthog.capture(name, props);
    };

    // ---- Avatar: the real photo, downsampled to N×N with smoothing off. It
    // "rezzes in" from chunky pixels on load; hover (or tap) crunches it back
    // down to pixel-art, leaving sharpens it again. ----
    const canvas = document.getElementById('avatar');
    if (canvas) {
        const ctx = canvas.getContext('2d');
        const small = document.createElement('canvas');
        const sctx = small.getContext('2d');
        const img = new Image();
        const LOW = 14, HIGH = canvas.width;
        let res = 6, target = HIGH, raf = 0;

        const draw = () => {
            const n = Math.round(res);
            small.width = small.height = n;
            // Center-crop the image to a square, then shrink it to n×n.
            const s = Math.min(img.naturalWidth, img.naturalHeight);
            sctx.imageSmoothingEnabled = true;
            sctx.drawImage(img, (img.naturalWidth - s) / 2, (img.naturalHeight - s) / 2, s, s, 0, 0, n, n);
            ctx.imageSmoothingEnabled = false;
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(small, 0, 0, n, n, 0, 0, canvas.width, canvas.height);
        };
        const step = () => {
            // Ease in log space so each resolution "click" feels even.
            const next = Math.exp(Math.log(res) + (Math.log(target) - Math.log(res)) * 0.18);
            res = Math.abs(next - target) < 0.5 ? target : next;
            draw();
            raf = res === target ? 0 : requestAnimationFrame(step);
        };
        const go = (t) => {
            target = t;
            if (still()) { res = t; draw(); return; }
            if (!raf) raf = requestAnimationFrame(step);
        };
        img.onload = () => { draw(); go(HIGH); };
        img.src = 'assets/landing/bruno.webp';
        canvas.addEventListener('pointerenter', () => go(LOW));
        canvas.addEventListener('pointerleave', () => go(HIGH));
        canvas.addEventListener('click', () => go(target === HIGH ? LOW : HIGH));
    }

    // Bruno's colors and their blends: orange, blue, magenta, amber, coral, purple, indigo, red.
    const COLORS = ['#ff8a2a', '#4f95ff', '#e8409e', '#ffb22e', '#ff5a3c', '#9d62ff', '#6d6bff', '#ff3b52'];

    // ---- Hero confetti: colored pixels drifting up behind the hero; they
    // scatter away from the cursor. Paused off-screen / hidden tab. ----
    const conf = document.getElementById('confetti');
    if (conf && !reduceMotion) {
        const cx = conf.getContext('2d');
        let W = 0, H = 0, dpr = 1, running = true, mx = -999, my = -999;
        const bits = [];
        const resize = () => {
            dpr = Math.min(window.devicePixelRatio || 1, 2);
            W = conf.clientWidth; H = conf.clientHeight;
            conf.width = W * dpr; conf.height = H * dpr;
            cx.setTransform(dpr, 0, 0, dpr, 0, 0);
        };
        resize();
        const N = Math.round(Math.min(90, (W * H) / 9000));
        for (let i = 0; i < N; i++) {
            bits.push({
                x: Math.random() * W, y: Math.random() * H,
                s: [4, 6, 8][i % 3], c: COLORS[i % COLORS.length],
                vy: -(0.15 + Math.random() * 0.45), vx: 0, a: 0.25 + Math.random() * 0.5,
                t: Math.random() * 6.28,
            });
        }
        const hero = conf.parentElement;
        hero.addEventListener('pointermove', (e) => {
            const r = conf.getBoundingClientRect(); mx = e.clientX - r.left; my = e.clientY - r.top;
        });
        hero.addEventListener('pointerleave', () => { mx = my = -999; });
        let lastT = 0;
        const tick = (t) => {
            if (!running) return;
            // ~30fps is plenty for slow drifting pixels (perf)
            if (t && t - lastT < (window.__quality === 'low' ? 48 : 31)) { requestAnimationFrame(tick); return; }
            lastT = t || 0;
            if (window.__motionStill) { cx.clearRect(0, 0, W, H); running = false; return; }
            cx.clearRect(0, 0, W, H);
            for (const b of bits) {
                const dx = b.x - mx, dy = b.y - my, d2 = dx * dx + dy * dy;
                if (d2 < 9000) { const f = (9000 - d2) / 9000 * 1.6; const d = Math.sqrt(d2) || 1; b.vx += dx / d * f; b.y += dy / d * f; }
                b.vx *= 0.92; b.x += b.vx + Math.sin(b.t += 0.02) * 0.2; b.y += b.vy;
                if (b.y < -10) { b.y = H + 10; b.x = Math.random() * W; }
                if (b.x < -10) b.x = W + 10; else if (b.x > W + 10) b.x = -10;
                cx.globalAlpha = b.a * (0.7 + 0.3 * Math.sin(b.t * 2));
                cx.fillStyle = b.c;
                cx.fillRect(Math.round(b.x), Math.round(b.y), b.s, b.s);
            }
            requestAnimationFrame(tick);
        };
        window.addEventListener('resize', resize);
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(([en]) => {
                const was = running; running = en.isIntersecting && !document.hidden;
                if (running && !was) requestAnimationFrame(tick);
            }).observe(conf);
        }
        document.addEventListener('visibilitychange', () => {
            const was = running; running = !document.hidden;
            if (running && !was) requestAnimationFrame(tick);
        });
        window.addEventListener('motionchange', () => {
            if (!window.__motionStill && !running) { running = true; requestAnimationFrame(tick); }
        });
        requestAnimationFrame(tick);
    }

    // ---- Project filters: chips toggle which cards show, with a little pop. ----
    const chips = document.querySelectorAll('.chip-btn');
    chips.forEach((chip) => chip.addEventListener('click', () => {
        const f = chip.dataset.filter;
        chips.forEach((c) => c.classList.toggle('on', c === chip));
        document.querySelectorAll('.project').forEach((p) => {
            const show = f === 'all' || p.dataset.cats.split(' ').includes(f);
            p.classList.toggle('hide', !show);
            if (show && !still()) { p.classList.remove('pop'); void p.offsetWidth; p.classList.add('pop'); }
        });
        track('landing_filter', { filter: f });
    }));

    // ---- Stat tiles count up the first time they scroll into view. ----
    const countUp = (el) => {
        const end = parseFloat(el.dataset.count), dec = +(el.dataset.decimals || 0);
        const pre = el.dataset.prefix || '', suf = el.dataset.suffix || '';
        const fmt = (v) => pre + v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
        if (still()) { el.textContent = fmt(end); return; }
        const t0 = performance.now(), dur = 1100;
        const step = (now) => {
            const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
            el.textContent = fmt(dec ? +(end * e).toFixed(dec) : Math.round(end * e));
            if (k < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
    };

    // ---- Play buttons: pixel burst from the click point, then navigate. ----
    const burst = (x, y) => {
        for (let i = 0; i < 22; i++) {
            const p = document.createElement('div');
            p.className = 'burst-px';
            p.style.left = x + 'px';
            p.style.top = y + 'px';
            p.style.background = COLORS[i % COLORS.length];
            document.body.appendChild(p);
            const a = Math.random() * Math.PI * 2;
            const d = 40 + Math.random() * 90;
            p.animate(
                [{ transform: 'translate(0,0)', opacity: 1 },
                 { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + 30}px)`, opacity: 0 }],
                { duration: 420 + Math.random() * 200, easing: 'cubic-bezier(.2,.7,.4,1)' }
            ).onfinish = () => p.remove();
        }
    };
    document.querySelectorAll('.play-link').forEach((a) => {
        a.addEventListener('click', (e) => {
            track('landing_play_click', { from: a.className });
            // Let new-tab / modified clicks behave normally.
            if (still() || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            const r = a.getBoundingClientRect();
            burst(e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2);
            setTimeout(() => { location.href = a.getAttribute('href'); }, 260);
        });
    });
    document.querySelectorAll('[data-track="resume"]').forEach((a) =>
        a.addEventListener('click', () => track('landing_resume_click')));
    document.querySelectorAll('[data-project]').forEach((a) =>
        a.addEventListener('click', () => track('landing_project_click', { project: a.dataset.project })));

    // ---- Scroll reveals + the phone dock (appears once the hero buttons scroll away) ----
    document.documentElement.classList.add('js');
    if ('IntersectionObserver' in window) {
        const io = new IntersectionObserver((entries) => {
            entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } });
        }, { rootMargin: '0px 0px -10% 0px' });
        document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

        const statIO = new IntersectionObserver((entries) => {
            entries.forEach((en) => { if (en.isIntersecting) { countUp(en.target); statIO.unobserve(en.target); } });
        }, { threshold: 0.6 });
        document.querySelectorAll('[data-count]').forEach((el) => statIO.observe(el));

        const dock = document.querySelector('.mobile-dock');
        const heroActions = document.querySelector('.hero .hero-actions');
        if (dock && heroActions) {
            new IntersectionObserver(([en]) => dock.classList.toggle('show', !en.isIntersecting))
                .observe(heroActions);
        }

        // Only spend CPU decoding the gameplay loop while it's on screen.
        const video = document.querySelector('.cabinet-video');
        if (video) {
            let onScreen = false;
            const sync = () => { (onScreen && !still()) ? video.play().catch(() => {}) : video.pause(); };
            new IntersectionObserver(([en]) => { onScreen = en.isIntersecting; sync(); }).observe(video);
            window.addEventListener('motionchange', sync);
            sync();
        }
    } else {
        document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in'));
    }

    // ---- "Stop animations" switch, bottom right. Freezes CSS animations
    // (html.still), the confetti, the gameplay video and the project quirks
    // (they listen for 'motionchange'). Remembered in localStorage. ----
    const toggle = document.querySelector('.motion-toggle');
    if (toggle) {
        const label = toggle.querySelector('.lbl');
        const paint = () => {
            const on = !!window.__motionStill;
            toggle.setAttribute('aria-pressed', String(on));
            label.textContent = on ? 'Play animations' : 'Stop animations';
            toggle.title = label.textContent;
            toggle.setAttribute('aria-label', label.textContent);
        };
        paint();
        toggle.addEventListener('click', () => {
            window.__motionStill = !window.__motionStill;
            document.documentElement.classList.toggle('still', window.__motionStill);
            try { localStorage.setItem('still', window.__motionStill ? '1' : '0'); } catch (e) {}
            paint();
            window.dispatchEvent(new Event('motionchange'));
            track('landing_motion_toggle', { still: window.__motionStill });
        });
    }

    // ---- Color theme picker (bottom right). Purple is the original look;
    // the others re-tint the dark base via html[data-theme]. ----
    const BAR = { mix: '#0d0a17', red: '#17080c', purple: '#12121f', blue: '#070d22', orange: '#1a0e05' };
    const swatches = document.querySelectorAll('.theme-picker button');
    const setTheme = (name, save) => {
        if (name === 'purple') document.documentElement.removeAttribute('data-theme');
        else document.documentElement.setAttribute('data-theme', name);
        swatches.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === name)));
        const meta = document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', BAR[name] || BAR.purple);
        if (save) { try { localStorage.setItem('theme', name); } catch (e) {} }
        window.dispatchEvent(new CustomEvent('themechange', { detail: { theme: name } }));
    };
    setTheme(document.documentElement.getAttribute('data-theme') || 'purple', false);
    const ORDER = ['mix', 'red', 'purple', 'blue', 'orange'];
    swatches.forEach((b) => b.addEventListener('click', () => {
        // Clicking the active swatch cycles on (phones only show that one).
        let name = b.dataset.theme;
        if (b.getAttribute('aria-pressed') === 'true') name = ORDER[(ORDER.indexOf(name) + 1) % ORDER.length];
        setTheme(name, true);
        b.blur();
        track('landing_theme', { theme: name });
    }));

    // ---- Chompixel trees on the bar above the footer: a little treeline in a
    // few sizes, spaced irregularly (seeded so it's the same every visit),
    // re-laid out on resize. ----
    const footer = document.querySelector('.footer');
    if (footer) {
        const row = document.createElement('div');
        row.className = 'footer-trees';
        row.setAttribute('aria-hidden', 'true');
        footer.prepend(row);
        const plant = () => {
            row.textContent = '';
            const W = footer.clientWidth;
            let seed = 7, x = 6;
            const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
            while (x < W - 40) {
                const sc = [2, 2.5, 3][Math.floor(rnd() * 3)];
                const img = document.createElement('img');
                img.src = 'assets/tree.png'; img.alt = ''; img.decoding = 'async';
                img.style.left = Math.round(x) + 'px';
                img.style.setProperty('--s', sc);
                img.style.setProperty('--d', (-rnd() * 4.5).toFixed(2) + 's');
                row.appendChild(img);
                x += 24 * sc + 6 + rnd() * 46;
            }
        };
        plant();
        let rt = 0;
        window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(plant, 150); });
    }

    // ---- Live "players in the last 24h" pill, from the presence server. Stays
    // hidden if the server is down or nobody has played. ----
    fetch('https://ws.bruno-rodriguez-mendez.com/stats')
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
            const n = data && data.totalUnique24h;
            if (!n) return;
            document.getElementById('live-count').textContent = `${n} PLAYED TODAY`;
            document.getElementById('live-pill').hidden = false;
        })
        .catch(() => {});
})();
