// Project-card "quirks": a small animation that plays over each project's
// thumbnail while you hover the card (on touch screens: while the card is the
// most visible one on screen). Each quirk lives in its own module and is only
// downloaded the first time its card is hovered.
//
// Contract for a quirk module (src/quirks/<name>.js):
//   export default function create(root, opts) -> { start(), stop() }
//   - root: an absolutely-positioned <div class="quirk"> covering the thumbnail.
//     Build your DOM/canvas inside it once, in create().
//   - start(): begin animating; re-randomize so every hover looks different.
//   - stop(): cancel every rAF/timer/listener started by start(). Cheap; it
//     will be called a lot. The overlay fades out via CSS after stop().
//   - opts: { reduceMotion, base } where base is the URL prefix for assets
//     (e.g. 'assets/quirks/').
//
// The global "stop animations" switch (see landing.js) fires a 'motionchange'
// event on window; while window.__motionStill is true no quirk starts.

const LOADERS = {
    'jen-zombie': () => import('./jenzombie.js'),
    chip: () => import('./chip.js'),
    wyzer: () => import('./wyzer.js'),
    'knight-daddy': () => import('./knightdaddy.js'),
    aloft: () => import('./aloft.js'),
    'barn-owl': () => import('./barnowl.js'),
    chompixel: () => import('./chompixel.js'),
    shapeup: () => import('./shapeup.js'),
};

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = window.matchMedia('(hover: none)').matches;
const entries = [];

function setup(thumb) {
    const name = thumb.dataset.quirk;
    if (!LOADERS[name]) return;
    const root = document.createElement('div');
    root.className = 'quirk';
    root.setAttribute('aria-hidden', 'true');
    thumb.appendChild(root);
    const e = { name, thumb, root, inst: null, loading: null, want: false };
    entries.push(e);
    return e;
}

// Load the module and build its instance once (hover or an anvil smash).
function ensure(e) {
    if (!e.loading) {
        e.loading = LOADERS[e.name]()
            .then((m) => { e.inst = m.default(e.root, { reduceMotion, base: 'assets/quirks/' }); })
            .catch((err) => { console.warn('[quirk]', e.name, err); });
    }
    return e.loading;
}

async function activate(e) {
    e.want = true;
    if (window.__motionStill) return;
    if (!e.inst) {
        await ensure(e);
        if (!e.inst || !e.want || window.__motionStill) return;
    }
    e.thumb.classList.add('quirk-on');
    try { e.inst.start(); } catch (err) { console.warn('[quirk]', e.name, err); }
}

function deactivate(e) {
    e.want = false;
    e.thumb.classList.remove('quirk-on');
    if (e.inst) { try { e.inst.stop(); } catch (err) { console.warn('[quirk]', e.name, err); } }
}

document.querySelectorAll('.project-thumb[data-quirk]').forEach((thumb) => {
    const e = setup(thumb);
    if (!e) return;
    const card = thumb.closest('.project') || thumb;
    if (!touch) {
        card.addEventListener('pointerenter', () => activate(e));
        card.addEventListener('pointerleave', () => deactivate(e));
        // Keyboard users get the same treat when they tab into the card.
        card.addEventListener('focusin', () => activate(e));
        card.addEventListener('focusout', (ev) => { if (!card.contains(ev.relatedTarget)) deactivate(e); });
    }
});

// Touch screens have no hover: play the quirk of whichever card is most on
// screen (at least 55% visible), one at a time.
if (touch && 'IntersectionObserver' in window) {
    const ratio = new Map();
    let current = null;
    const pick = () => {
        let best = null, bestR = 0.55;
        for (const e of entries) { const r = ratio.get(e) || 0; if (r >= bestR) { best = e; bestR = r; } }
        if (best === current) return;
        if (current) deactivate(current);
        current = best;
        if (current) activate(current);
    };
    const io = new IntersectionObserver((list) => {
        for (const en of list) {
            const e = entries.find((x) => x.thumb === en.target);
            if (e) ratio.set(e, en.isIntersecting ? en.intersectionRatio : 0);
        }
        pick();
    }, { threshold: [0, 0.25, 0.55, 0.75, 1] });
    entries.forEach((e) => io.observe(e.thumb));
}

window.addEventListener('motionchange', () => {
    if (window.__motionStill) entries.forEach((e) => { const w = e.want; deactivate(e); e.want = w; });
    else entries.forEach((e) => { if (e.want) activate(e); });
});

// Handy for testing from the console: __quirks.play('wyzer')
window.__quirks = {
    play: (n) => { const e = entries.find((x) => x.name === n); if (e) activate(e); },
    stop: (n) => { const e = entries.find((x) => x.name === n); if (e) deactivate(e); },
    // The card got smashed by the anvil: its characters slip out (src/escapees.js).
    // Resolves to the module's sprite descriptors, or [] if it has none.
    escapees: async (n, rect) => {
        const e = entries.find((x) => x.name === n);
        if (!e) return [];
        await ensure(e);
        if (!e.inst || typeof e.inst.escapees !== 'function') return [];
        return (await e.inst.escapees(rect)) || [];
    },
};
