// 歩く人の見た目。形はブロックのまま、近づいた時だけ顔・髪型・手足をこまかく出す
import * as THREE from '../lib/three.module.js';

export const FACES = 8, MOODS = 3;            // 顔の種類 × 気持ち（0=にこにこ 1=ふつう 2=こまり顔）
export const SKIN = [0xf3cfae, 0xe8bd98, 0xd9a67e, 0xf7dcc4];
export const HAIR = [0x1d1a1a, 0x33251d, 0x5b3d28, 0x7d5a3c, 0x8f8f92, 0xd8d6d0];
export const STYLES = 6;                      // 髪型：短い・長い・ポニーテール・ぼうし・おだんご・つんつん
const CELL = 128;

/** 顔を1つ描く。x,y は左上、f=顔の種類、m=気持ち */
function drawFace(g, x, y, f, m) {
  g.save(); g.translate(x, y); g.lineCap = 'round'; g.lineJoin = 'round';
  const ink = '#2a1d18', line = (w, c, fn) => { g.lineWidth = w; g.strokeStyle = c; g.beginPath(); fn(); g.stroke(); }, dot = (a, b, rx, ry, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(a, b, rx, ry, 0, 0, 7); g.fill(); };
  const eyeX = [27, 24, 29, 26, 27, 23, 30, 26][f], eyeY = 56;
  // ほっぺ
  if (m === 0 || f === 1 || f === 5) for (const s of [-1, 1]) dot(64 + s * 38, 80, 10, 7, 'rgba(226,96,86,.42)');
  for (const s of [-1, 1]) {
    const ex = 64 + s * eyeX;
    // まゆげ：こまっている時は内がわが上がる
    const inner = m === 2 ? -9 : m === 0 ? -2 : 1, outer = m === 2 ? 5 : m === 0 ? 1 : 0, by = 35;
    line([6, 4, 8, 5, 6, 4, 9, 5][f], ink, () => { g.moveTo(ex - s * 11, by + inner); g.quadraticCurveTo(ex, by - (m === 0 ? 7 : 3), ex + s * 12, by + outer); });
    // 目
    if (f === 2 || (f === 6 && m === 0)) line(7, ink, () => { g.moveTo(ex - 10, eyeY + (m === 0 ? 3 : 0)); g.quadraticCurveTo(ex, eyeY - (m === 0 ? 9 : 1), ex + 10, eyeY + (m === 0 ? 3 : 0)); });
    else {
      const big = f === 1 || f === 5;
      dot(ex, eyeY, big ? 11 : 8, big ? 13 : 10, ink); dot(ex + 3, eyeY - 4, big ? 4 : 3, big ? 5 : 3.5, '#fff');
      if (big) line(4, ink, () => { g.moveTo(ex + s * 9, eyeY - 8); g.lineTo(ex + s * 16, eyeY - 14); });
    }
    if (f === 3) line(5, '#30343c', () => g.roundRect(ex - 18, eyeY - 16, 36, 32, 9)); // めがね
    if (f === 7) for (const [a, b] of [[-6, 0], [4, 4], [-1, 8]]) dot(ex + s * 8 + a, 74 + b, 2, 2, 'rgba(140,80,50,.75)'); // そばかす
    if (f === 4) line(3, 'rgba(120,80,60,.7)', () => { g.moveTo(ex + s * 13, eyeY + 4); g.lineTo(ex + s * 20, eyeY + 9); }); // しわ
  }
  if (f === 3) line(5, '#30343c', () => { g.moveTo(64 - 8, eyeY - 2); g.lineTo(64 + 8, eyeY - 2); });
  line(4, 'rgba(120,70,50,.6)', () => { g.moveTo(64, 66); g.lineTo(67, 76); g.lineTo(62, 77); }); // はな
  if (f === 6) { g.fillStyle = 'rgba(50,36,30,.85)'; g.beginPath(); g.ellipse(64, 87, 21, 6, 0, Math.PI, 0); g.fill(); } // ひげ
  // 口
  const my = 98;
  if (m === 0) { g.fillStyle = '#8c2f2c'; g.beginPath(); g.moveTo(44, my - 6); g.quadraticCurveTo(64, my + 24, 84, my - 6); g.closePath(); g.fill(); g.fillStyle = '#fff'; g.fillRect(50, my - 6, 28, 5); }
  else if (m === 1) line(6, '#7c332d', () => { g.moveTo(52, my); g.quadraticCurveTo(64, my + (f % 2 ? 5 : 1), 76, my); });
  else line(6, '#7c332d', () => { g.moveTo(48, my + 8); g.quadraticCurveTo(64, my - 9, 80, my + 8); });
  g.restore();
}

