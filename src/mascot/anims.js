// Procedural animation for the Stick Cat rig (rig.js).
//
// A pose is plain data:
//   r:   bone → [x, y, z] Euler (XYZ) rotations
//   hp:  hip position in root space
//   ik:  limb → { t: target (root space), w: weight, pole: bend direction, ws }
//        ws: the target is fixed in the world where the clip started, so it
//        stays planted while the clip's root motion carries the body
//   jaw, eyes (0 open → 1 shut), earBack, tailLift, tailWag
//   handRot / footRot: L/R orientation of hands / feet in root space
// A clip turns time into a pose (keyframes with easing and/or math), and
// moves the root: loops with a velocity, one-shots with a root(t) path.
// The Animator crossfades clips, solves IK, then layers on secondary motion:
// blinks, ears that lag and flop, a tail that swings with the body.
import * as THREE from '../../assets/vendor/three/three.module.min.js';
import { DIM, solveTwoBone } from './rig.js';

const PI = Math.PI, TAU = Math.PI * 2;
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, a, b) => clamp01((t - a) / (b - a));
const E = {
    lin: (t) => t,
    io: (t) => t * t * (3 - 2 * t),
    in: (t) => t * t,
    in3: (t) => t * t * t,
    out: (t) => 1 - (1 - t) * (1 - t),
    out3: (t) => 1 - Math.pow(1 - t, 3),
    back: (t) => { const c = 1.9; t -= 1; return 1 + (c + 1) * t * t * t + c * t * t; },
    snap: (t) => 1 - Math.pow(1 - t, 5),
};
const ss = E.io;
const sin = Math.sin, cos = Math.cos;

// ------------------------------------------------------------- base pose ---
const TAIL_REST = [[-1.75, 0, 0], [0.30, 0, 0.07], [0.30, 0, 0.07], [0.28, 0, 0.05], [0.25, 0, 0.04],
    [0.20, 0, 0.02], [0.24, 0, -0.02], [0.36, 0, -0.05], [0.46, 0, -0.07]];
const FOOT = (s, x = 0.10, z = 0.02) => ({ t: [s * x, DIM.foot, z], w: 1, pole: [s * 0.18, 0, 1] });

export function basePose() {
    const r = {
        uArmL: [0, 0, 0.92], fArmL: [-0.15, 0, 0.32],
        uArmR: [0, 0, -0.92], fArmR: [-0.15, 0, -0.32],
    };
    TAIL_REST.forEach((v, i) => { r['tail' + i] = v.slice(); });
    return {
        r, hp: [0, 0.755, 0], jaw: 0, eyes: 0, earBack: 0, tailLift: 0, tailWag: 1,
        ik: { footL: FOOT(1), footR: FOOT(-1) }, handRot: {}, footRot: {},
    };
}

// mirror an L-side value onto the R side
const mir = (v) => [v[0], -v[1], -v[2]];
const sym = (base, v) => ({ [base + 'L']: v, [base + 'R']: mir(v) });
const symIK = (base, t, w = 1, pole = [0.5, 0, -1], ws = false) => ({
    [base + 'L']: { t, w, pole, ws },
    [base + 'R']: { t: [-t[0], t[1], t[2]], w, pole: [-pole[0], pole[1], pole[2]], ws },
});

// ------------------------------------------------------------ keyframes ----
// frames: [[time, ease, spec], ...]. A channel holds its last value until it
// is keyed again; before its first key it eases from the base pose.
function keyed(frames) {
    const ch = new Map();
    const push = (k, t, e, v) => { if (!ch.has(k)) ch.set(k, []); ch.get(k).push([t, E[e] || E.io, v]); };
    for (const [t, e, spec] of frames) {
        for (const [k, v] of Object.entries(spec)) {
            if (k === 'r' || k === 'ik' || k === 'handRot' || k === 'footRot') {
                for (const [n, val] of Object.entries(v)) push(k + '.' + n, t, e, val);
            } else push(k, t, e, v);
        }
    }
    for (const list of ch.values()) list.sort((a, b) => a[0] - b[0]);
    return (p, t) => {
        for (const [k, list] of ch) {
            const base = readCh(p, k, list[0][2]);
            let i = -1;
            while (i + 1 < list.length && list[i + 1][0] <= t) i++;
            let v;
            if (i === list.length - 1) v = list[i][2];
            else {
                const [t0, , v0] = i < 0 ? [0, null, base] : list[i];
                const [t1, ease, v1] = list[i + 1];
                v = mix(v0, v1, ease(seg(t, t0, t1)));
            }
            writeCh(p, k, v);
        }
    };
}
function readCh(p, k, like) {
    const [a, b] = k.split('.');
    if (b === undefined) return p[a];
    const v = p[a][b];
    if (a === 'ik') return v || { t: like.t, w: 0, pole: like.pole, ws: like.ws };
    return v || [0, 0, 0];
}
function writeCh(p, k, v) {
    const [a, b] = k.split('.');
    if (b === undefined) p[a] = v; else p[a][b] = v;
}
function mix(a, b, t) {
    if (typeof a === 'number') return lerp(a, b, t);
    if (Array.isArray(a)) return a.map((x, i) => lerp(x, b[i], t));
    if (a && b && a.t) {
        return {
            t: mix(a.t, b.t, t), w: lerp(a.w ?? 1, b.w ?? 1, t),
            pole: mix(a.pole || b.pole, b.pole || a.pole, t), ws: b.ws ?? a.ws,
        };
    }
    return t < 0.5 ? a : b;
}

// a step cycle: stance (foot planted, sliding back under the body), then
// swing (lifted and carried forward). Returns [forward offset, lift, inStance]
function step(ph, duty, stride, lift) {
    ph = ((ph % 1) + 1) % 1;
    if (ph < duty) return [stride * (0.5 - ph / duty), 0, true];
    const k = (ph - duty) / (1 - duty);
    return [stride * (-0.5 + ss(k)), lift * sin(PI * k), false];
}

// ================================================================ clips ====
export const CLIPS = {};
const clip = (name, def) => { CLIPS[name] = { name, ...def }; };

clip('idle', {
    loop: true, dur: 4,
    pose(p, t) {
        const a = (t / 4) * TAU;
        p.hp = [0.012 * sin(a), 0.752 + 0.008 * sin(2 * a), 0];
        p.r.spine = [0.025 + 0.015 * sin(2 * a), 0, 0.01 * sin(a)];
        p.r.chest = [0.02 * sin(2 * a + 0.7), 0, 0];
        Object.assign(p.r, sym('uArm', [0.05 * sin(2 * a), 0, 0.92 + 0.05 * sin(2 * a + 1)]));
        Object.assign(p.r, sym('fArm', [-0.15, 0, 0.32 + 0.04 * sin(2 * a + 2)]));
        p.r.neck = [0, 0.08 * sin(a), 0];
        p.r.head = [-0.03 + 0.03 * sin(2 * a), 0.2 * sin(a), 0.06 * sin(a * 0.5)];
    },
});

