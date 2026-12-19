// Server room online untuk Deno Deploy (pengganti server.js saat di-hosting).
// Protokol pesannya sama persis dengan server.js, jadi game tidak perlu diubah.
//
// Deno Deploy bisa menjalankan beberapa salinan (isolate) server sekaligus. Supaya dua pemain
// tetap bisa satu room walau tersambung ke salinan yang berbeda, info room dan pesan pemain
// juga disiarkan lewat BroadcastChannel ke semua salinan.
//
// Uji lokal: deno run --allow-net server-deno.ts   (port 8000)

type Msg = Record<string, unknown> & { type?: string };
type Player = { room: string; role: number };
type BusEvent =
  | { t: 'room'; code: string; seats: [boolean, boolean] }
  | { t: 'room-del'; code: string }
  | { t: 'who-has'; code: string }
  | { t: 'relay'; room: string; role: number; msg: Msg };

const players = new Map<WebSocket, Player>(); // pemain yang tersambung ke salinan ini
const rooms = new Map<string, [boolean, boolean]>(); // semua room yang diketahui: kursi terisi?
const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('mort-ar-rooms') : null;

function send(ws: WebSocket, msg: Msg) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
}

function publish(ev: BusEvent) {
  try {
    bus?.postMessage(ev);
  } catch (err) {
    console.error('broadcast gagal', err);
  }
}

// Kirim pesan ke pemain dengan peran tertentu di sebuah room, di salinan mana pun dia berada.
function deliver(room: string, role: number, msg: Msg) {
  deliverLocal(room, role, msg);
  publish({ t: 'relay', room, role, msg });
}

function deliverLocal(room: string, role: number, msg: Msg) {
  for (const [ws, p] of players) if (p.room === room && p.role === role) send(ws, msg);
}

function setRoom(code: string, seats: [boolean, boolean]) {
  rooms.set(code, seats);
  publish({ t: 'room', code, seats });
}

function deleteRoom(code: string) {
  rooms.delete(code);
  publish({ t: 'room-del', code });
}

// Room yang dibuat sebelum salinan ini menyala belum diketahui; tanya salinan lain sebentar.
async function findRoom(code: string): Promise<[boolean, boolean] | undefined> {
  if (rooms.has(code) || !bus) return rooms.get(code);
  publish({ t: 'who-has', code });
  for (let i = 0; i < 6 && !rooms.has(code); i++) await new Promise((r) => setTimeout(r, 100));
  return rooms.get(code);
}

if (bus) {
  bus.onmessage = (e: MessageEvent<BusEvent>) => {
    const ev = e.data;
    if (ev.t === 'room') rooms.set(ev.code, ev.seats);
    else if (ev.t === 'room-del') rooms.delete(ev.code);
    else if (ev.t === 'who-has') {
      const seats = rooms.get(ev.code);
      const mine = [...players.values()].some((p) => p.room === ev.code);
      if (seats && mine) publish({ t: 'room', code: ev.code, seats });
    } else if (ev.t === 'relay') deliverLocal(ev.room, ev.role, ev.msg);
  };
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    code = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  } while (rooms.has(code));
  return code;
}

async function onMessage(ws: WebSocket, msg: Msg) {
  if (msg.type === 'create') {
    const code = makeCode();
    players.set(ws, { room: code, role: 0 });
    setRoom(code, [true, false]);
    send(ws, { type: 'created', room: code, role: 0 });
    return;
  }

  if (msg.type === 'join') {
    const code = String(msg.room ?? '').trim().toUpperCase();
    const seats = await findRoom(code);
    if (!seats) return send(ws, { type: 'error', message: 'Room tidak ditemukan.' });
    if (seats[1]) return send(ws, { type: 'error', message: 'Room sudah penuh.' });
    players.set(ws, { room: code, role: 1 });
    setRoom(code, [true, true]);
    send(ws, { type: 'joined', room: code, role: 1 });
    send(ws, { type: 'start' });
    deliver(code, 0, { type: 'start' });
    return;
  }

  // Pesan lain diteruskan ke lawan di room yang sama.
  const p = players.get(ws);
  if (p) deliver(p.room, 1 - p.role, msg);
}

function onClose(ws: WebSocket) {
  const p = players.get(ws);
  players.delete(ws);
  if (!p) return;
  deliver(p.room, 1 - p.role, { type: 'peer-left' });
  deleteRoom(p.room);
}

Deno.serve((req) => {
  const url = new URL(req.url);
  if (url.pathname === '/ws' && req.headers.get('upgrade')?.toLowerCase() === 'websocket') {
    const { socket, response } = Deno.upgradeWebSocket(req);
    socket.onmessage = (e) => {
      try {
        onMessage(socket, JSON.parse(e.data));
      } catch {
        // abaikan pesan yang bukan JSON
      }
    };
    socket.onclose = () => onClose(socket);
    return response;
  }
  return new Response('Server room Perang Gelas AR (MORT-AR) jalan.', {
    headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' },
  });
});
