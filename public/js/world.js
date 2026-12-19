// Arena: papan permainan, dua benteng, dua meriam, dan simulasi fisika (cannon-es).
// Satuan dunia: 1 unit = 1 balok. Di mode AR seluruh arena diperkecil (lihat AR_SCALE di main.js).
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export const TEAM_COLORS = [0x3b82f6, 0xef4444];
export const TEAM_NAMES = ['Biru', 'Merah'];

const STEP = 1 / 60;
const GRAVITY = 20;
const FORT_Z = 8; // jarak pusat benteng dari tengah arena
const BALL_MASS = 2.5;
const BOARD = { w: 12, l: 24 }; // lebar (x) dan panjang (z) papan

// Susunan benteng dalam koordinat lokal tim: musuh ada di arah -z, pusat benteng di (0, 0, 0).
// r = 1 berarti balok diputar 90 derajat.
export const DEFAULT_LAYOUT = [
  // tembok depan, 2 lapis
  ...[0.5, 1.5].flatMap((y) => [-1.5, -0.5, 0.5, 1.5].map((x) => ({ kind: 'cube', p: [x, y, -2], r: 0 }))),
  { kind: 'plank', p: [0, 2.25, -2], r: 0 },
  // dua menara
  ...[-3, 3].flatMap((x) => [0.5, 1.5, 2.5].map((y) => ({ kind: 'cube', p: [x, y, 0], r: 0 }))),
  // tiang dan raja
  { kind: 'cube', p: [0, 0.5, 1.5], r: 0 },
  { kind: 'king', p: [0, 1.5, 1.5], r: 0 },
  // meriam di depan tembok
  { kind: 'cannon', p: [0, 0, -4.5], r: 0 },
];

// Jatah balok saat membangun, dan area tempat boleh membangun (koordinat lokal tim).
// Area bangun = seluruh separuh papan milik tim, kecuali sedikit jarak dari garis tengah.
export const BUDGET = { cube: 16, plank: 4, king: 1, cannon: 1 };
export const BUILD_ZONE = { x: 5.5, zMin: -7.5, zMax: 3.5, maxHeight: 7 };
const CANNON_HALF = [1, 0.6, 1]; // tapak meriam: tidak boleh ditumpuki balok

const SHAPES = {
  cube: { mass: 1, half: [0.5, 0.5, 0.5], shape: () => new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5)), geo: () => new THREE.BoxGeometry(1, 1, 1) },
  plank: { mass: 1.5, half: [2, 0.25, 0.5], shape: () => new CANNON.Box(new CANNON.Vec3(2, 0.25, 0.5)), geo: () => new THREE.BoxGeometry(4, 0.5, 1) },
  king: { mass: 0.6, half: [0.35, 0.5, 0.35], shape: () => new CANNON.Cylinder(0.35, 0.35, 1, 12), geo: () => new THREE.CylinderGeometry(0.35, 0.35, 1, 20) },
};

const deg = (d) => (d * Math.PI) / 180;

// Setengah ukuran balok (x, y, z) setelah diputar.
export function halfExtents(kind, r = 0) {
  if (kind === 'cannon') return CANNON_HALF;
  const [hx, hy, hz] = SHAPES[kind].half;
  return r ? [hz, hy, hx] : [hx, hy, hz];
}

// Koordinat lokal tim -> koordinat arena, dan sebaliknya.
export function toArena(team, [x, y, z]) {
  return team === 0 ? [x, y, FORT_Z + z] : [-x, y, -FORT_Z - z];
}
export function fromArena(team, [x, y, z]) {
  return team === 0 ? [x, y, z - FORT_Z] : [-x, y, -FORT_Z - z];
}

// Meriam: alas + laras yang bisa diputar (pivot). Laras awalnya menghadap musuh.
export function cannonMesh(team) {
  const group = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.8, 0.5, 20), new THREE.MeshStandardMaterial({ color: 0x3f3f46, roughness: 0.6 }));
  base.position.y = 0.25;
  base.castShadow = true;
  group.add(base);

  const pivot = new THREE.Group();
  pivot.position.y = 0.7;
  const barrel = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.3, 1.6, 16),
    new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], metalness: 0.3, roughness: 0.4 }),
  );
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.8;
  barrel.castShadow = true;
  pivot.add(barrel);
  pivot.rotation.y = team === 0 ? Math.PI : 0;
  group.add(pivot);
  return { group, pivot };
}