clip('walk', {
    loop: true, dur: 0.8, vel: [0, 0, 0.8],
    pose(p, t) {
        const ph = t / 0.8, a = ph * TAU, duty = 0.62, stride = 0.8 * 0.8 * duty;
        for (const [s, sg, off] of [['L', 1, 0], ['R', -1, 0.5]]) {
            const [z, y, st] = step(ph + off, duty, stride, 0.12);
            p.ik['foot' + s] = { t: [sg * 0.09, DIM.foot + y, 0.05 + z], w: 1, pole: [sg * 0.15, 0, 1] };
            p.footRot[s] = [st ? 0 : -0.35 * sin(PI * ((((ph + off) % 1) - duty) / (1 - duty))), 0, 0];
        }
        p.hp = [0.02 * sin(a), 0.70 - 0.022 * cos(2 * a), 0];
        p.r.hips = [0, 0.12 * cos(a), 0.03 * sin(a)];
        p.r.spine = [0.07, -0.08 * cos(a), 0];
        p.r.chest = [0.02, -0.14 * cos(a), 0];
        p.r.neck = [0, 0.05 * cos(a), 0];
        p.r.head = [-0.06 + 0.03 * cos(2 * a), 0.05 * cos(a), 0];
        const swing = cos(a);
        p.r.uArmL = [0.6 * swing, 0, 0.28];
        p.r.uArmR = [-0.6 * swing, 0, -0.28];
        p.r.fArmL = [-0.35 - 0.35 * Math.max(0, -swing), 0, 0.12];
        p.r.fArmR = [-0.35 - 0.35 * Math.max(0, swing), 0, -0.12];
        p.tailWag = 0.6;
    },
});

clip('run', {
    loop: true, dur: 0.52, vel: [0, 0, 2.3],
    pose(p, t) {
        const ph = t / 0.52, a = ph * TAU, duty = 0.36, stride = 2.3 * 0.52 * duty;
        for (const [s, sg, off] of [['L', 1, 0], ['R', -1, 0.5]]) {
            const q = (((ph + off) % 1) + 1) % 1;
            let [z, y] = step(q, duty, stride, 0.24);
            if (q >= duty) z -= 0.16 * sin(PI * (q - duty) / (1 - duty)); // heel kick
            p.ik['foot' + s] = { t: [sg * 0.085, DIM.foot + y, 0.06 + z], w: 1, pole: [sg * 0.12, 0, 1] };
            p.footRot[s] = [q >= duty ? -0.5 * sin(PI * (q - duty) / (1 - duty)) : 0, 0, 0];
        }
        p.hp = [0.015 * sin(a), 0.665 - 0.045 * cos(2 * TAU * (ph - 0.18)), 0.03];
        p.r.hips = [0, 0.16 * cos(a), 0];
        p.r.spine = [0.24, -0.12 * cos(a), 0];
        p.r.chest = [0.06, -0.2 * cos(a), 0];
        p.r.neck = [-0.1, 0.08 * cos(a), 0];
        p.r.head = [-0.16, 0.06 * cos(a), 0];
        const swing = cos(a);
        p.r.uArmL = [0.95 * swing, 0, 0.16];
        p.r.uArmR = [-0.95 * swing, 0, -0.16];
        p.r.fArmL = [-1.55, 0, 0.1];
        p.r.fArmR = [-1.55, 0, -0.1];
        p.tailLift = 0.35; p.tailWag = 0.3; p.earBack = 0.5;
    },
});

clip('turn', {
    dur: 0.9,
    root: (t, o) => [0, 0, 0, (o.angle ?? PI) * ss(seg(t, 0.08, 0.82))],
    pose(p, t) {
        const lift = (a, b) => 0.09 * sin(PI * seg(t, a, b));
        p.ik.footL.t = [0.10, DIM.foot + lift(0.08, 0.45), 0.02];
        p.ik.footR.t = [-0.10, DIM.foot + lift(0.45, 0.82), 0.02];
        const k = sin(PI * seg(t, 0, 0.9));
        p.hp = [0, 0.73 - 0.03 * k, 0];
        p.r.chest = [0, 0.25 * k, 0];
        p.r.head = [0, 0.35 * k, 0];
        Object.assign(p.r, sym('uArm', [0, 0, 0.75]));
    },
});

clip('crawl', {
    loop: true, dur: 1.0, vel: [0, 0, 0.45],
    pose(p, t) {
        const ph = t, a = ph * TAU, duty = 0.68, stride = 0.45 * duty;
        const legs = [['L', 1, 0], ['R', -1, 0.5]];
        for (const [s, sg, off] of legs) {
            const [z, y] = step(ph + off, duty, stride, 0.07);
            p.ik['foot' + s] = { t: [sg * 0.13, DIM.foot + y, -0.24 + z], w: 1, pole: [sg * 0.15, -0.35, 1] };
            p.footRot[s] = [0.5, 0, 0];
        }
        for (const [s, sg, off] of [['R', -1, 0], ['L', 1, 0.5]]) {
            const [z, y] = step(ph + off, duty, stride, 0.11);
            p.ik['hand' + s] = { t: [sg * 0.2, 0.035 + y, 0.6 + z], w: 1, pole: [sg * 0.55, 0.1, -1] };
            p.handRot[s] = [-1.25, 0, 0];
        }
        p.hp = [0.015 * sin(a), 0.40 + 0.015 * cos(2 * a), -0.05];
        p.r.hips = [1.2, 0, 0.05 * sin(a)];
        p.r.spine = [0.12, 0, 0];
        p.r.chest = [0.10, 0.06 * sin(a), 0];
        p.r.neck = [-0.5, 0, 0];
        p.r.head = [-0.38, 0.08 * sin(a), 0];
        p.tailWag = 0.8;
        p.earBack = 1;           // ears flat, to fit under things
    },
});

const WALL = 0.6; // climb: the wall face in front of the root
clip('climb', {
    loop: true, dur: 1.2, vel: [0, 0.4 / (1.2 * 0.55), 0],
    pose(p, t, o) {
        const w = o.wall ?? WALL;
        const ph = t / 1.2, a = ph * TAU, duty = 0.55;
        for (const [s, sg, off] of [['L', 1, 0], ['R', -1, 0.5]]) {
            const [y, out] = step(ph + off, duty, 0.40, 0.14);
            p.ik['hand' + s] = { t: [sg * 0.30, 1.35 + y, w - 0.03 - out], w: 1, pole: [sg * 1, -1, -0.3] };
            p.handRot[s] = [-2.5, 0, 0];
        }
        for (const [s, sg, off] of [['R', -1, 0], ['L', 1, 0.5]]) {
            const [y, out] = step(ph + off, duty, 0.40, 0.12);
            p.ik['foot' + s] = { t: [sg * 0.2, 0.30 + y, w - 0.13 - out], w: 1, pole: [sg * 1, -0.2, 0.4] };
            p.footRot[s] = [-0.5, 0, 0];
        }
        p.hp = [0.035 * sin(a), 0.62, 0.02];
        p.r.hips = [0.3, 0, 0.06 * sin(a)];
        p.r.spine = [0.03, 0, -0.04 * sin(a)];
        p.r.chest = [0.04, 0.1 * sin(a), 0];
        p.r.neck = [-0.45, 0, 0];
        p.r.head = [-0.45, -0.08 * sin(a), 0];
        p.tailWag = 0.5; p.tailLift = -0.3;
    },
});

