import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Arena, DEFAULT_LAYOUT, TEAM_COLORS, TEAM_NAMES, testLayout } from './world.js';
import { Builder } from './builder.js';
import { Net, usingRemoteServer, wakeServer } from './net.js';

const AR_SCALE = 0.025; // 1 balok = 2,5 cm, arena = 30 x 60 cm
const $ = (id) => document.getElementById(id);

// ---------- Scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.xr.enabled = true;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color(0x1a1d26);
scene.background = BG;

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.01, 200);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 8;
controls.maxDistance = 45;

scene.add(new THREE.HemisphereLight(0xffffff, 0x404050, 1.4));

const arena = new Arena();
scene.add(arena.root);

const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(8, 20, 6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0005;
arena.root.add(sun, sun.target);

// meja kayu di bawah papan (hanya tampil di mode non-AR)
const table = new THREE.Mesh(new THREE.BoxGeometry(40, 1, 50), new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 0.85 }));
table.position.y = -0.81;
table.receiveShadow = true;
arena.root.add(table);

function setShadowScale(s) {
  const c = sun.shadow.camera;
  c.left = c.bottom = -16 * s;
  c.right = c.top = 16 * s;
  c.near = 0.5 * s;
  c.far = 60 * s;
  c.updateProjectionMatrix();
}
setShadowScale(1);

// ---------- State ----------
const S = {
  mode: null, // 'local' | 'online'
  me: 0, // tim kita di mode online
  turn: 0,
  phase: 'menu', // menu | lobby | build | waitBuild | aim | sim | over
  layouts: [null, null], // benteng yang sudah siap perang
  drafts: [null, null], // rancangan terakhir, dipakai lagi saat bangun ulang
  starter: 0, // siapa yang menembak duluan di ronde berikutnya
  aims: [
    { yaw: 0, pitch: 45, power: 11 },
    { yaw: 0, pitch: 45, power: 11 },
  ],
  room: null,
  ar: false, // sesi WebXR AR sedang berjalan
  cam: false, // Mode Kamera sedang berjalan
};

const myTurn = () => S.mode === 'local' || S.turn === S.me;
const viewTeam = () => (S.mode === 'local' ? S.turn : S.me);

// ---------- Network ----------
const net = new Net(onNet);
let lastAimSent = 0;

function onNet(msg) {
  switch (msg.type) {
    case 'created':
      S.room = msg.room;
      S.me = 0;
      $('roomCode').textContent = msg.room;
      show('lobby');
      break;
    case 'joined':
      S.room = msg.room;
      S.me = 1;
      break;
    case 'start':
      startGame('online');
      break;
    case 'layout':
      S.layouts[msg.team] = msg.layout;
      if (S.phase === 'build') toast('Lawan sudah siap perang!');
      maybeStartBattle();
      break;
    case 'rebuild':
      if (S.mode === 'online') enterBuild();
      break;
    case 'reset':
      resetRound(msg.starter);
      arena.applySnapshot(msg.snap);
      arena.recordKingStart();
      break;
    case 'aim':
      if (msg.team !== S.me) {
        S.aims[msg.team] = msg.aim;
        arena.setAim(msg.team, msg.aim);
      }
      break;
    case 'shot':
      S.aims[msg.team] = msg.aim;
      shoot(msg.team, msg.aim);
      break;
    case 'sync':
      if (S.phase === 'sim') {
        arena.applySnapshot(msg.snap);
        finishTurn();
      }
      break;
    case 'error':
      toast(msg.message);
      break;
    case 'peer-left':
    case 'disconnected':
      if (S.mode === 'online') {
        toast(msg.type === 'peer-left' ? 'Lawan keluar dari room.' : 'Koneksi ke server putus.');
        backToMenu();
      }
      break;
  }
}

// ---------- Alur game ----------
function startGame(mode) {
  S.mode = mode;
  S.drafts = [null, null];
  S.starter = 0;
  enterBuild();
  updateArButton();
}

// ---------- Fase membangun ----------
// Lokal: Biru membangun dulu, lalu Merah. Online: kedua pemain membangun bersamaan, tanpa melihat benteng lawan.
function enterBuild(team = S.mode === 'local' ? 0 : S.me) {
  S.phase = 'build';
  S.turn = team;
  if (team === 0 || S.mode === 'online') S.layouts = [null, null];
  arena.clearForts();
  arena.showTrajectory(null);
  arena.setCannonsVisible(false); // meriam ikut dibangun, jadi disembunyikan dulu
  builder.start(team, S.drafts[team] || []);
  if (!S.ar) setBuildCamera(team);
  show('hud');
  refreshHud();
}

