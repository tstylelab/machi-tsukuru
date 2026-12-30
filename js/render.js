// 3D表示。同じ形はまとめて1回で描く（InstancedMesh）ので、街が大きくなっても軽い
import * as THREE from '../lib/three.module.js';
import { heightGrid, heightAt, fbm, isFlat, isWater, HALF, WATER_Y, natural, ground, blockCenter, DIG } from './terrain.js';
import { ROAD, HIGH, BIG, pointAt } from './roads.js';
import { LOT_W, LOT_D, FAC, MOVE } from './buildings.js';
import { TILE, NT } from './land.js';
import { PC } from './sim.js';
import { peopleParts, moodOf } from './people.js';
import { COLORS, CAR_L, PLAT, LEVEL } from './transit.js';
import { PORT, GATES } from './airport.js';

const Y = { field: 0.05, pad: 0.09, walk: 0.13, road: 0.17, mark: 0.21, shade: 0.27, heat: 0.3, plan: 0.5 };
const C = h => new THREE.Color(h);
const lerp = (a, b, t) => a + (b - a) * t;
export const FAR = 2600; // 一番遠くから見る時のきょり
const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const rnd = s => { const v = Math.sin(s * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };

// ---------- 形をためて1つのメッシュにする入れ物 ----------
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; }
  tri(a, b, c, col, n) {
    if (!n) {
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const l = Math.hypot(...n) || 1; n = n.map(k => k / l);
    }
    for (const q of [a, b, c]) { this.p.push(q[0], q[1], q[2]); this.n.push(n[0], n[1], n[2]); this.c.push(col.r, col.g, col.b); }
  }
  quad(a, b, c, d, col, n) { this.tri(a, b, c, col, n); this.tri(a, c, d, col, n); }
  /** 上を向いた四角。並び順がどちらでも表になる */
  flat(a, b, c, d, y, col) {
    const cr = (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
    const P = [a, b, c, d].map(q => [q.x, y + (q.h || 0), q.z]), up = [0, 1, 0];
    if (cr > 0) this.quad(P[3], P[2], P[1], P[0], col, up); else this.quad(P[0], P[1], P[2], P[3], col, up);
  }
  box(x, y, z, w, h, d, col) {
    const a = x - w / 2, b = x + w / 2, e = z - d / 2, f = z + d / 2, t = y + h;
    this.quad([a, y, f], [b, y, f], [b, t, f], [a, t, f], col); this.quad([b, y, e], [a, y, e], [a, t, e], [b, t, e], col);
    this.quad([b, y, f], [b, y, e], [b, t, e], [b, t, f], col); this.quad([a, y, e], [a, y, f], [a, t, f], [a, t, e], col);
    this.quad([a, t, f], [b, t, f], [b, t, e], [a, t, e], col);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    return g;
  }
}

/** 花火と紙ふぶきの色。SHOT=花火を上げる間（秒） */
const PARTY = [0xff5a4d, 0xffd23f, 0x5ad1ff, 0x7dff8a, 0xff8ad8, 0xb18cff, 0xffffff].map(h => new THREE.Color(h)), GOLD = new THREE.Color(0xffc45c);
export const SHOT = 0.7;
/** アルバムの自動の写真をとるカメラ。いつも同じにして、見くらべられるようにする */
const SHOT_CAM = { dist: 620, yaw: 0, tilt: -0.45 };

/** 同じ形をたくさん並べる入れ物。足りなくなったら自動で大きくなる */
class Batch {
  constructor(view, geo, mat, { shade = false, style = false, cap = 256 } = {}) {
    Object.assign(this, { view, geo, mat, shade, style, cap: 0, n: 0, mesh: null, shadow: null });
    this.grow(cap);
  }
  grow(cap) {
    const old = this.mesh, oldS = this.shadow;
    const m = this.mesh = new THREE.InstancedMesh(this.geo.clone(), this.mat, cap);
    m.frustumCulled = false;
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
    if (this.style) m.geometry.setAttribute('aStyle', new THREE.InstancedBufferAttribute(new Float32Array(cap * 2), 2));
    if (old) {
      m.instanceMatrix.array.set(old.instanceMatrix.array); m.instanceColor.array.set(old.instanceColor.array);
      if (this.style) m.geometry.attributes.aStyle.array.set(old.geometry.attributes.aStyle.array);
      this.view.scene.remove(old); old.geometry.dispose(); old.dispose();
    }
    this.view.scene.add(m);
    if (this.shade) {
      const s = this.shadow = new THREE.InstancedMesh(m.geometry, this.view.shadeMat, cap);
      s.instanceMatrix = m.instanceMatrix; s.frustumCulled = false; s.renderOrder = 5;
      if (oldS) this.view.scene.remove(oldS);
      this.view.scene.add(s);
    }
    this.cap = cap;
  }
  begin() { this.n = 0; }
  /** x,y,z=場所 / w,h,d=大きさ / (dx,dz)=正面の向き */
  add(x, y, z, w, h, d, dx, dz, r, g, b, style = 0, seed = 0, tilt = 0) { // tilt=前が上がる坂（1m進むと何m登るか）
    if (this.n >= this.cap) this.grow(this.cap * 2);
    const i = this.n++, a = this.mesh.instanceMatrix.array, o = i * 16;
    a[o] = dz * w; a[o + 1] = 0; a[o + 2] = -dx * w; a[o + 3] = 0;
    a[o + 4] = 0; a[o + 5] = h; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = dx * d; a[o + 9] = tilt * d; a[o + 10] = dz * d; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    const c = this.mesh.instanceColor.array, p = i * 3;
    c[p] = r; c[p + 1] = g; c[p + 2] = b;
    if (this.style) { const s = this.mesh.geometry.attributes.aStyle.array; s[i * 2] = style; s[i * 2 + 1] = seed; }
  }
  end() {
    const m = this.mesh;
    m.count = this.n; m.visible = this.n > 0;
    m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true;
    if (this.style) m.geometry.attributes.aStyle.needsUpdate = true;
    if (this.shadow) { this.shadow.count = this.n; this.shadow.visible = m.visible && this.view.shadows; }
  }
}