// climb → stand on top. o.up: height of the top surface above the root
clip('mantle', {
    dur: 1.6,
    root: (t, o) => [0, (o.up ?? 1.45) * E.io(seg(t, 0.12, 0.95)), 0.95 * E.io(seg(t, 0.75, 1.45)), 0],
    pose: (() => {
        return (p, t, o) => {
            const up = o.up ?? 1.45, w = o.wall ?? WALL;
            const k = keyed([
                [0, 'lin', {
                    hp: [0, 0.62, 0.02], r: { hips: [0.3, 0, 0], neck: [-0.45, 0, 0], head: [-0.45, 0, 0] },
                    ik: {
                        ...symIK('hand', [0.30, 1.55, w - 0.05], 1, [1, -1, -0.3], true),
                        ...symIK('foot', [0.2, 0.3, w - 0.13], 1, [1, -0.2, 0.4], true),
                    },
                    handRot: { L: [-2.5, 0, 0], R: [-2.5, 0, 0] },
                }],
                // hands onto the top, push
                [0.25, 'io', {
                    ik: symIK('hand', [0.32, up + 0.03, w + 0.22], 1, [1, 0.5, -1], true),
                    handRot: { L: [-1.3, 0, 0], R: [-1.3, 0, 0] },
                    r: { hips: [0.6, 0, 0], neck: [-0.2, 0, 0], head: [-0.15, 0, 0] },
                }],
                [0.6, 'io', { hp: [0, 0.48, 0.05], r: { hips: [0.95, 0, 0], spine: [0.2, 0, 0] } }],
                // right knee up onto the ledge, then the left foot
                [0.85, 'out', { ik: { footR: { t: [-0.1, up + DIM.foot, w + 0.22], w: 1, pole: [-0.2, 0.3, 1], ws: true } } }],
                [1.05, 'io', { ik: { footL: { t: [0.1, up + DIM.foot, 0.97], w: 1, pole: [0.2, 0, 1], ws: true } } }],
                [1.15, 'io', { ik: symIK('hand', [0.32, up + 0.03, w + 0.22], 0, [1, 0.5, -1], true) }],
                [1.3, 'io', { ik: { footR: { t: [-0.1, up + DIM.foot, 0.97], w: 1, pole: [-0.2, 0, 1], ws: true } } }],
                [1.6, 'io', { hp: [0, 0.755, 0], r: { hips: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0] } }],
            ]);
            k(p, t);
            p.tailLift = -0.2;
        };
    })(),
});

// stand at a ledge edge with your back to the drop → slide off, hang by the
// hands, let go, land. o.h: the drop height
const HANG_Y = -1.52, HANG_Z = -0.74;
clip('hangdrop', {
    dur: 3.0,
    ownsY: true,
    root: (t, o) => {
        const h = o.h ?? 3.0;
        let y = HANG_Y * E.io(seg(t, 0.55, 1.05));
        if (t > 1.85) { const k = seg(t, 1.85, 2.25); y = lerp(HANG_Y, -h, k * k); }
        const z = -0.15 * E.io(seg(t, 0.05, 0.5)) + (HANG_Z + 0.15) * E.io(seg(t, 0.55, 1.0))
            + 0.04 * sin(TAU * 1.4 * Math.max(0, t - 1.05)) * (t > 1.05 && t < 1.85 ? 1 : 0)
            - 0.24 * E.io(seg(t, 1.85, 2.45));              // push off the wall as it drops
        return [0, y, z, 0];
    },
    events: [[2.25, 'land']],
    pose: (() => {
        const k = keyed([
            [0.45, 'io', {
                hp: [0, 0.48, 0.05], r: { hips: [0.5, 0, 0], spine: [0.3, 0, 0], neck: [-0.2, 0, 0], head: [-0.1, 0, 0] },
                ik: { ...symIK('hand', [0.32, 0.04, 0.12], 1, [1, -1, -0.2], true) }, handRot: { L: [-1.6, 0, 0], R: [-1.6, 0, 0] },
            }],
            [1.05, 'io', {
                hp: [0, 0.76, 0], r: { hips: [-0.12, 0, 0], spine: [0, 0, 0], neck: [-0.4, 0, 0], head: [-0.55, 0, 0] },
                ik: { ...symIK('hand', [0.30, 0.03, -0.11], 1, [1, -0.5, 0.3], true), footL: { t: [0.1, 0.1, 0.05], w: 0, pole: [0.2, 0, 1] }, footR: { t: [-0.1, 0.1, 0.05], w: 0, pole: [-0.2, 0, 1] } },
                handRot: { L: [-2.8, 0, 0], R: [-2.8, 0, 0] },
                r_legs: 0,
            }],
            [1.85, 'lin', { r: { neck: [-0.4, 0, 0], head: [-0.55, 0, 0] } }],
            [1.95, 'out', { ik: symIK('hand', [0.30, 0.03, -0.11], 0, [1, -0.5, 0.3], true), r: { ...sym('uArm', [-0.6, 0, 2.6]), ...sym('fArm', [0, 0, 0.3]) } }],
            [2.2, 'io', { ik: { footL: FOOT(1), footR: FOOT(-1) }, r: { neck: [-0.2, 0, 0], head: [-0.3, 0, 0] } }],
            [2.4, 'out', { hp: [0, 0.48, 0.02], r: { spine: [0.45, 0, 0], head: [0.1, 0, 0], ...sym('uArm', [-0.4, 0, 1.2]), ...sym('fArm', [-0.4, 0, 0.3]) } }],
            [3.0, 'io', { hp: [0, 0.755, 0], r: { spine: [0, 0, 0], head: [0, 0, 0], neck: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) } }],
        ]);
        return (p, t) => {
            k(p, t);
            // dangling legs while hanging
            if (t > 0.9 && t < 2.2) {
                const d = 0.25 * sin(TAU * 1.4 * (t - 0.9));
                p.r.thighL = [d, 0, 0.08]; p.r.thighR = [-d * 0.8, 0, -0.08];
                p.r.shinL = [0.3 + 0.2 * sin(TAU * 1.4 * (t - 1.1)), 0, 0]; p.r.shinR = [0.25, 0, 0];
            }
        };
    })(),
});