function readyToFight() {
  if (S.phase !== 'build') return;
  const team = builder.team;
  const layout = builder.items.map((i) => structuredClone(i));
  if (!layout.some((i) => i.kind === 'cannon')) return toast('Taruh meriammu dulu.');
  const test = testLayout(layout);
  if (!test.ok) return toast(test.reason);

  S.drafts[team] = layout;
  S.layouts[team] = layout;
  builder.stop();
  if (S.mode === 'local') {
    if (team === 0) enterBuild(1);
    else startBattle();
    return;
  }
  net.send({ type: 'layout', team, layout });
  S.phase = 'waitBuild';
  refreshHud();
  maybeStartBattle();
}

function maybeStartBattle() {
  if (S.phase === 'waitBuild' && S.layouts[0] && S.layouts[1]) startBattle();
}

function startBattle() {
  builder.stop();
  arena.setLayouts(S.layouts);
  resetRound(S.starter);
  // pemain Biru menjadi acuan posisi awal balok
  if (S.mode === 'online' && S.me === 0) net.send({ type: 'reset', starter: S.starter, snap: arena.snapshot() });
}

function resetRound(starter) {
  arena.reset();
  S.turn = starter;
  S.phase = 'aim';
  S.aims = [
    { yaw: 0, pitch: 45, power: 11 },
    { yaw: 0, pitch: 45, power: 11 },
  ];
  arena.setAim(0, S.aims[0]);
  arena.setAim(1, S.aims[1]);
  if (!S.ar) setViewCamera(viewTeam());
  show('hud');
  refreshHud();
}

function shoot(team, aim) {
  if (S.phase !== 'aim' || team !== S.turn) return;
  S.phase = 'sim';
  arena.showTrajectory(null);
  arena.fire(team, aim);
  refreshHud();
}

arena.onSettled = () => {
  // Penembak menentukan hasil akhir; lawan menunggu pesan 'sync'.
  if (S.mode === 'local' || S.turn === S.me) {
    const snap = arena.freeze();
    if (S.mode === 'online') net.send({ type: 'sync', snap });
    finishTurn();
  } else {
    $('info').textContent = 'Menyinkronkan…';
  }
};

function finishTurn() {
  if (S.phase !== 'sim') return;
  const shooter = S.turn;
  const enemy = 1 - shooter;
  let winner = null;
  if (arena.kingDown(enemy)) winner = shooter;
  else if (arena.kingDown(shooter)) winner = enemy;

  if (winner !== null) {
    gameOver(winner);
    return;
  }
  S.turn = enemy;
  S.phase = 'aim';
  if (S.mode === 'local' && !S.ar) setViewCamera(S.turn);
  refreshHud();
}

function gameOver(winner) {
  S.phase = 'over';
  S.winner = winner;
  S.starter = 1 - winner; // yang kalah menembak duluan di ronde berikutnya
  arena.showTrajectory(null);
  const text =
    S.mode === 'online'
      ? winner === S.me
        ? 'Kamu Menang!'
        : 'Kamu Kalah'
      : `${TEAM_NAMES[winner]} Menang!`;
  $('resultText').textContent = text;
  $('resultText').style.color = '#' + new THREE.Color(TEAM_COLORS[winner]).getHexString();
  show('gameover');
}

function backToMenu() {
  net.close();
  S.mode = null;
  S.phase = 'menu';
  if (S.ar) renderer.xr.getSession()?.end();
  if (S.cam) stopCam();
  builder.stop();
  arena.setLayouts([DEFAULT_LAYOUT, DEFAULT_LAYOUT]);
  arena.reset();
  arena.showTrajectory(null);
  setViewCamera(0);
  show('menu');
}

// ---------- UI ----------
function show(name) {
  for (const id of ['menu', 'lobby', 'hud', 'gameover']) $(id).classList.toggle('hidden', id !== name);
  if (name === 'gameover') $('hud').classList.remove('hidden');
  const building = S.phase === 'build';
  $('buildPanel').classList.toggle('hidden', !building);
  $('controls').classList.toggle('hidden', building || S.phase === 'waitBuild' || name === 'gameover');
}

