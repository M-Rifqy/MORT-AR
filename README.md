# Perang Gelas AR

Game AR multiplayer (ide no. 8 di bawah). Benteng ada di atas meja, pemain bergantian menembakkan
meriam, dan yang pertama menjatuhkan raja lawan menang.

Dibuat dengan **WebXR + Three.js**, fisika **cannon-es**, dan server **Node + WebSocket** untuk room online.

## Menjalankan

```powershell
npm install
npm start
```

Buka `http://localhost:5190`. Tanpa HP AR pun bisa dimainkan (tampilan 3D biasa, kamera bisa diputar dengan mouse).

## Deploy (mort-ar.mrifqy.com)

Game (folder `public/`) di-hosting di **Vercel**, sedangkan server room online di **Cloudflare Workers**
(folder `cloudflare/`), karena Vercel tidak bisa menjalankan server WebSocket. Keduanya gratis tanpa kartu.

### 1. Server online di Cloudflare Workers

1. Daftar akun gratis di [cloudflare.com](https://dash.cloudflare.com/sign-up) (tanpa kartu).
2. Di terminal:

   ```powershell
   cd cloudflare
   npx wrangler login
   npx wrangler deploy
   ```

   `wrangler login` membuka browser untuk mengizinkan akses ke akun Cloudflare-mu.
3. `wrangler deploy` mencetak alamat seperti `https://mort-ar-server.<akunmu>.workers.dev`.
   Buka alamat itu: kalau muncul "Server room Perang Gelas AR (MORT-AR) jalan.", server sudah hidup.
4. Masukkan alamat itu ke `ONLINE_SERVER` di `public/js/config.js`, lalu push.

Worker memakai satu Durable Object (berbasis SQLite, tersedia di paket gratis) dengan WebSocket
Hibernation. Protokol pesannya sama dengan `server.js`. Untuk deploy ulang setelah mengubah
`cloudflare/src/index.js`, jalankan lagi `npx wrangler deploy`.

Uji lokal: `cd cloudflare` lalu `npx wrangler dev --port 8787`, kemudian buka
`http://localhost:5190/?server=http://127.0.0.1:8787`.

### 2. Game di Vercel

1. Di [vercel.com](https://vercel.com): **Add New > Project**, lalu import repo `MORT-AR`.
   Pengaturan sudah ada di `vercel.json` (tanpa build, folder `public`), jadi langsung **Deploy**.
2. **Settings > Domains**: tambahkan `mort-ar.mrifqy.com`.
   - Kalau DNS `mrifqy.com` dikelola Vercel, domain langsung aktif.
   - Kalau DNS di tempat lain (registrar/Cloudflare), buat record **CNAME** `mort-ar` ke `cname.vercel-dns.com`.
     (Di Cloudflare, matikan proxy/awan oranye untuk record ini.)
3. Setiap push ke `main` otomatis ter-deploy ulang.

Karena Vercel memakai HTTPS, mode AR langsung bisa dibuka di HP Android tanpa pengaturan tambahan.

## Mode

- **2 Pemain di 1 HP**: bergantian di satu perangkat.
- **Online**: satu pemain menekan *Buat Room Online*, lalu yang lain memasukkan kode 4 huruf.
  Setiap pemain menaruh arena di mejanya sendiri, dan keadaan game disinkronkan. Kalian bisa
  main di meja yang sama atau di tempat yang berbeda.
- **Mode AR**: tombolnya muncul di HP Android yang mendukung ARCore (Chrome). Arahkan kamera ke
  meja, lalu tap untuk menaruh arena (ukuran sekitar 30 x 60 cm).
- **Mode Kamera**: cadangan untuk HP tanpa ARCore dan iPhone. Kamera belakang jadi latar dan arena
  tampil di atasnya, mengikuti gerakan HP lewat giroskop. Arena tidak menempel di meja sungguhan.
  Menu menampilkan status AR, jadi pemain tahu mode mana yang tersedia di HP-nya.

## Main AR di HP

WebXR hanya jalan di halaman **HTTPS** (atau `localhost`). Pilih salah satu cara:

1. **Paling cepat**: di Chrome Android buka `chrome://flags/#unsafely-treat-insecure-origin-as-secure`,
   isi dengan alamat LAN yang dicetak server (misalnya `http://192.168.1.10:5190`), aktifkan, lalu restart Chrome.
2. **Pakai sertifikat**: buat `certs/key.pem` dan `certs/cert.pem` (misalnya dengan
   [mkcert](https://github.com/FiloSottile/mkcert)). Kalau file itu ada, server otomatis memakai HTTPS.

HP dan laptop harus berada di Wi-Fi yang sama.

## Membangun benteng

Sebelum perang, setiap pemain membangun bentengnya sendiri di mana saja di separuh papan miliknya
(kecuali sedikit jarak dari garis tengah).

- Jatah: **16 balok**, **4 papan**, **1 raja**, dan **1 meriam**. Raja dan meriam wajib ditaruh.
- **Meriam** boleh ditaruh di mana saja di papan yang kosong, tapi tidak boleh di atas balok dan tidak boleh ditumpuki.
  Jangan menutupi depan meriammu sendiri, karena bola bisa menabrak bentengmu.
- Klik atau tap area benteng untuk menaruh. Balok selalu mendarat di atas balok tertinggi di
  bawahnya, jadi klik di atas balok berarti menumpuk, dan klik di sisinya menaruh di sebelahnya.
- Seret untuk memutar kamera. Tombol keyboard: `1` `2` `3` `4` memilih balok/papan/raja/meriam, `R` memutar papan, `Ctrl+Z` undo.
- Tombol **Bawaan** memuat benteng contoh.
- Saat menekan **Siap Perang!**, benteng diuji dengan fisika. Kalau rajanya jatuh sendiri, kamu harus memperbaikinya dulu.
- Mode 1 HP: Biru membangun dulu, lalu Merah, dan benteng Biru disembunyikan.
  Mode online: kedua pemain membangun bersamaan tanpa melihat benteng lawan.
- Sesudah perang, **Main Lagi** memakai benteng yang sama, sedangkan **Bangun Ulang Benteng**
  kembali ke fase membangun dengan rancangan terakhir.
- Di mode AR, taruh arena dulu, lalu tap area benteng untuk menaruh balok.

## Kontrol di mode AR

- **Taruh arena**: arahkan kamera ke meja, lalu tap. Tombol **Pindah Arena** untuk menaruh ulang.
- **Ukuran dan arah arena**: cubit dua jari untuk memperbesar/memperkecil (0,4 sampai 3 kali),
  putar dua jari untuk memutar arena.
- **Bidik dengan HP**: saat giliranmu, tanda **+** muncul di tengah layar. Arahkan ke sasaran
  (balok atau raja lawan) dan meriam otomatis berputar ke sana. Sudut dan kekuatan tetap diatur dengan slider.
  Kamu bisa berjalan mengelilingi meja untuk mendapat sudut pandang yang lebih jelas.
  Tombol **Bidik: HP / Slider** untuk kembali ke slider arah.

## Kontrol di Mode Kamera

- **Lihat sekeliling**: miringkan dan putar HP. Saat mode dibuka, arah HP saat itu dianggap
  menghadap arena. Tombol **Tengahkan** mengatur ulang arah itu dan membatalkan geseran.
- **Zoom dan geser**: cubit dua jari untuk zoom, geser dua jari untuk memindahkan arena.
- **Bangun**: tap area benteng untuk menaruh balok, sama seperti di layar biasa.
- **Bidik dengan HP**: sama seperti di mode AR, tanda **+** di tengah layar memutar meriam ke sasaran.
- Di mode 1 HP, sudut pandang pindah ke sisi pemain yang sedang giliran dan otomatis ditengahkan.
- Di iPhone, Safari meminta izin sensor gerak sekali. Kalau sensor tidak terbaca, tampilan diam
  menghadap arena dan tetap bisa di-zoom.

## Aturan

- Raja kalah kalau turun jauh dari posisi awalnya, terguling lebih dari 50°, atau jatuh dari papan.
- Arah meriam bisa diputar sampai 60° ke kiri atau kanan.
- Garis putus-putus hanya menunjukkan 40% awal lintasan, jadi tetap perlu perkiraan sendiri.
- Kalau satu tembakan menjatuhkan kedua raja, penembak yang menang.
- Di ronde berikutnya, pemain yang kalah menembak duluan.

## Cara sinkron online

Penembak mengirim bidikannya, lalu kedua HP menjalankan simulasi yang sama. Setelah semua balok
berhenti, penembak mengirim posisi akhir semua balok dan HP lawan menyesuaikan diri, jadi
keadaan kedua pemain selalu sama walau fisikanya sedikit berbeda antar-perangkat.

## Struktur

```
server.js          server file statis + relay WebSocket (room 2 pemain)
public/index.html  UI dan import map (Three.js, cannon-es dari CDN)
public/js/main.js  alur game, UI, AR (hit-test, penempatan arena)
public/js/world.js arena, benteng, meriam, fisika, snapshot, uji stabilitas benteng
public/js/builder.js editor benteng (ghost, tumpuk, putar, undo)
public/js/net.js   klien WebSocket (server lokal atau Cloudflare Worker)
public/js/config.js alamat server online untuk versi yang di-hosting
vercel.json        pengaturan Vercel
cloudflare/        Cloudflare Worker + Durable Object untuk room online (protokol sama dengan server.js)
```

## Ide lanjutan

- Jenis peluru: bom, peluru pantul, peluru es.
- Angin yang berubah tiap giliran.
- Menggeser arena di AR dengan seret satu jari (sekarang lewat tombol Pindah Arena).
- Shared anchor supaya dua HP melihat arena di titik meja yang persis sama.

## Ide-ide game

### 1. Rumah Hantu di Kamarmu
Kamera membaca permukaan ruangan (lantai, dinding, meja), lalu hantu kecil sembunyi di balik
benda nyata, misalnya di bawah kasur atau di belakang lemari. Pemain menyorot pakai "senter" HP
untuk mengusirnya. Makin gelap ruangannya, makin banyak hantu yang muncul (pakai sensor cahaya).

### 2. Kota Mini di Atas Meja
Bangun kota kecil di atas meja asli. Benda nyata ikut jadi bagian permainan: gelas jadi gedung,
buku jadi bukit. Warga mini berjalan di sela-selanya. Main dengan gaya city builder santai.

### 3. Pencuri Bayangan
Bayangan pemain sendiri (deteksi siluet tubuh) jadi karakter yang dikendalikan. Gerakkan badan
supaya bayangan bisa melompati rintangan virtual di dinding.

### 4. Detektif Ruangan
Kasus misteri ditaruh di rumah pemain: barang bukti virtual tersebar di berbagai ruangan.
Pemain harus jalan keliling rumah, memeriksa jejak kaki, sidik jari, dan surat, lalu menebak
pelakunya.

### 5. Pelihara Monster Lokal
Monster kecil yang "berevolusi" sesuai tempat ia sering dibawa: sering di dapur jadi monster api,
sering di taman jadi monster tanaman (pakai deteksi objek atau warna dominan dari kamera).

### 6. Typing Attack AR
Disambungkan ke proyek `typerun`: kata-kata melayang di ruangan nyata menuju pemain, dan pemain
mengetik untuk menghancurkannya sebelum kata itu menabrak kamera.

### 7. Lantai Adalah Lava
Lantai kamar berubah jadi lava. Pemain harus menaruh "batu loncatan" virtual di atas permukaan
nyata (kursi, kasur) untuk menyelamatkan karakter kecil dari satu sisi ruangan ke sisi lain.
Ini puzzle yang memanfaatkan susunan furnitur pemain.

### 8. Perang Gelas Multiplayer
Dua HP melihat meja yang sama. Setiap pemain membangun benteng di sisi masing-masing, lalu
saling lempar bola meriam. Fisika benteng bisa runtuh.

## Pilihan teknologi

| Opsi | Cocok untuk | Catatan |
|------|-------------|---------|
| **WebXR + Three.js / A-Frame** | Prototipe cepat di browser | Tanpa install, bisa langsung dicoba di Android Chrome |
| **8th Wall / MindAR.js** | AR berbasis marker atau wajah di web | MindAR gratis dan open source |
| **Unity + AR Foundation** | Game serius untuk Android dan iOS | Deteksi permukaan lebih kuat |
| **Godot + plugin ARCore** | Open source | Ekosistem AR-nya masih kecil |

Saran: mulai dari prototipe WebXR biar cepat dicoba, lalu pindah ke Unity kalau idenya sudah matang.