clip('jump', {
    dur: 1.5,
    root: (t) => { const k = seg(t, 0.38, 0.98); return [0, 1.0 * 4 * k * (1 - k), 0.25 * k, 0]; },
    events: [[0.38, 'leave'], [0.98, 'land']],
    pose: keyed([
        [0.32, 'io', { hp: [0, 0.52, 0], r: { spine: [0.38, 0, 0], chest: [0.12, 0, 0], head: [-0.25, 0, 0], ...sym('uArm', [0.9, 0, 0.3]), ...sym('fArm', [-0.3, 0, 0]) }, tailLift: -0.3 }],
        [0.42, 'out', { hp: [0, 0.80, 0], r: { spine: [-0.06, 0, 0], chest: [0, 0, 0], head: [-0.15, 0, 0], ...sym('uArm', [-2.6, 0, 0.5]), ...sym('fArm', [-0.15, 0, 0.1]) }, tailLift: 0.4 }],
        [0.65, 'io', { ik: symIK('foot', [0.12, 0.36, 0.14], 1, [0.2, 0, 1]), r: { ...sym('uArm', [-1.0, 0, 1.45]), ...sym('fArm', [-0.3, 0, 0.4]) }, jaw: 0.35 }],
        [0.9, 'io', { ik: symIK('foot', [0.12, DIM.foot, 0.06], 1, [0.2, 0, 1]), r: { ...sym('uArm', [-1.6, 0, 1.0]) }, jaw: 0 }],
        [1.06, 'out', { hp: [0, 0.5, 0], r: { spine: [0.42, 0, 0], head: [0.05, 0, 0], ...sym('uArm', [-0.6, 0, 0.7]), ...sym('fArm', [-0.5, 0, 0.2]) }, ik: symIK('foot', [0.12, DIM.foot, 0.06], 1, [0.2, 0, 1]) }],
        [1.5, 'io', { hp: [0, 0.755, 0], r: { spine: [0, 0, 0], head: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, ik: { footL: FOOT(1), footR: FOOT(-1) }, tailLift: 0 }],
    ]),
});

// GTA-style 1-2: fists up, step in, a wide shoulder-driven right hook with a
// big torso twist and follow-through, back to guard, the left hook, recover.
const GUARD_L = [-0.7, 0, 0.35], GUARD_FL = [-2.2, 0, 0];
const punchRoot = (t) => 0.18 * E.out(seg(t, 0.44, 0.64)) + 0.1 * E.out(seg(t, 0.94, 1.12));
clip('punch', {
    dur: 1.95,
    root: (t) => [0, 0, punchRoot(t), 0],
    events: [[0.6, 'hit', 'R'], [1.08, 'hit', 'L']],
    pose: (() => {
        const k = keyed([
            // square up: stagger the feet, knees bent, fists up
            [0.22, 'io', {
                hp: [0, 0.69, 0], r: { hips: [0, -0.25, 0], spine: [0.12, 0, 0], chest: [0, -0.1, 0], neck: [0, 0.35, 0], head: [0.12, 0, 0], ...sym('uArm', GUARD_L), ...sym('fArm', GUARD_FL) },
                ik: { footL: { t: [0.13, DIM.foot, 0.16], w: 1, pole: [0.2, 0, 1], ws: true }, footR: { t: [-0.13, DIM.foot, -0.14], w: 1, pole: [-0.2, 0, 1], ws: true } },
                eyes: 0.25, earBack: 0.6,
            }],
            // wind up the right: shoulder back, arm cocked out wide
            [0.44, 'io', { r: { hips: [0, -0.35, 0], chest: [0, -0.5, 0], uArmR: [0, -0.5, -1.35], fArmR: [-1.5, 0, 0], neck: [0, 0.7, 0] }, hp: [0, 0.68, -0.04] }],
            [0.5, 'in', { ik: { footL: { t: [0.13, DIM.foot + 0.07, 0.25], w: 1, pole: [0.2, 0, 1], ws: true } } }],
            // the hook: everything rotates through
            [0.62, 'in', { r: { hips: [0, 0.3, 0], chest: [0, 0.75, 0], uArmR: [-0.1, 0.95, -1.42], fArmR: [-1.3, 0, 0], neck: [0, -0.9, 0], spine: [0.2, 0, 0] }, hp: [0, 0.66, 0.06], ik: { footL: { t: [0.13, DIM.foot, 0.34], w: 1, pole: [0.2, 0, 1], ws: true } } }],
            [0.74, 'out', { r: { chest: [0, 0.92, 0], uArmR: [-0.15, 1.25, -1.35], fArmR: [-1.1, 0, 0], neck: [0, -1.05, 0] }, ik: { footR: { t: [-0.13, DIM.foot, 0.05], w: 1, pole: [-0.2, 0, 1], ws: true } } }],
            // back toward guard, loading the left
            [0.94, 'io', { r: { hips: [0, 0.3, 0], chest: [0, 0.45, 0], uArmR: GUARD_L.map((v, i) => (i === 2 ? -v : v)), fArmR: GUARD_FL, uArmL: [0, 0.5, 1.35], fArmL: [-1.5, 0, 0], neck: [0, -0.7, 0] }, hp: [0, 0.68, -0.02] }],
            [1.0, 'in', { ik: { footL: { t: [0.13, DIM.foot + 0.06, 0.4], w: 1, pole: [0.2, 0, 1], ws: true } } }],
            [1.1, 'in', { r: { hips: [0, -0.3, 0], chest: [0, -0.8, 0], uArmL: [-0.1, -0.95, 1.42], fArmL: [-1.3, 0, 0], neck: [0, 0.9, 0] }, hp: [0, 0.66, 0.06], ik: { footL: { t: [0.13, DIM.foot, 0.44], w: 1, pole: [0.2, 0, 1], ws: true } } }],
            [1.22, 'out', { r: { chest: [0, -0.95, 0], uArmL: [-0.15, -1.25, 1.35], fArmL: [-1.1, 0, 0], neck: [0, 1.05, 0] }, ik: { footR: { t: [-0.13, DIM.foot, 0.16], w: 1, pole: [-0.2, 0, 1], ws: true } } }],
            [1.5, 'io', { r: { hips: [0, -0.1, 0], chest: [0, -0.1, 0], ...sym('uArm', GUARD_L), ...sym('fArm', GUARD_FL), neck: [0, 0.2, 0] }, hp: [0, 0.7, 0] }],
            // relax: feet back under the body
            [1.7, 'io', { ik: { footL: { t: [0.10, DIM.foot + 0.05, 0.36], w: 1, pole: [0.2, 0, 1], ws: true } } }],
            [1.8, 'io', { ik: { footL: { t: [0.10, DIM.foot, 0.30], w: 1, pole: [0.2, 0, 1], ws: true }, footR: { t: [-0.10, DIM.foot + 0.05, 0.25], w: 1, pole: [-0.2, 0, 1], ws: true } } }],
            [1.95, 'io', {
                hp: [0, 0.755, 0], r: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) },
                ik: { footR: { t: [-0.10, DIM.foot, 0.30], w: 1, pole: [-0.2, 0, 1], ws: true } }, eyes: 0, earBack: 0,
            }],
        ]);
        return (p, t) => { k(p, t); p.tailWag = 0.4; };
    })(),
});

