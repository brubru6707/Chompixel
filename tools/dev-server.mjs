// Local dev server: `npm run dev` (PORT=xxxx to change the port).
// Serves the repo as static files with caching off, and live-reloads any open
// HTML page when a file under the repo changes (an injected EventSource).
// No dependencies; production is plain GitHub Pages, so this is dev-only.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 8731;
const IGNORE = /(^|\/)(node_modules|\.git|crazygames|viral-editor|secrets|local-only)(\/|$)/;
const TYPES = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.mp4': 'video/mp4',
    '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
    '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
};
const RELOAD = `<script>(()=>{const es=new EventSource('/__reload');es.onmessage=()=>location.reload();})();</script>`;

const clients = new Set();
let timer = null;
fs.watch(ROOT, { recursive: true }, (_ev, file) => {
    if (!file || IGNORE.test(file.split(path.sep).join('/'))) return;
    clearTimeout(timer);
    timer = setTimeout(() => { for (const res of clients) res.write('data: reload\n\n'); }, 120);
});

http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/__reload') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': hi\n\n');
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
    }
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || IGNORE.test(rel)) { res.writeHead(403); res.end('forbidden'); return; }
    fs.stat(file, (err, st) => {
        if (!err && st.isDirectory()) { res.writeHead(301, { Location: url.pathname + '/' }); res.end(); return; }
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('404 ' + rel); return; }
        const ext = path.extname(file).toLowerCase();
        const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
        if (ext === '.html') {
            fs.readFile(file, 'utf8', (e, html) => {
                if (e) { res.writeHead(500); res.end(); return; }
                html = html.includes('</body>') ? html.replace('</body>', RELOAD + '</body>') : html + RELOAD;
                res.writeHead(200, headers); res.end(html);
            });
            return;
        }
        // Range support so the gameplay <video> can seek/loop.
        const range = req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
        if (range) {
            const start = range[1] ? +range[1] : 0, end = range[2] ? +range[2] : st.size - 1;
            res.writeHead(206, { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
            fs.createReadStream(file, { start, end }).pipe(res);
            return;
        }
        res.writeHead(200, { ...headers, 'Content-Length': st.size, 'Accept-Ranges': 'bytes' });
        fs.createReadStream(file).pipe(res);
    });
}).listen(PORT, () => {
    console.log(`dev server: http://localhost:${PORT}/  (landing)`);
    console.log(`            http://localhost:${PORT}/mascot.html  (3D mascot lab)`);
    console.log(`            http://localhost:${PORT}/play.html  (the game)`);
    console.log('live reload on file changes; Ctrl+C to stop');
});
