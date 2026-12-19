// Server kecil: menyajikan folder public/ dan menjadi relay WebSocket untuk room 2 pemain.
// Jika certs/key.pem dan certs/cert.pem ada, server memakai HTTPS (WebXR di HP butuh HTTPS).
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT) || 5190;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function handler(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.normalize(path.join(PUBLIC, urlPath === '/' ? 'index.html' : urlPath));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
  });
}

const keyPath = path.join(ROOT, 'certs', 'key.pem');
const certPath = path.join(ROOT, 'certs', 'cert.pem');
const useHttps = fs.existsSync(keyPath) && fs.existsSync(certPath);
const server = useHttps
  ? https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, handler)
  : http.createServer(handler);

// ---- Room ----
const rooms = new Map(); // kode -> [ws pemain 0, ws pemain 1]

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

function send(ws, msg) {
  if (ws && ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
}

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'create') {
      const code = makeCode();
      rooms.set(code, [ws, null]);
      ws.room = code;
      ws.role = 0;
      send(ws, { type: 'created', room: code, role: 0 });
      return;
    }

    if (msg.type === 'join') {
      const code = String(msg.room || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) return send(ws, { type: 'error', message: 'Room tidak ditemukan.' });
      if (room[1]) return send(ws, { type: 'error', message: 'Room sudah penuh.' });
      room[1] = ws;
      ws.room = code;
      ws.role = 1;
      send(ws, { type: 'joined', room: code, role: 1 });
      room.forEach((p) => send(p, { type: 'start' }));
      return;
    }

    // Pesan lain diteruskan ke lawan di room yang sama.
    const room = rooms.get(ws.room);
    if (room) send(room[1 - ws.role], msg);
  });

  ws.on('close', () => {
    const room = rooms.get(ws.room);
    if (!room) return;
    send(room[1 - ws.role], { type: 'peer-left' });
    rooms.delete(ws.room);
  });
});

server.listen(PORT, () => {
  const proto = useHttps ? 'https' : 'http';
  console.log(`Perang Gelas AR jalan di ${proto}://localhost:${PORT}`);
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === 'IPv4' && !a.internal) console.log(`  di jaringan lokal: ${proto}://${a.address}:${PORT}`);
    }
  }
  if (!useHttps) console.log('  (HTTP saja: lihat README untuk menjalankan AR di HP)');
});