function refreshHud() {
  const team = S.turn;
  const color = '#' + new THREE.Color(TEAM_COLORS[team]).getHexString();
  show(S.phase === 'over' ? 'gameover' : 'hud');

  const room = S.mode === 'online' ? `Room ${S.room} · Kamu tim ${TEAM_NAMES[S.me]}` : 'Bergantian di satu perangkat';
  if (S.phase === 'build' || S.phase === 'waitBuild') {
    $('turn').textContent =
      S.phase === 'waitBuild'
        ? 'Menunggu lawan selesai membangun…'
        : S.mode === 'local'
          ? `${TEAM_NAMES[team]}: bangun bentengmu`
          : 'Bangun bentengmu';
    $('turn').style.color = S.phase === 'waitBuild' ? '#f4f4f5' : color;
    $('info').textContent =
      S.phase === 'build'
        ? S.ar || S.cam
          ? 'Tap area bentengmu untuk menaruh balok'
          : 'Klik area bentengmu untuk menaruh balok · seret untuk memutar kamera'
        : room;
    refreshBuildPanel();
    return;
  }

  let turnText;
  if (S.mode === 'local') turnText = `Giliran ${TEAM_NAMES[team]}`;
  else turnText = myTurn() ? 'Giliran kamu' : 'Giliran lawan…';
  if (S.phase === 'sim') turnText = 'Bum!';
  $('turn').textContent = turnText;
  $('turn').style.color = S.phase === 'sim' ? '#facc15' : color;

  $('info').textContent = room;

  const canAim = S.phase === 'aim' && myTurn();
  for (const id of ['yaw', 'pitch', 'power', 'fireBtn']) $(id).disabled = !canAim;
  $('controls').classList.toggle('disabled', !canAim);

  // isi slider dengan bidikan tim yang sedang giliran
  const aim = S.aims[team];
  $('yaw').value = aim.yaw;
  $('pitch').value = aim.pitch;
  $('power').value = aim.power;
  updateOutputs();
  arena.showTrajectory(canAim ? team : null, aim);
}

function updateOutputs() {
  $('yawOut').textContent = `${$('yaw').value}°`;
  $('pitchOut').textContent = `${$('pitch').value}°`;
  $('powerOut').textContent = Number($('power').value).toFixed(1);
}

function readAim() {
  return { yaw: Number($('yaw').value), pitch: Number($('pitch').value), power: Number($('power').value) };
}

for (const id of ['yaw', 'pitch', 'power']) {
  $(id).addEventListener('input', () => {
    if (S.phase !== 'aim' || !myTurn()) return;
    const aim = readAim();
    S.aims[S.turn] = aim;
    arena.setAim(S.turn, aim);
    arena.showTrajectory(S.turn, aim);
    updateOutputs();
    if (S.mode === 'online' && performance.now() - lastAimSent > 80) {
      lastAimSent = performance.now();
      net.send({ type: 'aim', team: S.me, aim });
    }
  });
}

$('fireBtn').addEventListener('click', () => {
  if (S.phase !== 'aim' || !myTurn()) return;
  const aim = readAim();
  S.aims[S.turn] = aim;
  if (S.mode === 'online') net.send({ type: 'shot', team: S.turn, aim });
  shoot(S.turn, aim);
});

$('localBtn').addEventListener('click', () => startGame('local'));

$('createBtn').addEventListener('click', async () => {
  try {
    connectingToast();
    await net.connect();
    net.send({ type: 'create' });
  } catch (e) {
    toast(e.message);
  }
});

$('joinBtn').addEventListener('click', async () => {
  const code = $('codeInput').value.trim().toUpperCase();
  if (code.length !== 4) return toast('Masukkan 4 huruf kode room.');
  try {
    connectingToast();
    await net.connect();
    net.send({ type: 'join', room: code });
  } catch (e) {
    toast(e.message);
  }
});

$('cancelBtn').addEventListener('click', backToMenu);
$('exitBtn').addEventListener('click', backToMenu);
$('menuBtn').addEventListener('click', backToMenu);

$('againBtn').addEventListener('click', () => {
  resetRound(S.starter);
  if (S.mode === 'online') net.send({ type: 'reset', starter: S.starter, snap: arena.snapshot() });
});

$('rebuildBtn').addEventListener('click', () => {
  if (S.mode === 'online') net.send({ type: 'rebuild' });
  enterBuild();
});

// ---------- Panel membangun ----------
const builder = new Builder(arena);
builder.onChange = () => refreshBuildPanel();

function refreshBuildPanel() {
  $('cntCube').textContent = builder.remaining('cube');
  $('cntPlank').textContent = builder.remaining('plank');
  $('cntKing').textContent = builder.remaining('king');
  $('cntCannon').textContent = builder.remaining('cannon');
  for (const b of document.querySelectorAll('.piece')) b.classList.toggle('active', b.dataset.kind === builder.kind);
  $('rotBtn').disabled = builder.kind !== 'plank';
  $('undoBtn').disabled = $('clearBtn').disabled = builder.items.length === 0;
  $('readyBtn').disabled = builder.remaining('king') > 0 || builder.remaining('cannon') > 0;
}

