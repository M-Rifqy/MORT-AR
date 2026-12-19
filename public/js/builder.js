// Editor benteng: pemain menaruh balok di area bentengnya sebelum perang.
// Balok "dijatuhkan" ke kolom yang ditunjuk: ia mendarat di atas balok tertinggi di bawahnya.
import * as THREE from 'three';
import { BUDGET, BUILD_ZONE, DEFAULT_LAYOUT, TEAM_COLORS, fromArena, halfExtents, pieceMesh, toArena } from './world.js';

const EPS = 0.01;
const snap = (v) => Math.round(v * 2) / 2;

export class Builder {
  constructor(arena) {
    this.arena = arena;
    this.group = new THREE.Group();
    this.group.visible = false;
    arena.root.add(this.group);

    this.team = 0;
    this.items = [];
    this.meshes = [];
    this.kind = 'cube';
    this.rot = 0;
    this.onChange = null;

    this.zone = new THREE.Mesh(
      new THREE.PlaneGeometry(BUILD_ZONE.x * 2, BUILD_ZONE.zMax - BUILD_ZONE.zMin).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.08, depthWrite: false }),
    );
    this.zoneEdge = new THREE.LineSegments(
      new THREE.EdgesGeometry(this.zone.geometry),
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }),
    );
    this.group.add(this.zone, this.zoneEdge);

    this.ghost = null;
    this.ghostItem = null;
  }

  start(team, items = []) {
    this.team = team;
    this.clear(false);
    for (const it of items) this._add(structuredClone(it), false);
    const [x, , z] = toArena(team, [0, 0, (BUILD_ZONE.zMin + BUILD_ZONE.zMax) / 2]);
    this.zone.position.set(x, 0.02, z);
    this.zoneEdge.position.copy(this.zone.position);
    this.zoneEdge.material.color.set(TEAM_COLORS[team]);
    this.group.visible = true;
    this._makeGhost();
    this._changed();
  }

  stop() {
    this.group.visible = false;
    this.clear(false);
  }

  remaining(kind) {
    return BUDGET[kind] - this.items.filter((i) => i.kind === kind).length;
  }

  setKind(kind) {
    this.kind = kind;
    this._makeGhost();
    this._changed();
  }

  rotate() {
    this.rot = 1 - this.rot;
    this._makeGhost();
    this._changed();
  }

  undo() {
    if (!this.items.length) return;
    this.items.pop();
    this.group.remove(this.meshes.pop());
    this._changed();
  }

  clear(notify = true) {
    for (const m of this.meshes) this.group.remove(m);
    this.items = [];
    this.meshes = [];
    if (notify) this._changed();
  }

  loadDefault() {
    this.clear(false);
    for (const it of DEFAULT_LAYOUT) this._add(structuredClone(it), false);
    this._changed();
  }

  // ---------- Penempatan ----------
  // Hitung posisi balok dari hasil raycast. Mengembalikan { item, valid } atau null.
  _placement(hit) {
    if (!hit) return null;
    const root = this.arena.root;
    const p = root.worldToLocal(hit.point.clone());
    // dorong sedikit keluar dari permukaan yang kena, supaya klik di sisi balok menaruh di sebelahnya
    if (hit.face && hit.object !== this.zone && !this.arena.boardMeshes.includes(hit.object)) {
      const n = hit.face.normal.clone().applyQuaternion(hit.object.quaternion);
      if (n.y < 0.7) p.addScaledVector(n, 0.5);
    }
    const [lx, , lz] = fromArena(this.team, [p.x, p.y, p.z]);
    const r = this.kind === 'plank' ? this.rot : 0;
    const [hx, hy, hz] = halfExtents(this.kind, r);
    const x = snap(lx);
    const z = snap(lz);

    // cari permukaan tertinggi di bawah tapak balok baru
    let base = 0;
    let blocked = false;
    for (const it of this.items) {
      const [ix, iy, iz] = it.p;
      const [jx, jy, jz] = halfExtents(it.kind, it.r);
      if (Math.abs(ix - x) < hx + jx - EPS && Math.abs(iz - z) < hz + jz - EPS) {
        base = Math.max(base, iy + jy);
        // meriam tidak boleh ditumpuki, dan meriam harus di papan yang kosong
        if (it.kind === 'cannon' || this.kind === 'cannon') blocked = true;
      }
    }
    const y = this.kind === 'cannon' ? 0 : base + hy;
    const item = { kind: this.kind, p: [x, y, z], r };
    const inZone =
      Math.abs(x) + hx <= BUILD_ZONE.x + EPS && z - hz >= BUILD_ZONE.zMin - EPS && z + hz <= BUILD_ZONE.zMax + EPS;
    const valid = inZone && !blocked && base + 2 * hy <= BUILD_ZONE.maxHeight && this.remaining(this.kind) > 0;
    return { item, valid };
  }

  _targets() {
    return [...this.arena.boardMeshes.filter((m) => m.userData.team === this.team), ...this.meshes];
  }

  _hit(raycaster) {
    return raycaster.intersectObjects(this._targets(), false)[0] || null;
  }

  hover(raycaster) {
    const res = this._placement(this._hit(raycaster));
    this.ghostItem = res;
    if (!this.ghost) return;
    this.ghost.visible = !!res;
    if (!res) return;
    this._position(this.ghost, res.item);
    this.ghost.traverse((o) => {
      if (o.material) o.material.color.set(res.valid ? 0xffffff : 0xff4d4d);
    });
  }

  hideGhost() {
    if (this.ghost) this.ghost.visible = false;
  }

  place(raycaster) {
    const res = this._placement(this._hit(raycaster));
    if (!res || !res.valid) return false;
    this._add(res.item);
    this.hover(raycaster);
    return true;
  }

  _add(item, notify = true) {
    const mesh = pieceMesh(item.kind, this.team);
    this._position(mesh, item);
    this.group.add(mesh);
    this.items.push(item);
    this.meshes.push(mesh);
    if (notify) this._changed();
  }

  _position(mesh, item) {
    const [x, y, z] = toArena(this.team, item.p);
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, item.r ? Math.PI / 2 : 0, 0);
  }

  _makeGhost() {
    if (this.ghost) this.group.remove(this.ghost);
    this.ghost = pieceMesh(this.kind, this.team);
    this.ghost.traverse((o) => {
      if (!o.material) return;
      o.material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false });
      o.castShadow = false;
    });
    if (this.kind === 'plank' && this.rot) this.ghost.rotation.y = Math.PI / 2;
    this.ghost.visible = false;
    this.group.add(this.ghost);
  }

  _changed() {
    this.onChange?.();
  }
}
