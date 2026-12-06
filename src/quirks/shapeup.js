// ShapeUp quirk: the mascot (the animated Stick Cat, src/mascot/) gets a
// random haircut on every hover. Scissors snip round its head, a lime scan
// line sweeps down it (ShapeUp scans a selfie to build 3D hair), then a new
// cut pops on: mohawk, afro, spikes, pompadour, bowl cut, man bun, mullet,
// buzz, flat top. It checks the look left and right, grins, and goes again
// with a different cut. Rendered at low resolution so it reads as pixel art.
import * as THREE from '../../assets/vendor/three/three.module.min.js';
import { StickCat, loadAnalysis, DIM } from '../mascot/rig.js';
import { Animator } from '../mascot/anims.js';
import { cvs as sprCvs } from './sprites.js';

const BG = 0x120d24;
const DOWNSCALE = 2.6;
const COLORS = [0xc6ff33, 0xff4fa3, 0x33d6ff, 0xffe14d, 0xa37bff, 0xff9a3c, 0x3a2414, 0x15121c];
const CUT = 3.9;            // seconds per haircut
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const ease = (t) => t * t * (3 - 2 * t);
const back = (t) => { const c = 2.2; t -= 1; return 1 + (c + 1) * t * t * t + c * t * t; };
const rand = (a, b) => a + Math.random() * (b - a);

const { hc: HC, rx: RX, ry: RY, rd: RD } = DIM;
const hairMat = (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75, flatShading: true, side: THREE.DoubleSide });
const outward = (phi, theta) => new THREE.Vector3(Math.sin(theta) * Math.sin(phi), Math.cos(phi), Math.cos(theta) * Math.sin(phi));
const onHead = (dir, lift = 0) => new THREE.Vector3(HC.x + dir.x * (RX + lift), HC.y + dir.y * (RY + lift), HC.z + dir.z * (RD + lift));

// a scalp cap: the top of the head ellipsoid, a little bigger
function cap(theta, s, m, tilt = 0.25) {
    const g = new THREE.SphereGeometry(1, 28, 14, 0, Math.PI * 2, 0, theta);
    const o = new THREE.Mesh(g, m);
    o.scale.set(RX * s, RY * s, RD * s);
    o.position.copy(HC);
    o.rotation.x = -tilt;               // tip it back so the face stays clear
    return o;
}
function spike(dir, len, r, m, flat = 1) {
    const g = new THREE.ConeGeometry(r, len, 6);
    g.translate(0, len / 2, 0);
    const o = new THREE.Mesh(g, m);
    o.position.copy(onHead(dir, -0.04));
    o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    o.scale.x = flat;
    return o;
}
function lumpy(radius, detail, amp) {
    const g = new THREE.IcosahedronGeometry(radius, detail);
    const p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const k = 1 + amp * Math.sin(v.x * 17) * Math.sin(v.y * 13 + 1) * Math.sin(v.z * 19 + 2);
        p.setXYZ(i, v.x * k, v.y * k, v.z * k);
    }
    g.computeVertexNormals();
    return g;
}