for (const b of document.querySelectorAll('.piece')) b.addEventListener('click', () => builder.setKind(b.dataset.kind));
$('rotBtn').addEventListener('click', () => builder.rotate());
$('undoBtn').addEventListener('click', () => builder.undo());
$('clearBtn').addEventListener('click', () => builder.clear());
$('defaultBtn').addEventListener('click', () => builder.loadDefault());
$('readyBtn').addEventListener('click', readyToFight);
addEventListener('keydown', (e) => {
  if (S.phase !== 'build') return;
  if (e.key === 'r' || e.key === 'R') builder.rotate();
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') builder.undo();
  if (e.key === '1') builder.setKind('cube');
  if (e.key === '2') builder.setKind('plank');
  if (e.key === '3') builder.setKind('king');
  if (e.key === '4') builder.setKind('cannon');
});

// klik (bukan seret) di kanvas = taruh balok; seret tetap untuk memutar kamera
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let downAt = null;

function setPointer(e) {
  pointer.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  downAt = { x: e.clientX, y: e.clientY };
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (S.phase !== 'build' || S.ar) return;
  setPointer(e);
  builder.hover(raycaster);
});
renderer.domElement.addEventListener('pointerleave', () => builder.hideGhost());
renderer.domElement.addEventListener('pointerup', (e) => {
  if (S.phase !== 'build' || S.ar || !downAt) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  downAt = null;
  if (moved > 6 || performance.now() - lastMultiTouch < 400) return;
  setPointer(e);
  if (!builder.place(raycaster)) builder.hover(raycaster);
});

let toastTimer;
function toast(text, ms = 2600) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// kamera lebih dekat ke area benteng sendiri saat membangun
function setBuildCamera(team) {
  const s = team === 0 ? 1 : -1;
  camera.position.set(6 * s, 15, 21 * s);
  controls.target.set(0, 0, 5.5 * s);
  controls.update();
}

function setViewCamera(team) {
  const s = team === 0 ? 1 : -1;
  camera.position.set(9 * s, 13, 24 * s);
  controls.target.set(0, 1, 0);
  controls.update();
}

// ---------- AR ----------
let hitTestSource = null;
let placed = false;
const reticle = new THREE.Mesh(
  new THREE.RingGeometry(0.04, 0.05, 32).rotateX(-Math.PI / 2),
  new THREE.MeshBasicMaterial({ color: 0xfacc15 }),
);
reticle.matrixAutoUpdate = false;
reticle.visible = false;
scene.add(reticle);
scene.add(renderer.xr.getController(0)); // arah tap layar di mode AR

// Beberapa HP melaporkan AR didukung padahal sesi AR selalu ditolak (ARCore tidak ada).
// Kalau AR pernah gagal dengan NotSupportedError, tombol AR disembunyikan di HP itu.
const AR_FAILED_KEY = 'mortArFailed';
const arKnownBroken = () => {
  try {
    return localStorage.getItem(AR_FAILED_KEY) === '1';
  } catch {
    return false;
  }
};

let arCheck = 0;
async function updateArButton() {
  const id = ++arCheck;
  const reported = !!navigator.xr && (await navigator.xr.isSessionSupported('immersive-ar').catch(() => false));
  if (id !== arCheck) return; // ada pengecekan yang lebih baru
  const ok = reported && !arKnownBroken();
  $('arBtn').classList.toggle('hidden', !ok || S.ar || S.cam);
  // Mode Kamera selalu tersedia di HP, karena laporan "AR didukung" tidak selalu benar
  camSupported = canUseCamMode();
  $('camBtn').classList.toggle('hidden', !S.cam && (!camSupported || S.ar));
  showArStatus(ok);
}

// Jelaskan di menu kenapa AR tersedia atau tidak, supaya pemain tahu harus berbuat apa.
function showArStatus(ok) {
  const ua = navigator.userAgent;
  const isAndroid = /Android/i.test(ua);
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isChrome = /Chrome\//.test(ua) && !/SamsungBrowser|EdgA|OPR|Firefox|FBAN|FBAV|Instagram|Line\/|; wv\)/i.test(ua);
  let text;
  let cls = 'warn';
  if (ok) {
    text = 'AR siap. Mulai main, lalu tekan tombol "Mode AR" di pojok kanan atas. Kalau AR gagal, pakai "Mode Kamera".';
    cls = 'ok';
  } else if (!window.isSecureContext) {
    text = 'AR butuh alamat HTTPS. Buka lewat https://mort-ar.mrifqy.com.';
  } else if (isIOS) {
    text = 'AR asli belum bisa di iPhone/iPad (Safari belum mendukung WebXR AR). Sebagai gantinya, pakai tombol "Mode Kamera" saat bermain.';
  } else if (isAndroid && !isChrome) {
    text = 'AR: buka halaman ini di aplikasi Chrome. Browser ini (Samsung Internet, browser di dalam aplikasi, dll.) belum mendukung AR.';
  } else if (isAndroid && !navigator.xr) {
    text = 'AR: Chrome di HP ini belum mendukung WebXR. Perbarui Chrome dari Play Store.';
  } else if (isAndroid) {
    text = 'AR belum tersedia di HP ini (butuh "Google Play Services for AR"). Sebagai gantinya, pakai tombol "Mode Kamera" saat bermain.';
  } else {
    text = 'AR hanya tersedia di HP Android (Chrome + ARCore). Di perangkat ini game tampil dalam 3D biasa.';
    cls = '';
  }
  const el = $('arStatus');
  el.textContent = text;
  el.className = 'ar-status ' + cls;
}

