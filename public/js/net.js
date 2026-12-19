// Koneksi WebSocket ke server room (server.js).
export class Net {
  constructor(onMessage) {
    this.onMessage = onMessage;
    this.ws = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error('Tidak bisa terhubung ke server.'));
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
