// Alamat server room online (server-deno.ts di Deno Deploy) untuk versi yang di-hosting (Vercel).
// Ganti dengan alamat yang diberikan Deno Deploy setelah deploy.
// Saat dijalankan lokal (npm start, localhost atau IP jaringan lokal), game memakai server di host yang sama.
// Untuk uji coba, server bisa dipaksa lewat URL: ?server=https://alamat-server
export const ONLINE_SERVER = 'https://mort-ar-server.deno.dev';
