// Koneksi WebSocket ke server room (server.js).
import { ONLINE_SERVER } from './config.js';

// Dijalankan lokal kalau dibuka dari localhost atau IP jaringan lokal.
function isLocalHost(host) {
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

// ?server=https://alamat-server di URL halaman memaksa memakai server tertentu (untuk uji coba).
const serverOverride = new URLSearchParams(location.search).get('server');

export const usingRemoteServer = !!serverOverride || !isLocalHost(location.hostname);
const remoteServer = serverOverride || ONLINE_SERVER;

function wsUrl() {
  if (!usingRemoteServer) {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${location.host}/ws`;
  }
  return remoteServer.replace(/^http/, 'ws').replace(/\/$/, '') + '/ws';
}

// Server yang di-hosting bisa tidur kalau sepi; bangunkan sedini mungkin supaya room cepat siap.
export function wakeServer() {
  if (usingRemoteServer) fetch(remoteServer, { mode: 'no-cors' }).catch(() => {});
}

export class Net {
  constructor(onMessage) {
    this.onMessage = onMessage;
    this.ws = null;
  }

  connect() {
    if (this.ws?.readyState === WebSocket.OPEN) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl());
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('Tidak bisa terhubung ke server. Coba lagi sebentar lagi.'));
      ws.onmessage = (ev) => {
        try {
          this.onMessage(JSON.parse(ev.data));
        } catch (err) {
          console.error(err);
        }
      };
      ws.onclose = () => {
        if (this.ws === ws) this.onMessage({ type: 'disconnected' });
      };
      this.ws = ws;
    });
  }

  send(msg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close() {
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
