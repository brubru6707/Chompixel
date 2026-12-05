"""Pixel analysis of the mascot drawing (assets/brubru.jpg).

Reads the 750x750 drawing, splits it into red-ink and black-ink masks,
thins the strokes to 1-px skeletons (Zhang-Suen), and measures the parts the
Blender builder needs: the head circle, ear outlines and tips, brows, eyes,
the 'w' mouth and fangs, the neck/torso line, both arms and their 3 claws,
the red dots, the moon crescent and the two words.

Everything is written to assets/mascot/analysis.json in normalized drawing
coordinates: x in [0,1] left->right, y in [0,1] top->bottom (image space).
A debug overlay goes to assets/mascot/analysis-debug.png.

Run: python3 -I tools/mascot/analyze.py   (from the repo root)
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "assets" / "brubru.jpg"
OUT = ROOT / "assets" / "mascot"
N = 750.0


# ---------------------------------------------------------------- masks ----
def masks(img):
    a = np.asarray(img.convert("RGB")).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    red = (r > 150) & (g < 120) & (b < 120)
    black = (r < 90) & (g < 90) & (b < 90)
    # close tiny jpeg holes
    red = ndi.binary_closing(red, iterations=1)
    black = ndi.binary_closing(black, iterations=1)
    return red, black


# ------------------------------------------------------- Zhang-Suen thin ----
def thin(mask):
    """Zhang-Suen thinning, vectorized with numpy."""
    img = np.pad(mask.astype(np.uint8), 1)
    changed = True
    while changed:
        changed = False
        for step in (0, 1):
            P = img
            p2 = P[:-2, 1:-1]; p3 = P[:-2, 2:]; p4 = P[1:-1, 2:]; p5 = P[2:, 2:]
            p6 = P[2:, 1:-1]; p7 = P[2:, :-2]; p8 = P[1:-1, :-2]; p9 = P[:-2, :-2]
            c = P[1:-1, 1:-1]
            nb = [p2, p3, p4, p5, p6, p7, p8, p9]
            B = sum(n.astype(int) for n in nb)
            seq = nb + [p2]
            A = sum(((seq[i] == 0) & (seq[i + 1] == 1)).astype(int) for i in range(8))
            if step == 0:
                c1 = (p2 * p4 * p6) == 0
                c2 = (p4 * p6 * p8) == 0
            else:
                c1 = (p2 * p4 * p8) == 0
                c2 = (p2 * p6 * p8) == 0
            m = (c == 1) & (B >= 2) & (B <= 6) & (A == 1) & c1 & c2
            if m.any():
                changed = True
                inner = img[1:-1, 1:-1]
                inner[m] = 0
    return img[1:-1, 1:-1].astype(bool)


def neighbors(sk):
    k = np.ones((3, 3), int); k[1, 1] = 0
    return ndi.convolve(sk.astype(int), k, mode="constant") * sk


def endpoints(sk):
    return np.argwhere(neighbors(sk) == 1)  # (y, x)


# ------------------------------------------------------------ helpers -----
def roi(m, x0, y0, x1, y1):
    out = np.zeros_like(m)
    out[y0:y1, x0:x1] = m[y0:y1, x0:x1]
    return out


def fit_circle(xs, ys):
    """Algebraic (Kasa) least-squares circle fit."""
    A = np.c_[2 * xs, 2 * ys, np.ones_like(xs)]
    b = xs ** 2 + ys ** 2
    (cx, cy, c), *_ = np.linalg.lstsq(A, b, rcond=None)
    return cx, cy, np.sqrt(c + cx ** 2 + cy ** 2)


def order_path(pts):
    """Order skeleton pixels into a polyline by walking nearest neighbours
    from one end (the point farthest from the centroid)."""
    pts = [tuple(p) for p in pts]
    if not pts:
        return []
    P = np.array(pts, float)
    start = int(np.argmax(((P - P.mean(0)) ** 2).sum(1)))
    left = set(range(len(pts)))
    path = [start]; left.remove(start)
    while left:
        last = P[path[-1]]
        idx = np.array(sorted(left))
        d = ((P[idx] - last) ** 2).sum(1)
        j = idx[int(np.argmin(d))]
        if d.min() > 40 ** 2:
            break
        path.append(j); left.remove(j)
    return [pts[i] for i in path]


def simplify(path, eps=4.0):
    """Ramer-Douglas-Peucker."""
    if len(path) < 3:
        return path
    P = np.array(path, float)
    a, b = P[0], P[-1]
    ab = b - a
    L = np.hypot(*ab) or 1.0
    d = np.abs(ab[0] * (P[:, 1] - a[1]) - ab[1] * (P[:, 0] - a[0])) / L
    i = int(np.argmax(d))
    if d[i] > eps:
        return simplify(path[: i + 1], eps)[:-1] + simplify(path[i:], eps)
    return [path[0], path[-1]]


def nx(x):
    return round(float(x) / N, 4)


def npt(p):  # (x, y) pixel -> normalized
    return [nx(p[0]), nx(p[1])]


def stroke(mask_roi, eps=4.0, min_px=12):
    """Skeletonize a region and return its longest ordered, simplified
    polyline in normalized (x, y)."""
    sk = thin(mask_roi)
    lab, n = ndi.label(sk, structure=np.ones((3, 3)))
    best = []
    for i in range(1, n + 1):
        yx = np.argwhere(lab == i)
        if len(yx) < min_px:
            continue
        path = order_path([(x, y) for y, x in yx])
        if len(path) > len(best):
            best = path
    return [npt(p) for p in simplify(best, eps)]


def all_strokes(mask_roi, eps=4.0, min_px=12):
    sk = thin(mask_roi)
    lab, n = ndi.label(sk, structure=np.ones((3, 3)))
    res = []
    for i in range(1, n + 1):
        yx = np.argwhere(lab == i)
        if len(yx) < min_px:
            continue
        path = order_path([(x, y) for y, x in yx])
        res.append([npt(p) for p in simplify(path, eps)])
    return res


def stroke_width(mask):
    """Median stroke width = 2 * median distance-to-background on the skeleton."""
    dt = ndi.distance_transform_edt(mask)
    sk = thin(mask)
    return float(2 * np.median(dt[sk]))


def outline(mask_roi):
    """Convex-ish outline of a filled blob: hull of its pixels (normalized)."""
    yx = np.argwhere(mask_roi)
    if len(yx) < 3:
        return []
    pts = yx[:, ::-1].astype(float)
    # monotone chain convex hull
    pts = sorted(map(tuple, pts))
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    hull = lower[:-1] + upper[:-1]
    return [npt(p) for p in simplify(hull, 5)]


# --------------------------------------------------------------- main -----
# Regions of interest, read off a 50-px grid over the drawing. Every measured
# number below comes from the pixels inside these boxes; the boxes only say
# "the left brow is somewhere in here" so strokes that touch each other
# (arms touching the MEOW lettering, the ear touching the head ring) separate.
ROI = {
    "head":   (130, 110, 600, 540),
    "earL":   (10, 30, 260, 300),
    "earR":   (500, 80, 690, 310),
    "browL":  (235, 160, 330, 245),
    "browR":  (360, 160, 460, 240),
    "eyeL":   (240, 240, 300, 305),
    "eyeR":   (400, 230, 465, 305),
    "mouth":  (225, 310, 480, 425),
    "fangL":  (248, 398, 305, 480),
    "fangR":  (398, 398, 455, 455),
    "neck":   (330, 500, 362, 640),
    "armL":   (0, 430, 345, 625),
    "armR":   (350, 450, 705, 615),
    "moon":   (570, 15, 745, 395),
    "awoo":   (270, 0, 620, 120),
    "meow":   (0, 625, 750, 750),
}


def box(m, k, pad=0):
    x0, y0, x1, y1 = ROI[k]
    return roi(m, max(0, x0 - pad), max(0, y0 - pad), x1 + pad, y1 + pad)


def main():
    img = Image.open(SRC)
    red, black = masks(img)
    W = stroke_width(red)
    res = {"source": "assets/brubru.jpg", "size": 750, "coords": "normalized image space (x right, y down)",
           "ink_red": "#fe0100", "ink_black": "#000000", "stroke_width": nx(W)}
    gy, gx = np.mgrid[0:750, 0:750]

    # Head: ellipse fit to the ring's skeleton, ears/face/neck excluded by
    # taking only the outermost skeleton pixel per angle around a rough centre.
    sk = thin(box(red, "head") & ~box(red, "earL") & ~box(red, "earR"))
    ys, xs = np.nonzero(sk)
    c0 = np.array([355.0, 325.0])
    ang = np.arctan2(ys - c0[1], xs - c0[0]); dist = np.hypot(xs - c0[0], ys - c0[1])
    ring = []
    for a0 in np.linspace(-np.pi, np.pi, 180, endpoint=False):
        m = (np.abs(((ang - a0 + np.pi) % (2 * np.pi)) - np.pi) < np.pi / 180) & (dist > 120) & (dist < 240)
        if m.any():
            i = np.argmax(np.where(m, dist, -1))
            ring.append((xs[i], ys[i]))
    ring = np.array(ring, float)
    # axis-aligned ellipse fit: A x^2 + C y^2 + D x + E y = 1
    X, Y = ring[:, 0], ring[:, 1]
    M = np.c_[X * X, Y * Y, X, Y]
    (A_, C_, D_, E_), *_ = np.linalg.lstsq(M, np.ones_like(X), rcond=None)
    hx, hy = -D_ / (2 * A_), -E_ / (2 * C_)
    G = 1 + D_ * D_ / (4 * A_) + E_ * E_ / (4 * C_)
    rx, ry = np.sqrt(G / A_), np.sqrt(G / C_)
    res["head"] = {"center": npt((hx, hy)), "rx": nx(rx), "ry": nx(ry), "radius": nx((rx + ry) / 2),
                   "ring": [npt(p) for p in ring[::6]]}

    # Ears: filled scribbles. Outline = convex hull of the ear's ink outside
    # the head ellipse; tip = the ink pixel farthest from the head centre.
    out_head = ((gx - hx) / (rx + W)) ** 2 + ((gy - hy) / (ry + W)) ** 2 > 1
    ears = []
    for k, side in (("earL", "left"), ("earR", "right")):
        m = box(red, k) & out_head & ~ndi.binary_dilation(black, iterations=6)
        m = ndi.binary_opening(m, iterations=1)
        lab, n = ndi.label(m)
        if n:
            sz = ndi.sum(m, lab, range(1, n + 1)); m = lab == (1 + int(np.argmax(sz)))
        yx = np.argwhere(m)
        d = np.hypot(yx[:, 1] - hx, yx[:, 0] - hy)
        t = yx[int(np.argmax(d))]
        fill = float(m.sum()) / max(1, len(np.argwhere(ndi.binary_fill_holes(m))))
        ears.append({"side": side, "tip": npt((t[1], t[0])), "hull": outline(m), "fill_ratio": round(fill, 3)})
    res["ears"] = ears

    face_in = ((gx - hx) / rx) ** 2 + ((gy - hy) / ry) ** 2 < 0.72   # keeps the head ring out
    res["brows"] = [stroke(box(red, "browL") & face_in, 3), stroke(box(red, "browR") & face_in, 3)]
    eyes = []
    for k in ("eyeL", "eyeR"):
        m = box(red, k); yx = np.argwhere(m)
        eyes.append({"center": npt(yx.mean(0)[::-1]), "radius": nx(np.sqrt(len(yx) / np.pi))})
    res["eyes"] = eyes
    mouth = box(red, "mouth") & ~box(red, "fangL") & ~box(red, "fangR")
    res["mouth"] = stroke(box(red, "mouth"), 4, 20)
    fangs = []
    for k in ("fangL", "fangR"):
        # drop the head ring that runs through the corner of the fang boxes
        inner = ((gx - hx) / rx) ** 2 + ((gy - hy) / ry) ** 2 < 0.80
        m = box(red, k) & inner; m = ndi.binary_fill_holes(m)
        yx = np.argwhere(m)
        t = yx[int(np.argmax(yx[:, 0]))]
        top = yx[yx[:, 0] < yx[:, 0].min() + 8]
        fangs.append({"tip": npt((t[1], t[0])), "base": [npt((top[:, 1].min(), top[:, 0].mean())),
                                                           npt((top[:, 1].max(), top[:, 0].mean()))],
                      "hull": outline(m)})
    res["fangs"] = fangs

    m = box(red, "neck"); yx = np.argwhere(m)
    res["neck"] = [npt((np.median(yx[:, 1]), yx[:, 0].min())), npt((np.median(yx[:, 1]), 750))]

    # Arms: skeleton of the arm box; the main limb is the stroke spanning the
    # most x; the claws are the other strokes near the far (hand) end.
    arms = []
    for k, side in (("armL", "left"), ("armR", "right")):
        m = box(red, k) & ~box(red, "neck") & ~box(red, "meow")
        m = ndi.binary_opening(m, iterations=1)
        strokes = all_strokes(m, 5, 25)
        main = max(strokes, key=lambda s: abs(s[0][0] - s[-1][0]) + abs(s[0][1] - s[-1][1]))
        neck_x = res["neck"][0][0]
        if abs(main[0][0] - neck_x) > abs(main[-1][0] - neck_x):
            main = main[::-1]
        # claws: skeleton endpoints in the outer 16% of the drawing on that side
        # (each hand ends in three strokes fanning out); the hand is the point
        # on the limb nearest the claws' centroid, and the limb is cut there.
        skA = thin(m); ends = [(x / N, y / N) for y, x in np.argwhere(neighbors(skA) == 1)]
        outer = [e for e in ends if (e[0] < 0.16 if side == "left" else e[0] > 0.84)]
        outer.sort(key=lambda e: e[1])
        cen = np.mean(outer, 0)
        Pm = np.array(main)
        hi = int(np.argmin(np.hypot(*(Pm - cen).T)))
        hand = Pm[hi]
        main = main[: hi + 1]
        claws = [[[round(float(hand[0]), 4), round(float(hand[1]), 4)], [round(e[0], 4), round(e[1], 4)]] for e in outer]
        arms.append({"side": side, "path": main, "hand": [round(float(hand[0]), 4), round(float(hand[1]), 4)],
                     "claws": claws, "claw_tips": [c[-1] for c in claws]})
    res["arms"] = arms

    # Dots: small isolated red blobs between the arms/neck (not the letters).
    zone = red & (gy > 480) & (gy < 630) & ~box(red, "neck", 0)
    lab, n = ndi.label(zone)
    dots = []
    for i in range(1, n + 1):
        yx = np.argwhere(lab == i)
        if 40 < len(yx) < 700:
            h, w = np.ptp(yx[:, 0]) + 1, np.ptp(yx[:, 1]) + 1
            if max(h, w) < 2.6 * min(h, w) + 6:
                dots.append({"center": npt(yx.mean(0)[::-1]), "radius": nx(np.sqrt(len(yx) / np.pi))})
    res["dots"] = dots

    mm = box(black, "moon")
    lab, n = ndi.label(mm); sz = ndi.sum(mm, lab, range(1, n + 1)); mm = lab == (1 + int(np.argmax(sz)))
    res["moon"] = {"strokes": all_strokes(mm, 3, 20)}

    res["text_top"] = {"text": "AWOO", "strokes": all_strokes(box(red, "awoo"), 3, 10)}
    res["text_bottom"] = {"text": "MEOW MEOW", "strokes": all_strokes(box(red, "meow") & ~box(red, "neck"), 3, 10)}

    # Pixel grid for the voxel variant: 50x50 cells (15 px each). A cell is
    # 'r' when >= 28% of it is red ink, 'k' for the black moon, '.' empty.
    # The two words are left out (they become separate floating strokes).
    G = 50; cs = 750 // G
    words = box(red, "awoo") | (box(red, "meow") & ~box(red, "neck"))
    ink = red & ~words
    rows = []
    for j in range(G):
        row = ""
        for i in range(G):
            sl = (slice(j * cs, (j + 1) * cs), slice(i * cs, (i + 1) * cs))
            if ink[sl].mean() >= 0.28:
                row += "r"
            elif black[sl].mean() >= 0.28:
                row += "k"
            else:
                row += "."
        rows.append(row)
    res["grid"] = {"size": G, "rows": rows}

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "analysis.json").write_text(json.dumps(res, indent=1))

    # debug overlay
    dbg = Image.open(SRC).convert("RGB").point(lambda v: 150 + v * 0.4)
    dr = ImageDraw.Draw(dbg)
    P = lambda p: (p[0] * N, p[1] * N)
    hx, hy = P(res["head"]["center"]); hrx = res["head"]["rx"] * N; hry = res["head"]["ry"] * N
    dr.ellipse([hx - hrx, hy - hry, hx + hrx, hy + hry], outline=(0, 160, 255), width=3)
    for e in res["ears"]:
        if len(e["hull"]) > 2: dr.polygon([P(p) for p in e["hull"]], outline=(0, 200, 0), width=3)
        x, y = P(e["tip"]); dr.ellipse([x - 8, y - 8, x + 8, y + 8], fill=(0, 200, 0))
    for e in res["eyes"]:
        x, y = P(e["center"]); rr = e["radius"] * N
        dr.ellipse([x - rr, y - rr, x + rr, y + rr], outline=(255, 0, 255), width=3)
    for s in res["brows"] + [res["mouth"]]:
        dr.line([P(p) for p in s], fill=(255, 140, 0), width=4)
    dr.line([P(p) for p in res["head"]["ring"]] + [P(res["head"]["ring"][0])], fill=(0, 90, 255), width=2)
    for f in res.get("fangs", []):
        x, y = P(f["tip"]); dr.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(0, 0, 0))
    dr.line([P(p) for p in res["neck"]], fill=(0, 120, 255), width=5)
    for a in res["arms"]:
        if a["path"]:
            dr.line([P(p) for p in a["path"]], fill=(0, 120, 255), width=5)
        for c in a["claws"]:
            dr.line([P(p) for p in c], fill=(140, 0, 255), width=4)
        for t in a["claw_tips"]:
            x, y = P(t); dr.ellipse([x - 7, y - 7, x + 7, y + 7], fill=(140, 0, 255))
    for dd in res["dots"]:
        x, y = P(dd["center"]); dr.rectangle([x - 4, y - 4, x + 4, y + 4], fill=(0, 0, 0))
    for st in res["moon"]["strokes"]:
        dr.line([P(p) for p in st], fill=(255, 200, 0), width=4)
    for s in res["text_top"]["strokes"] + res["text_bottom"]["strokes"]:
        dr.line([P(p) for p in s], fill=(0, 170, 170), width=3)
    dbg.save(OUT / "analysis-debug.webp", quality=85)
    print("head", {k: v for k, v in res["head"].items() if k != "ring"})
    print("eyes", res["eyes"]); print("fangs", [f["tip"] for f in res.get("fangs", [])])
    print("ears", [e["tip"] for e in res["ears"]])
    print("arms", [(a["path"], a["claw_tips"]) for a in res["arms"]])
    print("ear fill", [e["fill_ratio"] for e in res["ears"]])
    print("dots", len(dots), "brows", len(res["brows"]), "mouth strokes", len(res.get("mouth", [])))


if __name__ == "__main__":
    main()