clip('bite', {
    dur: 1.5,
    root: (t) => [0, 0, 0.3 * E.out(seg(t, 0.38, 0.56)), 0],
    events: [[0.57, 'bite']],
    pose: (() => {
        const k = keyed([
            [0.3, 'out', {
                hp: [0, 0.72, -0.03], r: { spine: [-0.05, 0, 0], chest: [-0.12, 0, 0], neck: [-0.3, 0, 0], head: [-0.45, 0, 0], ...sym('uArm', [-0.5, 0, 1.3]), ...sym('fArm', [-0.6, 0, 0.3]) },
                jaw: 1.15, earBack: 1, eyes: 0.2,
            }],
            [0.4, 'lin', { jaw: 1.22 }],
            [0.53, 'in', { hp: [0, 0.68, 0.06], r: { spine: [0.35, 0, 0], chest: [0.2, 0, 0], neck: [0.35, 0, 0], head: [0.15, 0, 0], ...sym('uArm', [-1.2, 0, 0.7]), ...sym('fArm', [-0.8, 0, 0.2]) }, jaw: 1.15 }],
            [0.58, 'snap', { jaw: -0.02, eyes: 0.55 }],
            [1.02, 'lin', { jaw: -0.02 }],
            [1.12, 'out', { jaw: 0.3, eyes: 0 }],
            [1.5, 'io', { hp: [0, 0.755, 0], r: { spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, jaw: 0, earBack: 0 }],
        ]);
        return (p, t) => {
            k(p, t);
            if (t > 0.58 && t < 1.05) {             // thrash
                const d = 1 - seg(t, 0.58, 1.05);
                p.r.head[1] += 0.38 * sin(30 * (t - 0.58)) * d;
                p.r.neck[1] += 0.15 * sin(30 * (t - 0.58) + 0.6) * d;
                p.r.chest[2] = (p.r.chest[2] || 0) + 0.06 * sin(30 * (t - 0.58)) * d;
            }
            if (t > 0.3 && t < 0.53) p.jaw += 0.03 * sin(60 * t); // quiver at full gape
        };
    })(),
});

// grab the prop off the ground, lift it, pull it apart until it rips, fling
const RIP_POLE = [1, -0.6, -0.4];
clip('rip', {
    dur: 3.2,
    events: [[0.45, 'grab'], [1.78, 'rip']],
    pose: (() => {
        const k = keyed([
            [0.45, 'io', {
                hp: [0, 0.46, -0.06], r: { spine: [0.55, 0, 0], chest: [0.25, 0, 0], neck: [-0.35, 0, 0], head: [-0.25, 0, 0] },
                ik: symIK('hand', [0.33, 0.26, 0.62], 1, RIP_POLE), handRot: { L: [0, 0, -1.57], R: [0, 0, 1.57] },
                ...{ ik: { ...symIK('hand', [0.33, 0.26, 0.62], 1, RIP_POLE), ...symIK('foot', [0.13, DIM.foot, 0.02], 1, [0.3, 0, 1]) } },
            }],
            [0.9, 'io', { hp: [0, 0.74, 0], r: { spine: [0.04, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0.05, 0, 0] }, ik: symIK('hand', [0.32, 1.18, 0.52], 1, RIP_POLE) }],
            [1.76, 'in', { ik: symIK('hand', [0.48, 1.22, 0.48], 1, RIP_POLE), jaw: 0.35, eyes: 0.5, earBack: 0.8, r: { chest: [-0.08, 0, 0], head: [0.15, 0, 0] } }],
            [1.96, 'back', { ik: symIK('hand', [0.82, 1.62, 0.22], 1, [1, -1, -0.6]), jaw: 1.0, eyes: 0, r: { chest: [-0.22, 0, 0], neck: [-0.15, 0, 0], head: [-0.35, 0, 0] }, hp: [0, 0.77, -0.04] }],
            [2.6, 'lin', { jaw: 0.85 }],
            [3.2, 'io', {
                ik: { ...symIK('hand', [0.6, 1.2, 0.2], 0, [1, -1, -0.6]), ...symIK('foot', [0.10, DIM.foot, 0.02], 1, [0.18, 0, 1]) },
                jaw: 0, earBack: 0, hp: [0, 0.755, 0], r: { chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0] },
            }],
        ]);
        return (p, t) => {
            k(p, t);
            if (t > 0.95 && t < 1.78) {               // strain
                const s = seg(t, 0.95, 1.78);
                const j = 0.012 + 0.03 * s;
                p.ik.handL.t = [p.ik.handL.t[0] + j * sin(47 * t), p.ik.handL.t[1] + j * sin(61 * t), p.ik.handL.t[2]];
                p.ik.handR.t = [p.ik.handR.t[0] - j * sin(53 * t), p.ik.handR.t[1] + j * sin(43 * t), p.ik.handR.t[2]];
                p.r.head[1] = (p.r.head[1] || 0) + 0.12 * s * sin(37 * t);
            }
            if (t < 1.78) p.handRot = { L: [0, 0, -1.57], R: [0, 0, 1.57] };
            p.tailLift = t > 1.8 && t < 2.8 ? 0.5 : 0;
        };
    })(),
});

// two claw swipes: arm cocked high out to the side, then a diagonal slash
// down across the front, torso whipping through, a step in each time
const RAISE = [-0.3, 0.35, -1.75], SLASH = [-1.05, 0.75, -0.35], FOLLOW = [-0.75, 1.0, -0.25];
clip('swipe', {
    dur: 1.9,
    root: (t) => [0, 0, 0.12 * E.out(seg(t, 0.3, 0.5)) + 0.1 * E.out(seg(t, 0.85, 1.02)), 0],
    events: [[0.43, 'swipe', 'R'], [0.98, 'swipe', 'L']],
    pose: keyed([
        [0.3, 'io', { hp: [0, 0.72, 0], r: { uArmR: RAISE, fArmR: [-0.15, 0, -0.2], chest: [-0.08, -0.2, 0], neck: [0, 0.2, 0], spine: [0, 0, 0] }, jaw: 0.45, earBack: 1, eyes: 0.3 }],
        [0.46, 'in', { r: { uArmR: SLASH, fArmR: [-0.1, 0, 0], chest: [0.18, 0.45, 0], spine: [0.15, 0, 0], neck: [0, -0.45, 0] }, hp: [0, 0.68, 0.04] }],
        [0.58, 'out', { r: { uArmR: FOLLOW } }],
        [0.85, 'io', { r: { uArmR: [-0.6, 0, -0.9], fArmR: [-0.6, 0, 0], uArmL: mir(RAISE), fArmL: [-0.15, 0, 0.2], chest: [-0.08, 0.2, 0], neck: [0, -0.2, 0] }, hp: [0, 0.72, 0] }],
        [1.01, 'in', { r: { uArmL: mir(SLASH), fArmL: [-0.1, 0, 0], chest: [0.18, -0.45, 0], neck: [0, 0.45, 0] }, hp: [0, 0.68, 0.04] }],
        [1.13, 'out', { r: { uArmL: mir(FOLLOW) } }],
        [1.9, 'io', { hp: [0, 0.755, 0], r: { ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]), chest: [0, 0, 0], spine: [0, 0, 0], neck: [0, 0, 0] }, jaw: 0, earBack: 0, eyes: 0 }],
    ]),
});

clip('wave', {
    dur: 2.6,
    pose: (() => {
        const k = keyed([
            [0.35, 'back', { r: { uArmR: [-0.45, 0, -1.95], fArmR: [0, 0, -0.45], uArmL: [0, 0, 0.55], fArmL: [-1.2, 0, 0.2], head: [0, 0, -0.18] }, jaw: 0.28, eyes: 0.35 }],
            [2.1, 'lin', { jaw: 0.25 }],
            [2.6, 'io', { r: { uArmR: [0, 0, -0.92], fArmR: [-0.15, 0, -0.32], uArmL: [0, 0, 0.92], fArmL: [-0.15, 0, 0.32], head: [0, 0, 0] }, jaw: 0, eyes: 0 }],
        ]);
        return (p, t) => {
            k(p, t);
            const w = seg(t, 0.25, 0.45) * (1 - seg(t, 2.0, 2.3));
            p.r.fArmR[2] += 0.45 * sin(13 * t) * w;
            p.r.uArmR[2] += 0.08 * sin(13 * t - 0.8) * w;
            p.r.chest = [0, 0, 0.05 * sin(13 * t) * w];
            p.tailWag = 1.6;
        };
    })(),
});

clip('sit', {
    dur: 4.6,
    pose: (() => {
        const k = keyed([
            [0.45, 'in', { hp: [0, 0.48, -0.08], r: { spine: [0.3, 0, 0] } }],
            [0.95, 'out', {
                hp: [0, 0.2, -0.18], r: { hips: [-0.35, 0, 0], spine: [0.28, 0, 0], chest: [0.12, 0, 0] },
                ik: { ...symIK('foot', [0.17, DIM.foot, 0.42], 1, [0.3, 1, 0.6]), ...symIK('hand', [0.18, 0.5, 0.3], 1, [1, 0, -0.5]) },
                footRot: { L: [-0.25, 0, 0], R: [-0.25, 0, 0] }, tailLift: -0.5,
            }],
            [3.5, 'lin', { hp: [0, 0.2, -0.18] }],
            [3.95, 'io', { hp: [0, 0.48, -0.06], r: { hips: [0, 0, 0], spine: [0.55, 0, 0], chest: [0.1, 0, 0] }, ik: { ...symIK('foot', [0.11, DIM.foot, 0.05], 1, [0.2, 0, 1]), ...symIK('hand', [0.25, 0.55, 0.35], 0, [1, 0, -0.5]) }, tailLift: 0, footRot: { L: [0, 0, 0], R: [0, 0, 0] } }],
            [4.6, 'io', { hp: [0, 0.755, 0], r: { spine: [0, 0, 0], chest: [0, 0, 0] }, ik: { footL: FOOT(1), footR: FOOT(-1) } }],
        ]);
        return (p, t) => {
            k(p, t);
            const w = seg(t, 1.0, 1.4) * (1 - seg(t, 3.2, 3.5));
            p.r.head = [0.05 * w, 0.45 * sin(1.7 * (t - 1)) * w, 0.12 * sin(0.9 * (t - 1)) * w];
            p.tailWag = 1.3;
        };
    })(),
});