$('arBtn').addEventListener('click', startAR);
$('replaceBtn').addEventListener('click', () => {
  placed = false;
  arena.root.visible = false;
  hint('Arahkan kamera ke meja, lalu tap untuk menaruh arena.');
});

// Tap pada tombol/slider tidak dihitung sebagai tap AR untuk menaruh arena.
for (const el of document.querySelectorAll('#controls, #buildPanel, #hudButtons, .card')) {
  el.addEventListener('beforexrselect', (e) => e.preventDefault());
}

// Pesan yang bisa dipahami pemain untuk error WebXR yang umum.
function arErrorText(e) {
  const detail = `${e?.name || 'Error'}: ${e?.message || e}`;
  if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') {
    return `AR ditolak. Izinkan akses kamera untuk situs ini (ikon gembok di samping alamat > Izin > Kamera), lalu coba lagi. (${detail})`;
  }
  if (e?.name === 'NotSupportedError') {
    return `AR tidak didukung. Pastikan "Google Play Services for AR" terpasang dan terbaru di Play Store. (${detail})`;
  }
  return `AR gagal dimulai. (${detail})`;
}

async function requestArSession() {
  // Coba pengaturan lengkap dulu, lalu yang lebih longgar kalau ditolak.
  const configs = [
    { requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay'], domOverlay: { root: $('ui') } },
    { optionalFeatures: ['hit-test', 'dom-overlay'], domOverlay: { root: $('ui') } },
  ];
  let lastError;
  for (const cfg of configs) {
    try {
      return await navigator.xr.requestSession('immersive-ar', cfg);
    } catch (e) {
      console.error('requestSession gagal', cfg, e);
      lastError = e;
      if (e?.name === 'NotAllowedError' || e?.name === 'SecurityError') break; // ditolak pemain: jangan dicoba ulang
    }
  }
  throw lastError;
}

async function startAR() {
  let session;
  try {
    session = await requestArSession();
    renderer.xr.setReferenceSpaceType('local');
    await renderer.xr.setSession(session);
  } catch (e) {
    if (e?.name === 'NotSupportedError') {
      try {
        localStorage.setItem(AR_FAILED_KEY, '1');
      } catch {}
      toast('AR asli tidak didukung HP ini (ARCore tidak tersedia). Pakai tombol "Mode Kamera" sebagai gantinya.', 8000);
      updateArButton();
    } else {
      toast(arErrorText(e), 9000);
    }
    return;
  }
  S.ar = true;

  scene.background = null;
  table.visible = false;
  controls.enabled = false;
  arena.root.visible = false;
  placed = false;
  setShadowScale(AR_SCALE);

  try {
    const viewer = await session.requestReferenceSpace('viewer');
    hitTestSource = await session.requestHitTestSource({ space: viewer });
  } catch (e) {
    // tanpa hit-test: arena ditaruh di depan kamera saat layar di-tap
    console.warn('hit-test tidak tersedia', e);
    hitTestSource = null;
  }
  session.addEventListener('select', onXRSelect);
  session.addEventListener('end', endAR);

  $('arBtn').classList.add('hidden');
  $('replaceBtn').classList.remove('hidden');
  $('aimModeBtn').classList.remove('hidden');
  $('gestureLayer').classList.remove('hidden');
  hint(
    hitTestSource
      ? 'Arahkan kamera ke meja, lalu tap untuk menaruh arena.'
      : 'Deteksi meja tidak tersedia. Pegang HP di atas meja, lalu tap untuk menaruh arena di depanmu.',
  );
}

function onXRSelect() {
  if (gesture || performance.now() - lastMultiTouch < 400) return; // bagian dari gestur dua jari
  if (!placed) return placeArena();
  // setelah arena ditaruh, tap di fase membangun menaruh balok di titik yang ditunjuk
  if (S.phase === 'build') {
    raycaster.setFromXRController(renderer.xr.getController(0));
    builder.place(raycaster);
  }
}

function placeArena() {
  if (placed) return;
  const camMatrix = renderer.xr.getCamera().matrixWorld;
  const cam = new THREE.Vector3().setFromMatrixPosition(camMatrix);
  let pos;
  if (hitTestSource) {
    if (!reticle.visible) return;
    pos = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
  } else {
    // cadangan tanpa deteksi permukaan: 60 cm di depan dan 40 cm di bawah kamera
    const fwd = new THREE.Vector3(0, 0, -1).transformDirection(camMatrix);
    fwd.y = 0;
    fwd.normalize();
    pos = cam.clone().addScaledVector(fwd, 0.6);
    pos.y -= 0.4;
  }
  // putar arena supaya benteng kita menghadap ke pemain
  const angle = Math.atan2(cam.x - pos.x, cam.z - pos.z) - (viewTeam() === 0 ? 0 : Math.PI);
  arena.root.position.copy(pos);
  arena.root.rotation.set(0, angle, 0);
  arena.root.scale.setScalar(AR_SCALE);
  setShadowScale(AR_SCALE);
  arena.root.visible = true;
  reticle.visible = false;
  placed = true;
  hint(null);
}

function endAR() {
  S.ar = false;
  hitTestSource = null;
  scene.background = BG;
  table.visible = true;
  controls.enabled = true;
  arena.root.position.set(0, 0, 0);
  arena.root.rotation.set(0, 0, 0);
  arena.root.scale.setScalar(1);
  arena.root.visible = true;
  reticle.visible = false;
  setShadowScale(1);
  if (S.phase === 'build') setBuildCamera(S.turn);
  else setViewCamera(viewTeam());
  $('replaceBtn').classList.add('hidden');
  $('aimModeBtn').classList.add('hidden');
  $('gestureLayer').classList.add('hidden');
  $('crosshair').classList.add('hidden');
  hint(null);
  updateArButton();
}

// ---------- AR: bidik dengan HP ----------
// Tanda + di tengah layar menunjuk sasaran; arah meriam otomatis mengikuti titik itu.
S.phoneAim = true;
$('aimModeBtn').addEventListener('click', () => {
  S.phoneAim = !S.phoneAim;
  $('aimModeBtn').textContent = S.phoneAim ? 'Bidik: HP' : 'Bidik: Slider';
  refreshHud();
});

const aimRay = new THREE.Raycaster();
function phoneAimStep() {
  const active = ((S.ar && placed) || S.cam) && S.phoneAim && S.phase === 'aim' && myTurn();
  $('crosshair').classList.toggle('hidden', !active);
  $('yaw').disabled = active || !(S.phase === 'aim' && myTurn());
  if (!active) return;

  const m = S.ar ? renderer.xr.getCamera().matrixWorld : camera.matrixWorld;
  const origin = new THREE.Vector3().setFromMatrixPosition(m);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(m);
  aimRay.set(origin, dir);
  const targets = [...arena.boardMeshes, ...arena.entities.filter((e) => !e.gone).map((e) => e.mesh)];
  const hit = aimRay.intersectObjects(targets, false)[0];
  if (!hit) return;

  const p = arena.root.worldToLocal(hit.point.clone());
  const c = arena.cannons[S.turn].group.position;
  const dx = p.x - c.x;
  const dz = p.z - c.z;
  // kebalikan dari Arena.aimDir: tim 0 menghadap -z, tim 1 menghadap +z
  const yawRad = S.turn === 0 ? Math.atan2(dx, -dz) : Math.atan2(-dx, dz);
  const yaw = Math.round(Math.max(-60, Math.min(60, (yawRad * 180) / Math.PI)));
  const aim = S.aims[S.turn];
  if (aim.yaw === yaw) return;
  aim.yaw = yaw;
  $('yaw').value = yaw;
  updateOutputs();
  arena.setAim(S.turn, aim);
  arena.showTrajectory(S.turn, aim);
  if (S.mode === 'online' && performance.now() - lastAimSent > 80) {
    lastAimSent = performance.now();
    net.send({ type: 'aim', team: S.me, aim: { ...aim } });
  }
}

// ---------- AR: gestur dua jari ----------
// Cubit untuk mengubah ukuran arena, putar dua jari untuk memutarnya.
let gesture = null;
let lastMultiTouch = 0;
const touchInfo = (t) => {
  const [a, b] = [t[0], t[1]];
  return { dist: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY), angle: Math.atan2(b.clientY - a.clientY, b.clientX - a.clientX) };
};
const gl = $('gestureLayer');
gl.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2 && placed) {
    gesture = { ...touchInfo(e.touches), scale: arena.root.scale.x, rot: arena.root.rotation.y };
    lastMultiTouch = performance.now();
  }
});
gl.addEventListener('touchmove', (e) => {
  if (!gesture || e.touches.length !== 2) return;
  e.preventDefault();
  const now = touchInfo(e.touches);
  const scale = Math.min(AR_SCALE * 3, Math.max(AR_SCALE * 0.4, gesture.scale * (now.dist / gesture.dist)));
  arena.root.scale.setScalar(scale);
  arena.root.rotation.y = gesture.rot - (now.angle - gesture.angle);
  setShadowScale(scale);
  lastMultiTouch = performance.now();
}, { passive: false });
gl.addEventListener('touchend', (e) => {
  if (gesture) lastMultiTouch = performance.now();
  if (e.touches.length < 2) gesture = null;
});

