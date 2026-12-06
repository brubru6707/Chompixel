// Small pixel-sprite helpers shared by the quirk modules' escapees() methods
// (the characters that slip out of a project card when the anvil smashes it;
// see src/escapees.js).

export const cvs = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    const g = c.getContext('2d'); g.imageSmoothingEnabled = false;
    return c;
};

// One frame cut out of a sprite sheet (or any image/canvas).
export function crop(img, sx, sy, w, h) {
    const c = cvs(w, h);
    c.getContext('2d').drawImage(img, sx, sy, w, h, 0, 0, w, h);
    return c;
}

// Character rows ('.' = empty) + a color map → canvas, one canvas pixel each.
export function fromRows(rows, col) {
    const w = Math.max(...rows.map((r) => r.length)), h = rows.length;
    const c = cvs(w, h), g = c.getContext('2d');
    rows.forEach((row, y) => { for (let x = 0; x < row.length; x++) { const k = col[row[x]]; if (k) { g.fillStyle = k; g.fillRect(x, y, 1, 1); } } });
    return c;
}

// Pad a sprite by 1px and ring its opaque pixels with an outline color, so it
// reads on any background (pixel-art style: 4-neighbour ring, no AA).
export function outline(src, color = '#120d18') {
    const w = src.width, h = src.height;
    const c = cvs(w + 2, h + 2), g = c.getContext('2d');
    const d = src.getContext ? src.getContext('2d').getImageData(0, 0, w, h).data : null;
    if (!d) { g.drawImage(src, 1, 1); return c; }
    const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && d[(y * w + x) * 4 + 3] > 100;
    g.fillStyle = color;
    for (let y = -1; y <= h; y++) for (let x = -1; x <= w; x++) {
        if (solid(x, y)) continue;
        if (solid(x - 1, y) || solid(x + 1, y) || solid(x, y - 1) || solid(x, y + 1)) g.fillRect(x + 1, y + 1, 1, 1);
    }
    g.drawImage(src, 1, 1);
    return c;
}

// An isometric pixel cube in one color (top light, left mid, right dark).
export function isoCube(hex, s = 7) {
    const n = parseInt(hex.slice(1), 16);
    const shade = (k) => {
        const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)));
        return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
    };
    const c = cvs(2 * s, 2 * s), g = c.getContext('2d');
    for (let x = 0; x < 2 * s; x++) {
        const dist = Math.abs(x - s + 0.5);              // 0.5 .. s-0.5
        const half = (s - dist) / 2;                       // top diamond half-height at this column
        const y0 = Math.round(s / 2 - half), y1 = Math.round(s / 2 + half);
        g.fillStyle = shade(1.12); g.fillRect(x, y0, 1, y1 - y0);
        g.fillStyle = x < s ? shade(0.82) : shade(0.6); g.fillRect(x, y1, 1, s);
    }
    return outline(c, '#0b0a10');
}