// every style: (material) → THREE.Group in skull space
const STYLES = {
    'MOHAWK': (m) => {
        const g = new THREE.Group();
        for (let i = 0; i < 7; i++) {
            const phi = -0.35 + i * 0.27;
            g.add(spike(new THREE.Vector3(0, Math.cos(phi), Math.sin(-phi) * 0.9 + 0.05), 0.42 - Math.abs(i - 2) * 0.03, 0.11, m, 0.4));
        }
        return g;
    },
    'AFRO': (m) => {
        const g = new THREE.Group();
        const o = new THREE.Mesh(lumpy(1, 3, 0.07), m);
        o.scale.set(0.9, 0.62, 0.64); o.position.set(0, HC.y + 0.5, -0.33);
        g.add(o);
        return g;
    },
    'SPIKES': (m) => {
        const g = new THREE.Group();
        const dirs = [[0, 0], [0.55, 0.4], [0.55, 1.7], [0.55, 2.9], [0.55, -1.7], [0.55, -2.9], [0.55, -0.4], [1.0, 1.1], [1.0, -1.1], [1.0, 2.6], [1.0, -2.6], [1.05, 3.14]];
        for (const [phi, th] of dirs) g.add(spike(outward(phi, th), rand(0.28, 0.4), 0.1, m));
        return g;
    },
    'POMPADOUR': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.05, 1.03, m, 0.45));
        const q = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.5, 6, 12), m);
        q.rotation.z = Math.PI / 2; q.rotation.y = 0;
        q.scale.set(1, 1, 1.25);
        q.position.set(0, HC.y + RY + 0.02, 0.08);
        q.rotation.x = 0.5;
        g.add(q);
        return g;
    },
    'BOWL CUT': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.2, 1.07, m, 0.12));
        return g;
    },
    'MAN BUN': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.0, 1.03, m, 0.35));
        const bun = new THREE.Mesh(lumpy(0.2, 2, 0.08), m);
        bun.position.set(0, HC.y + RY + 0.1, -RD * 0.3); g.add(bun);
        const band = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.025, 6, 12), hairMat(0xff4fa3));
        band.position.set(0, HC.y + RY - 0.06, -RD * 0.28); band.rotation.x = Math.PI / 2 - 0.3; g.add(band);
        return g;
    },
    'MULLET': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.05, 1.04, m, 0.3));
        const back = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.42, 6, 10), m);
        back.scale.set(1.55, 1, 0.6); back.position.set(0, HC.y - 0.05, -RD * 1.0);
        g.add(back);
        return g;
    },
    'BUZZ CUT': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.02, 1.02, m, 0.02));
        return g;
    },
    'FLAT TOP': (m) => {
        const g = new THREE.Group();
        g.add(cap(1.0, 1.025, m, 0.3));
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.34, 0.62), m);
        box.position.set(0, HC.y + RY * 0.92, -0.08); g.add(box);
        return g;
    },
};
const NAMES = Object.keys(STYLES);

function scissors() {
    const g = new THREE.Group();
    const steel = new THREE.MeshStandardMaterial({ color: 0xf4f4ff, metalness: 0.2, roughness: 0.35, flatShading: true, emissive: 0x333344 });
    const grip = new THREE.MeshStandardMaterial({ color: 0xff4fa3, roughness: 0.5 });
    const blades = [];
    for (const s of [-1, 1]) {
        const b = new THREE.Group();
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.014, 0.3), steel);
        blade.position.z = 0.15; b.add(blade);
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.016, 6, 12), grip);
        ring.position.set(s * 0.04, 0, -0.08); ring.rotation.x = Math.PI / 2; b.add(ring);
        g.add(b); blades.push([b, s]);
    }
    g.userData.blades = blades;
    g.scale.setScalar(1.9);
    return g;
}