// ---------- Mode Kamera (cadangan untuk HP tanpa ARCore) ----------
// Kamera belakang jadi latar, arena digambar di atasnya. Giroskop memutar kamera virtual,
// jadi memiringkan/memutar HP sama dengan melihat ke sekeliling arena. Arena tidak menempel
// di meja sungguhan (itu butuh ARCore), tapi pengalamannya mirip AR.
let camSupported = false;
let camStream = null;
let gyro = null; // { alpha, beta, gamma } terakhir, dalam radian
let gyroSeenAt = 0;
let camZoom = 1;
const camPan = new THREE.Vector3();
let camYawOffset = null; // diisi ulang tiap kali "Tengahkan"
let camTeam = null;
const camQ = new THREE.Quaternion();
const camEuler = new THREE.Euler();
const Q_SCREEN = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // kamera melihat keluar dari belakang HP
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function canUseCamMode() {
  const touch = navigator.maxTouchPoints > 0 || 'ontouchstart' in window;
  return touch && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
}

function onDeviceOrientation(e) {
  if (e.alpha == null && e.beta == null) return;
  const d = Math.PI / 180;
  gyro = { alpha: (e.alpha || 0) * d, beta: (e.beta || 0) * d, gamma: (e.gamma || 0) * d };
  gyroSeenAt = performance.now();
}

