// Server room online untuk Cloudflare Workers (pengganti server.js saat di-hosting).
// Protokol pesannya sama persis dengan server.js, jadi game tidak perlu diubah.
//
// Semua pemain tersambung ke satu Durable Object ("lobby"), yang menyimpan room di
// attachment tiap WebSocket. Dengan WebSocket Hibernation, objek boleh tidur di antara pesan
// tanpa kehilangan room, jadi pemakaian kuota gratis tetap kecil.
import { DurableObject } from 'cloudflare:workers';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function send(ws, msg) {
  try {
    ws.send(JSON.stringify(msg));
  } catch {
    // socket sudah tertutup
  }
}

export class Lobby extends DurableObject {
  async fetch() {
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // Semua pemain yang sedang di room: [{ ws, room, role }]
  members() {
    const list = [];
    for (const ws of this.ctx.getWebSockets()) {
      const p = ws.deserializeAttachment();
      if (p) list.push({ ws, ...p });
    }
    return list;
  }

  sendTo(room, role, msg) {
    for (const m of this.members()) if (m.room === room && m.role === role) send(m.ws, msg);
  }

  makeCode() {
    const used = new Set(this.members().map((m) => m.room));
    let code;
    do {
      code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
    } while (used.has(code));
    return code;
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }

    if (msg.type === 'create') {
      const room = this.makeCode();
      ws.serializeAttachment({ room, role: 0 });
      send(ws, { type: 'created', room, role: 0 });
      return;
    }

    if (msg.type === 'join') {
      const room = String(msg.room ?? '').trim().toUpperCase();
      const inRoom = this.members().filter((m) => m.room === room);
      if (!inRoom.some((m) => m.role === 0)) return send(ws, { type: 'error', message: 'Room tidak ditemukan.' });
      if (inRoom.some((m) => m.role === 1)) return send(ws, { type: 'error', message: 'Room sudah penuh.' });
      ws.serializeAttachment({ room, role: 1 });
      send(ws, { type: 'joined', room, role: 1 });
      send(ws, { type: 'start' });
      this.sendTo(room, 0, { type: 'start' });
      return;
    }

    // Pesan lain diteruskan ke lawan di room yang sama.
    const p = ws.deserializeAttachment();
    if (p) this.sendTo(p.room, 1 - p.role, msg);
  }

  leave(ws) {
    const p = ws.deserializeAttachment();
    if (!p) return;
    ws.serializeAttachment(null);
    for (const m of this.members()) {
      if (m.room !== p.room) continue;
      // lawan diberi tahu, dan room dibubarkan
      send(m.ws, { type: 'peer-left' });
      m.ws.serializeAttachment(null);
    }
  }

  async webSocketClose(ws, code, reason) {
    this.leave(ws);
    try {
      ws.close(code, reason);
    } catch {
      // sudah tertutup
    }
  }

  async webSocketError(ws) {
    this.leave(ws);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
        return new Response('Butuh koneksi WebSocket.', { status: 426 });
      }
      const lobby = env.LOBBY.get(env.LOBBY.idFromName('lobby'));
      return lobby.fetch(request);
    }
    return new Response('Server room Perang Gelas AR (MORT-AR) jalan.', {
      headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' },
    });
  },
};