export function pieceMesh(kind, team) {
  if (kind === 'cannon') return cannonMesh(team).group;
  let material;
  if (kind === 'king') {
    material = new THREE.MeshStandardMaterial({ color: 0xfacc15, metalness: 0.5, roughness: 0.3, emissive: 0x3a2a00 });
  } else {
    const c = new THREE.Color(TEAM_COLORS[team]).lerp(new THREE.Color(0xd6b48a), kind === 'plank' ? 0.55 : 0.4);
    material = new THREE.MeshStandardMaterial({ color: c, roughness: 0.8 });
  }
  const mesh = new THREE.Mesh(SHAPES[kind].geo(), material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  if (kind === 'king') {
    const crown = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.4, 5), new THREE.MeshStandardMaterial({ color: TEAM_COLORS[team], metalness: 0.4, roughness: 0.4 }));
    crown.position.y = 0.7;
    crown.castShadow = true;
    mesh.add(crown);
  }
  return mesh;
}

function makeBody(kind, team, item) {
  const body = new CANNON.Body({ mass: SHAPES[kind].mass, shape: SHAPES[kind].shape() });
  const [x, y, z] = toArena(team, item.p);
  body.position.set(x, y, z);
  if (item.r) body.quaternion.setFromEuler(0, Math.PI / 2, 0);
  body.sleepSpeedLimit = 0.2;
  body.sleepTimeLimit = 0.4;
  body.linearDamping = 0.05;
  body.angularDamping = 0.1;
  return body;
}

function newWorld() {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -GRAVITY, 0) });
  world.allowSleep = true;
  world.solver.iterations = 20;
  world.defaultContactMaterial.friction = 0.6;
  world.defaultContactMaterial.restitution = 0.05;
  const ground = new CANNON.Body({ mass: 0, shape: new CANNON.Box(new CANNON.Vec3(BOARD.w / 2, 0.5, BOARD.l / 2)) });
  ground.position.set(0, -0.5, 0);
  world.addBody(ground);
  return world;
}

function isDown(body, startY) {
  const up = body.quaternion.vmult(new CANNON.Vec3(0, 1, 0));
  const tilt = Math.acos(Math.min(1, Math.max(-1, up.y)));
  return body.position.y < startY - 0.6 || tilt > deg(50);
}

// Uji apakah benteng berdiri sendiri tanpa ditembak: raja tidak boleh jatuh.
export function testLayout(layout) {
  const world = newWorld();
  let king = null;
  let startY = 0;
  for (const item of layout) {
    if (item.kind === 'cannon') continue;
    const body = makeBody(item.kind, 0, item);
    world.addBody(body);
    if (item.kind === 'king') {
      king = body;
      startY = item.p[1];
    }
  }
  if (!king) return { ok: false, reason: 'Taruh rajamu dulu.' };
  for (let i = 0; i < 180; i++) world.step(STEP);
  if (king.position.y < -1 || isDown(king, startY)) return { ok: false, reason: 'Rajamu jatuh sendiri! Perkuat bentengmu.' };
  return { ok: true };
}

export class Arena {
  constructor() {
    this.root = new THREE.Group();
    this.entities = [];
    this.kings = [null, null];
    this.ball = null;
    this.simulating = false;
    this.onSettled = null;
    this.acc = 0;
    this.layouts = [DEFAULT_LAYOUT, DEFAULT_LAYOUT];
    this.boardMeshes = [];

    this.world = newWorld();

    this._buildBoard();
    this.cannons = [this._buildCannon(0), this._buildCannon(1)];
    this.reset();
  }