function deviceQuaternion(out) {
  const orient = ((screen.orientation?.angle ?? window.orientation ?? 0) * Math.PI) / 180;
  camEuler.set(gyro.beta, gyro.alpha, -gyro.gamma, 'YXZ');
  out.setFromEuler(camEuler);
  out.multiply(Q_SCREEN);
  out.multiply(new THREE.Quaternion().setFromAxisAngle(Z_AXIS, -orient));
  return out;
}

// sudut hadap (di sumbu Y) dari sebuah orientasi; kalau HP menghadap lurus ke bawah, pakai arah atas HP
function headingOf(q) {
  const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
  if (Math.hypot(f.x, f.z) < 0.35) f.copy(new THREE.Vector3(0, 1, 0).applyQuaternion(q));
  return Math.atan2(-f.x, -f.z);
}

function camView() {
  const team = viewTeam();
  const s = team === 0 ? 1 : -1;
  const build = S.phase === 'build' || S.phase === 'waitBuild';
  const focus = new THREE.Vector3(0, build ? 0 : 1, build ? 5.5 * s : 0);
  const offset = build ? new THREE.Vector3(0, 14, 15 * s) : new THREE.Vector3(0, 13, 24 * s);
  const pos = focus.clone().addScaledVector(offset, camZoom).add(camPan);
  return { team, focus: focus.add(camPan), pos };
}

function recenterCam() {
  camYawOffset = null;
  camPan.set(0, 0, 0);
}

function camStep() {
  const v = camView();
  if (camTeam !== v.team) {
    camTeam = v.team;
    recenterCam();
  }
  camera.position.copy(v.pos);
  const gyroLive = gyro && performance.now() - gyroSeenAt < 1500;
  if (!gyroLive) {
    camera.lookAt(v.focus);
    return;
  }
  deviceQuaternion(camQ);
  if (camYawOffset === null) {
    const dir = v.focus.clone().sub(v.pos);
    camYawOffset = Math.atan2(-dir.x, -dir.z) - headingOf(camQ);
  }
  camera.quaternion.setFromAxisAngle(Y_AXIS, camYawOffset).multiply(camQ);
}