clip('stretch', {
    dur: 3.3,
    pose: (() => {
        const k = keyed([
            [0.9, 'io', { hp: [0, 0.79, 0], r: { ...sym('uArm', [-0.6, 0, 2.15]), ...sym('fArm', [0, 0, 0.3]), spine: [0.02, 0, 0], chest: [-0.04, 0, 0], neck: [-0.1, 0, 0], head: [-0.18, 0, 0] }, jaw: 0.4, eyes: 1, earBack: 0.5, tailLift: 0.5 }],
            [1.7, 'lin', { jaw: 0.5 }],
            [2.2, 'io', { hp: [0, 0.74, 0], r: { ...sym('uArm', [0, 0, 1.4]), ...sym('fArm', [0, 0, 0]), spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0] }, jaw: 0, eyes: 0, earBack: 0, tailLift: 0 }],
            [3.3, 'io', { hp: [0, 0.755, 0], r: { ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) } }],
        ]);
        return (p, t) => {
            k(p, t);
            if (t > 0.9 && t < 1.7) { const s = sin(9 * t) * 0.03; p.r.spine[2] = s; p.r.chest[2] = s; }
            if (t > 2.2 && t < 2.9) {                   // shake it off
                const d = 1 - seg(t, 2.2, 2.9);
                p.r.chest[1] = 0.25 * sin(34 * t) * d;
                p.r.head[1] = -0.3 * sin(34 * t + 0.5) * d;
            }
        };
    })(),
});