export default function create(root, opts = {}) {
    const canvas = document.createElement('canvas');
    root.appendChild(canvas);
    const label = document.createElement('div');
    Object.assign(label.style, {
        position: 'absolute', left: '10px', bottom: '10px', zIndex: 1,
        font: '9px "Press Start 2P", monospace', color: '#120d24', background: '#c6ff33',
        padding: '6px 8px', border: '2px solid #000', boxShadow: '3px 3px 0 #000',
        opacity: '0', transition: 'opacity .2s',
    });
    root.appendChild(label);

    let renderer = null, scene, camera, cat = null, anim = null, ro = null;
    let hair = null, nextHair = null, scan, scis;
    let raf = 0, last = 0, t = 0, lastName = '', ready = null, cycle = null, want = false;

    function init() {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, powerPreference: 'low-power' });
        renderer.setPixelRatio(1);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        scene = new THREE.Scene();
        scene.background = new THREE.Color(BG);
        camera = new THREE.PerspectiveCamera(32, 16 / 10, 0.1, 30);
        camera.position.set(0.75, 2.4, 4.15);
        camera.lookAt(0, 2.08, 0);
        scene.add(new THREE.HemisphereLight(0xfff1e6, 0x2a2150, 1.3));
        const key = new THREE.DirectionalLight(0xffffff, 2.3); key.position.set(2, 4, 3); scene.add(key);
        const rim = new THREE.DirectionalLight(0x33d6ff, 1.2); rim.position.set(-3, 2, -3); scene.add(rim);
        // a soft spotlight disc behind the head, like a salon mirror light
        const c = document.createElement('canvas'); c.width = c.height = 64;
        const g = c.getContext('2d'), grd = g.createRadialGradient(32, 32, 4, 32, 32, 32);
        grd.addColorStop(0, 'rgba(163,123,255,0.55)'); grd.addColorStop(1, 'rgba(163,123,255,0)');
        g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 3.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
        glow.position.set(-0.2, 2.05, -1.2); scene.add(glow);

        scan = new THREE.Group();
        const disc = new THREE.Mesh(new THREE.CircleGeometry(0.78, 32), new THREE.MeshBasicMaterial({ color: 0xc6ff33, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false }));
        disc.rotation.x = -Math.PI / 2; scan.add(disc);
        const edge = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.012, 4, 40), new THREE.MeshBasicMaterial({ color: 0xc6ff33 }));
        edge.rotation.x = Math.PI / 2; scan.add(edge);
        scis = scissors();
        resize();
        if ('ResizeObserver' in window) { ro = new ResizeObserver(resize); ro.observe(root); }
        ready = loadAnalysis().then((A) => {
            cat = new StickCat(A, 'smooth');
            cat.root.rotation.y = 0.22;
            scene.add(cat.root);
            anim = new Animator(cat);
            cat.b.skull.add(scan); cat.b.skull.add(scis);
            scan.visible = false; scis.visible = false;
        });
    }

    function resize() {
        if (!renderer) return;
        const w = Math.max(1, root.clientWidth), h = Math.max(1, root.clientHeight);
        renderer.setSize(Math.max(1, Math.round(w / DOWNSCALE)), Math.max(1, Math.round(h / DOWNSCALE)), false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
    }

    let forced = null;
    function newCut() {
        let name;
        do { name = forced || NAMES[Math.floor(Math.random() * NAMES.length)]; } while (!forced && name === lastName);
        lastName = name;
        const g = STYLES[name](hairMat(COLORS[Math.floor(Math.random() * COLORS.length)]));
        const pivot = new THREE.Group(); pivot.position.set(0, HC.y + RY * 0.8, 0);
        g.position.sub(pivot.position); pivot.add(g);
        pivot.scale.setScalar(0.001);
        pivot.userData.name = name;
        return pivot;
    }

    // one haircut cycle, CUT seconds long
    function update(dt) {
        t += dt;
        const k = t % CUT, c = Math.floor(t / CUT);
        if (c !== cycle) {                                   // a new haircut
            cycle = c;
            if (nextHair) { if (hair) cat.b.skull.remove(hair); hair = nextHair; }
            nextHair = newCut();
            cat.b.skull.add(nextHair);
            label.style.opacity = '0';
        }
        // old cut shrinks away while the scissors work
        if (hair && hair !== nextHair) {
            const s = 1 - ease(seg(k, 0, 0.35));
            hair.scale.setScalar(Math.max(0.001, s));
            if (s <= 0.001) { cat.b.skull.remove(hair); hair = null; }
        }
        // scissors circle the head, snipping
        scis.visible = k < 1.0;
        if (scis.visible) {
            const a = k * 7.5;
            scis.position.set(Math.cos(a) * 0.82, HC.y + 0.42 + 0.1 * Math.sin(a * 3), Math.sin(a) * 0.55 + 0.3);
            scis.lookAt(scis.parent.localToWorld(new THREE.Vector3(0, HC.y + 0.3, 0)));
            const open = 0.35 * Math.abs(Math.sin(k * 26));
            for (const [b, s] of scis.userData.blades) b.rotation.y = s * open;
        }
        // the scan line sweeps down
        scan.visible = k > 0.95 && k < 1.55;
        if (scan.visible) {
            scan.position.set(0, HC.y + RY + 0.35 - ease(seg(k, 0.95, 1.55)) * (RY * 2 + 0.3), 0);
        }
        // the new cut pops on
        const grow = seg(k, 1.45, 1.85);
        nextHair.scale.setScalar(Math.max(0.001, back(grow)));
        if (grow > 0) { label.textContent = '✂ ' + nextHair.userData.name; label.style.opacity = '1'; }

        // the cat: idle, eyes shut for the cut, then it admires the new look
        anim.update(dt);
        const admire = seg(k, 1.75, 2.1) * (1 - seg(k, CUT - 0.4, CUT));
        const head = cat.b.head;
        const turn = Math.sin((k - 1.75) * 2.6) * 0.5 * admire;
        head.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.08 * admire, turn, 0.12 * Math.sin((k - 1.75) * 5.2) * admire)));
        cat.b.jaw.rotation.x = 0.22 * admire;
        cat.setEyes(k < 1.55 ? 1 : 0.35 * admire);
    }

    function frame(now) {
        const dt = Math.max(0, Math.min(0.05, (now - last) / 1000 || 0));
        last = now;
        update(dt);
        renderer.render(scene, camera);
        raf = requestAnimationFrame(frame);
    }

    return {
        start() {
            if (!renderer) init();
            cancelAnimationFrame(raf);
            want = true;
            ready.then(() => {
                if (!want) return;
                t = 0; cycle = null;
                if (opts.reduceMotion) { update(0.016); t = 2.6; update(0.016); renderer.render(scene, camera); return; }
                last = performance.now();
                raf = requestAnimationFrame(frame);
            });
        },
        // tests: _force('MOHAWK') makes every following cut that style
        _force(name) { forced = name; },
        styles: NAMES,
        stop() {
            want = false;
            cancelAnimationFrame(raf);
            raf = 0;
            label.style.opacity = '0';
        },
        // The card got smashed: the cat walks out, haircut and all. A few walk
        // frames are rendered through a small transparent renderer, then
        // everything is put back the way it was.
        async escapees(rect) {
            if (!renderer) init();
            await ready;
            let cut = nextHair || hair;
            if (!cut) { cut = newCut(); cat.b.skull.add(cut); nextHair = cut; }
            const keepScale = cut.scale.x, keepRot = cat.root.rotation.y, keepBg = scene.background;
            const hidden = [];
            for (const o of scene.children) if (o !== cat.root && !o.isLight && o.visible) { o.visible = false; hidden.push(o); }
            const keepScan = scan.visible, keepScis = scis.visible;
            scan.visible = scis.visible = false;
            // the hair-thin whiskers would break into stray dark pixels at sprite size
            const thin = [];
            cat.root.traverse((o) => { if (o.isMesh && o.visible && o.geometry && o.geometry.type === 'TubeGeometry' && o.geometry.parameters.radius < 0.012) { o.visible = false; thin.push(o); } });
            cut.scale.setScalar(1);
            scene.background = null;
            const SW = 72, SH = 104;
            const snapR = new THREE.WebGLRenderer({ alpha: true, antialias: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
            snapR.setPixelRatio(1); snapR.setSize(SW, SH, false); snapR.setClearColor(0x000000, 0);
            snapR.outputColorSpace = THREE.SRGBColorSpace;
            const cam = new THREE.PerspectiveCamera(30, SW / SH, 0.1, 30);
            cam.position.set(0.4, 1.7, 6.6); cam.lookAt(0, 1.5, 0);
            cat.root.rotation.y = 0.95;                   // three-quarter, walking right
            cat.setEyes(0);
            const frames = [];
            try {
                anim.play('walk', { restart: true, fade: 0.0001 });
                anim.update(0.0002);
                const dur = (anim.cur && anim.cur.clip.dur) || 0.9;
                for (let i = 0; i < 6; i++) {
                    anim.update(dur / 6);
                    snapR.render(scene, cam);
                    const c = sprCvs(SW, SH);
                    c.getContext('2d').drawImage(snapR.domElement, 0, 0);
                    frames.push(c);
                }
            } finally {
                anim.play('idle', { restart: true, fade: 0.0001 });
                anim.update(0.0002);
                cat.root.rotation.y = keepRot;
                cut.scale.setScalar(keepScale);
                scene.background = keepBg;
                hidden.forEach((o) => { o.visible = true; });
                scan.visible = keepScan; scis.visible = keepScis;
                thin.forEach((o) => { o.visible = true; });
                snapR.dispose(); snapR.forceContextLoss();
            }
            const w = Math.max(40, Math.min(84, rect.width * 0.15));
            return [{ frames, fps: 9, w, h: w * SH / SW, x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.85, kind: 'walker', facing: 1, friendly: true }];
        },
    };
}