async function startCam() {
  // iPhone: izin sensor gerak harus diminta langsung dari tap tombol
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      await DeviceOrientationEvent.requestPermission();
    }
  } catch (e) {
    console.warn('izin sensor gerak ditolak', e);
  }
  try {
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
  } catch (e) {
    const denied = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
    toast(
      denied
        ? 'Kamera ditolak. Izinkan kamera untuk situs ini (ikon di samping alamat > Izin > Kamera), lalu coba lagi.'
        : `Kamera tidak bisa dibuka. (${e?.name || 'Error'}: ${e?.message || e})`,
      8000,
    );
    return;
  }
  const video = $('camVideo');
  video.srcObject = camStream;
  video.classList.remove('hidden');
  video.play().catch(() => {});

  S.cam = true;
  scene.background = null;
  renderer.setClearColor(0x000000, 0);
  table.visible = false;
  controls.enabled = false;
  camZoom = innerWidth < innerHeight ? 1.9 : 1.2; // layar berdiri: mundur supaya kamera di belakangnya kelihatan
  camTeam = null;
  recenterCam();
  addEventListener('deviceorientation', onDeviceOrientation);

  $('camBtn').textContent = 'Tutup Kamera';
  $('arBtn').classList.add('hidden');
  $('recenterBtn').classList.remove('hidden');
  $('aimModeBtn').classList.remove('hidden');
  refreshHud();
  setTimeout(() => {
    if (!S.cam) return;
    if (gyro && performance.now() - gyroSeenAt < 1500) {
      toast('Miringkan dan putar HP untuk melihat sekeliling. Cubit dua jari untuk zoom, geser dua jari untuk memindahkan.', 6000);
    } else {
      toast('Sensor gerak tidak terbaca, jadi tampilan tidak mengikuti gerakan HP. Cubit dua jari untuk zoom.', 6000);
    }
  }, 1200);
}

function stopCam() {
  S.cam = false;
  removeEventListener('deviceorientation', onDeviceOrientation);
  gyro = null;
  camStream?.getTracks().forEach((t) => t.stop());
  camStream = null;
  const video = $('camVideo');
  video.srcObject = null;
  video.classList.add('hidden');
  scene.background = BG;
  table.visible = true;
  controls.enabled = true;
  $('camBtn').textContent = 'Mode Kamera';
  $('recenterBtn').classList.add('hidden');
  $('aimModeBtn').classList.add('hidden');
  $('crosshair').classList.add('hidden');
  if (S.phase === 'build') setBuildCamera(S.turn);
  else setViewCamera(viewTeam());
  updateArButton();
  refreshHud();
}

$('camBtn').addEventListener('click', () => (S.cam ? stopCam() : startCam()));
$('recenterBtn').addEventListener('click', () => {
  recenterCam();
  toast('Arena ditengahkan ke arah HP sekarang.');
});

// gestur dua jari di Mode Kamera: cubit = zoom, geser = pindahkan arena
let camGesture = null;
const touchMid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
renderer.domElement.addEventListener('touchstart', (e) => {
  if (!S.cam || e.touches.length !== 2) return;
  camGesture = { dist: touchInfo(e.touches).dist, zoom: camZoom, mid: touchMid(e.touches) };
  lastMultiTouch = performance.now();
});
renderer.domElement.addEventListener('touchmove', (e) => {
  if (!S.cam || !camGesture || e.touches.length !== 2) return;
  e.preventDefault();
  const now = touchInfo(e.touches);
  camZoom = Math.min(3, Math.max(0.45, camGesture.zoom * (camGesture.dist / now.dist)));
  const mid = touchMid(e.touches);
  const dx = mid.x - camGesture.mid.x;
  const dy = mid.y - camGesture.mid.y;
  camGesture.mid = mid;
  // geser sejajar meja, mengikuti arah pandang kamera
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion).setY(0).normalize();
  const fwd = new THREE.Vector3(right.z, 0, -right.x);
  const k = 0.035 * camZoom;
  camPan.addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
  if (camPan.length() > 14) camPan.setLength(14);
  lastMultiTouch = performance.now();
}, { passive: false });
renderer.domElement.addEventListener('touchend', (e) => {
  if (camGesture) lastMultiTouch = performance.now();
  if (e.touches.length < 2) camGesture = null;
});

function hint(text) {
  $('hint').textContent = text || '';
  $('hint').classList.toggle('hidden', !text);
}

// ---------- Loop ----------
const clock = new THREE.Clock();
renderer.setAnimationLoop((_, frame) => {
  const dt = clock.getDelta();
  arena.update(dt);
  arena.syncMeshes();

  if (frame && hitTestSource && !placed) {
    const hits = frame.getHitTestResults(hitTestSource);
    if (hits.length) {
      const pose = hits[0].getPose(renderer.xr.getReferenceSpace());
      reticle.visible = true;
      reticle.matrix.fromArray(pose.transform.matrix);
    } else {
      reticle.visible = false;
    }
  }
  if (S.ar) phoneAimStep();
  else if (S.cam) {
    camStep();
    phoneAimStep();
  } else controls.update();
  renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

function connectingToast() {
  toast(usingRemoteServer ? 'Menghubungkan ke server… (bisa sampai 1 menit kalau server baru bangun)' : 'Menghubungkan…');
}

setViewCamera(0);
updateArButton();
wakeServer();

// untuk debugging dari console browser
window.__perang = { S, arena, camera, builder, startCam, stopCam };
