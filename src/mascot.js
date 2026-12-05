// Mascot lab (mascot.html): six live three.js viewers, one per GLB built by
// tools/mascot/build.py. Each card has its own renderer (6 WebGL contexts is
// fine), renders only while on screen, and can be enlarged with a click.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const VARIANTS = [
    { id: 'v1', c: 'c-pink', name: 'Stick Fox', desc: 'The drawing, stroke for stroke, as red tubes. Fox legs and a bushy tail, since it howls AWOO.' },
    { id: 'v2', c: 'c-lime', name: 'Stick Cat', desc: 'The same strokes with straight legs, a curly cat tail and whiskers, since it also says MEOW. Torso, arms and legs now meet in one continuous stick body.' },
    // crisp: already made of pixels, so it always renders at full resolution
    // (downsampling voxels again turns their terraces into speckle)
    { id: 'v3', c: 'c-cyan', crisp: true, name: 'Pixel Stick Cat', desc: 'The Stick Cat rebuilt in voxels: the same body, curly tail and claws, with a pixel face drawn on a flat face plate. Every block is attached, no stray pixels.' },
    { id: 'v4', c: 'c-orange', name: 'Plush', desc: 'A chunky stuffed-toy version: soft red fabric, blush, mitten paws, stubby legs.' },
    { id: 'v5', c: 'c-purple', name: 'Howl', desc: 'Head thrown back at the black moon from the drawing, arms up, the drawn AWOO floating out.' },
    { id: 'v6', c: 'c-yellow', name: 'Ink in the Air', desc: 'Every stroke of the drawing, words and moon included, floating in layers of depth.' },
];

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const state = { pixel: true, spin: !reduceMotion };
const PIXEL_SCALE = 0.42;
const grid = document.getElementById('grid');
const loader = new GLTFLoader();
const viewers = [];

function makeViewer(v, i) {
    const card = document.createElement('article');
    card.className = `card ${v.c}`;
    card.innerHTML = `
        <div class="view"><span class="num">${String(i + 1).padStart(2, '0')}</span><span class="loading">LOADING…</span><canvas aria-label="3D model: ${v.name}"></canvas></div>
        <div class="body">
            <h2>${v.name}</h2>
            <p>${v.desc}</p>
            <div class="row">
                <a class="btn btn-primary btn-sm" href="assets/mascot/${v.id}.glb" download="mascot-${v.id}-${v.name.toLowerCase().replace(/\s+/g, '-')}.glb">Download .glb</a>
            </div>
        </div>`;
    grid.appendChild(card);
    const canvas = card.querySelector('canvas');
    const view = card.querySelector('.view');

    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 100);
    scene.add(new THREE.HemisphereLight(0xfff4e8, 0x2a2150, 1.4));
    const key = new THREE.DirectionalLight(0xffffff, 2.4); key.position.set(2.5, 4, 3); scene.add(key);
    const rim = new THREE.DirectionalLight(0xa37bff, 1.6); rim.position.set(-3, 2, -3); scene.add(rim);
    // soft contact shadow under the feet
    const sh = document.createElement('canvas'); sh.width = sh.height = 64;
    const g = sh.getContext('2d'); const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)'); grd.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sh), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; scene.add(shadow);

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.autoRotate = state.spin;
    controls.autoRotateSpeed = 1.6;
    controls.enablePan = false;
    const vw = { card, view, canvas, renderer, scene, camera, controls, visible: false, ready: false, crisp: !!v.crisp };

    loader.load(`assets/mascot/${v.id}.glb`, (gltf) => {
        const model = gltf.scene;
        scene.add(model);
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        shadow.position.set(center.x, box.min.y + 0.002, center.z);
        shadow.scale.setScalar(Math.max(size.x, size.z) * 0.9);
        const r = Math.max(size.x, size.y, size.z) * 0.5;
        const d = r / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.12;
        controls.target.copy(center);
        camera.position.copy(center).add(new THREE.Vector3(0.45, 0.18, 1).normalize().multiplyScalar(d));
        controls.minDistance = d * 0.35; controls.maxDistance = d * 2.5;
        controls.update();
        view.querySelector('.loading').remove();
        vw.ready = true;
        vw.dirty = true;
    }, undefined, (err) => {
        view.querySelector('.loading').textContent = 'COULD NOT LOAD';
        console.error('[mascot]', v.id, err);
    });

    card.addEventListener('click', (e) => {
        if (e.target.closest('a, button') || e.target === canvas) return;
        const big = !card.classList.contains('big');
        viewers.forEach((o) => o.card.classList.remove('big'));
        card.classList.toggle('big', big);
        viewers.forEach(resize);
        if (big) card.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
    // a click (not a drag) on the canvas also toggles size
    let down = null;
    canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    canvas.addEventListener('pointerup', (e) => {
        if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 4) card.dispatchEvent(new MouseEvent('click', { bubbles: false }));
        down = null;
    });
    return vw;
}

function resize(vw) {
    const w = vw.view.clientWidth, h = vw.view.clientHeight;
    if (!w || !h) return;
    const scale = state.pixel && !vw.crisp ? PIXEL_SCALE : Math.min(window.devicePixelRatio || 1, 2);
    vw.renderer.setPixelRatio(scale);
    vw.renderer.setSize(w, h, false);
    vw.camera.aspect = w / h;
    vw.camera.updateProjectionMatrix();
    vw.dirty = true;
}

VARIANTS.forEach((v, i) => viewers.push(makeViewer(v, i)));
document.body.classList.toggle('pixel', state.pixel);
viewers.forEach(resize);
window.addEventListener('resize', () => viewers.forEach(resize));

const io = new IntersectionObserver((list) => {
    list.forEach((en) => { const vw = viewers.find((o) => o.view === en.target); if (vw) vw.visible = en.isIntersecting; });
});
viewers.forEach((vw) => io.observe(vw.view));

(function loop() {
    for (const vw of viewers) {
        if (!vw.visible || !vw.ready) continue;
        const moved = vw.controls.update();
        if (moved || vw.dirty || vw.controls.autoRotate) { vw.renderer.render(vw.scene, vw.camera); vw.dirty = false; }
    }
    requestAnimationFrame(loop);
})();

const pixelBtn = document.getElementById('pixel-toggle');
pixelBtn.addEventListener('click', () => {
    state.pixel = !state.pixel;
    pixelBtn.classList.toggle('on', state.pixel);
    pixelBtn.setAttribute('aria-pressed', String(state.pixel));
    document.body.classList.toggle('pixel', state.pixel);
    viewers.forEach(resize);
});
const spinBtn = document.getElementById('spin-toggle');
spinBtn.classList.toggle('on', state.spin);
spinBtn.setAttribute('aria-pressed', String(state.spin));
spinBtn.addEventListener('click', () => {
    state.spin = !state.spin;
    spinBtn.classList.toggle('on', state.spin);
    spinBtn.setAttribute('aria-pressed', String(state.spin));
    viewers.forEach((vw) => { vw.controls.autoRotate = state.spin; vw.dirty = true; });
});
document.getElementById('show-trace').addEventListener('click', () => {
    const t = document.getElementById('trace');
    t.classList.toggle('on');
    if (t.classList.contains('on')) t.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
});

window.__mascot = { viewers };