// ---------- 建物のかべに、窓・ベランダ・看板をその場で描く ----------
function wallMaterial(night) {
  const m = new THREE.MeshLambertMaterial();
  m.onBeforeCompile = s => {
    s.uniforms.uNight = night;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec2 aStyle; varying vec2 vStyle; varying vec3 vL, vS, vN0;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vStyle = aStyle; vN0 = normal;
      vS = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vL = position * vS;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      uniform float uNight; varying vec2 vStyle; varying vec3 vL, vS, vN0;
      float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float box2(vec2 f, vec2 a, vec2 b, vec2 w){ vec2 r = smoothstep(a - w, a + w, f) * (1. - smoothstep(b - w, b + w, f)); return r.x * r.y; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec3 glow = vec3(0.);
      int st = int(vStyle.x + .5);
      float sd = abs(vStyle.y); // 停電中の建物はマイナスの番号
      bool side = abs(vN0.x) > .5;
      if (abs(vN0.y) < .5 && st > 0) {
        float W = side ? vS.z : vS.x, u = (side ? vL.z : vL.x) + W * .5, y = vL.y;
        vec2 cs = st == 3 ? vec2(2.2, 3.4) : st == 4 ? vec2(4., 4.5) : vec2(2.9, 3.0);
        vec2 cells = vec2(max(1., floor(W / cs.x)), max(1., floor(vS.y / cs.y + .3)));
        vec2 q = vec2(u / W * cells.x, y / vS.y * cells.y), id = floor(q), f = q - id, w = fwidth(q);
        float far = smoothstep(.25, .9, max(w.x, w.y));
        vec2 a = st == 3 ? vec2(.07, .2) : st == 4 ? vec2(.2, .55) : vec2(.24, .3);
        vec2 b = st == 3 ? vec2(.93, .92) : st == 4 ? vec2(.8, .82) : vec2(.76, .82);
        float win = box2(f, a, b, w * .7), avg = (b.x - a.x) * (b.y - a.y);
        win = mix(win, avg, far);
        float r = h21(id + sd + (side ? 17. : 0.) + (vN0.x + vN0.z) * 3.);
        vec3 glass = st == 3 ? vec3(.10, .2, .28) : vec3(.12, .17, .22);
        glass *= .75 + .6 * r;
        // ベランダ（マンションの正面）
        if (st == 2 && !side) {
          float rail = mix(1. - smoothstep(.34, .34 + w.y, f.y), .34, far);
          float gapv = mix(smoothstep(0.03, 0.03 + w.x, f.x), 1., far);
          diffuseColor.rgb = mix(diffuseColor.rgb * .72, min(diffuseColor.rgb * 1.12, vec3(1.)), rail * gapv);
          win *= 1. - rail;
        }
        if (st == 4) diffuseColor.rgb *= .93 + .07 * mix(step(.5, fract(u * 1.4)), .5, smoothstep(.2, .8, fwidth(u * 1.4)));
        // お店：1階は大きなガラス、その上に色つきの看板
        if (st == 5) {
          float ground = 1. - step(2.7, y), sign = step(2.7, y) * (1. - step(3.7, y));
          vec3 sc = .5 + .5 * cos(6.2831 * (sd * .137 + vec3(0., .33, .67)));
          if (vN0.z > .5) {
            win = mix(win * step(3.7, y), .92 * step(.3, y), ground);
            diffuseColor.rgb = mix(diffuseColor.rgb, sc * .8 + .08, sign);
            glow += sign * uNight * sc * .7 + ground * uNight * vec3(1., .93, .78) * .75;
          }
          win *= 1. - sign;
        }
        diffuseColor.rgb = mix(diffuseColor.rgb, glass, win);
        float lit = step(st == 3 ? .5 : .42, r);
        lit = mix(lit, .5, far);
        if (st != 4) glow += win * lit * uNight * mix(vec3(1., .78, .45), vec3(.95, .95, .85), step(.75, r)) * .85;
      }`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += glow * (vStyle.y < -.5 ? 0. : 1.);');
  };
  return m;
}

export class View {
  constructor(canvas) {
    const r = this.gl = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' });
    this.ratio = Math.min(window.devicePixelRatio || 1, 1.6);
    r.setPixelRatio(this.ratio);
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(0xcfe3ee, 1300, 3300);
    this.scene.background = C(0xcfe3ee);
    this.camera = new THREE.PerspectiveCamera(42, 1, 1, 7000);
    this.cam = { x: 120, z: -60, dist: 420, yaw: 0.4, tilt: -0.42 };
    this.want = { ...this.cam };
    this.ride = null; this.shadows = true; this.night = { value: 0 }; this.zoneMode = false; this.heat = false; this.fest = null; this.pops = [];
    this.sun = new THREE.DirectionalLight(0xfff3dd, 2.4); this.sun.position.set(-0.55, 1, 0.5);
    this.sky = new THREE.HemisphereLight(0xdcecf7, 0x8d8f78, 1.5);
    this.scene.add(this.sun, this.sky);
    this.makeShade();
    this.wall = wallMaterial(this.night);
    this.plain = new THREE.MeshLambertMaterial();
    this.vert = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.makeTerrain(); this.makeBatches(); this.makeFields(); this.hillTrees();
    this.roadMesh = null; this.heatMesh = null; this.planMesh = null; this.lights = [];
    this.season(0);
    this.resize();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.gl.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  setRatio(v) { this.ratio = v; this.gl.setPixelRatio(v); this.resize(); }

  /** 平らな地面に落ちる影。形を太陽の向きにつぶして描くだけなので、とても軽い */
  makeShade() {
    const m = this.shadeMat = new THREE.MeshBasicMaterial({ color: 0x1a2a3c, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
    m.stencilWrite = true; m.stencilRef = 1; m.stencilFunc = THREE.NotEqualStencilFunc; m.stencilZPass = THREE.ReplaceStencilOp;
    m.onBeforeCompile = s => {
      s.vertexShader = s.vertexShader.replace('#include <project_vertex>', `
        vec4 wp = modelMatrix * instanceMatrix * vec4(transformed, 1.);
        wp.xz += vec2(.55, -.5) * max(wp.y, 0.); wp.y = ${Y.shade.toFixed(2)};
        vec4 mvPosition = viewMatrix * wp; gl_Position = projectionMatrix * mvPosition;`);
    };
  }

  // ---------- 地形 ----------
  makeTerrain() {
    const { heights, n, cell, half } = heightGrid();
    const g = new THREE.BufferGeometry(), N1 = n + 1;
    const pos = new Float32Array(N1 * N1 * 3), col = new Float32Array(N1 * N1 * 3), F = this.landTone = new Float32Array(N1 * N1), idx = [], K = 6, part = Array.from({ length: K * K }, () => []);
    const P = this.landPaint = { grass: C(0x8fae62), soil: C(0xb29c70), cliff: C(0xa58d6b), cliff2: C(0x7f9158), grass2: C(0x7b9f58), forest: C(0x4c7247), forest2: C(0x3d6241), rock: C(0x8d8676), sand: C(0xd9cba0), bed: C(0x6d8a80), c: new THREE.Color() };
    for (let j = 0; j < N1; j++) for (let i = 0; i < N1; i++) {
      const k = j * N1 + i, x = i * cell - half, z = j * cell - half, h = heights[k];
      pos.set([x, h, z], k * 3);
      F[k] = fbm(x / 70 + 20, z / 70); const c = this.landColor(k, h);
      col.set([c.r, c.g, c.b], k * 3);
      if (i < n && j < n) { const t = [k, k + N1, k + 1, k + 1, k + N1, k + N1 + 1]; idx.push(...t); part[Math.floor(j / n * K) * K + Math.floor(i / n * K)].push(...t); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals(); this.terra = g;
    // 36枚に分けて、画面の外の地形は描かない
    this.scene.add(this.land = new THREE.Group());
    for (const ix of part) {
      const p = new THREE.BufferGeometry(), box = new THREE.Box3(), v = new THREE.Vector3();
      for (const k in g.attributes) p.setAttribute(k, g.attributes[k]);
      p.setIndex(ix); for (const k of ix) box.expandByPoint(v.fromBufferAttribute(g.attributes.position, k));
      p.boundingBox = box; p.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
      this.land.add(new THREE.Mesh(p, this.vert));
    }
    const water = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), this.waterMat = new THREE.MeshLambertMaterial({ color: 0x4f93ad }));
    water.rotation.x = -Math.PI / 2; water.position.y = WATER_Y;
    this.scene.add(water);
    // 遠くに見える高い山
    const m = new Geo(), snow = C(0xf4f7f8), blue = C(0x7f9bb0), R = 28;
    const ring = (r, y, w) => Array.from({ length: R }, (_, i) => { const a = i / R * Math.PI * 2; return [Math.cos(a) * r, y + (i % 2 ? w : -w), Math.sin(a) * r]; });
    const A = ring(1500, -10, 0), B = ring(430, 500, 45), D = ring(90, 780, 8);
    for (let i = 0; i < R; i++) {
      const j = (i + 1) % R;
      m.quad(A[j], A[i], B[i], B[j], blue); m.quad(B[j], B[i], D[i], D[j], snow); m.tri(D[j], D[i], [0, 770, 0], snow);
    }
    const fuji = new THREE.Mesh(m.build(), new THREE.MeshLambertMaterial({ vertexColors: true, fog: false }));
    fuji.position.set(-900, 0, -4300); this.fuji = fuji;
    this.scene.add(fuji);
  }

  landColor(k, h) {
    const P = this.landPaint, c = P.c, f = this.landTone[k];
    if (h < -0.6) return c.copy(P.sand).lerp(P.bed, smooth(-0.6, -4, h));
    if (natural[k] < -0.6) return c.copy(P.soil).lerp(P.grass, 0.35 + 0.5 * smooth(0.35, 0.65, f)); // うめ立てた土地
    if (h < natural[k] - 0.5) return h < 1.2 ? c.copy(P.soil).lerp(P.grass, 0.25 + 0.5 * smooth(0.35, 0.65, f)) : c.copy(P.cliff).lerp(P.cliff2, smooth(0.42, 0.6, f)); // 開拓した土地と、けずった斜面
    if (h < 1.2) return c.copy(P.grass).lerp(P.grass2, smooth(0.35, 0.65, f));
    return c.copy(P.grass2).lerp(f > 0.5 ? P.forest : P.forest2, smooth(1, 14, h)).lerp(P.rock, smooth(190, 270, h));
  }
  /** 山を開拓した時だけ、地形と山の木を作り直す */
  updateTerrain() {
    const { heights } = heightGrid(), p = this.terra.attributes.position, q = this.terra.attributes.color;
    for (let k = 0; k < heights.length; k++) { p.array[k * 3 + 1] = heights[k]; const c = this.landColor(k, heights[k]); q.array[k * 3] = c.r; q.array[k * 3 + 1] = c.g; q.array[k * 3 + 2] = c.b; }
    this.terra.computeVertexNormals(); p.needsUpdate = q.needsUpdate = this.terra.attributes.normal.needsUpdate = true;
    for (const t of [...this.hills, ...this.trees]) t.dug = heightAt(t.x, t.z) < t.y - 0.3;
    this.hillTrees(); this.seawall();
  }
  /** うめ立てた土地と海のさかいに、コンクリートの岸を作る（全部で1つの形にまとめるので軽い） */
  seawall() {
    if (this.seaWall) { this.scene.remove(this.seaWall); this.seaWall.geometry.dispose(); this.seaWall = null; }
    if (!ground.fills.size) return;
    const G = new Geo(), H = DIG / 2, col = C(0xbdb9ad); let n = 0;
    for (const k of ground.fills) { const c = blockCenter(k); for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const s of [-8, 8]) {
      const x = c.x + a * H + b * s, z = c.z + b * H + a * s; if (!isWater(x + a * 6, z + b * 6)) continue;
      G.box(x + a * 1.6, -5, z + b * 1.6, a ? 3.6 : 22.6, 5.07, a ? 22.6 : 3.6, col); n++;
    } }
    if (n) this.scene.add(this.seaWall = new THREE.Mesh(G.build(), this.vert));
  }
  /** 開拓できる所（黄色）と、えらんだ所（オレンジ）を、山の表面に色で出す */
  setDig(can, pick) {
    if (this.digMesh) { this.scene.remove(this.digMesh); this.digMesh.geometry.dispose(); this.digMesh.material.dispose(); this.digMesh = null; }
    if (!can || !can.length && !pick.size) return;
    const G = new Geo(), y1 = C(0xf5c518), y2 = C(0xf0641e), H = DIG / 2, up = [0, 1, 0], v = (x, z) => [x, Math.max(heightAt(x, z), 0) + 1.2, z];
    const put = (k, col) => { const c = blockCenter(k), m = 1.5; for (const a of [-1, 0]) for (const b of [-1, 0]) { const x0 = c.x + a * H + (a ? m : 0), x1 = c.x + (a + 1) * H - (a ? 0 : m), z0 = c.z + b * H + (b ? m : 0), z1 = c.z + (b + 1) * H - (b ? 0 : m); G.quad(v(x0, z1), v(x1, z1), v(x1, z0), v(x0, z0), col, up); } };
    for (const k of can) if (!pick.has(k)) put(k, y1);
    for (const k of pick) put(k, y2);
    this.digMesh = new THREE.Mesh(G.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    this.digMesh.renderOrder = 8; this.scene.add(this.digMesh);
  }
  /** 画面の場所 → 山の表面の場所（ふつうの ground は高さ0の地面を調べる） */
  hill(px, py) {
    const v = new THREE.Vector3(px / window.innerWidth * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0.5).unproject(this.camera), o = this.camera.position, d = v.sub(o).normalize();
    for (let t = 0, last = 0; t < 4000; last = t, t += 6) {
      if (o.y + d.y * t > heightAt(o.x + d.x * t, o.z + d.z * t)) continue;
      let a = last, b = t; for (let i = 0; i < 8; i++) { const m = (a + b) / 2; if (o.y + d.y * m > heightAt(o.x + d.x * m, o.z + d.z * m)) a = m; else b = m; }
      return { x: o.x + d.x * b, z: o.z + d.z * b };
    }
    return null;
  }

  makeBatches() {
    const G = new Geo(), W = C(0xffffff), e = 0.5, bx = new Geo(); bx.box(0, 0, 0, 1, 1, 1, W);
    const box = bx.build(); // 底の面がない箱（見えないので省く）
    // 切妻屋根（三角の屋根）
    G.quad([-e, 0, e], [e, 0, e], [e, 1, 0], [-e, 1, 0], W); G.quad([e, 0, -e], [-e, 0, -e], [-e, 1, 0], [e, 1, 0], W);
    G.tri([e, 0, e], [e, 0, -e], [e, 1, 0], W); G.tri([-e, 0, -e], [-e, 0, e], [-e, 1, 0], W);
    const gable = G.build();
    const flat = new THREE.PlaneGeometry(1, 1); flat.rotateX(-Math.PI / 2);
    // 木
    const leaf = new THREE.IcosahedronGeometry(0.5, 0); leaf.translate(0, 0.62, 0);
    const cone = new THREE.ConeGeometry(0.42, 0.85, 6); cone.translate(0, 0.55, 0);
    const trunk = new THREE.CylinderGeometry(0.06, 0.08, 0.3, 4, 1, true); trunk.translate(0, 0.15, 0);
    const tube = new THREE.CylinderGeometry(0.42, 0.5, 1, 8, 1); tube.translate(0, 0.5, 0);
    // 車（正面＝＋z、長さ1の箱に合わせる）
    const car = new Geo(), dark = C(0x20262c), glass = C(0x33424e), lamp = C(0xfff2c4), red = C(0xc22a22);
    car.box(0, 0.2, 0, 1, 0.45, 1, W);
    car.quad([-.44, .65, .22], [.44, .65, .22], [.38, 1, .08], [-.38, 1, .08], glass); car.quad([.44, .65, -.42], [-.44, .65, -.42], [-.38, 1, -.3], [.38, 1, -.3], glass);
    car.quad([.44, .65, .22], [.44, .65, -.42], [.38, 1, -.3], [.38, 1, .08], glass); car.quad([-.44, .65, -.42], [-.44, .65, .22], [-.38, 1, .08], [-.38, 1, -.3], glass);
    car.quad([-.38, 1, .08], [.38, 1, .08], [.38, 1, -.3], [-.38, 1, -.3], W);
    for (const x of [-.32, .32]) { car.box(x, .38, .5, .22, .14, .02, lamp); car.box(x, .38, -.5, .22, .14, .02, red); for (const z of [-.3, .3]) car.box(x * 1.45, 0, z, .12, .3, .17, dark); }
    const truck = new Geo();
    truck.box(0, 0.22, -.14, 1, 0.78, .7, W); truck.box(0, 0.18, .36, .94, .56, .26, C(0xe9e9e4));
    truck.quad([-.42, .5, .495], [.42, .5, .495], [.42, .72, .495], [-.42, .72, .495], glass); truck.box(0, .12, 0, .8, .1, .98, dark);
    for (const x of [-.45, .45]) for (const z of [-.32, .33]) truck.box(x, 0, z, .12, .22, .13, dark);
    for (const x of [-.34, .34]) { truck.box(x, .24, .5, .18, .07, .02, lamp); truck.box(x, .24, -.5, .18, .07, .02, red); }
    const man = new Geo();
    man.box(0, 0, 0, .3, .8, .22, C(0x39424d)); man.box(0, .8, 0, .46, .62, .28, W); man.box(0, 1.45, 0, .26, .28, .26, C(0xe5bd9a)); man.box(0, 1.62, -.03, .3, .16, .3, C(0x2a2422));
    const pole = new Geo(), wood = C(0x8d8a84);
    pole.box(0, 0, 0, .3, 9.5, .3, wood); pole.box(0, 8.6, 0, 2.4, .16, .16, wood); pole.box(0, 7.8, 0, 1.8, .14, .14, wood); pole.box(.42, 6.4, 0, .6, 1, .6, C(0xa9adb0));

    const rotor = new Geo(); // 風車の羽根3まい
    for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3, c = Math.cos(a), s = Math.sin(a), p = (r, w) => [c * r - s * w, s * r + c * w, 0]; for (const n of [[0, 0, 1], [0, 0, -1]]) { const q = [p(0, -0.5), p(3, -1), p(15, -0.2), p(15, 0.2), p(3, 0.6)]; if (n[2] < 0) q.reverse(); rotor.tri(q[0], q[1], q[2], W, n); rotor.tri(q[0], q[2], q[3], W, n); rotor.tri(q[0], q[3], q[4], W, n); } }
    // バスと電車（長さ1の箱に合わせる。帯の色は別にかさねる）
    const bus = new Geo(), train = new Geo(), sideWin = (G, x, y0, y1, z0, z1) => { G.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1], glass); G.quad([-x, y0, z0], [-x, y0, z1], [-x, y1, z1], [-x, y1, z0], glass); };
    bus.box(0, .12, 0, 1, .88, 1, W); for (let i = 0; i < 5; i++) sideWin(bus, .505, .48, .8, -.46 + i * .185, -.3 + i * .185);
    bus.quad([-.45, .4, .505], [.45, .4, .505], [.45, .86, .505], [-.45, .86, .505], glass); bus.quad([.4, .5, -.505], [-.4, .5, -.505], [-.4, .82, -.505], [.4, .82, -.505], glass);
    for (const x of [-.35, .35]) { bus.box(x, .2, .505, .16, .07, .02, lamp); bus.box(x, .24, -.505, .14, .08, .02, red); for (const z of [-.3, .33]) bus.box(x * 1.3, 0, z, .12, .26, .11, dark); }
    train.box(0, .12, 0, 1, .88, .97, W); train.box(0, 0, 0, .8, .14, .8, dark); for (let i = 0; i < 4; i++) sideWin(train, .505, .5, .8, -.44 + i * .235, -.27 + i * .235);
    train.quad([-.38, .5, .49], [.38, .5, .49], [.38, .84, .49], [-.38, .84, .49], glass); train.quad([.38, .5, -.49], [-.38, .5, -.49], [-.38, .84, -.49], [.38, .84, -.49], glass);
    const V = this.vert, P = this.plain;
    this.b = {
      bus: new Batch(this, bus.build(), V, { shade: true, cap: 32 }),
      train: new Batch(this, train.build(), V, { cap: 32 }),
      band: new Batch(this, box, P, { cap: 64 }),
      flame: new Batch(this, leaf, new THREE.MeshBasicMaterial(), { cap: 32 }),
      wall: new Batch(this, box, this.wall, { shade: true, style: true, cap: 1024 }),
      gable: new Batch(this, gable, P, { shade: true, cap: 1024 }),
      tube: new Batch(this, tube, P, { shade: true, cap: 64 }),
      pad: new Batch(this, flat, P, { cap: 1024 }),
      zone: new Batch(this, flat, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.62, depthWrite: false }), { cap: 1024 }),
      field: new Batch(this, flat, this.fieldMat = new THREE.MeshLambertMaterial(), { cap: 256 }),
      leaf: new Batch(this, leaf, P, { shade: true, cap: 1024 }),
      sakura: new Batch(this, leaf, this.sakuraMat = new THREE.MeshLambertMaterial(), { shade: true, cap: 256 }),
      hill: new Batch(this, leaf, P, { cap: 1024 }),
      green: new Batch(this, leaf, P, { shade: true, cap: 64 }),
      rotor: new Batch(this, rotor.build(), P, { cap: 32 }),
      puff: new Batch(this, new THREE.IcosahedronGeometry(0.5, 1), new THREE.MeshLambertMaterial({ transparent: true, opacity: 0.32, depthWrite: false }), { cap: 192 }),
      cone: new Batch(this, cone, P, { cap: 2048 }),
      trunk: new Batch(this, trunk, new THREE.MeshLambertMaterial({ color: 0x6b5442 }), { cap: 2048 }),
      pole: new Batch(this, pole.build(), V, { shade: true, cap: 256 }),
      lampPost: new Batch(this, box, P, { cap: 256 }),
      lamp: new Batch(this, box, new THREE.MeshBasicMaterial(), { cap: 256 }),
      spark: new Batch(this, new THREE.OctahedronGeometry(0.5, 0), new THREE.MeshBasicMaterial({ fog: false }), { cap: 512 }),
      car: new Batch(this, car.build(), V, { shade: true, cap: 512 }),
      truck: new Batch(this, truck.build(), V, { shade: true, cap: 128 }),
      man: new Batch(this, man.build(), V, { shade: true, cap: 128 }),
    };
    this.folk = peopleParts(this, Batch, Geo, V);
  }

  // ---------- 田んぼと木 ----------
  makeFields() {
    this.fields = []; this.trees = [];
    for (let x = -1356; x <= 1356; x += 44) for (let z = -480; z <= 640; z += 34) {
      if (fbm(x / 330 + 3, z / 330 + 8) < 0.5 || Math.abs(z) < 30) continue;
      let ok = true;
      for (const a of [-20, 0, 20]) for (const b of [-16, 16]) if (!isFlat(x + a, z + b)) ok = false;
      if (ok) this.fields.push({ x, z, tone: 0.86 + rnd(x * 3 + z) * 0.2 });
    }
    const far = 14000; let near = 0; // はじめの9000回は前からある場所、そのあとは広げた外がわ
    for (let i = 0; i < far; i++) {
      if (i < 9000 && near >= 3000) i = 9000;
      const w = i < 9000 ? 3000 : 3700, x = (rnd(i) - 0.5) * w, z = (rnd(i + 0.37) - 0.5) * w, h = heightAt(x, z);
      if (h < -0.4 || (i >= 9000 && Math.abs(x) < 1500 && Math.abs(z) < 1500)) continue;
      const hill = h > 2;
      if (!hill && (rnd(i + 0.71) > 0.2 || fbm(x / 90, z / 90) < 0.48)) continue;
      if (h > 210) continue;
      if (!hill && this.fields.some(f => Math.abs(f.x - x) < 24 && Math.abs(f.z - z) < 19)) continue;
      this.trees.push({ x, z, y: h - 0.2, hill, kind: hill && rnd(i + 0.2) < 0.7 ? 'cone' : !hill && rnd(i + 0.5) < 0.35 ? 'sakura' : 'leaf', size: (hill ? 9 : 6) + rnd(i + 0.9) * 5, tone: 0.8 + rnd(i + 0.6) * 0.35 }); near++;
    }
    // 川ぞいの桜なみ木
    for (let z = -440; z < 620; z += 26) for (const sd of [-1, 1]) {
      let x = null;
      for (let d = 20; d < 90; d += 3) { const X = 210 + 95 * Math.sin(z / 300) + 40 * Math.sin(z / 130 + 1) + d * sd; if (isFlat(X, z) && heightAt(X, z) > -0.1) { x = X + 5 * sd; break; } }
      if (x !== null) this.trees.push({ x, z, y: 0, hill: false, kind: 'sakura', size: 7 + rnd(z + sd) * 2.5, tone: 0.94 + rnd(z) * 0.12 });
    }
  }
  /** 山の木は、最初と、山を開拓した時だけならべる */
  hillTrees() {
    const B = this.b; B.hill.begin(); B.cone.begin();
    if (!this.hills) { this.hills = this.trees.filter(t => t.hill); this.trees = this.trees.filter(t => !t.hill); }
    for (const t of this.hills) if (!t.dug && !t.rail) {
      const s = t.size, k = t.tone, c = t.kind === 'cone', a = rnd(t.x), q = c ? [0.075 * k, 0.17 * k, 0.085 * k] : [0.15 * k, 0.29 * k, 0.09 * k];
      B[c ? 'cone' : 'hill'].add(t.x, t.y, t.z, s * (c ? 0.8 : 0.95), s, s * (c ? 0.8 : 0.95), a, Math.sqrt(1 - a * a), ...q);
    }
    B.hill.end(); B.cone.end();
  }
  /** 道や建物のある場所の田んぼと木は消す。道との重なりは、道が変わった時だけ調べ直す */
  placeNature(roads, lots, transit) {
    const B = this.b;
    for (const k of ['field', 'leaf', 'sakura', 'trunk']) B[k].begin();
    if (this._natV !== roads.version || this._natR !== roads || this._natT !== transit.version || this._natA !== roads.airport) {
      this._natV = roads.version; this._natA = roads.airport; const port = roads.airport, inPort = (x, z, r) => !!port && port.inside(x, z, r); this._natR = roads; this._natT = transit.version;
      for (const f of this.fields) f.cut = !!roads.nearestEdge(f.x, f.z, 24) || inPort(f.x, f.z, 26);
      for (const t of this.trees) t.cut = !!roads.nearestEdge(t.x, t.z, 13) || !!transit.nearRail(t.x, t.z, 9) || !!roads.nearestHigh(t.x, t.z, 12) || inPort(t.x, t.z, 8);
      let ch = false; for (const t of this.hills) { const l = transit.nearRail(t.x, t.z, 10), q = roads.nearestHigh(t.x, t.z, 13), at = y => t.y < y + 6 && t.y + t.size > y - 2, r = (!!l && at(l.y)) || (!!q && at(q.y)); if (r !== !!t.rail) { t.rail = r; ch = true; } }
      if (ch) this.hillTrees();
    }
    const used = (x, z, r) => { for (const l of lots.near(x, z, r + 12)) if (l.b && Math.hypot(l.x - x, l.z - z) < r + 11) return true; return false; };
    for (const f of this.fields) {
      let hit = f.cut;
      if (!hit) for (const l of lots.near(f.x, f.z, 32)) if (l.b || l.zone) { hit = true; break; }
      if (!hit) B.field.add(f.x, Y.field, f.z, 41, 1, 31, 0, 1, f.tone, f.tone, f.tone);
    }
    for (const t of this.trees) {
      if (t.cut || t.dug || used(t.x, t.z, 4)) continue;
      const s = t.size, k = t.tone;
      const [r, g, b] = t.kind === 'leaf' ? [0.15 * k, 0.29 * k, 0.09 * k] : [k, k, k];
      B[t.kind].add(t.x, t.y, t.z, s * 0.95, s, s * 0.95, rnd(t.x), Math.sqrt(1 - rnd(t.x) ** 2), r, g, b);
      B.trunk.add(t.x, t.y, t.z, s, s, s, 0, 1, 1, 1, 1);
    }
    for (const k of ['field', 'leaf', 'sakura', 'trunk']) B[k].end();
  }

  /** 季節の色（month 0=4月） */
  season(month) {
    const m = ((month + 3) % 12) + 1;
    const field = { 1: 0xb5a67c, 2: 0xb5a67c, 3: 0xa89a70, 4: 0x9c9468, 5: 0x8fb0ae, 6: 0x86b478, 7: 0x6faa4e, 8: 0x7fb04c, 9: 0xd1b64a, 10: 0xd8b24c, 11: 0xb9a26a, 12: 0xb5a67c }[m];
    const tree = { 1: 0x8b7a68, 2: 0x8b7a68, 3: 0xd9a9a6, 4: 0xf6c3cf, 5: 0x8dbb62, 6: 0x6fa64f, 7: 0x5f9847, 8: 0x5f9847, 9: 0x7c9a48, 10: 0xb98a3d, 11: 0xc4622f, 12: 0x94705a }[m];
    this.fieldMat.color.set(field); this.sakuraMat.color.set(tree);
  }

  // ---------- 道路 ----------
  setRoads(roads) {
    const G = new Geo(), asphalt = C(0x565b61), asphalt2 = C(0x4b5057), walk = C(0xb7b4aa), white = C(0xeeeeea), yellow = C(0xe0b03a), conc = C(0x9ea3a4), curb = C(0x8f8d86);
    const at = (e, s) => { const p = pointAt(e, s); return { x: p.x, z: p.z, h: p.y, nx: p.dz, nz: -p.dx }; };
    const off = (p, o) => ({ x: p.x + p.nx * o, z: p.z + p.nz * o, h: p.h });
    // 曲線にそって細長い帯をはる
    const strip = (e, s0, s1, o0, o1, y, col) => {
      const st = [s0]; for (const c of e.cum) if (c > s0 + 0.3 && c < s1 - 0.3) st.push(c); st.push(s1);
      let a = at(e, s0);
      for (let i = 1; i < st.length; i++) { const b = at(e, st[i]); G.flat(off(a, o0), off(b, o0), off(b, o1), off(a, o1), y, col); a = b; }
    };
    this.b.pole.begin(); this.b.lampPost.begin(); this.lights = [];
    const H = new Geo();
    for (const e of roads.liveEdges()) {
      if (e.type === HIGH) { this.highway(G, H, roads, e, at, off, strip); continue; }
      const R = ROAD[e.type], a = e.trimA, b = e.len - e.trimB, col = e.type ? asphalt2 : asphalt;
      strip(e, a, b, -R.hw, R.hw, Y.walk, walk);
      strip(e, a, b, -R.cw - 0.22, R.cw + 0.22, Y.road - 0.015, curb);
      strip(e, a, b, -R.cw, R.cw, Y.road, col);
      const nA = roads.nodes[e.a].edges.length > 2, nB = roads.nodes[e.b].edges.length > 2;
      const s0 = a + (nA ? 5.2 : 0), s1 = b - (nB ? 5.2 : 0);
      if (s1 > s0) {
        if (e.type) {
          strip(e, s0, s1, -0.32, -0.14, Y.mark, yellow); strip(e, s0, s1, 0.14, 0.32, Y.mark, yellow);
          for (let s = s0 + 2; s + 4 < s1; s += 10) for (const o of e.type === BIG ? [-5.23, -2.78, 2.78, 5.23] : [-3.5, 3.5]) strip(e, s, s + 4, o - 0.08, o + 0.08, Y.mark, white);
        } else for (let s = s0 + 1; s + 3 < s1; s += 7) strip(e, s, s + 3, -0.08, 0.08, Y.mark, white);
        for (const o of [-R.cw + 0.3, R.cw - 0.3]) strip(e, s0, s1, o - 0.06, o + 0.06, Y.mark, white);
      }
      // 横断歩道と停止線（左側通行）
      for (const [on, base, dir] of [[nA, a, 1], [nB, b, -1]]) if (on && b - a > 14) {
        for (let o = -R.cw + 0.5; o < R.cw - 0.3; o += 1) strip(e, Math.min(base + dir * 0.4, base + dir * 3.2), Math.max(base + dir * 0.4, base + dir * 3.2), o, o + 0.5, Y.mark, white);
        const lo = dir > 0 ? -R.cw + 0.3 : 0.2, hi = dir > 0 ? -0.2 : R.cw - 0.3, p = base + dir * 4.4;
        strip(e, p - 0.22, p + 0.22, lo, hi, Y.mark, white);
      }
      // 橋：横の板・手すり・柱
      if (e.water) {
        for (let s = 0; s < e.len; s += 6) {
          const t = Math.min(e.len, s + 6), p = at(e, s), q = at(e, t), mid = at(e, (s + t) / 2);
          if (heightAt(mid.x, mid.z) > -0.15) continue;
          for (const sd of [-1, 1]) {
            const u = off(p, sd * R.hw), v = off(q, sd * R.hw), u2 = off(p, sd * (R.hw - 0.3)), v2 = off(q, sd * (R.hw - 0.3));
            G.quad([u.x, -1, u.z], [v.x, -1, v.z], [v.x, 1.1, v.z], [u.x, 1.1, u.z], conc); G.quad([v.x, -1, v.z], [u.x, -1, u.z], [u.x, 1.1, u.z], [v.x, 1.1, v.z], conc);
            G.quad([v2.x, 0, v2.z], [u2.x, 0, u2.z], [u2.x, 1.1, u2.z], [v2.x, 1.1, v2.z], conc); G.quad([u2.x, 0, u2.z], [v2.x, 0, v2.z], [v2.x, 1.1, v2.z], [u2.x, 1.1, u2.z], conc);
            G.flat(u, v, v2, u2, 1.1, conc);
          }
          if (Math.floor(s / 6) % 4 === 1) G.box(mid.x, -9, mid.z, R.hw * 0.7, 8.5, 2, conc);
        }
      }
      // 電柱（ふつうの道）と街灯（大通り）
      for (let s = a + 12; s < b - 6; s += e.type ? 34 : 30) {
        const p = at(e, s); if (isWater(p.x, p.z) || Math.abs(p.x) > HALF + 400) continue;
        const o = off(p, R.hw - 0.4);
        if (e.type) { for (const sd of [-1, 1]) { const u = off(p, sd * (R.hw - (R.walk ? 0.2 : 0.4))); this.b.lampPost.add(u.x, 0, u.z, 0.22, 8, 0.22, p.nx, p.nz, .32, .35, .37); const v = off(p, sd * (R.hw - 1.4)); this.b.lampPost.add(v.x, 7.9, v.z, 0.35, 0.14, 2.2, p.nx, p.nz, .32, .35, .37); } } else this.b.pole.add(o.x, 0, o.z, 1, 1, 1, p.nz, -p.nx, 1, 1, 1);
      }
    }
    // 交差点と曲がり角
    for (const n of roads.nodes) {
      if (n.edges.length < 2 || n.r === 0) continue;
      const hi = n.hi, N0 = { x: n.x, z: n.z, h: n.y };
      const E = n.edges.map(i => roads.edges[i]).map(e => ({ e, a: roads.dirFrom(e, n.id), at: at(e, e.a === n.id ? e.trimA : e.len - e.trimB) })).sort((p, q) => p.a - q.a);
      for (const [w, y, col] of [['hw', Y.walk, hi ? conc : walk], ['cw', Y.road, E.some(k => k.e.type) ? asphalt2 : asphalt]]) {
        const ring = [];
        for (const k of E) {
          const h = ROAD[k.e.type][w], u = off(k.at, h), v = off(k.at, -h), cx = Math.cos(k.a), cz = Math.sin(k.a);
          const sd = p => cx * (p.z - n.z) - cz * (p.x - n.x);
          ring.push(...(sd(u) < sd(v) ? [u, v] : [v, u]));
        }
        if (hi && w === 'hw') for (let i = 0; i < ring.length; i++) { // 高架の合流：下の面と、かべ
          const p = ring[i], q = ring[(i + 1) % ring.length], lo = n.y - 1.4, top = n.y + 1; G.tri([n.x, lo, n.z], [p.x, lo, p.z], [q.x, lo, q.z], conc); G.tri([n.x, lo, n.z], [q.x, lo, q.z], [p.x, lo, p.z], conc);
          if (i % 2) { const a = [p.x, lo, p.z], b = [q.x, lo, q.z], c = [q.x, top, q.z], d = [p.x, top, p.z]; G.quad(a, b, c, d, conc); G.quad(d, c, b, a, conc); }
          const s = k => ({ x: k.x + .55 * n.y, z: k.z - .5 * n.y }); H.flat(s(N0), s(p), s(q), s(N0), Y.shade, conc);
        }
        for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length]; G.flat(N0, p, q, N0, y + (w === 'cw' ? 0.004 : 0), col); }
      }
      // 信号機
      if (n.signal) n.edges.forEach((ei, i) => {
        const e = roads.edges[ei], isA = e.a === n.id, p = at(e, isA ? e.trimA : e.len - e.trimB), R = ROAD[e.type];
        const side = isA ? -1 : 1, u = off(p, side * (R.hw - 0.5)), v = off(p, side * (R.cw * 0.55));
        const dx = (isA ? -1 : 1) * -p.nz, dz = (isA ? -1 : 1) * p.nx; // 交差点へ向かう向き
        this.b.lampPost.add(u.x, 0, u.z, 0.2, 6, 0.2, 0, 1, .55, .57, .58);
        const m = { x: (u.x + v.x) / 2, z: (u.z + v.z) / 2 }, L = Math.hypot(u.x - v.x, u.z - v.z);
        this.b.lampPost.add(m.x, 5.6, m.z, L, 0.14, 0.14, dx, dz, .55, .57, .58);
        this.b.lampPost.add(v.x, 5.3, v.z, 1.7, 0.6, 0.3, dx, dz, .2, .22, .24);
        this.lights.push({ n, i, x: v.x - dx * 0.2, z: v.z - dz * 0.2, dx, dz });
      });
    }
    this.b.pole.end(); this.b.lampPost.end();
    if (this.roadMesh) { this.scene.remove(this.roadMesh); this.roadMesh.geometry.dispose(); }
    this.roadMesh = new THREE.Mesh(G.build(), this.vert);
    this.scene.add(this.roadMesh);
    if (this.highShade) { this.scene.remove(this.highShade); this.highShade.geometry.dispose(); this.highShade = null; }
    if (H.p.length) { const m = this.railShadeMat || (this.railShadeMat = new THREE.MeshBasicMaterial({ color: 0x1a2a3c, transparent: true, opacity: 0.22, depthWrite: false })); this.highShade = new THREE.Mesh(H.build(), m); this.highShade.renderOrder = 5; this.scene.add(this.highShade); }
    this.roads = roads;
    if (this.heat) this.setHeat(true);
  }

  /** 高速道路：高架・坂・料金所・トンネルの入口。H=地面に落ちる影 */
  highway(G, H, roads, e, at, off, strip) {
    const R = ROAD[HIGH], asph = C(0x474c53), conc = C(0xb9bbb6), conc2 = C(0x9a9d99), white = C(0xeeeeea), green = C(0x0c7a4c), dark = C(0x0a0c0f), yellow = C(0xe8b82e);
    const two = (a, b, c, d, col) => { G.quad(a, b, c, d, col); G.quad(d, c, b, a, col); };
    const box = (p, o, w, d, y0, y1, col) => { const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const u = off(p, o + a * w / 2); return { x: u.x - p.nz * b * d / 2, z: u.z + p.nx * b * d / 2 }; }); for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; two([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], col); } G.flat(q[0], q[1], q[2], q[3], y1, col); };
    const A = roads.nodes[e.a], B = roads.nodes[e.b], a = e.trimA, b = e.len - e.trimB, S = [a]; for (const c of e.cum) if (c > a + 0.5 && c < b - 0.5) S.push(c); S.push(b);
    const P = S.map(s => { const p = at(e, s); p.g = heightAt(p.x, p.z); p.s = s; p.in = p.g > p.h + 0.6; p.deep = p.g > p.h + 6.6; return p; });
    for (let i = 1; i < P.length; i++) {
      const p = P[i - 1], q = P[i]; if (p.deep && q.deep) continue; // 山の中は見えないので、作らない
      const s0 = p.s, s1 = q.s, solid = Math.max(p.h, q.h) < 3.4, lo = v => (solid ? -0.4 : v.h - 1.4), wall = (o, y0, y1, col) => { const u = off(p, o), v = off(q, o); two([u.x, y0(p), u.z], [v.x, y0(q), v.z], [v.x, y1(q), v.z], [u.x, y1(p), u.z], col); };
      strip(e, s0, s1, -R.cw, R.cw, Y.road, asph);
      for (const sd of [-1, 1]) {
        wall(sd * R.hw, lo, v => v.h + 1.05, conc); wall(sd * (R.hw - .35), v => v.h, v => v.h + 1.05, conc); strip(e, s0, s1, sd * (R.hw - .35), sd * R.hw, 1.05, conc); strip(e, s0, s1, sd * R.cw, sd * (R.hw - .35), Y.road, conc2);
        strip(e, s0, s1, sd * (R.cw - .35), sd * (R.cw - .2), Y.mark, white); if (i % 2) strip(e, s0, s1, sd * 3.67, sd * 3.83, Y.mark, white);
      }
      wall(-.2, v => v.h, v => v.h + .85, conc2); wall(.2, v => v.h, v => v.h + .85, conc2); strip(e, s0, s1, -.2, .2, .85, conc2);
      if (!solid) { const k = [off(p, -R.hw), off(q, -R.hw), off(q, R.hw), off(p, R.hw)].map((v, j) => [v.x, (j % 3 ? q : p).h - 1.4, v.z]); two(...k, conc2); if (i > 1 && Math.max(P[i - 2].h, p.h) < 3.4 || i + 1 < P.length && Math.max(P[i + 1].h, q.h) < 3.4) { const v = i > 1 && P[i - 2].h < p.h ? p : q; box(v, 0, R.hw * 2, .6, -.4, v.h - 1.2, conc2); } }
      if (p.in && q.in) { for (const sd of [-1, 1]) wall(sd * (R.hw + .7), v => v.h - 1, v => v.h + 6.6, conc2); strip(e, s0, s1, -R.hw - .7, R.hw + .7, 6.6, conc2); }
      if (p.in !== q.in) { // トンネルの入口
        const v = p.in ? p : q, w = R.hw - .1, u0 = off(v, -w), u1 = off(v, w), y = v.h; two([u0.x, y - .5, u0.z], [u1.x, y - .5, u1.z], [u1.x, y + 5.8, u1.z], [u0.x, y + 5.8, u0.z], dark);
        for (const sd of [-1, 1]) box(v, sd * (R.hw + .7), 1.6, 1.8, y - 3, y + 7.6, conc); box(v, 0, R.hw * 2 + 3, 1.8, y + 5.6, y + 7.6, conc);
      }
      const m = (p.h + q.h) / 2; if (m > 1.5 && Math.max(p.g, q.g) < 1.5) { const k = v => ({ x: v.x + .55 * v.h, z: v.z - .5 * v.h }); H.flat(k(off(p, -R.hw)), k(off(q, -R.hw)), k(off(q, R.hw)), k(off(p, R.hw)), Y.shade, dark); }
    }
    // 柱。下の道や線路のじゃまになる所には立てない。大通りの上では、まん中に細い柱を立てる
    for (let s = a + 9; s < b - 4; s += 28) for (const t of [0, 7, -7]) {
      const p = at(e, Math.max(a + 2, Math.min(b - 2, s + t))), g = heightAt(p.x, p.z); if (p.h < 3.6 || g > p.h - 2.6) break;
      const r = roads.nearestEdge(p.x, p.z, 12), over = r && r.d < ROAD[r.e.type].hw + 1, mid = over && (r.e.type === 1 || r.e.type === BIG) && r.d < .6; if (over && !mid) continue;
      if (roads.rails && roads.rails().some(l => l.y < p.h && l.poly.pts.some(q => Math.abs(q.x - p.x) < 9 && Math.abs(q.z - p.z) < 9))) continue;
      const o = roads.nearestEdge(p.x, p.z, 9, true); if (o && o.e !== e && pointAt(o.e, o.s).y < p.h - 3) continue;
      box(p, 0, mid ? (r.e.type === BIG ? .7 : 1) : 2.2, 2.2, isWater(p.x, p.z) ? -9 : Math.min(-.4, g - 1), p.h - 2.4, conc2); box(p, 0, R.hw * 2 - 2.4, 1.9, p.h - 2.5, p.h - 1.4, conc2); break;
    }
    let sd = 1; for (let s = a + 20; s < b - 8; s += 40) { const p = at(e, s); if (heightAt(p.x, p.z) > p.h + .5 || Math.abs(p.x) > HALF + 400) continue; sd = -sd; const u = off(p, sd * (R.hw - .15)), v = off(p, sd * (R.hw - 1.4)); this.b.lampPost.add(u.x, p.h, u.z, .22, 8.4, .22, p.nx, p.nz, .5, .53, .55); this.b.lampPost.add(v.x, p.h + 8.3, v.z, .35, .14, 2.6, p.nx, p.nz, .5, .53, .55); }
    // 出入口の料金所と、行き止まり
    for (const [n, s, m] of [[A, 16, 1], [B, e.len - 16, -1]]) {
      if (!n.hi) { const p = at(e, s); for (const o of [-R.hw + .1, 0, R.hw - .1]) box(p, o, .5, 3, 0, 5.3, conc); box(p, 0, R.hw * 2 + 2, 5, 5.3, 5.8, C(0xe4e6e4)); box(p, 0, R.hw * 2 + 2.1, 3.4, 5.8, 7.5, green); for (const o of [-3.8, 3.8]) box(p, o, 4.6, 3.5, 6.35, 6.95, white); }
      else if (n.edges.length === 1 && !n.outside) { const p = at(e, m > 0 ? .5 : e.len - .5); for (let i = -4; i < 4; i++) box(p, (i + .5) * R.hw / 4, R.hw / 4, .5, p.h, p.h + 1.5, i % 2 ? yellow : dark); }
    }
  }

  // ---------- 線路・駅・バス停 ----------
  setRails(transit, roads) {
    const G = new Geo(), conc = C(0xb3b5b0), conc2 = C(0x9a9d99), bed = C(0x7d766c), steel = C(0x5a5f66), plat = C(0xc9c6bb), roof = C(0xe4e6e4), yellow = C(0xe8b82e), stair = C(0xd3d0c6), white = C(0xf2f2ee);
    const off = (p, o) => ({ x: p.x + p.dz * o, z: p.z - p.dx * o }), at = (l, s) => pointAt(l.poly, Math.max(0, Math.min(l.poly.len, s)));
    const two = (a, b, c, d, col) => { G.quad(a, b, c, d, col); G.quad(d, c, b, a, col); };
    const band = (p, q, o0, o1, y, col) => G.flat(off(p, o0), off(q, o0), off(q, o1), off(p, o1), y, col);
    const wall = (p, q, o, y0, y1, col) => { const a = off(p, o), b = off(q, o); two([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], col); };
    /** 線路の向きに合わせた箱。o=横のずれ w=横はば d=長さ */
    const obox = (p, o, w, d, y0, y1, col) => {
      const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const u = off(p, o + a * w / 2); return { x: u.x + p.dx * b * d / 2, z: u.z + p.dz * b * d / 2 }; });
      for (let i = 0; i < 4; i++) { const a = c[i], b = c[(i + 1) % 4]; two([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z], col); } G.flat(c[0], c[1], c[2], c[3], y1, col);
    };
    for (const l of transit.lines) {
      const col = C(COLORS[l.c][1]);
      if (l.kind === 'bus') {
        for (const s of l.stops) { const e = roads.edges[s.e]; if (!e) continue; const p = pointAt(e, s.s), h = ROAD[e.type].hw - 0.6; for (const sd of [-1, 1]) { obox(p, h * sd, .12, .12, .1, 2.9, steel); obox(p, h * sd, .14, .9, 2.1, 3, col); obox(p, h * sd, .16, .9, 1.2, 1.9, white); } }
        continue;
      }
      const L = l.poly, y = l.y;
      for (let i = 1; i < L.pts.length; i++) {
        const p = pointAt(L, L.cum[i - 1] + 0.01), q = pointAt(L, L.cum[i]), m = heightAt((p.x + q.x) / 2, (p.z + q.z) / 2);
        if (m > y + 6) continue; // 山の中はトンネル
        band(p, q, -4.6, 4.6, y, bed);
        for (const o of [-4.6, 4.6]) wall(p, q, o, y - 1.3, y + 0.9, conc);
        for (const o of [-1.95, 1.95]) for (const r of [-.6, .6]) band(p, q, o + r - .09, o + r + .09, y + 0.12, steel);
      }
      // 橋げたの下の面と、柱
      for (let s = 14; s < L.len - 6; s += 25) {
        const p = at(l, s); if (Math.abs(p.x) > HALF + 260 || heightAt(p.x, p.z) > y - 2) continue;
        for (const o of [-3.7, 3.7]) { const u = off(p, o), r = roads.nearestEdge(u.x, u.z, 9), k = roads.nearestHigh(u.x, u.z, 10); if ((r && r.d < ROAD[r.e.type].cw + 0.7) || (k && k.y < y)) continue; obox(p, o, 1.2, 1.6, isWater(u.x, u.z) ? -8 : -1, y - 1.3, conc2); }
        obox(p, 0, 8.8, 1.6, y - 2.4, y - 1.3, conc2);
      }
      for (const st of l.stops) if (!st.out) {
        const P = []; for (let k = -PLAT; k <= PLAT; k += 8) P.push(at(l, st.s + k));
        for (let i = 1; i < P.length; i++) for (const sd of [-1, 1]) {
          const p = P[i - 1], q = P[i];
          band(p, q, sd * 3.5, sd * 8.2, y + 1.05, plat); band(p, q, sd * 3.6, sd * 3.95, y + 1.08, yellow); wall(p, q, sd * 3.5, y, y + 1.05, conc2); wall(p, q, sd * 8.2, y - 0.6, y + 2.2, white); wall(p, q, sd * 8.25, y + 1.3, y + 1.8, col);
          if (i > 1 && i < P.length - 1) { band(p, q, sd * 3, sd * 8.6, y + 5, roof); wall(p, q, sd * 3, y + 4.6, y + 5, col); wall(p, q, sd * 8.6, y + 4.6, y + 5, col); }
          if (i % 2) obox(p, sd * 6.4, .3, .3, y + 1.05, y + 4.8, steel);
        }
        for (const k of [-15, 15]) for (const sd of [-1, 1]) { const p = at(l, st.s + k), u = off(p, sd * 7.1), r = roads.nearestEdge(u.x, u.z, 12); if (r && r.d < ROAD[r.e.type].cw + 1.4) continue; obox(p, sd * 7.1, 2.6, 8, 0, y + 1, stair); obox(p, sd * 8.5, .2, 5, 2.6, 3.7, col); }
        for (const sd of [-1, 1]) for (let k = -PLAT + 4; k < PLAT; k += 20) { const p = at(l, st.s + k), u = off(p, sd * 7.4), r = roads.nearestEdge(u.x, u.z, 9); if (r && r.d < ROAD[r.e.type].cw + 0.7) continue; obox(p, sd * 7.4, .8, .8, -1, y - .6, conc2); }
      }
    }
    if (this.railMesh) { this.scene.remove(this.railMesh); this.railMesh.geometry.dispose(); this.railMesh = null; }
    if (G.p.length) { this.railMesh = new THREE.Mesh(G.build(), this.vert); this.scene.add(this.railMesh); }
    // 高架の影
    const H = new Geo(), dark = C(0x1a2a3c);
    for (const l of transit.rails) for (let i = 1; i < l.poly.pts.length; i++) { const p = pointAt(l.poly, l.poly.cum[i - 1] + 0.01), q = pointAt(l.poly, l.poly.cum[i]); if (Math.max(heightAt(p.x, p.z), heightAt(q.x, q.z)) > 1.5) continue; const w = l.half[i] > 6 ? 8.4 : 4.6, k = v => ({ x: v.x + .55 * l.y, z: v.z - .5 * l.y, dx: v.dx, dz: v.dz }); H.flat(off(k(p), -w), off(k(q), -w), off(k(q), w), off(k(p), w), Y.shade, dark); }
    if (this.railShade) { this.scene.remove(this.railShade); this.railShade.geometry.dispose(); this.railShade = null; }
    if (H.p.length) { const m = this.railShadeMat || (this.railShadeMat = new THREE.MeshBasicMaterial({ color: 0x1a2a3c, transparent: true, opacity: 0.22, depthWrite: false })); this.railShade = new THREE.Mesh(H.build(), m); this.railShade.renderOrder = 5; this.scene.add(this.railShade); }
    this.transit = transit; this.setLines(this.linesOn, this.draft);
  }
  /** 路線図（どこを通るか）と、作っているとちゅうの路線 */
  setLines(on, draft = null) {
    this.linesOn = on; this.draft = draft;
    if (this.lineMesh) { this.scene.remove(this.lineMesh); this.lineMesh.geometry.dispose(); this.lineMesh.material.dispose(); this.lineMesh = null; }
    if (!this.transit || (!on && !draft)) return;
    const G = new Geo(), roads = this.roads;
    const disc = (p, r, y, col) => { for (let i = 0; i < 14; i++) { const a = i / 7 * Math.PI, b = (i + 1) / 7 * Math.PI; G.flat({ x: p.x, z: p.z }, { x: p.x + Math.cos(a) * r, z: p.z + Math.sin(a) * r }, { x: p.x + Math.cos(b) * r, z: p.z + Math.sin(b) * r }, { x: p.x, z: p.z }, y, col); } };
    const put = (l, col, k) => {
      const w = l.kind === 'rail' ? 2.6 : 1.8, y = l.kind === 'rail' ? (l.y || 8.4) + 0.5 : Y.plan, polys = l.poly ? [l.poly] : [...new Set((l.steps || []).map(s => s.e))].map(e => roads.edges[e]).filter(Boolean), sh = l.kind === 'bus' ? (k % 5 - 2) * 1.7 : 0;
      for (const P of polys) for (let i = 1; i < P.pts.length; i++) { const p = pointAt(P, P.cum[i - 1] + 0.01), q = pointAt(P, P.cum[i]), f = (v, o) => ({ x: v.x + v.dz * o, z: v.z - v.dx * o }); G.flat(f(p, sh - w), f(q, sh - w), f(q, sh + w), f(p, sh + w), y, col); }
      for (const s of l.stops || []) if (s && !s.out) { disc(s, l.kind === 'rail' ? 15 : 9, y + 0.05, col); disc(s, l.kind === 'rail' ? 10 : 5.5, y + 0.1, C(0xffffff)); }
      for (const s of l.pts || []) if (!s.st && !l.id) disc(s, 6, y + 0.05, col);
    };
    if (on) this.transit.lines.forEach((l, k) => put(l, C(COLORS[l.c][1]), k));
    if (draft) put(draft, C(draft.ok || (draft.stops || []).length < 2 ? 0x2f7fe0 : 0xe04a3a), 2);
    if (!G.p.length) return;
    this.lineMesh = new THREE.Mesh(G.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.82, depthTest: false })); this.lineMesh.renderOrder = 9; this.scene.add(this.lineMesh);
  }

  // ---------- 空港と飛行機 ----------
  setAirport(A) {
    for (const k of ['portMesh', 'portGlow']) if (this[k]) { this.scene.remove(this[k]); this[k].geometry.dispose(); this[k] = null; }
    this.port = A; if (!A) return;
    const G = new Geo(), L = new Geo(), y = A.y, W = C(0xf0f0ec), asph = C(0x4c4f54), taxi = C(0x5a5d61), apron = C(0xa3a49f), grass = C(0x86a65c), wallc = C(0x8d8f8b), yellow = C(0xe3b52c), glass = C(0x5f7f95), roof = C(0xdfe3e4), steel = C(0x8b9197), red = C(0xc93a30);
    const rect = (u0, u1, v0, v1, h, col, g = G) => g.flat(A.at(u0, v0), A.at(u1, v0), A.at(u1, v1), A.at(u0, v1), h, col);
    const box = (u, v, h0, w, h, d, col, g = G) => { const p = A.at(u, v), t = A.r % 2; g.box(p.x, h0, p.z, t ? d : w, h, t ? w : d, col); };
    const U = PORT.L, V0 = PORT.V0, V1 = PORT.V1;
    // 海の上なら、うめ立てた島の壁
    const edge = [[-U, V0], [U, V0], [U, V1], [-U, V1]].map(q => A.at(...q));
    for (let i = 0; i < 4; i++) { const a = edge[i], b = edge[(i + 1) % 4]; G.quad([a.x, -13, a.z], [b.x, -13, b.z], [b.x, y, b.z], [a.x, y, a.z], wallc); G.quad([b.x, -13, b.z], [a.x, -13, a.z], [a.x, y, a.z], [b.x, y, b.z], wallc); }
    rect(-U, U, V0, V1, y, grass); rect(-305, 305, -23, 23, y + .05, asph);
    for (const s of [-1, 1]) { rect(-303, 303, s * 20.6, s * 21.5, y + .1, W); for (let i = 0; i < 6; i++) for (const e of [-1, 1]) rect(e * 272, e * 298, s * (2.5 + i * 3), s * (4.2 + i * 3), y + .1, W); for (const e of [-1, 1]) rect(e * 215, e * 240, s * 6, s * 10, y + .1, W); }
    for (let u = -200; u < 200; u += 30) rect(u, u + 17, -.5, .5, y + .1, W);
    rect(-305, 305, 26, 42, y + .05, taxi); rect(-304, 304, 33.8, 34.2, y + .1, yellow);
    for (const e of [-1, 1]) { rect(e * 222, e * 304, 20, 30, y + .06, taxi); rect(e * 242, e * 242.4, 4, 34, y + .1, yellow); }
    rect(-140, 140, 42, 90, y + .05, apron); for (const g of GATES) { rect(g - .2, g + .2, 34, 80, y + .1, yellow); }
    rect(-205, -140, 42, 90, y + .05, apron); rect(-215, 215, 104, V1, y + .06, taxi);
    // ターミナル
    box(0, 94, y, 236, 8, 14, C(0xd9dcda)); box(0, 86.8, y + 2.6, 230, 4.4, .5, glass); box(0, 101.2, y + 1, 230, 6, .5, glass); box(0, 94, y + 8, 242, 1, 20, roof); box(0, 94, y + 9, 80, 4.5, 11, C(0xd9dcda)); box(0, 99.8, y + 10, 76, 2.6, .5, glass); box(0, 94, y + 13.5, 86, .9, 16, roof); box(0, 104.5, y + 5.2, 120, .5, 6, roof);
    for (const g of GATES) { box(g - 9, 78, y + 3.2, 3, 2.7, 17, C(0xc9cdcc)); box(g - 6.5, 69, y + 3.2, 6, 2.7, 3, C(0xc9cdcc)); box(g - 9, 71, y, .8, 3.3, .8, steel); }
    for (let u = -200; u < 210; u += 8) if (Math.abs(u) > 126) { rect(u, u + .25, 96, 103, y + .1, W); if (rnd(u) > .35) { const c = C([0xe8e8e4, 0x3a4048, 0xb5352e, 0x2f5f9e][Math.floor(rnd(u + 3) * 4)]); box(u + 4, 99.5, y + .3, 1.8, .8, 4.4, c); box(u + 4, 99.9, y + 1.1, 1.5, .6, 2.3, glass); } }
    for (const s of [-1, 1]) rect(Math.min(s * 126, s * 212), Math.max(s * 126, s * 212), 95, 104, y + .06, taxi);
    // 管制塔・格納庫・吹き流し
    box(160, 72, y, 7, 30, 7, C(0xe2e4e2)); box(160, 72, y + 30, 11, 1, 11, roof); box(160, 72, y + 31, 9.5, 3.6, 9.5, C(0x3e5a6c)); box(160, 72, y + 34.6, 11, .9, 11, roof); box(160, 72, y + 35.5, .5, 6, .5, red); box(160, 72, y, 20, 5, 14, C(0xd0d3d0));
    box(-178, 74, y, 46, 14, 26, C(0xc4cbcf)); box(-178, 74, y + 14, 48, 1.4, 28, C(0x3c6e9e)); box(-178, 60.8, y, 38, 11, .5, C(0x9aa5ab)); box(250, 52, y, .4, 7, .4, W); box(253, 52, y + 6, 5, 1.1, 1.1, red);
    // 入口の道と、街の道をつなぐ
    if (A.spot) { const s = A.spot, dx = s.x - s.gx, dz = s.z - s.gz, l = Math.hypot(dx, dz) || 1, nx = -dz / l * 5, nz = dx / l * 5, bx = s.gx - dx / l * 4, bz = s.gz - dz / l * 4; G.quad([bx + nx, y + .07, bz + nz], [s.x + nx, Y.road - .02, s.z + nz], [s.x - nx, Y.road - .02, s.z - nz], [bx - nx, y + .07, bz - nz], taxi); G.quad([bx - nx, y + .07, bz - nz], [s.x - nx, Y.road - .02, s.z - nz], [s.x + nx, Y.road - .02, s.z + nz], [bx + nx, y + .07, bz + nz], taxi); }
    this.portMesh = new THREE.Mesh(G.build(), this.vert); this.scene.add(this.portMesh);
    // 夜のあかり
    const dot = (u, v, col, w = .8) => box(u, v, y + .1, w, .5, w, col, L), wh = C(0xfff2c0), gr = C(0x46e08a), bl = C(0x4a86ff), rd = C(0xff4a3a);
    for (let u = -300; u <= 300; u += 25) { dot(u, -23.5, wh); dot(u, 23.5, wh); if (Math.abs(u) < 300) { dot(u, 25.5, bl, .6); dot(u, 42.5, bl, .6); } }
    for (let v = -20; v <= 20; v += 5) { dot(-306, v, A.d > 0 ? gr : rd); dot(306, v, A.d > 0 ? rd : gr); }
    box(0, 86.4, y + 3, 226, 3, .3, C(0xffe3a0), L); box(0, 101.6, y + 1.5, 226, 4, .3, C(0xffe3a0), L); box(160, 72, y + 32, 9.8, 1.4, 9.8, C(0xbfe6ff), L); box(160, 72, y + 41.5, .9, .9, .9, rd, L);
    this.portGlow = new THREE.Mesh(L.build(), this.glowMat || (this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true }))); this.scene.add(this.portGlow);
  }
  /** 置く前の空港。うるさくなる場所もオレンジ色で見せる */
  setPortPlan(A, ok) {
    if (this.portPlan) { this.scene.remove(this.portPlan); this.portPlan.geometry.dispose(); this.portPlan.material.dispose(); this.portPlan = null; }
    if (!A) return;
    const G = new Geo(), y = Math.max(1.4, A.y + .2), rect = (u0, u1, v0, v1, h, col) => G.flat(A.at(u0, v0), A.at(u1, v0), A.at(u1, v1), A.at(u0, v1), h, col);
    if (ok !== null) { const m = C(ok ? 0x3f8fe8 : 0xe04a3a); rect(-PORT.L, PORT.L, PORT.V0, PORT.V1, y, m); rect(-300, 300, -20, 20, y + .3, C(0x3c4046)); rect(-120, 120, 88, 102, y + .3, C(0xffffff)); rect(-10, 10, 104, 124, y + .3, C(0xffc928)); rect(-80, 80, PORT.V1, PORT.V1 + 8, y + .3, C(0xffc928)); }
    const o = C(0xf08a24); for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = PORT.L + i * 80, w = 175 * (1 - i / 9); rect(Math.min(s * a, s * (a + 74)), Math.max(s * a, s * (a + 74)), -w, w, y - .3, o); }
    for (const [a, b] of [[-175, PORT.V0 - 4], [PORT.V1 + 12, 175]]) rect(-PORT.L, PORT.L, a, b, y - .3, o);
    this.portPlan = new THREE.Mesh(G.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthTest: false })); this.portPlan.renderOrder = 9; this.scene.add(this.portPlan);
  }
  /** 飛行機の形。まえが＋z */
  planeGeo(tail) {
    const G = new Geo(), W = C(0xf4f5f3), belly = C(0xc9ced1), win = C(0x37495a), t = C(tail), eng = C(0x9aa2a8), dark = C(0x2a2d31), N = 10;
    const ring = (z, r, dy) => Array.from({ length: N }, (_, i) => { const a = i / N * Math.PI * 2; return [Math.sin(a) * r, 3.5 + dy + Math.cos(a) * r, z]; });
    const S = [[18, .15, -.5], [17, .95, -.35], [15, 1.6, -.12], [12, 1.95, 0], [-8, 1.95, 0], [-13, 1.45, .45], [-18, .35, 1.2]].map(q => ring(...q));
    for (let k = 1; k < S.length; k++) for (let i = 0; i < N; i++) { const j = (i + 1) % N, m = (i + .5) / N; G.quad(S[k - 1][i], S[k][i], S[k][j], S[k - 1][j], m > .32 && m < .68 ? belly : W); }
    const two = (a, b, c, d, col) => { G.quad(a, b, c, d, col); G.quad(d, c, b, a, col); };
    for (const s of [-1, 1]) {
      two([s * 1.6, 2.7, 4.5], [s * 17, 3.7, -4.5], [s * 17, 3.7, -6.6], [s * 1.6, 2.7, -3.5], belly); two([s * 17, 3.7, -4.6], [s * 17.6, 5.3, -6], [s * 17.6, 5.3, -7.2], [s * 17, 3.7, -6.6], t);
      two([s * .8, 4.9, -13.2], [s * 6.4, 5.3, -16.6], [s * 6.4, 5.3, -18], [s * .8, 4.9, -16.8], belly);
      G.box(s * 5.7, 1.25, 2.4, 1.7, 1.7, 4, eng); G.box(s * 5.7, 1.4, 4.45, 1.4, 1.4, .15, dark);
      for (let z = 11; z > -9; z -= 1.5) two([s * 1.93, 3.75, z], [s * 1.93, 3.75, z - .7], [s * 1.86, 4.35, z - .7], [s * 1.86, 4.35, z], win);
      two([s * .1, 4.1, 17], [s * 1.35, 3.95, 15.2], [s * 1.2, 4.6, 14.8], [s * .1, 4.75, 15.6], win);
      G.box(s * 2.4, 0, -1.5, .5, 1.1, 1.2, dark); G.box(s * 2.4, .8, -1.5, .3, 1.9, .3, eng); two([s * 1.95, 3.1, 13], [s * 1.95, 3.1, -9], [s * 1.98, 3.35, -9], [s * 1.98, 3.35, 13], t);
    }
    G.box(0, 0, 13, .5, .9, .9, dark); G.box(0, .7, 13, .3, 1.8, .3, eng);
    two([0, 5.2, -11.5], [0, 11, -16.6], [0, 11, -18.8], [0, 5.2, -17.2], t); two([.12, 5.2, -11.5], [.12, 11, -16.6], [.12, 11, -18.8], [.12, 5.2, -17.2], t);
    return G.build();
  }
  setPlanes(A) {
    const P = this.planePool || (this.planePool = []), L = A ? A.planes : [];
    while (P.length < Math.min(6, L.length)) {
      const g = new THREE.Group(); g.rotation.order = 'YXZ'; const body = new THREE.Mesh(this.planeGeo([0x1f6fc4, 0xcf3339, 0x2c9a4b, 0xe5781e, 0x7f4db3][P.length % 5]), this.vert), lamps = new Geo();
      lamps.box(17.3, 3.8, -5.5, .5, .4, .8, C(0x40ff80)); lamps.box(-17.3, 3.8, -5.5, .5, .4, .8, C(0xff4030)); lamps.box(0, 1.3, 0, .6, .4, .8, C(0xff3020)); lamps.box(0, 11, -18, .4, .4, .4, C(0xffffff));
      const l = new THREE.Mesh(lamps.build(), this.glowMat || (this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true }))); g.add(body, l); this.scene.add(g);
      const m = this.planeShade || (this.planeShade = new THREE.MeshBasicMaterial({ color: 0x1a2a3c, transparent: true, opacity: .26, depthFunc: THREE.LessDepth })), sh = new THREE.Mesh(body.geometry, m); sh.scale.y = .002; sh.rotation.order = 'YXZ'; sh.renderOrder = 6; this.scene.add(sh);
      P.push({ g, l, sh });
    }
    P.forEach((q, i) => {
      const p = L[i]; q.g.visible = !!p; q.sh.visible = !!p && this.shadows && p.y < 260; if (!p) return;
      const a = Math.atan2(p.dx, p.dz), gy = p.y > 0 ? A.y + .15 : A.y + .15; q.g.position.set(p.x, p.y + A.y + .1, p.z); q.g.rotation.set(-p.pitch, a, p.bank); q.l.visible = this.time5 % 1 < .5 || this.night.value > .5;
      const x = p.x + .55 * p.y, z = p.z - .5 * p.y, h = Math.max(gy, heightAt(x, z) + .4, -1.6); q.sh.position.set(x, h, z); q.sh.rotation.y = a;
      if (h > 6 && p.y > 0) q.sh.visible = false; // 山の斜面には、うまく落とせない
    });
    if (this.portGlow) this.portGlow.visible = this.night.value > .35;
  }
  /** 乗り物に乗った時の、目の場所と向き。kind ごとに変わる */
  pose(r) {
    const t = r.car, o = r.o || (r.o = {});
    if (t.kind === 'train') { this.transit.carAt(t.t, 0, o); t.x = o.x; t.z = o.z; t.y = o.y; t.dx = o.dx; t.dz = o.dz; t.v = t.t.v; return { eye: CAR_L / 2 + .3, up: 2.3, back: 34, high: 13, side: 1.6, y: o.y, tail: 0, look: 40 }; }
    if (t.kind === 'plane') return { eye: 17.6, up: 5.2, back: 58, high: 15, side: 2.6, y: t.y + (this.port ? this.port.y : 0), tail: 0, look: 60 };
    if (t.look) return { eye: .25, up: t.kid ? 1.12 : 1.5, back: 3.4, high: 2.3, side: .1, y: Y.walk, tail: 0, look: 6 };
    return { eye: .3, up: t.len > 6 ? 2.5 : 1.55, back: 12, high: 5.2, side: t.len > 6 ? 1.3 : 1, y: t.y || 0, tail: t.len / 2, look: 30 };
  }

  setLights(traffic) {
    this.time5 = traffic.time * 1.2;
    const B = this.b.lamp; B.begin();
    for (const p of traffic.special) { const on = Math.floor(traffic.time * 5) % 2, f = p.kind === 'fire'; for (const sd of [-1, 1]) B.add(p.x - p.dx * 2 + p.dz * sd * .5, (p.y || 0) + (f ? 3.1 : p.kind === 'amb' ? 2.6 : 1.65), p.z - p.dz * 2 - p.dx * sd * .5, .6, .35, .4, p.dx, p.dz, sd > 0 === !!on ? 1 : .35, .03, .02); }
    for (const l of this.lights) {
      const c = traffic.light(l.n, l.i), sx = l.dz, sz = -l.dx;
      // 日本の信号は横ならび：左から青・黄・赤
      const o = (c === 2 ? 0.52 : c === 1 ? 0 : -0.52), [r, g, b] = c === 2 ? [.05, .85, .6] : c === 1 ? [1, .7, .05] : [1, .08, .05];
      B.add(l.x + sx * o, 5.4, l.z + sz * o, 0.42, 0.42, 0.1, l.dx, l.dz, r, g, b);
    }
    B.end();
  }

  /** こみぐあいを道に色でかさねる */
  setHeat(on) {
    this.heat = on;
    if (this.heatMesh) { this.scene.remove(this.heatMesh); this.heatMesh.geometry.dispose(); this.heatMesh = null; }
    if (!on || !this.roads) return;
    const G = new Geo(), stops = [[0, C(0x3fa66b)], [0.45, C(0x9cc04a)], [0.7, C(0xf0b429)], [0.95, C(0xe4572e)], [1.3, C(0x9b1c31)]];
    const color = v => { for (let i = 1; i < stops.length; i++) if (v <= stops[i][0]) return stops[i - 1][1].clone().lerp(stops[i][1], (v - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0])); return stops[4][1]; };
    for (const e of this.roads.liveEdges()) for (const d of [0, 1]) {
      const col = color(this.roads.load(e, d)), w = ROAD[e.type].cw, sg = d ? -1 : 1;
      for (let i = 1; i < e.pts.length; i++) {
        const p = pointAt(e, e.cum[i - 1] + 0.01), q = pointAt(e, e.cum[i]);
        const f = (k, o) => ({ x: k.x + k.dz * o * sg, z: k.z - k.dx * o * sg, h: k.y });
        G.flat(f(p, 0.15), f(q, 0.15), f(q, w), f(p, w), Y.heat, col);
      }
    }
    this.heatMesh = new THREE.Mesh(G.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false }));
    this.heatMesh.renderOrder = 6;
    this.scene.add(this.heatMesh);
  }

  /** これから引く道の下書き */
  showPlan(P) {
    if (this.planMesh) { this.scene.remove(this.planMesh); this.planMesh.geometry.dispose(); this.planMesh = null; }
    if (!P) return;
    const G = new Geo(), col = C(P.ok ? 0x2f7fe0 : 0xe04a3a), R = ROAD[P.type], n = Math.max(1, P.poly.pts.length - 1);
    for (let i = 1; i <= n; i++) {
      const p = pointAt(P.poly, P.poly.cum[i - 1] + 0.01), q = pointAt(P.poly, P.poly.cum[i]);
      const f = (k, o) => ({ x: k.x + k.dz * o, z: k.z - k.dx * o, h: k.y });
      G.flat(f(p, -R.hw), f(q, -R.hw), f(q, R.hw), f(p, R.hw), Y.plan, col);
    }
    const disc = (x, z, r) => { for (let i = 0; i < 16; i++) { const a = i / 8 * Math.PI, b = (i + 1) / 8 * Math.PI; G.flat({ x, z }, { x: x + Math.cos(a) * r, z: z + Math.sin(a) * r }, { x: x + Math.cos(b) * r, z: z + Math.sin(b) * r }, { x, z }, Y.plan + 0.1, col); } };
    disc(P.ax, P.az, R.hw + 2); disc(P.bx, P.bz, R.hw + 2);
    if (P.handle) disc(P.handle.x, P.handle.z, Math.max(9, this.cam.dist * 0.022));
    this.planMesh = new THREE.Mesh(G.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.72, depthTest: false }));
    this.planMesh.renderOrder = 9;
    this.scene.add(this.planMesh);
  }

  // ---------- 建物 ----------
  setLots(lots) {
    const B = this.b, K = ['wall', 'gable', 'tube', 'pad', 'zone', 'green'];
    for (const k of K) B[k].begin();
    this.stacks = []; this.mills = []; this.fires = [];
    const zc = { 0: [.95, .95, .95], 1: [.2, .62, .22], 2: [.12, .4, .85], 3: [.9, .6, .06], 4: [.5, .25, .7] };
    for (const l of lots.list) {
      if ((this.layer === 'trash' || this.layer === 'safe' || this.layer === 'edu') && l.b) {
        const b = l.b, f = l.zone === 4 ? FAC[l.f] : null; let c;
        if (this.layer === 'trash') c = f ? (f.trash ? [.5, .25, .7] : [.5, .5, .5]) : b.trash > 60 ? [.45, .02, .1] : b.trash > 25 ? [.95, .5, .02] : [.12, .6, .25];
        else if (this.layer === 'edu') { const s = b.edu < .3, m = b.med < .3; c = f ? (f.pupils || f.care || f.uni ? [.5, .25, .7] : [.5, .5, .5]) : l.zone !== 1 ? [.62, .62, .6] : s && m ? [.45, .02, .1] : s ? [.95, .5, .02] : m ? [.1, .3, .95] : [.12, .6, .25]; }
        else { const far = b.far, th = l.zone < 3 && !((b.cover || 0) > 0.35); c = f ? (f.fire || f.safe ? [.5, .25, .7] : [.5, .5, .5]) : far && th ? [.45, .02, .1] : far ? [.95, .5, .02] : th ? [.1, .3, .95] : [.12, .6, .25]; }
        B.zone.add(l.x, Y.pad + 0.03, l.z, LOT_W - 0.6, 1, LOT_D + 6, l.dx, l.dz, ...c);
      } else if (this.layer === 'util' && l.b) {
        const b = l.b, c = l.zone === 4 ? (b.broken || b.move ? [.9, .1, .1] : [.5, .25, .7]) : b.dark && b.dry ? [.45, .02, .1] : b.dark ? [.95, .5, .02] : b.dry ? [.1, .3, .95] : [.12, .6, .25];
        B.zone.add(l.x, Y.pad + 0.03, l.z, LOT_W - 0.6, 1, LOT_D + 6, l.dx, l.dz, ...c);
      } else if (this.zoneMode || (l.zone && !l.b)) {
        const mv = this.moving, c = mv && l === mv.to ? [1, .72, .02] : mv && l === mv.from ? [.95, .3, .05] : zc[l.zone], k = this.zoneMode ? 1 : 0.8;
        if (!l.b || this.zoneMode) B.zone.add(l.x, Y.pad + 0.03, l.z, LOT_W - 1.2, 1, LOT_D - 1.2, l.dx, l.dz, c[0] * k, c[1] * k, c[2] * k);
      }
      if (l.b) this.building(l);
    }
    for (const k of K) B[k].end();
  }

  building(l) {
    const B = this.b, b = l.b, s = b.seed, rx = l.dz, rz = -l.dx; // rx,rz=右向き
    const at = (r, f) => [l.x + rx * r + l.dx * f, l.z + rz * r + l.dz * f];
    const old = b.vac ? 0.55 : 1; // 空き家は色があせて、明かりがつかない
    const wall = (r, f, y, w, h, d, c, st) => { const p = at(r, f); B.wall.add(p[0], y, p[1], w, h, d, l.dx, l.dz, c[0] * old, c[1] * old, c[2] * old, st, b.dark || b.vac ? -(s % 61) - 1 : s % 61); };
    const roof = (r, f, y, w, h, d, c, turn) => { const p = at(r, f); B.gable.add(p[0], y, p[1], turn ? d : w, h, turn ? w : d, turn ? rx : l.dx, turn ? rz : l.dz, c[0], c[1], c[2]); };
    const pad = c => B.pad.add(l.x, Y.pad, l.z, LOT_W, 1, LOT_D + 9.9, l.dx, l.dz, ...(b.vac ? [.24, .33, .12] : c));
    if (b.vac) for (let i = 0; i < 5; i++) { const p = at(-7 + ((s * (i + 3)) % 15), 7 + ((s + i * 5) % 4) * .9); B.green.add(p[0], 0, p[1], 1.5, 1.2, 1.5, l.dx, l.dz, .2, .32, .08); }
    if (b.trash > 25) for (let i = 0; i < Math.min(6, 1 + b.trash / 14); i++) { const p = at(-4 + (i % 3) * 1.1, 9 + Math.floor(i / 3) * 1); B.green.add(p[0], 0, p[1], 1.25, 1.1, 1.25, l.dx, l.dz, ...(i % 2 ? [.62, .68, .74] : [.12, .28, .5])); }
    if (b.fire && l.zone < 4) this.fires.push([l.x, [[7, 8, 24, 60], [5, 13, 25, 60], [7, 10, 14]][l.zone - 1][b.lv], l.z]);
    if (l.zone === 4) return b.move ? this.moveSite(l, { at, wall, pad }) : this.facility(l, { at, wall, roof, pad });
    // 工事中
    if (b.build < 1) {
      pad([.42, .36, .27]);
      const H = [[7, 9, 30, 60], [5, 14, 26, 60], [7, 10, 14]][l.zone - 1][b.lv];
      wall(0, 0, 0, 12, Math.max(1, H * b.build), 13, [.36, .5, .56], 4);
      return;
    }
    const pick = a => a[s % a.length], pick2 = a => a[(s * 7 + 3) % a.length];
    const wallC = pick([[.86, .82, .73], [.9, .9, .87], [.74, .65, .53], [.8, .8, .78], [.83, .74, .66], [.62, .64, .62]]);
    const tile = pick2([[.085, .1, .125], [.12, .13, .14], [.2, .1, .075], [.06, .1, .15], [.15, .115, .09]]);
    const gray = [.5, .5, .48], v = (s % 10) / 10;
    if (l.zone === 1) {
      if (b.lv === 0) {
        pad([.3, .38, .19]);
        for (const [r, k] of [[-3.9, 0], [3.9, 1]]) {
          const c = k ? wallC : pick2([[.88, .86, .8], [.7, .62, .52], [.8, .82, .83]]), h = 5.4 + ((s + k * 3) % 3) * 0.3, f = -1 + ((s + k) % 3), t = (s + k) % 2 === 0;
          wall(r, f, 0, 6.6, h, 8.6, c, 1); roof(r, f, h, 7.6, 2.1, 9.8, k ? tile : [tile[0] * 1.3, tile[1] * 1.1, tile[2]], t);
          wall(r + 1, f + 4.9, 0, 2, 2.6, 1.4, [c[0] * .8, c[1] * .78, c[2] * .75], 0);
        }
        wall(-6.6, 8.4, 0, 1.6, 1.1, 1.2, [.13, .27, .09], 0); if (s % 2) wall(6.4, 8.4, 0, 2, 1.3, 1.2, [.16, .3, .1], 0);
      } else if (b.lv === 1) {
        pad([.4, .41, .37]);
        const h = 6 + (s % 2) * 3; wall(0, -1.5, 0, 14, h, 9.5, wallC, 2);
        if (s % 3) roof(0, -1.5, h, 15, 1.7, 11, tile); else wall(0, -1.5, h, 14.4, .5, 9.9, gray, 0);
        wall(-7.4, -1.5, 0, .9, h, 2.4, gray, 0);
      } else {
        pad([.46, .46, .43]);
        const tall = b.lv === 3, h = tall ? 54 + v * 34 : 21 + (s % 6) * 3, w = tall ? 13.5 : 14.6, d = tall ? 14 : 11.5, c = pick([[.86, .84, .78], [.68, .56, .47], [.9, .9, .9], [.6, .62, .65], [.78, .7, .6]]);
        wall(0, -1.5, 0, w, h, d, c, 2); wall(0, -1.5, h, w + .3, .9, d + .3, [c[0] * .75, c[1] * .75, c[2] * .75], 0);
        wall(3, -3, h, 4.5, tall ? 4.5 : 3, 4, gray, 0); wall(0, 5.6, 0, 6, 3.2, 3.4, [.35, .33, .3], 0);
      }
    } else if (l.zone === 2) {
      pad([.3, .31, .32]);
      if (b.lv === 0) { const h = 4.6 + (s % 3) * .3; wall(0, -3, 0, 14, h, 10.5, [.9, .9, .87], 5); wall(0, -3, h, 14.3, .35, 10.8, gray, 0); wall(4, -4, h, 2, 1.1, 1.6, [.7, .72, .72], 0); }
      else if (b.lv === 1) { const h = 11 + (s % 4) * 3; wall(0, -1, 0, 14, h, 15, wallC, 5); wall(0, -1, h, 14.3, .7, 15.3, gray, 0); wall(6.2, 6.8, 5, .5, h - 6.5, 1.6, pick2([[.7, .1, .08], [.06, .24, .6], [.85, .5, .04], [.04, .4, .24]]), 0); wall(-3, -4, h, 4, 2.4, 3.6, gray, 0); }
      else if (b.lv === 2) { const h = 22 + (s % 4) * 3; wall(0, -.5, 0, 15.6, h, 18, [.88, .86, .82], 5); wall(0, -.5, h, 15.8, 1, 18.2, gray, 0); wall(0, 6, h, 9, 3.4, .8, pick2([[.75, .08, .1], [.05, .25, .65], [.86, .42, .03]]), 0); }
      else { const h = 58 + v * 50, c = pick([[.32, .45, .52], [.5, .55, .57], [.25, .33, .4], [.7, .72, .72]]); wall(0, -.5, 0, 15.4, 9, 17, [.6, .6, .58], 5); wall(0, -1, 9, 14, h - 9, 14.5, c, 3); wall(0, -1, h, 14.2, 1, 14.7, [.4, .42, .44], 0); wall(0, -2, h, 6, 4, 6, gray, 0); }
    } else {
      pad([.36, .35, .32]);
      const c = pick([[.62, .66, .66], [.72, .68, .58], [.5, .58, .62], [.76, .76, .73]]), rc = pick2([[.16, .28, .34], [.32, .34, .35], [.36, .16, .1]]);
      if (b.lv === 0) { wall(0, -1.5, 0, 14, 5.5, 13, c, 4); for (const f of [-5.8, -1.5, 2.8]) roof(0, f, 5.5, 14.2, 1.9, 4.4, rc); }
      else {
        const big = b.lv === 2, h = big ? 13 : 8.5;
        wall(-1, -1, 0, 13.5, h, 17, c, 4); roof(-1, -1, h, 14, 2.4, 17.6, rc, true);
        const [x, z] = at(6.7, -6); if (b.occ > 1) this.stacks.push([x, big ? 30 : 20, z, big ? 1.3 : 0.9]); B.tube.add(x, 0, z, 2, big ? 30 : 20, 2, l.dx, l.dz, .75, .73, .7);
        B.tube.add(x, big ? 26 : 17, z, 2.08, 2, 2.08, l.dx, l.dz, .7, .13, .09);
        if (big) { const [u, w] = at(6.4, 3); B.tube.add(u, 0, w, 3.4, 8, 3.4, l.dx, l.dz, .85, .86, .86); }
      }
    }
  }

  /** 移設の工事中：足場がだんだん高くなり、クレーンが立つ */
  moveSite(l, { at, wall, pad }) {
    const B = this.b, H = 3 + (1 - l.b.move / MOVE.hours) * 10, yel = [.86, .55, .03];
    pad([.42, .36, .27]); wall(-1.5, -1.5, 0, 10, H, 11, [.36, .5, .56], 4);
    for (const r of [-7, 4]) for (const f of [-7.5, 4.5]) wall(r, f, 0, .35, H + 1.5, .35, [.62, .63, .62], 0);
    const [x, z] = at(6.4, -3); B.tube.add(x, 0, z, 1.1, 22, 1.1, l.dx, l.dz, ...yel); wall(1.5, -3, 21, 15, .9, .9, yel, 0); wall(-4, -3, H + 3, .2, 18 - H, .2, [.2, .2, .2], 0);
    for (const r of [-6, -2, 2, 6]) wall(r, 9, 0, 3.2, 1.3, .25, r % 4 ? [.9, .9, .88] : yel, 0);
  }
  /** 施設の形 */
  facility(l, { at, wall, roof, pad }) {
    const B = this.b, k = l.f, tube = (r, f, y, w, h, c) => { const [x, z] = at(r, f); B.tube.add(x, y, z, w, h, w, l.dx, l.dz, ...c); };
    const tree = (r, f, s) => { const [x, z] = at(r, f); B.green.add(x, 0, z, s, s, s, l.dx, l.dz, .13, .28, .08); tube(r, f, 0, .5, s * .35, [.2, .13, .09]); };
    const red = [.6, .05, .03], conc = [.6, .61, .6], run = !l.b.broken;
    if (k === 'solar') { pad([.34, .4, .24]); for (const f of [-7, -3, 1, 5]) { wall(0, f, .9, 14.5, .18, 2.7, [.02, .05, .16], 0); for (const r of [-5.5, 0, 5.5]) wall(r, f, 0, .25, .9, .25, conc, 0); } wall(6, 8.4, 0, 2.4, 2.2, 1.8, conc, 0); }
    else if (k === 'wind') { pad([.3, .42, .2]); tube(0, -2, 0, 2, 42, [.85, .86, .87]); wall(0, -1.6, 41, 1.8, 2, 4.6, [.85, .86, .87], 0); const [x, z] = at(0, 1); this.mills.push([x, 42, z, l.dx, l.dz, run]); }
    else if (k === 'fire' || k === 'gas') {
      const big = k === 'gas', h = big ? 19 : 12; pad([.34, .34, .33]);
      wall(-2, -1, 0, 11.5, h, 15, [.45, .52, .56], 4); wall(-2, -1, h, 7, big ? 5 : 3, 8, [.36, .42, .46], 0); wall(-2, 7.4, 0, 8, 4, 2.6, [.6, .58, .52], 1);
      for (const f of big ? [-6.5, .5] : [-5]) { const H = big ? 58 : 36; tube(6, f, 0, 3, H, [.8, .79, .77]); for (const y of [H - 4, H - 12]) tube(6, f, y, 3.06, 3.4, red); if (run) { const [x, z] = at(6, f); this.stacks.push([x, H, z, big ? 2.4 : 1.8]); } }
    } else if (k === 'tower') { pad([.4, .42, .36]); for (const [r, f] of [[-3, -5], [3, -5], [-3, 1], [3, 1]]) wall(r, f, 0, .6, 14, .6, conc, 0); tube(0, -2, 0, 1.6, 14, conc); tube(0, -2, 14, 11, 6.5, [.5, .68, .76]); tube(0, -2, 20.5, 9, 1, [.4, .55, .62]); }
    else if (k === 'plant') { pad([.42, .43, .4]); for (const r of [-4, 4]) for (const f of [-5.5, 2]) { wall(r, f, 0, 7, 1.1, 6.5, conc, 0); wall(r, f, 1.1, 6.2, .06, 5.7, [.06, .3, .42], 0); } wall(0, 7.6, 0, 12, 4.6, 3.4, [.72, .74, .74], 1); }
    else if (k === 'dump') { pad([.38, .37, .33]); wall(-2.5, -3, 0, 10, 7, 11, [.55, .62, .5], 4); roof(-2.5, -3, 7, 10.6, 1.8, 11.6, [.2, .32, .2]); for (const [r, f, c] of [[5.5, -6, [.2, .4, .6]], [5.5, -3, [.6, .5, .15]], [5.5, 0, [.25, .5, .25]]]) wall(r, f, 0, 3.4, 2, 2.4, c, 0); wall(-3, 6.5, 0, 5, 3, 3, [.75, .74, .7], 1); }
    else if (k === 'burn') { pad([.4, .42, .38]); wall(-1.5, -1.5, 0, 12.5, 15, 15, [.8, .84, .84], 3); wall(-1.5, -1.5, 15, 12.8, .8, 15.3, [.25, .5, .42], 0); wall(-1.5, 7, 0, 9, 4.5, 3, [.55, .6, .58], 0); const H = 46; tube(6, -5, 0, 3, H, [.88, .9, .9]); tube(6, -5, H - 7, 3.08, 5, [.2, .52, .45]); if (run) { const [x, z] = at(6, -5); this.stacks.push([x, H, z, .8]); } }
    else if (k === 'engine') { pad([.4, .4, .39]); wall(-1.5, -2, 0, 12.5, 7.5, 12, [.82, .8, .76], 1); wall(-1.5, 4.1, 0, 11, 4, .5, red, 0); for (const r of [-5, -1.5, 2]) wall(r, 4.4, .2, 2.7, 3.3, .3, [.75, .76, .76], 0); wall(-1.5, -2, 7.5, 12.8, .5, 12.3, conc, 0); wall(6.3, -5, 0, 2.6, 17, 2.6, [.82, .8, .76], 1); wall(6.3, -5, 17, 3, 1.2, 3, red, 0); }
    else if (k === 'koban') { pad([.42, .42, .4]); wall(0, 1, 0, 8, 4, 7, [.88, .87, .82], 5); wall(0, 1, 4, 8.8, .6, 7.8, [.16, .22, .34], 0); tube(0, 5.2, 4.6, 1, 1, [.9, .05, .04]); for (const [r, f, s] of [[-6.3, -7, 6], [6, -6.5, 6.5]]) tree(r, f, s); }
    else if (k === 'police') { pad([.4, .4, .4]); wall(0, -2, 0, 14.5, 16, 12, [.74, .76, .78], 1); wall(0, -2, 16, 14.8, .8, 12.3, [.2, .26, .4], 0); wall(0, 4.6, 0, 6, 3.6, 2, [.4, .44, .5], 0); wall(0, 4.3, 12.4, 3, 2, .4, [.85, .68, .15], 0); tube(4, -4, 16.5, .4, 9, red); }
    else if (k === 'park') { pad([.22, .42, .12]); for (const [r, f, s] of [[-6, -7, 7], [5.5, -7.5, 6], [-6.3, 1, 5.5], [6.2, 5.5, 6], [0, -8.2, 5]]) tree(r, f, s); tube(1, -1.5, .02, 6, .18, [.12, .36, .46]); wall(-3, 5.5, 0, 2.6, .5, .6, [.35, .2, .1], 0); wall(4, 3, 0, .3, 2.6, .3, [.75, .2, .1], 0); wall(4, 0.6, 0, .3, 2.6, .3, [.75, .2, .1], 0); { const [x, z] = at(4, 1.8); B.wall.add(x, 2.5, z, .3, .3, 2.7, l.dx, l.dz, .75, .2, .1, 0, 0); } }
    else if (k === 'school') { // 校舎と校庭、体育館、時計、朝礼台
      pad([.62, .5, .33]); wall(-1.2, -6.2, 0, 13.5, 10.5, 6, [.88, .85, .78], 1); wall(-1.2, -6.2, 10.5, 13.9, .5, 6.4, [.5, .5, .48], 0); wall(-1.2, -3, 0, 3.4, 12.5, 1, [.82, .78, .7], 0); wall(-1.2, -2.4, 10.4, 1.5, 1.5, .1, [.97, .97, .95], 0);
      wall(5.6, 1.6, 0, 4.4, 5, 7.5, [.8, .82, .8], 0); roof(5.6, 1.6, 5, 5, 1.8, 8, [.16, .34, .46]); wall(-3, 5.5, .02, 8.5, .04, .16, [.92, .92, .9], 0); wall(-3, .3, .02, 8.5, .04, .16, [.92, .92, .9], 0); for (const r of [-7.2, 1.2]) wall(r, 2.9, .02, .16, .04, 5.2, [.92, .92, .9], 0);
      for (const [r, f, s] of [[-7, 8.4, 4.4], [2.4, 8.6, 4]]) tree(r, f, s); tube(-5.4, -2.4, 0, .14, 8, [.8, .8, .8]);
    }
    else if (k === 'uni') { pad([.32, .42, .22]); wall(-4.2, -3.5, 0, 6.5, 17, 11, [.6, .36, .27], 1); wall(-4.2, -3.5, 17, 6.9, .6, 11.4, [.86, .84, .78], 0); wall(3.8, -5.5, 0, 8, 11, 7.5, [.66, .42, .32], 1); wall(3.8, -5.5, 11, 8.4, .5, 7.9, [.86, .84, .78], 0); wall(0, -1.6, 0, 3, 25, 3, [.86, .82, .74], 0); wall(0, -.05, 20.5, 2, 2, .1, [.98, .98, .95], 0); roof(0, -1.6, 25, 3.6, 2.6, 3.6, [.2, .34, .3]); for (const [r, f, s] of [[5.5, 2, 6], [-5.5, 7, 5.5], [6.2, 7.4, 5]]) tree(r, f, s); wall(0, 5, .02, 2.2, .05, 10, [.7, .67, .6], 0); }
    else if (k === 'clinic') { pad([.42, .43, .41]); wall(-1.5, -3, 0, 11, 6, 9, [.9, .92, .9], 1); wall(-1.5, -3, 6, 11.4, .5, 9.4, [.3, .55, .5], 0); wall(-1.5, 1.9, 0, 4, 3, 1.2, [.55, .72, .7], 0); for (const [w, h] of [[2.2, .7], [.7, 2.2]]) wall(-1.5, 1.62, 5 - h / 2, w, h, .12, [.12, .55, .3], 0); for (const [r, f, s] of [[6.2, -6, 5.5], [6.2, 4, 4.5]]) tree(r, f, s); }
    else if (k === 'hospital') { pad([.4, .41, .41]); wall(-1, -3.5, 0, 14, 25, 9.5, [.9, .91, .9], 1); wall(-1, -3.5, 25, 14.4, .7, 9.9, [.4, .6, .66], 0); wall(-1, -3.5, 25.7, 6, 3.4, 5, [.8, .82, .82], 0); wall(0, 3.6, 0, 11, 5.5, 5, [.84, .88, .88], 1); wall(0, 6.7, 3.4, 6, .4, 2.6, [.3, .52, .6], 0); for (const [w, h] of [[3.4, 1.1], [1.1, 3.4]]) wall(3.6, 1.32, 21.5 - h / 2, w, h, .14, [.12, .55, .3], 0); tube(-4.6, -3.5, 25.75, 4.6, .2, [.2, .45, .32]); tree(-6.8, 7.8, 5); }
    else { pad([.45, .43, .36]); for (const r of [-2.6, 2.6]) tube(r, 7, 0, .7, 5.4, red); wall(0, 7, 5.3, 8, .6, .8, red, 0); wall(0, 7, 4, 5.6, .4, .5, red, 0); wall(0, -4.5, 0, 7.5, .8, 7, [.5, .48, .44], 0); wall(0, -4.5, .8, 6, 3, 5, [.45, .2, .1], 0); roof(0, -4.5, 3.8, 9, 2.8, 8.4, [.09, .12, .12]); for (const [r, f, s] of [[-6.3, -7, 8], [6.3, -7.5, 8.5], [-6.5, 1, 6.5], [6.6, 0, 6]]) tree(r, f, s); }
  }

  /** けむりと風車：動く物はこれだけ別に、毎コマならべる */
  setAlive(t) {
    const { puff, rotor } = this.b, show = this.cam.dist < 900 || this.ride;
    puff.begin(); rotor.begin();
    if (show && this.stacks) {
      const step = Math.ceil(this.stacks.length / 60) || 1;
      for (let i = 0; i < this.stacks.length; i += step) { const [x, y, z, s] = this.stacks[i]; for (let k = 0; k < 3; k++) { const u = (t * 0.16 + k / 3 + i * 0.37) % 1, w = s * (1.6 + u * 4) * (u > 0.8 ? (1 - u) * 5 : 1); puff.add(x + u * 9, y + 1 + u * 15, z - u * 5, w, w, w, 0, 1, .62, .62, .62); } }
    }
    for (const [x, y, z, dx, dz, run] of this.mills || []) {
      rotor.add(x, y, z, 1, 1, 1, dx, dz, .9, .91, .92);
      const a = run ? t * 1.3 + x : x, c = Math.cos(a), s = Math.sin(a), m = rotor.mesh.instanceMatrix.array, o = (rotor.n - 1) * 16;
      m[o] = dz * c; m[o + 1] = s; m[o + 2] = -dx * c; m[o + 4] = -dz * s; m[o + 5] = c; m[o + 6] = dx * s;
    }
    // 火事のほのおと黒いけむり
    const fl = this.b.flame; fl.begin();
    for (const [x, h, z] of (this.fires || []).slice(0, 8)) {
      for (let i = 0; i < 7; i++) { const u = (t * 0.9 + i * 0.37) % 1, a = i * 2.4 + x, r = 4.2, w = 3.4 * (1 - u * .7) + 1, y = h * (.25 + (i % 3) * .35) + u * 5; fl.add(x + Math.cos(a) * r, y, z + Math.sin(a) * r, w, w * 1.5, w, 0, 1, 1, .32 + .4 * (1 - u), .03); }
      for (let k = 0; k < 6; k++) { const u = (t * 0.2 + k / 6) % 1, w = 5 + u * 13; puff.add(x + u * 16, h + 3 + u * 32, z - u * 9, w, w, w, 0, 1, .06, .06, .07); }
    }
    fl.end();
    puff.end(); rotor.end(); puff.mesh.renderOrder = 7;
  }

  // ---------- お祝い：花火と紙ふぶき ----------
  /** 花火を始める。x,z=みんなが見ている場所、(dx,dz)=花火の上がる向き */
  startFest(x, z, dx, dz, size, people) {
    this.fest = { x, z, dx, dz, t: 0, len: 16 + size * 1.6, dark: 0, watch: false, people };
    people.forEach((p, i) => { const s = i % 5 < 2 ? -1 : 1; p.dx = dx * s; p.dz = dz * s; }); // 何人かは、こちらを向いてよろこぶ
  }
  /** 紙ふぶき（お願いがかなった場所） */
  pop(x, z) { this.pops.push({ x, z, t: 0 }); if (this.pops.length > 4) this.pops.shift(); }
  setFest(dt) {
    const S = this.b.spark, f = this.fest, big = Math.max(1, this.cam.dist / 150); S.begin();
    for (const p of this.pops) {
      p.t += dt; const u = p.t;
      for (let i = 0; i < 70; i++) {
        const a = rnd(i * 3.7 + p.x) * 6.283, v = 3 + rnd(i * 1.9) * 7, up = 13 + rnd(i * 5.3) * 9, w = Math.max(0, u - rnd(i * 2.3) * 0.25), k = (1 - Math.exp(-w * 1.6)) / 1.6;
        const y = 9 + (up * k * 1.7 - 2.6 * w * w) * big; if (y < 0.3) continue;
        const c = PARTY[i % PARTY.length], s = big * (0.8 + 0.6 * Math.abs(Math.sin(u * 7 + i))); S.add(p.x + Math.cos(a) * v * k * 1.6 * big, y, p.z + Math.sin(a) * v * k * 1.6 * big, s, s * 0.35, s, Math.cos(a + u * 3), Math.sin(a + u * 3), c.r, c.g, c.b);
      }
    }
    if (this.pops.length && this.pops[0].t > 5) this.pops.shift();
    if (f) {
      f.t += dt; f.dark += ((f.watch && f.t < f.len - 2.5 ? 1 : 0) - f.dark) * Math.min(1, dt * 1.8);
      for (const p of f.people) p.t += dt * (0.8 + (p.hop || 0));
      const n = Math.floor(f.t / SHOT), last = Math.floor((f.len - 5.5) / SHOT); // 最後の花火が消えるまで待つ
      for (let j = Math.max(0, n - 6); j <= Math.min(n, last); j++) { this.burst(S, f, j, f.t - j * SHOT); if (j > last - 5) this.burst(S, f, j + 500, f.t - j * SHOT - 0.2); } // 最後は、いっぺんに
      if (f.t > f.len) this.fest = null;
    }
    S.end();
  }
  /** 花火1発。u=打ち上げてからの秒数 */
  burst(S, f, j, u) {
    if (u < 0) return;
    const RISE = 0.9, side = (rnd(j * 3.1 + 1) - 0.5) * 120, deep = 150 + (rnd(j * 7.7 + 2) - 0.5) * 60, h = 58 + rnd(j * 5.9 + 3) * 28, x = f.x + f.dx * deep - f.dz * side, z = f.z + f.dz * deep + f.dx * side;
    if (u < RISE) { const k = u / RISE, y = h * (1 - (1 - k) * (1 - k)); for (let i = 0; i < 4; i++) S.add(x, Math.max(1, y - i * 2.6), z, 1.1 - i * 0.22, 1.8, 1.1 - i * 0.22, 0, 1, 1, 0.8, 0.45); return; }
    const kind = j % 4, v = u - RISE, L = kind === 3 ? 3 : 2.2; if (v > L) return;
    const R = (kind === 3 ? 25 : 19) + rnd(j * 2.7) * 9, N = 84, c0 = PARTY[Math.floor(rnd(j * 9.1) * PARTY.length)], c1 = PARTY[Math.floor(rnd(j * 4.3 + 5) * PARTY.length)], tw = this.shadows ? 3 : 1; // 重い時は、尾をひかない
    for (let i = 0; i < N; i++) {
      const y = 1 - (i + 0.5) / N * 2, q = Math.sqrt(1 - y * y), a = i * 2.39996 + j, in2 = kind === 1 && i % 2, r0 = R * (in2 ? 0.5 : 1);
      for (let t = 0; t < tw; t++) {
        const w = v - t * 0.07; if (w < 0) continue;
        const r = r0 * (1 - Math.exp(-w * 2.9)), k = 1 - w / L, s = (kind === 3 ? 1.5 : 1.9) * Math.sqrt(k) * (1 - t * 0.28) * (kind === 2 && k < 0.5 ? (Math.sin(u * 31 + i * 2) > 0 ? 1.3 : 0.2) : 1);
        const c = kind === 3 ? GOLD : in2 ? c1 : c0, b = (0.55 + k * 0.6) * (v < 0.12 ? 1.8 : 1);
        S.add(x + Math.cos(a) * q * r, h + y * r - (kind === 3 ? 4.6 : 2.4) * w * w, z + Math.sin(a) * q * r, s, s, s, 0, 1, c.r * b, c.g * b, c.b * b);
      }
    }
  }

  /** 買った土地の境目（黄色い線）と、土地を買う時の色 */
  setLand(land, show) {
    for (const m of this.landMesh || []) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
    const G = new Geo(), H = new Geo(), yel = C(0xf5c518), blue = C(0x2f7fe0), gray = C(0x31404f), has = (i, j) => i >= 0 && j >= 0 && i < NT && j < NT && land.own[j * NT + i];
    const y = (x, z) => Math.max(heightAt(x, z), WATER_Y) + 0.45;
    const wallLine = (x0, z0, x1, z1) => {
      const n = 25, w = show ? 3.2 : 1.6, px = z1 === z0 ? 0 : w / 2, pz = z1 === z0 ? w / 2 : 0;
      for (let i = 0; i < n; i++) { if (i % 2 && !show) continue; const a = lerp(x0, x1, i / n), b = lerp(z0, z1, i / n), c = lerp(x0, x1, (i + 1) / n), d = lerp(z0, z1, (i + 1) / n), ya = y(a, b), yb = y(c, d); H.quad([a - px, ya, b + pz], [c - px, yb, d + pz], [c + px, yb, d - pz], [a + px, ya, b - pz], yel, [0, 1, 0]); }
    };
    for (let j = 0; j < NT; j++) for (let i = 0; i < NT; i++) {
      const x = i * TILE - HALF, z = j * TILE - HALF;
      if (has(i, j)) { if (!has(i - 1, j)) wallLine(x, z, x, z + TILE); if (!has(i + 1, j)) wallLine(x + TILE, z, x + TILE, z + TILE); if (!has(i, j - 1)) wallLine(x, z, x + TILE, z); if (!has(i, j + 1)) wallLine(x, z + TILE, x + TILE, z + TILE); }
      else if (show) G.flat({ x: x + 4, z: z + 4 }, { x: x + TILE - 4, z: z + 4 }, { x: x + TILE - 4, z: z + TILE - 4 }, { x: x + 4, z: z + TILE - 4 }, 1, land.canBuy(j * NT + i) ? blue : gray);
    }
    const mat = (o, d) => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: o, depthWrite: false, depthTest: d });
    this.landMesh = [new THREE.Mesh(H.build(), mat(0.9, true))];
    if (show) this.landMesh.push(new THREE.Mesh(G.build(), mat(0.34, false)));
    for (const m of this.landMesh) { m.renderOrder = 8; m.frustumCulled = false; this.scene.add(m); }
  }

  /** 空気のよごれを、地面に色でかさねる */
  setAir(air) {
    if (!this.airMesh) {
      this.airTex = new THREE.DataTexture(new Uint8Array(PC * PC * 4), PC, PC); this.airTex.magFilter = this.airTex.minFilter = THREE.LinearFilter;
      const p = new THREE.PlaneGeometry(HALF * 2, HALF * 2); p.rotateX(-Math.PI / 2); // 画像の1行目が北になるように上下を入れかえる
      const uv = p.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
      this.airMesh = new THREE.Mesh(p, new THREE.MeshBasicMaterial({ map: this.airTex, transparent: true, depthWrite: false, depthTest: false })); this.airMesh.renderOrder = 6;
      this.scene.add(this.airMesh);
    }
    this.airMesh.visible = !!air;
    if (!air) return;
    const d = this.airTex.image.data;
    for (let i = 0; i < PC * PC; i++) { const v = Math.min(1, Math.max(0, air[i] - 1.5) / 32); d[i * 4] = 150 + 60 * v; d[i * 4 + 1] = 130 - 100 * v; d[i * 4 + 2] = 60 + 60 * v; d[i * 4 + 3] = v > 0 ? 70 + 150 * Math.sqrt(v) : 0; }
    this.airTex.needsUpdate = true;
  }

  // ---------- 車と人 ----------
  setMovers(tr, hideId) {
    const { car, truck, man, bus, train, band } = this.b, X = tr.transit;
    car.begin(); truck.begin(); man.begin(); bus.begin(); train.begin(); band.begin();
    const c = this._c || (this._c = new Map());
    const col = h => { let v = c.get(h); if (!v) c.set(h, v = C(h)); return v; };
    for (const k of tr.cars) {
      if (k === hideId) continue;
      if (k.kind === 'bus') { const q = col(COLORS[k.line.c][1]), x = k.x - k.dx * 4.5, z = k.z - k.dz * 4.5; const tl = k.pitch || 0, y = (k.y || 0) - tl * 4.5; bus.add(x, y + Y.road, z, 2.3, 3, 9, k.dx, k.dz, .92, .92, .88, 0, 0, tl); band.add(x, y + 1.05, z, 2.36, .42, 8.9, k.dx, k.dz, q.r, q.g, q.b, 0, 0, tl); continue; }
      const q = col(k.color), t = k.kind === 'truck' || k.kind === 'dust', B = t ? truck : car, L = k.len;
      // s は車の前の端なので、真ん中は半分うしろ
      const tl = k.pitch || 0; B.add(k.x - k.dx * L / 2, Y.road + (k.y || 0) - tl * L / 2, k.z - k.dz * L / 2, t ? 2.2 : 1.75, t ? 3 : 1.5, L, k.dx, k.dz, q.r, q.g, q.b, 0, 0, tl);
    }
    for (const p of tr.special) { const f = p.kind === 'fire', L = f ? 7.6 : 4.6, h = p.y || 0; if (p.kind === 'amb') { const x = p.x - p.dx * 2.8, z = p.z - p.dz * 2.8; truck.add(x, Y.road + h, z, 2, 2.5, 5.6, p.dx, p.dz, .95, .95, .95); band.add(x, 1.1 + h, z, 2.06, .32, 5.5, p.dx, p.dz, .82, .05, .05); continue; } (f ? truck : car).add(p.x - p.dx * L / 2, Y.road + h, p.z - p.dz * L / 2, f ? 2.3 : 1.8, f ? 3 : 1.55, L, p.dx, p.dz, ...(f ? [.78, .03, .03] : [.95, .95, .95])); if (!f) band.add(p.x - p.dx * L / 2, .35 + h, p.z - p.dz * L / 2, 1.86, .5, L * .98, p.dx, p.dz, .03, .03, .04); }
    const o = this._o || (this._o = {});
    if (X) for (const l of X.rails) { const q = col(COLORS[l.c][1]); for (const t of l.trains) for (let j = 0; j < l.cars; j++) { X.carAt(t, j, o); if (heightAt(o.x, o.z) > o.y + 6 && !(this.ride && this.ride.dark)) continue; train.add(o.x, o.y + .15, o.z, 2.75, 3.3, CAR_L - .35, o.dx, o.dz, .8, .83, .85); band.add(o.x, o.y + 1.2, o.z, 2.81, .42, CAR_L - .8, o.dx, o.dz, q.r, q.g, q.b); } }
    const near = this.ride ? !(this.ride.car.y > 60) : this.cam.dist < 700;
    // 駅やバス停で待っている人。こんでいる路線ほど多い
    if (near && X) for (const l of X.lines) { const T = l.kind === 'rail', n = Math.min(T ? 26 : 6, Math.ceil(l.load * (T ? 14 : 4))); if (n) for (const s of l.stops) if (!s.out && Math.hypot(s.x - this.cam.x, s.z - this.cam.z) < 500) for (let i = 0; i < n; i++) {
      const r = rnd(s.x + i * 7.7), sd = i % 2 ? 1 : -1, c = col([0x3f6fb0, 0x4a4f57, 0xc94f4f, 0xf0ede4, 0x7fa36b][i % 5]); let p, w, y;
      if (T) { p = pointAt(l.poly, s.s + (r - .5) * (PLAT * 1.7), o); w = 4.6 + rnd(r * 9) * 2.6; y = l.y + 1.05; } else { const e = this.roads.edges[s.e]; if (!e) break; p = pointAt(e, Math.max(0, Math.min(e.len, s.s + (i >> 1) * 1.2 + 1)), o); w = ROAD[e.type].hw - (ROAD[e.type].walk || 1); y = Y.walk; }
      man.add(p.x + p.dz * w * sd, y, p.z - p.dx * w * sd, 1, 1, 1, -p.dz * sd, p.dx * sd, c.r, c.g, c.b);
    } }
    // 近い時だけ、顔・髪型つきの人にかえる
    const F = this.folk, all = [F.body, F.head, F.face, F.bag, ...F.hair], close = near && (this.cam.dist < 130 || this.ride), P = this.camera.position;
    for (const b of all) b.begin();
    const folk = this.fest ? tr.walkers.concat(this.fest.people) : tr.walkers;
    if (close) for (const w of folk) {
      if (w === hideId) continue;
      const L = w.look, y = Y.walk + Math.abs(Math.sin(w.t * 6)) * (w.hop || 0.05), q = col(w.color), far = Math.hypot(w.x - P.x, w.z - P.z) > 190;
      const k = w.kid ? .74 : 1; if (far) { man.add(w.x, y, w.z, k, k, k, w.dx, w.dz, q.r, q.g, q.b); continue; }
      const s = col(L.skin), h = col(L.style === 3 ? L.hat : L.hair);
      if (L.bag) { const g = col(L.bag); F.bag.add(w.x, y, w.z, k, k, k, w.dx, w.dz, g.r, g.g, g.b); }
      F.body.add(w.x, y, w.z, k, k, k, w.dx, w.dz, q.r, q.g, q.b); F.head.add(w.x, y, w.z, k, k, k, w.dx, w.dz, s.r, s.g, s.b);
      F.hair[L.style].add(w.x, y, w.z, k, k, k, w.dx, w.dz, h.r, h.g, h.b); F.face.add(w.x, y, w.z, k, k, k, w.dx, w.dz, 1, 1, 1, L.face, moodOf(w.sat));
    } else if (near) for (const w of folk) { const q = col(w.color), k = w.kid ? .74 : 1; man.add(w.x, Y.walk + Math.abs(Math.sin(w.t * 6)) * 0.07, w.z, k, k, k, w.dx, w.dz, q.r, q.g, q.b); }
    car.end(); truck.end(); man.end(); bus.end(); train.end(); band.end(); for (const b of all) b.end();
  }

  // ---------- 空の色と明るさ ----------
  setTime(hour, always) {
    const h = always ? 12 : hour;
    const lit = 1 - (this.fest ? this.fest.dark : 0), day = smooth(4.6, 7, h) * (1 - smooth(17.2, 19.6, h)) * lit; // 花火を見る時は、空を暗くする
    const dusk = lit * Math.max(0, 1 - Math.abs(h - 5.9) / 1.4, 1 - Math.abs(h - 18.1) / 1.5);
    this.night.value = 1 - smooth(0.12, 0.62, day);
    const sky = C(0x24344f).lerp(C(0xcfe3ee), day).lerp(C(0xf0b48a), dusk * 0.55);
    this.scene.background.copy(sky); this.scene.fog.color.copy(sky);
    this.sun.intensity = lerp(0.5, 2.5, day);
    this.sun.color.set(0x9db8e8).lerp(C(0xfff1d8), day).lerp(C(0xffb070), dusk * 0.5);
    this.sky.intensity = lerp(0.95, 1.5, day);
    this.sky.color.set(0x7f9bd0).lerp(C(0xdcecf7), day);
    this.shadeMat.opacity = lerp(0.1, 0.27, day);
  }

  // ---------- カメラ ----------
  move(dt) {
    const c = this.cam, w = this.want, k = 1 - Math.exp(-dt * 14);
    const fo = this.follow;
    if (fo) { if (fo.gone || r0(this)) this.follow = null; else { w.x = fo.x; w.z = fo.z; } }
    w.dist = Math.max(9, Math.min(FAR, w.dist)); w.x = Math.max(-HALF - 50, Math.min(HALF + 50, w.x)); w.z = Math.max(-HALF, Math.min(HALF, w.z));
    w.tilt = Math.max(-0.45, Math.min(0.8, w.tilt));
    for (const f of ['x', 'z', 'dist', 'yaw', 'tilt']) c[f] += (w[f] - c[f]) * k;
    const cam = this.camera, r = this.ride;
    if (r) {
      const t = r.car, E = this.pose(r), kk = 1 - Math.exp(-dt * (t.look ? 4 : 7));
      if (r.dx * t.dx + r.dz * t.dz < -.8) { r.dx = t.dx; r.dz = t.dz; } // 電車のおりかえし
      r.dx += (t.dx - r.dx) * kk; r.dz += (t.dz - r.dz) * kk; r.pitch = (r.pitch || 0) + ((t.pitch || 0) - (r.pitch || 0)) * kk;
      const l = Math.hypot(r.dx, r.dz) || 1, a = Math.atan2(r.dz / l, r.dx / l) + (r.dark && !r.inside ? 0 : r.look), fx = Math.cos(a), fz = Math.sin(a);
      const cx = t.x - t.dx * E.tail, cz = t.z - t.dz * E.tail, y = E.y, tan = Math.tan(r.pitch);
      if (r.inside === 2) { // 窓の席。飛行機は、街が見える側にすわる
        const sd = t.kind === 'plane' && this.port && this.port.turn > 0 ? -1 : 1, w = a - sd * (Math.PI / 2 - .25), fw = E.eye * (t.kind === 'plane' ? .6 : .25), gx = Math.cos(w), gz = Math.sin(w); cam.position.set(cx + t.dz * E.side * sd + t.dx * fw, y + E.up - (t.kind === 'plane' ? .9 : 0), cz - t.dx * E.side * sd + t.dz * fw);
        cam.lookAt(cam.position.x + gx * 30, cam.position.y + (t.kind === 'plane' ? -7 * Math.min(1, t.y / 60) : 0) + r.up * 20, cam.position.z + gz * 30);
      } else if (r.inside) { cam.position.set(cx + t.dx * E.eye, y + E.up + tan * E.eye, cz + t.dz * E.eye); cam.lookAt(cam.position.x + fx * 30, cam.position.y + r.up * 20 + tan * 30 - (t.kind === 'plane' ? 5 * Math.min(1, t.y / 60) : 0), cam.position.z + fz * 30); }
      else { cam.position.set(cx - fx * E.back, r.dark ? y + Math.min(E.high, 5.4) : y + E.high + r.up * E.back * .7, cz - fz * E.back); if (t.kind === 'plane') cam.position.y = Math.max(cam.position.y, 4); cam.lookAt(cx + fx * 8, y + (t.kind === 'plane' ? 4 : 1.6), cz + fz * 8); }
      if (t.kind === 'plane' && r.inside) { // 機体がかたむいたら、目の場所もいっしょにかたむける（かたむけないと、機体の中に入ってしまう）
        const q = this.seatV || (this.seatV = new THREE.Vector3()), e = this.seatE || (this.seatE = new THREE.Euler()), sd = this.port && this.port.turn > 0 ? -1 : 1;
        q.set(r.inside === 2 ? E.side * sd : 0, r.inside === 2 ? E.up - .9 : E.up, r.inside === 2 ? E.eye * .6 : E.eye).applyEuler(e.set(-(t.pitch || 0), Math.atan2(t.dx, t.dz), t.bank || 0, 'YXZ'));
        cam.position.set(t.x + q.x, y + q.y, t.z + q.z);
      }
      r.dark = t.kind === 'train' ? heightAt(t.x, t.z) > y + 6 : t.y > 3 && t.kind !== 'plane' && !t.look && heightAt(t.x, t.z) > t.y + .6; // トンネルの中
      cam.near = 0.4;
    } else {
      const pitch = Math.max(0.2, Math.min(1.5, lerp(lerp(0.3, 0.62, smooth(12, 60, c.dist)), 1.05, smooth(100, 1300, c.dist)) + c.tilt)), up = 1.35 * (1 - smooth(14, 60, c.dist));
      cam.position.set(c.x + Math.sin(c.yaw) * Math.cos(pitch) * c.dist, Math.sin(pitch) * c.dist + up, c.z + Math.cos(c.yaw) * Math.cos(pitch) * c.dist);
      cam.lookAt(c.x, up + (this.fest ? this.fest.dark * c.dist * 0.3 : 0), c.z);
      cam.near = Math.max(0.6, c.dist * 0.06);
      const g = heightAt(cam.position.x, cam.position.z) + Math.min(8, c.dist * 0.16); if (cam.position.y < g) cam.position.y = g;
    }
    const high = r && r.car.y > 0 ? Math.min(1, r.car.y / 150) : 0;
    this.scene.fog.near = r ? 500 + high * 900 : 1300 + c.dist * 0.6; this.scene.fog.far = r ? 2300 + high * 2200 : 3300 + c.dist;
    this.fuji.visible = r ? true : pitchSees(cam);
    this.tunnel(r); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
  }

  /** トンネルの中。山はかくして、乗り物のまわりにだけ、つつの形のかべとライトを置く */
  tunnel(r) {
    const on = !!(r && r.dark); if (this.land) this.land.visible = !on;
    if (!on) { if (this.tube) this.tube.visible = false; return; }
    if (!this.tube) {
      this.tube = new THREE.Group(); this.tubeMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.DoubleSide });
      for (const rail of [0, 1]) {
        const G = new Geo(), w = rail ? 4.6 : ROAD[HIGH].hw - .3, k = z => Math.max(.12, 1 - Math.max(0, z) / 260), D = 12, shade = (h, z, m = 1) => C(h).multiplyScalar(k(z) * m);
        const wall = (x0, y0, x1, y1, z, z1, c) => G.quad([x0, y0, z], [x1, y1, z], [x1, y1, z1], [x0, y0, z1], c);
        for (let z = -72; z < 264; z += D) {
          const e = z + D;
          wall(-w, 0, w, 0, z, e, shade(rail ? 0x4c4842 : 0x3b3f45, z)); wall(-w * .62, 7.2, w * .62, 7.2, z, e, shade(0x4d4c49, z));
          for (const s of [-1, 1]) {
            wall(s * w, 0, s * w, 1.1, z, e, shade(0x8d8c86, z)); wall(s * w, 1.1, s * w, 4.6, z, e, shade(0x77746c, z)); wall(s * w, 4.6, s * w * .62, 7.2, z, e, shade(0x5d5b56, z));
            wall(s * (w - .03), 0, s * (w - .03), 4.6, z, z + .25, shade(0x55534e, z)); // かべのつぎ目
            wall(s * (w - .4), 4.72, s * (w - .95), 5.05, z + 4, z + 6.4, shade(0xffd58a, z, 1.25)); // ライト
            wall(s * (w - .05), 2.4, s * (w - .05), 4.5, z + 3, z + 7.4, shade(0xa08a5e, z));
            if (!rail) { wall(s * (w - .55), .03, s * (w - .7), .03, z, e, shade(0xd8d8d2, z)); wall(s * 3.67, .03, s * 3.83, .03, z, z + 6, shade(0xd8d8d2, z)); wall(s * .2, 0, s * .2, .85, z, e, shade(0x8a8984, z)); }
          }
          if (!rail) wall(-.2, .85, .2, .85, z, e, shade(0xa3a29c, z));
          else { for (const x of [-.72, .72]) wall(x - .05, .16, x + .05, .16, z, e, shade(0xa9adb2, z)); for (let i = 0; i < D; i += 1.5) wall(-1.3, .06, 1.3, .06, z + i, z + i + .35, shade(0x77736b, z)); }
        }
        for (const z of [-72, 264]) G.quad([-w, 0, z], [w, 0, z], [w, 7.2, z], [-w, 7.2, z], C(0x0b0c0e));
        const m = new THREE.Mesh(G.build(), this.tubeMat); m.frustumCulled = false; this.tube.add(m);
      }
      this.scene.add(this.tube);
    }
    const t = r.car, rail = t.kind === 'train', o = rail ? 0 : ROAD[HIGH].lanes[t.lane || 0] || 0, go = Math.hypot(t.x - (r.px ?? t.x), t.z - (r.pz ?? t.z));
    r.px = t.x; r.pz = t.z; if (go < 30) r.run = ((r.run || 0) + go) % 12;
    this.tube.visible = true; this.tube.children[0].visible = !rail; this.tube.children[1].visible = rail;
    const s = r.run || 0; this.tube.rotation.y = Math.atan2(t.dx, t.dz); this.tube.position.set(t.x - t.dz * o - t.dx * s, t.y + (rail ? -.1 : .06), t.z + t.dx * o - t.dz * s);
  }
  /** 画面の場所 → 地面の場所 */
  ground(px, py) {
    const v = new THREE.Vector3(px / window.innerWidth * 2 - 1, -(py / window.innerHeight) * 2 + 1, 0.5).unproject(this.camera), o = this.camera.position;
    const d = v.sub(o); if (d.y > -0.001 * d.length()) return null;
    const t = -o.y / d.y;
    return { x: o.x + d.x * t, z: o.z + d.z * t };
  }
  /** 画面の場所にある高速道路。高い所にあるので、高さを変えながら調べる */
  pickHigh(px, py, r = ROAD[HIGH].hw) {
    if (!this.roads || !this.roads.hasHigh) return null;
    const g = this.ground(px, py), o = this.camera.position; if (!g) return null;
    for (let h = 23; h >= 0; h -= 0.7) { const t = h / o.y; if (t >= 1) continue; const k = this.roads.nearestHigh(g.x + (o.x - g.x) * t, g.z + (o.z - g.z) * t, r); if (k && !k.buried && Math.abs(k.y - h) < 0.7) return k; }
    return null;
  }
  /** 3Dの場所 → 画面の場所 */
  screen(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x + 1) / 2 * window.innerWidth, y: (1 - v.y) / 2 * window.innerHeight, ok: v.z < 1 };
  }
  /** 遠くから見る時は、小さすぎて見えない物を描かない */
  thin() {
    const far = !this.ride && this.cam.dist > 760;
    for (const k of ['pole', 'lampPost', 'lamp', 'trunk', 'man']) { const b = this.b[k]; b.mesh.visible = !far && b.n > 0; if (b.shadow) b.shadow.visible = b.mesh.visible && this.shadows; }
    for (const k of ['car', 'truck']) if (far) this.b[k].shadow.visible = false;
  }
  draw() { this.thin(); this.gl.render(this.scene, this.camera); }
  /** 写真をとる。shot があれば、決まった場所から昼の明るさで（アルバムの自動の写真）。なければ、今の画面のまま */
  photo(shot) {
    const g = this.gl, W = window.innerWidth, H = window.innerHeight, cam = this.camera; let w = W, h = H;
    const keep = [this.cam, this.ride, this.fest, this.follow, this.pops], spark = this.b.spark.mesh, plan = this.planMesh, seen = spark.visible;
    if (shot) {
      w = Math.min(W, H * 1.6); h = w / 1.6;
      this.cam = { ...SHOT_CAM, x: shot.x, z: shot.z }; this.ride = this.fest = this.follow = null; spark.visible = false; if (plan) plan.visible = false;
      g.setViewport(0, 0, w, h); cam.aspect = 1.6; this.move(0); cam.rotateX(0.075); cam.updateMatrixWorld(); this.setTime(12, true); // 遠くの山と空も入るように、少し上を向く
    }
    this.draw();
    const c = document.createElement('canvas'), k = Math.min(1, 800 / Math.max(w, h)), r = g.domElement.height / H; c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(g.domElement, 0, (H - h) * r, w * r, h * r, 0, 0, c.width, c.height);
    if (shot) { // 元の画面にもどす。明るさは、次の1コマで元にもどる
      [this.cam, this.ride, this.fest, this.follow, this.pops] = keep; spark.visible = seen; if (plan) plan.visible = true;
      g.setViewport(0, 0, W, H); cam.aspect = W / H; this.move(0);
    }
    return c.toDataURL('image/jpeg', 0.82);
  }
}
const r0 = v => !!v.ride;
function pitchSees(cam) { return cam.position.y < 900; }