let atlas = null;
/** 24種類の顔を、最初に1枚の画像に描いておく（ゲーム中は選ぶだけなので軽い） */
export function faceAtlas() {
  if (atlas) return atlas;
  atlas = document.createElement('canvas'); atlas.width = CELL * FACES; atlas.height = CELL * MOODS;
  const g = atlas.getContext('2d');
  for (let m = 0; m < MOODS; m++) for (let f = 0; f < FACES; f++) drawFace(g, f * CELL, m * CELL, f, m);
  return atlas;
}

function faceMaterial() {
  const t = new THREE.CanvasTexture(faceAtlas()); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  const m = new THREE.MeshLambertMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\n attribute vec2 aStyle;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>\n vMapUv = vec2((aStyle.x + uv.x) / ${FACES}., 1. - (aStyle.y + 1. - uv.y) / ${MOODS}.);`);
  };
  return m;
}

const HW = 0.38, HH = 0.38, HD = 0.34, HY = 1.44; // 頭の大きさと高さ。顔が分かるように少し大きめ
/** 近くで見る時の人の部品 */
export function peopleParts(view, Batch, Geo, mat) {
  const C = h => new THREE.Color(h), W = C(0xffffff), pants = C(0x4a5260), shoe = C(0x2c2f36);
  const body = new Geo();
  for (const s of [-1, 1]) { body.box(s * 0.1, 0.08, 0, 0.16, 0.76, 0.2, pants); body.box(s * 0.1, 0, 0.04, 0.17, 0.09, 0.29, shoe); body.box(s * 0.3, 0.86, 0, 0.12, 0.54, 0.17, W); }
  body.box(0, 0.8, 0, 0.46, 0.62, 0.27, W);
  const head = new Geo();
  head.box(0, HY, 0, HW, HH, HD, W); head.box(0, 1.38, 0, 0.16, 0.08, 0.16, W);
  for (const s of [-1, 1]) { head.box(s * (HW / 2 + 0.02), HY + 0.13, 0, 0.04, 0.1, 0.08, W); head.box(s * 0.3, 0.75, 0, 0.11, 0.12, 0.14, W); }
  const top = HY + HH, hair = [];
  const cap = G => { G.box(0, top - 0.02, -0.01, HW + 0.06, 0.09, HD + 0.06, W); G.box(0, HY + 0.12, -HD / 2 - 0.02, HW + 0.04, HH - 0.12, 0.06, W); G.box(0, top - 0.06, HD / 2 + 0.01, HW + 0.02, 0.06, 0.03, W); };
  for (let k = 0; k < STYLES; k++) {
    const G = new Geo();
    if (k !== 3) cap(G);
    if (k === 1) { for (const s of [-1, 1]) G.box(s * (HW / 2 + 0.03), HY - 0.1, -0.03, 0.06, HH + 0.08, HD - 0.04, W); G.box(0, HY - 0.14, -HD / 2 - 0.03, HW + 0.1, HH + 0.1, 0.08, W); }
    if (k === 2) { G.box(0, HY + 0.2, -HD / 2 - 0.1, 0.14, 0.13, 0.12, W); G.box(0, HY - 0.12, -HD / 2 - 0.15, 0.12, 0.36, 0.1, W); }
    if (k === 3) { G.box(0, top - 0.05, -0.01, HW + 0.08, 0.15, HD + 0.08, W); G.box(0, top - 0.05, HD / 2 + 0.1, HW, 0.03, 0.18, W); }
    if (k === 4) G.box(0, top + 0.06, -0.06, 0.2, 0.16, 0.2, W);
    if (k === 5) for (const [x, z] of [[-0.12, 0.06], [0.04, 0.09], [0.13, -0.02], [-0.05, -0.08], [0.08, -0.12]]) G.box(x, top + 0.05, z, 0.1, 0.09, 0.1, W);
    hair.push(new Batch(view, G.build(), mat, { cap: 32 }));
  }
  const face = new THREE.BufferGeometry(), z = HD / 2 + 0.004, a = HW / 2, y0 = HY, y1 = HY + HH - 0.05;
  face.setAttribute('position', new THREE.Float32BufferAttribute([-a, y0, z, a, y0, z, a, y1, z, -a, y0, z, a, y1, z, -a, y1, z], 3));
  face.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3));
  face.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  const bag = new Geo(); bag.box(0, 0.86, -0.24, 0.4, 0.46, 0.2, W); for (const s of [-1, 1]) bag.box(s * 0.15, 0.95, 0.15, 0.06, 0.42, 0.03, W);
  return { bag: new Batch(view, bag.build(), mat, { cap: 64 }), body: new Batch(view, body.build(), mat, { shade: true, cap: 128 }), head: new Batch(view, head.build(), mat, { cap: 128 }), face: new Batch(view, face, faceMaterial(), { style: true, cap: 128 }), hair };
}

/** その人の見た目を決める */
export function newLook(kid, dice = Math.random) {
  const r = n => Math.floor(dice() * n), face = r(FACES);
  let style = r(STYLES); if (face === 6 && (style === 2 || style === 4)) style = 0; // ひげの人は短い髪
  if (kid) return { face: [0, 1, 2, 3, 5, 7][r(6)], style: r(3) ? 3 : r(3), skin: SKIN[r(SKIN.length)], hair: HAIR[r(3)], hat: 0xf2c21a, bag: [0xb3262b, 0x25282e, 0x2f5fa8, 0x8a5a34][r(4)] }; // 黄色いぼうしとランドセル
  return { face, style, skin: SKIN[r(SKIN.length)], hair: face === 4 ? HAIR[4 + r(2)] : HAIR[r(4)], hat: [0xc94f4f, 0x2f6fb5, 0xe0a63c, 0x3f8f5f][r(4)] };
}
export const moodOf = sat => (sat >= 64 ? 0 : sat >= 45 ? 1 : 2);

/** カードに出す、その人の顔の絵 */
export function portrait(cv, look, mood) {
  const g = cv.getContext('2d'), s = cv.width, hex = h => '#' + h.toString(16).padStart(6, '0'), h = hex(look.hair), k = look.style, R = (c, x, y, w, t) => { g.fillStyle = c; g.fillRect(x * s, y * s, w * s, t * s); };
  g.clearRect(0, 0, s, s); g.fillStyle = '#cfe3ee'; g.fillRect(0, 0, s, s);
  if (k === 1) R(h, 0.13, 0.2, 0.74, 0.74); if (k === 2) R(h, 0.8, 0.3, 0.13, 0.5); if (k === 4) R(h, 0.35, 0.03, 0.3, 0.16);
  if (k === 5) for (const x of [0.2, 0.38, 0.56, 0.7]) R(h, x, 0.06, 0.11, 0.14);
  R(hex(look.skin), 0.2, 0.18, 0.6, 0.7);
  g.drawImage(faceAtlas(), look.face * CELL, mood * CELL, CELL, CELL, 0.2 * s, 0.24 * s, 0.6 * s, 0.64 * s);
  if (k === 3) { R(hex(look.hat), 0.16, 0.08, 0.68, 0.18); R(hex(look.hat), 0.22, 0.25, 0.56, 0.05); } else R(h, 0.16, 0.13, 0.68, 0.14);
}