  // ---------- Bangunan statis ----------
  _buildBoard() {
    const board = new THREE.Group();
    for (let team = 0; team < 2; team++) {
      const half = new THREE.Mesh(
        new THREE.BoxGeometry(BOARD.w, 0.3, BOARD.l / 2),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(TEAM_COLORS[team]).lerp(new THREE.Color(0x2a2d36), 0.82), roughness: 0.9 }),
      );
      half.position.set(0, -0.15, team === 0 ? BOARD.l / 4 : -BOARD.l / 4);
      half.receiveShadow = true;
      half.userData.team = team;
      board.add(half);
      this.boardMeshes.push(half);
    }
    const line = new THREE.Mesh(new THREE.BoxGeometry(BOARD.w, 0.02, 0.12), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 }));
    line.position.y = 0.01;
    board.add(line);
    this.root.add(board);
  }

  _buildCannon(team) {
    const color = TEAM_COLORS[team];
    const { group, pivot } = cannonMesh(team);
    this.root.add(group);

    // garis prediksi lintasan
    const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color, dashSize: 0.3, gapSize: 0.2 }));
    line.visible = false;
    this.root.add(line);

    return { group, pivot, line };
  }

  // ---------- Benteng ----------
  setLayouts(layouts) {
    this.layouts = layouts;
  }

  // Hapus semua balok (dipakai saat fase membangun).
  clearForts() {
    this.simulating = false;
    this._removeBall();
    for (const e of this.entities) {
      if (!e.gone) this.world.removeBody(e.body);
      this.root.remove(e.mesh);
    }
    this.entities = [];
    this.kings = [null, null];
  }

  setCannonsVisible(v) {
    for (const c of this.cannons) c.group.visible = v;
  }

  reset() {
    this.clearForts();
    for (let team = 0; team < 2; team++) {
      const layout = this.layouts[team];
      const cannon = layout.find((i) => i.kind === 'cannon') || DEFAULT_LAYOUT.find((i) => i.kind === 'cannon');
      const [cx, , cz] = toArena(team, cannon.p);
      this.cannons[team].group.position.set(cx, 0, cz);
      for (const item of layout) if (item.kind !== 'cannon') this._addEntity(team, item);
    }
    this.setCannonsVisible(true);
    // biarkan tumpukan balok mengendap dulu, lalu bekukan
    for (let i = 0; i < 120; i++) this.world.step(STEP);
    this.freeze();
    this.recordKingStart();
  }

  // Simpan tinggi awal raja; raja dianggap jatuh kalau turun jauh dari tinggi ini.
  recordKingStart() {
    for (const k of this.kings) if (k && !k.gone) k.startY = k.body.position.y;
  }

  _addEntity(team, item) {
    const body = makeBody(item.kind, team, item);
    this.world.addBody(body);
    const mesh = pieceMesh(item.kind, team);
    this.root.add(mesh);

    const ent = { body, mesh, kind: item.kind, team, gone: false };
    this.entities.push(ent);
    if (item.kind === 'king') this.kings[team] = ent;
  }

  _removeEntity(e) {
    if (e.gone) return;
    e.gone = true;
    this.world.removeBody(e.body);
    e.mesh.visible = false;
  }

  // ---------- Meriam ----------
  aimDir(team, yaw, pitch) {
    const s = team === 0 ? 1 : -1;
    const y = deg(yaw);
    const p = deg(pitch);
    return new THREE.Vector3(s * Math.sin(y) * Math.cos(p), Math.sin(p), -s * Math.cos(y) * Math.cos(p));
  }

  muzzle(team, dir) {
    const c = this.cannons[team];
    return c.group.position.clone().add(c.pivot.position).addScaledVector(dir, 1.6);
  }

  setAim(team, { yaw, pitch }) {
    const dir = this.aimDir(team, yaw, pitch);
    this.cannons[team].pivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
  }

  showTrajectory(team, aim) {
    this.cannons.forEach((c, i) => (c.line.visible = i === team));
    if (team == null) return;
    const dir = this.aimDir(team, aim.yaw, aim.pitch);
    const v = dir.multiplyScalar(aim.power);
    const start = this.muzzle(team, dir.clone().normalize());
    // waktu sampai menyentuh papan, lalu tampilkan hanya 40% awal supaya tetap butuh feeling
    const tGround = (v.y + Math.sqrt(v.y * v.y + 2 * GRAVITY * start.y)) / GRAVITY;
    const tShow = tGround * 0.4;
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const t = (tShow * i) / 24;
      pts.push(new THREE.Vector3(start.x + v.x * t, start.y + v.y * t - 0.5 * GRAVITY * t * t, start.z + v.z * t));
    }
    const line = this.cannons[team].line;
    line.geometry.setFromPoints(pts);
    line.computeLineDistances();
  }

  fire(team, aim) {
    this._removeBall();
    this.setAim(team, aim);
    const dir = this.aimDir(team, aim.yaw, aim.pitch);
    const body = new CANNON.Body({ mass: BALL_MASS, shape: new CANNON.Sphere(0.3) });
    const start = this.muzzle(team, dir);
    body.position.set(start.x, start.y, start.z);
    body.velocity.set(dir.x * aim.power, dir.y * aim.power, dir.z * aim.power);
    body.linearDamping = 0.01;
    body.allowSleep = false;
    this.world.addBody(body);

    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 20, 14), new THREE.MeshStandardMaterial({ color: 0x18181b, metalness: 0.6, roughness: 0.3 }));
    mesh.castShadow = true;
    this.root.add(mesh);
    this.ball = { body, mesh };

    this.acc = 0;
    this.simSteps = 0;
    this.calmSteps = 0;
    this.simulating = true;
  }

  _removeBall() {
    if (!this.ball) return;
    this.world.removeBody(this.ball.body);
    this.root.remove(this.ball.mesh);
    this.ball = null;
  }

  // ---------- Simulasi ----------
  update(dt) {
    if (!this.simulating) return;
    this.acc += Math.min(dt, 0.1);
    while (this.acc >= STEP && this.simulating) {
      this.acc -= STEP;
      this._simStep();
    }
  }

  _simStep() {
    this.world.step(STEP);
    this.simSteps++;

    for (const e of this.entities) {
      if (!e.gone && e.body.position.y < -6) this._removeEntity(e);
    }
    if (this.ball && this.ball.body.position.y < -6) this._removeBall();

    const calm = this.entities.every(
      (e) =>
        e.gone ||
        e.body.sleepState === CANNON.Body.SLEEPING ||
        (e.body.velocity.lengthSquared() < 0.04 && e.body.angularVelocity.lengthSquared() < 0.09),
    );
    const ballCalm = !this.ball || this.ball.body.velocity.lengthSquared() < 0.09;
    this.calmSteps = this.simSteps > 60 && calm && ballCalm ? this.calmSteps + 1 : 0;

    if (this.calmSteps >= 30 || this.simSteps >= 60 * 8) {
      this.simulating = false;
      this.onSettled?.();
    }
  }

  syncMeshes() {
    for (const e of this.entities) {
      if (e.gone) continue;
      e.mesh.position.copy(e.body.position);
      e.mesh.quaternion.copy(e.body.quaternion);
    }
    if (this.ball) this.ball.mesh.position.copy(this.ball.body.position);
  }

  // Posisi semua balok, untuk dikirim ke lawan setelah tembakan selesai.
  snapshot() {
    return this.entities.map((e) => {
      if (e.gone) return null;
      const { position: p, quaternion: q } = e.body;
      return [p.x, p.y, p.z, q.x, q.y, q.z, q.w];
    });
  }

  applySnapshot(snap) {
    this.simulating = false;
    this._removeBall();
    snap.forEach((s, i) => {
      const e = this.entities[i];
      if (!e) return;
      if (!s) {
        this._removeEntity(e);
        return;
      }
      if (e.gone) {
        e.gone = false;
        e.mesh.visible = true;
        this.world.addBody(e.body);
      }
      e.body.position.set(s[0], s[1], s[2]);
      e.body.quaternion.set(s[3], s[4], s[5], s[6]);
      e.body.velocity.setZero();
      e.body.angularVelocity.setZero();
      e.body.sleep();
    });
    this.syncMeshes();
  }

  // Hentikan semua gerakan; kedua pemain mulai giliran berikut dari keadaan yang sama persis.
  freeze() {
    const snap = this.snapshot();
    this.applySnapshot(snap);
    return snap;
  }

  // Raja kalah jika turun jauh dari posisi awalnya, terguling, atau jatuh dari papan.
  kingDown(team) {
    const k = this.kings[team];
    if (!k || k.gone) return true;
    return isDown(k.body, k.startY ?? k.body.position.y);
  }
}