clip('yawn', {
    dur: 2.7,
    pose: keyed([
        [0.3, 'io', { r: { head: [-0.08, 0, 0] } }],
        [1.05, 'io', { r: { neck: [-0.2, 0, 0], head: [-0.38, 0, 0.08], ...sym('uArm', [-0.3, 0, 1.25]), ...sym('fArm', [-0.8, 0, 0.3]), chest: [-0.12, 0, 0] }, jaw: 1.12, eyes: 1, earBack: 0.8 }],
        [1.65, 'lin', { jaw: 1.18 }],
        [2.0, 'io', { jaw: 0, eyes: 0.35, r: { head: [0.05, 0, 0], neck: [0, 0, 0] } }],
        [2.7, 'io', { r: { head: [0, 0, 0], chest: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, eyes: 0, earBack: 0 }],
    ]),
});

clip('dance', {
    loop: true, dur: 1.0,
    pose(p, t) {
        const b = t * TAU, beat = 2 * b, sb = sin(b);
        p.hp = [0.07 * sb, 0.69 + 0.035 * cos(beat), 0];
        p.r.hips = [0, 0.18 * sb, -0.1 * sb];
        p.r.spine = [0.05, 0, 0.16 * sb];
        p.r.chest = [0, -0.1 * sb, -0.08 * sb];
        p.r.neck = [0.12 * cos(beat), 0, 0];
        p.r.head = [0, 0.1 * sb, -0.16 * sb];
        p.r.uArmL = [-0.3 * Math.max(0, sb), 0, 1.0 + 1.3 * Math.max(0, sb)];
        p.r.fArmL = [-0.6, 0, 0.5 + 0.7 * Math.max(0, sb)];
        p.r.uArmR = [-0.3 * Math.max(0, -sb), 0, -(1.0 + 1.3 * Math.max(0, -sb))];
        p.r.fArmR = [-0.6, 0, -(0.5 + 0.7 * Math.max(0, -sb))];
        p.ik.footL.t = [0.13, DIM.foot + 0.08 * Math.max(0, -sb), 0.03];
        p.ik.footR.t = [-0.13, DIM.foot + 0.08 * Math.max(0, sb), 0.03];
        p.jaw = 0.2 + 0.15 * Math.max(0, cos(beat));
        p.eyes = 0.3; p.tailWag = 2.4;
    },
});

clip('fall', {
    dur: 3.8,
    events: [[0.66, 'thud']],
    pose: (() => {
        const k = keyed([
            [0.25, 'out', { hp: [0, 0.74, -0.05], r: { chest: [-0.3, 0, 0], head: [-0.2, 0, 0], uArmL: [-1.7, 0, 1.0], uArmR: [-0.3, 0, -1.6] }, jaw: 0.6, earBack: 1 }],
            [0.66, 'in', {
                hp: [0, 0.34, -0.55], r: { hips: [-1.25, 0, 0], chest: [0, 0, 0], neck: [0.25, 0, 0], head: [0.35, 0, 0], ...sym('uArm', [0, 0, 1.45]), ...sym('fArm', [0, 0, 0.2]), ...sym('thigh', [-0.85, 0, 0.12]), ...sym('shin', [0.35, 0, 0]) },
                ik: { ...symIK('foot', [0.1, DIM.foot, 0.02], 0, [0.18, 0, 1]) }, jaw: 0.4, eyes: 1,
            }],
            [1.7, 'lin', { jaw: 0.1 }],
            [2.4, 'io', {
                hp: [0, 0.22, -0.35], r: { hips: [-0.3, 0, 0], spine: [0.35, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], ...sym('uArm', [0.5, 0, 0.5]), ...sym('fArm', [-0.3, 0, 0]), ...sym('thigh', [0, 0, 0]), ...sym('shin', [0, 0, 0]) },
                ik: symIK('foot', [0.17, DIM.foot, 0.25], 1, [0.3, 1, 0.6]), eyes: 0.4, jaw: 0,
            }],
            [3.05, 'io', { hp: [0, 0.48, -0.1], r: { hips: [0.15, 0, 0], spine: [0.45, 0, 0], ...sym('uArm', [-0.3, 0, 0.7]) }, ik: symIK('foot', [0.12, DIM.foot, 0.05], 1, [0.2, 0, 1]), eyes: 0 }],
            [3.8, 'io', { hp: [0, 0.755, 0], r: { hips: [0, 0, 0], spine: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, ik: { footL: FOOT(1), footR: FOOT(-1) }, earBack: 0 }],
        ]);
        return (p, t) => {
            k(p, t);
            if (t < 0.66) { // flail
                const f = 1 - seg(t, 0.3, 0.66);
                p.r.uArmL[0] += 0.9 * sin(24 * t) * f; p.r.uArmR[0] += 0.9 * sin(24 * t + 2) * f;
            }
            if (t > 0.7 && t < 1.8) { // legs twitch, head wobbles
                const d = 1 - seg(t, 0.7, 1.8);
                p.r.thighL[0] += 0.18 * sin(22 * t) * d; p.r.thighR[0] += 0.18 * sin(22 * t + 1.7) * d;
                p.r.head[1] = (p.r.head[1] || 0) + 0.3 * sin(6 * t);
            }
            p.tailWag = 0.3;
        };
    })(),
});

clip('howl', {
    dur: 3.4,
    events: [[0.75, 'say', 'AWOO']],
    pose: (() => {
        const k = keyed([
            [0.7, 'io', { hp: [0, 0.73, -0.02], r: { spine: [-0.1, 0, 0], chest: [-0.25, 0, 0], neck: [-0.5, 0, 0], head: [-0.6, 0, 0], ...sym('uArm', [0.5, 0, 0.38]), ...sym('fArm', [-0.25, 0, 0]) }, jaw: 0.95, earBack: 0.9, eyes: 0.9, tailLift: 0.45 }],
            [2.6, 'lin', { jaw: 0.9 }],
            [3.4, 'io', { hp: [0, 0.755, 0], r: { spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, jaw: 0, earBack: 0, eyes: 0, tailLift: 0 }],
        ]);
        return (p, t) => {
            k(p, t);
            if (t > 0.7 && t < 2.6) {
                p.r.head[1] = (p.r.head[1] || 0) + 0.05 * sin(28 * t);
                p.jaw += 0.08 * sin(9 * t);
            }
        };
    })(),
});

clip('meow', {
    dur: 1.5,
    root: (t) => [0, 0.1 * sin(PI * seg(t, 0.15, 0.45)), 0, 0],
    events: [[0.3, 'say', 'MEOW']],
    pose: keyed([
        [0.25, 'back', { r: { head: [-0.1, 0, 0.3], ...sym('uArm', [-0.9, 0, 0.4]), ...sym('fArm', [-1.9, 0, 0]) }, jaw: 0.65, eyes: 0.6 }],
        [0.6, 'lin', { jaw: 0.58 }],
        [0.85, 'io', { jaw: 0 }],
        [1.5, 'io', { r: { head: [0, 0, 0], ...sym('uArm', [0, 0, 0.92]), ...sym('fArm', [-0.15, 0, 0.32]) }, eyes: 0 }],
    ]),
});

// what the page's buttons call each move
export const MOVES = [
    ['idle', 'Idle'], ['walk', 'Walk'], ['run', 'Run'], ['turn', 'Turn'], ['crawl', 'Crawl'],
    ['climb', 'Climb'], ['hangdrop', 'Hang & drop'], ['jump', 'Jump'],
    ['punch', 'Punch 1-2'], ['bite', 'Bite'], ['rip', 'Rip'], ['swipe', 'Claw swipe'],
    ['wave', 'Wave'], ['sit', 'Sit'], ['stretch', 'Stretch'], ['yawn', 'Yawn'], ['dance', 'Dance'],
    ['fall', 'Fall & get up'], ['howl', 'Howl'], ['meow', 'Meow'],
];

// ============================================================== animator ===
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _eu = new THREE.Euler();
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _w = new THREE.Vector3();
const _qr = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
const ANIM_BONES = ['hips', 'spine', 'chest', 'neck', 'head', 'uArmL', 'fArmL', 'handL', 'uArmR', 'fArmR', 'handR',
    'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR', ...Array.from({ length: DIM.tailN }, (_, i) => 'tail' + i)];
const LIMBS = {
    handL: ['uArmL', 'fArmL', DIM.ua, DIM.fa], handR: ['uArmR', 'fArmR', DIM.ua, DIM.fa],
    footL: ['thighL', 'shinL', DIM.th, DIM.sh], footR: ['thighR', 'shinR', DIM.th, DIM.sh],
};

export class Animator {
    constructor(cat) {
        this.cat = cat;
        this.cur = null; this.prev = null;
        this.w = 1; this.fadeDur = 0.2;
        this.time = 0;
        this.blinkAt = 1.5 + Math.random() * 2; this.blinkT = -1;
        this.ear = { L: [0, 0, 0, 0], R: [0, 0, 0, 0] };   // x, vx, z, vz
        this.tail = [0, 0, 0, 0];                          // side, vside, lift, vlift
        this.lastHeadQ = new THREE.Quaternion();
        this.lastHip = null; this.lastHipV = new THREE.Vector3();
        this.frozen = false;
        this.play('idle');
    }

    play(name, opts = {}) {
        const c = CLIPS[name];
        if (!c) throw new Error('no clip ' + name);
        if (this.cur && this.cur.clip === c && c.loop && !opts.restart) { this.cur.opts = opts; return this.cur; }
        this.prev = this.cur;
        this.w = this.prev ? 0 : 1;
        this.fadeDur = opts.fade ?? c.fade ?? 0.22;
        this.cur = { clip: c, name, t: 0, opts, done: false, startRoot: [0, 0, 0, 0] };
        return this.cur;
    }

    poseOf(slot) {
        const p = basePose();
        slot.clip.pose(p, slot.t, slot.opts || {}, this);
        // targets planted in the world where the clip began: undo root motion
        if (slot.clip.root) {
            const r = slot.clip.root(slot.t, slot.opts || {});
            for (const k in p.ik) {
                const ik = p.ik[k];
                if (ik && ik.ws) ik.t = [ik.t[0] - r[0], ik.t[1] - r[1], ik.t[2] - r[2]];
            }
        }
        return p;
    }

    get ownsY() {
        const c = this.cur && this.cur.clip;
        return !!(c && (c.ownsY || (c.vel && c.vel[1]) || (c.root && !this.cur.done && c.name !== 'turn' && c.name !== 'punch' && c.name !== 'bite' && c.name !== 'swipe')));
    }

    // advance by dt; returns { events, move: [dx, dy, dz, dyaw] in root space }
    update(dt) {
        const out = { events: [], move: [0, 0, 0, 0] };
        if (!this.frozen) this.time += dt;
        const cur = this.cur;
        if (!this.frozen) {
            const t0 = cur.t;
            cur.t += dt;
            const c = cur.clip;
            if (c.loop) cur.t %= c.dur;
            else if (cur.t >= c.dur) { cur.t = c.dur; }
            // events
            if (c.events) for (const [et, name, data] of c.events) {
                if ((t0 < et && cur.t >= et) || (c.loop && t0 > cur.t && et <= cur.t)) out.events.push({ name, data, clip: c.name });
            }
            // root motion
            if (c.root) {
                const a = c.root(Math.min(t0, c.dur), cur.opts), b = c.root(cur.t, cur.opts);
                for (let i = 0; i < 4; i++) out.move[i] += b[i] - a[i];
            } else if (c.vel) {
                const k = this.w;
                for (let i = 0; i < 3; i++) out.move[i] += c.vel[i] * dt * k;
            }
            if (this.prev && this.prev.clip.vel && this.w < 1) {
                for (let i = 0; i < 3; i++) out.move[i] += this.prev.clip.vel[i] * dt * (1 - this.w);
            }
            if (this.prev) {
                this.prev.t += dt;
                if (this.prev.clip.loop) this.prev.t %= this.prev.clip.dur;
                else this.prev.t = Math.min(this.prev.t, this.prev.clip.dur);
            }
            if (this.w < 1) { this.w = Math.min(1, this.w + dt / this.fadeDur); if (this.w >= 1) this.prev = null; }
            if (!c.loop && cur.t >= c.dur && !cur.done) {
                cur.done = true;
                out.events.push({ name: 'end', clip: c.name });
                const next = cur.opts.then || 'idle';
                if (next) this.play(next, { fade: 0.25 });
            }
        }
        this.apply(dt);
        return out;
    }

    // build the blended pose and push it into the bones
    apply(dt) {
        const cat = this.cat, b = cat.b;
        const pb = this.poseOf(this.cur);
        const pa = this.prev && this.w < 1 ? this.poseOf(this.prev) : null;
        const w = pa ? E.io(this.w) : 1;

        // ---- FK rotations
        for (const n of ANIM_BONES) {
            const vb = pb.r[n];
            _qb.identity(); if (vb) _qb.setFromEuler(_eu.set(vb[0], vb[1], vb[2]));
            if (pa) {
                const va = pa.r[n];
                _qa.identity(); if (va) _qa.setFromEuler(_eu.set(va[0], va[1], va[2]));
                _qa.slerp(_qb, w);
                b[n].quaternion.copy(_qa);
            } else b[n].quaternion.copy(_qb);
        }
        const hp = pa ? pa.hp.map((v, i) => lerp(v, pb.hp[i], w)) : pb.hp;
        b.hips.position.set(hp[0], hp[1], hp[2]);
        const sc = (k) => (pa ? lerp(pa[k], pb[k], w) : pb[k]);
        const jaw = sc('jaw'), eyesShut = sc('eyes'), earBack = sc('earBack');
        const tailLift = sc('tailLift'), tailWag = sc('tailWag');

        // ---- tail: rest curve (already in the pose) + travelling sway + lag
        const tl = this.tail;
        for (let i = 0; i < DIM.tailN; i++) {
            const f = (i + 1) / DIM.tailN;
            const q = b['tail' + i].quaternion;
            const sway = tailWag * 0.075 * sin(this.time * 2.3 * (tailWag > 1.5 ? 2.2 : 1) - i * 0.55);
            _eu.set(i === 0 ? -tailLift * 0.8 : -tailLift * 0.12 + tl[2] * 0.25 * f, 0, sway + tl[0] * 0.3 * f);
            q.multiply(_q.setFromEuler(_eu));
        }

        // ---- IK (after FK so parents are in place)
        cat.root.updateMatrixWorld(true);
        cat.root.getWorldQuaternion(_qr);
        for (const limb of ['footL', 'footR', 'handL', 'handR']) {
            const A = pa && pa.ik[limb], B = pb.ik[limb];
            if (!A && !B) continue;
            let t, pole, wt;
            if (A && B) { t = mix(A.t, B.t, w); pole = mix(A.pole, B.pole, w); wt = lerp(A.w ?? 1, B.w ?? 1, w); }
            else if (B) { t = B.t; pole = B.pole; wt = (B.w ?? 1) * w; }
            else { t = A.t; pole = A.pole; wt = (A.w ?? 1) * (1 - w); }
            if (wt <= 0.001) continue;
            const [u, l, l1, l2] = LIMBS[limb];
            _v.set(t[0], t[1], t[2]); cat.root.localToWorld(_v);
            _v2.set(pole[0], pole[1], pole[2]).applyQuaternion(_qr);
            solveTwoBone(b[u], b[l], l1, l2, _v, _v2, wt);
            b[u].updateMatrixWorld(true);
            // hands / feet: orient in root space when the clip asks
            const side = limb.endsWith('L') ? 'L' : 'R';
            const isFoot = limb.startsWith('foot');
            const rotA = pa && (isFoot ? pa.footRot : pa.handRot)[side];
            const rotB = (isFoot ? pb.footRot : pb.handRot)[side];
            if (isFoot || rotA || rotB) {
                const ra = rotA || [0, 0, 0], rb = rotB || [0, 0, 0];
                const rr = pa ? mix(ra, rb, w) : rb;
                if (!isFoot && !rotA && !rotB) continue;
                const end = b[limb];
                b[l].getWorldQuaternion(_q2);
                _q.copy(_qr).multiply(_qa.setFromEuler(_eu.set(rr[0], rr[1], rr[2])));
                _q2.invert().multiply(_q);
                end.quaternion.slerp(_q2, Math.min(1, wt));
            }
        }

        // ---- jaw, eyes, blink
        b.jaw.rotation.set(Math.max(-0.05, jaw), 0, 0);
        if (!this.frozen) {
            if (this.time > this.blinkAt) { this.blinkT = 0; this.blinkAt = this.time + 1.8 + Math.random() * 3.2; }
            if (this.blinkT >= 0) { this.blinkT += dt; if (this.blinkT > 0.16) this.blinkT = -1; }
        }
        const blink = this.blinkT >= 0 ? sin(PI * this.blinkT / 0.16) : 0;
        cat.setEyes(Math.max(eyesShut, blink));

        // ---- ears: springs driven by how fast the head turns
        cat.root.updateMatrixWorld(true);
        b.head.getWorldQuaternion(_q);
        if (dt > 0 && !this.frozen) {
            _q2.copy(this.lastHeadQ).invert().premultiply(_q);         // world delta
            const ang = 2 * Math.acos(Math.min(1, Math.abs(_q2.w)));
            _w.set(_q2.x, _q2.y, _q2.z);
            if (_w.lengthSq() > 1e-9) _w.normalize().multiplyScalar((_q2.w < 0 ? -ang : ang) / dt);
            else _w.set(0, 0, 0);
            _w.applyQuaternion(_q2.copy(_q).invert());                 // into head space
            for (const s of ['L', 'R']) {
                const e = this.ear[s], sg = s === 'L' ? 1 : -1;
                const tx = -earBack * 0.15 + _w.x * 0.045, tz = sg * earBack * 0.5 - _w.y * 0.03 * sg + _w.z * 0.03;
                e[1] += ((tx - e[0]) * 140 - e[1] * 11) * dt; e[0] += e[1] * dt;
                e[3] += ((tz - e[2]) * 140 - e[3] * 11) * dt; e[2] += e[3] * dt;
                e[0] = Math.max(-1.1, Math.min(0.6, e[0])); e[2] = Math.max(-0.6, Math.min(0.6, e[2]));
            }
            // tail: springs driven by the hips' acceleration (in root space)
            b.hips.getWorldPosition(_v);
            if (this.lastHip) {
                _v2.copy(_v).sub(this.lastHip).divideScalar(dt);
                const acc = _v2.clone().sub(this.lastHipV).divideScalar(dt);
                this.lastHipV.copy(_v2);
                acc.applyQuaternion(_q2.copy(_qr).invert());
                const tl2 = this.tail;
                const ts = Math.max(-1, Math.min(1, -acc.x * 0.04)), tlift = Math.max(-1, Math.min(1, acc.z * 0.03 - acc.y * 0.03));
                tl2[1] += ((ts - tl2[0]) * 40 - tl2[1] * 6) * dt; tl2[0] += tl2[1] * dt;
                tl2[3] += ((tlift - tl2[2]) * 40 - tl2[3] * 6) * dt; tl2[2] += tl2[3] * dt;
            }
            this.lastHip = (this.lastHip || new THREE.Vector3()).copy(_v);
        }
        this.lastHeadQ.copy(_q);
        for (const s of ['L', 'R']) {
            const ear = b['ear' + s];
            if (!ear) continue;
            const e = this.ear[s];
            ear.rotation.set(this.frozen ? -earBack * 0.15 : e[0], ear.userData.restY, this.frozen ? (s === 'L' ? 1 : -1) * earBack * 0.5 : e[2]);
        }
    }

    // show the current clip at time t (for stills / tests)
    freezeAt(name, t, opts = {}) {
        this.frozen = true;
        this.prev = null; this.w = 1;
        this.cur = { clip: CLIPS[name], name, t, opts, done: false };
        this.apply(0);
        const c = CLIPS[name];
        if (c.root) return c.root(t, opts);
        if (c.vel) return [0, c.vel[1] * t, 0, 0];
        return [0, 0, 0, 0];
    }
}

export { E, seg, lerp };
