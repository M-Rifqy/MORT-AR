// Alamat server room online (Cloudflare Worker di folder cloudflare/) untuk versi yang di-hosting (Vercel).
// Ganti dengan alamat yang dicetak `npx wrangler deploy`, misalnya https://mort-ar-server.<akunmu>.workers.dev
// Saat dijalankan lokal (npm start, localhost atau IP jaringan lokal), game memakai server di host yang sama.
// Untuk uji coba, server bisa dipaksa lewat URL: ?server=https://alamat-server
export const ONLINE_SERVER = 'https://mort-ar-server.2ndrifqy.workers.dev';
