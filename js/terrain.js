// 地形：海・川・山・平地。単位はメートル。x=東が＋、z=南が＋、y=高さ
export const HALF = 1000;        // 街を作れる範囲（中心から±1000m＝2km四方）
const VIEW = 1760;               // 見た目として作る地形の範囲
export const CELL = 16;          // 地形のマスの細かさ
export const N = (VIEW * 2) / CELL;
export const WATER_Y = -2;

const heights = new Float32Array((N + 1) * (N + 1));

function hash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  let fx = x - ix, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz), b = hash(ix + 1, iz), c = hash(ix, iz + 1), d = hash(ix + 1, iz + 1);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}
export function fbm(x, z) {
  return noise(x, z) * 0.55 + noise(x * 2.1, z * 2.1) * 0.3 + noise(x * 4.3, z * 4.3) * 0.15;
}
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);
function smooth(a, b, v) { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); }
const lerp = (a, b, t) => a + (b - a) * t;

export function riverX(z) { return 210 + 95 * Math.sin(z / 300) + 40 * Math.sin(z / 130 + 1); }

function rawHeight(x, z) {
  // 北の山と、東西の丘。z=0 の近くは、となり町への道が通る谷
  const wob = fbm(x / 260 + 7, z / 260 + 3);
  const north = smooth(-590, -1250, z + (wob - 0.5) * 260);
  const side = smooth(1030, 1500, Math.abs(x)) * (1 - Math.exp(-((z / 130) ** 2)));
  const river = Math.abs(x - riverX(z));
  const width = 24 + (z + 1000) * 0.013;
  const valley = smooth(width + 14, width + 260, river);
  const rough = fbm(x / 150, z / 150);
  let h = north * (70 + 210 * rough) * (0.12 + 0.88 * valley) + side * (20 + 110 * rough);
  // 南の海
  const coast = 700 + 55 * Math.sin(x / 270 + 0.6) + (fbm(x / 120, 9) - 0.5) * 90;
  h = lerp(-11, h, smooth(-70, 12, coast - z));
  // 川
  h = Math.min(h, lerp(-6, h, smooth(width - 6, width + 14, river)));
  return h;
}

for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
  heights[j * (N + 1) + i] = rawHeight(i * CELL - VIEW, j * CELL - VIEW);
}

export function heightGrid() { return { heights, n: N, cell: CELL, half: VIEW }; }

export function heightAt(x, z) {
  const gx = (x + VIEW) / CELL, gz = (z + VIEW) / CELL;
  const i = Math.max(0, Math.min(N - 1, Math.floor(gx))), j = Math.max(0, Math.min(N - 1, Math.floor(gz)));
  const fx = gx - i, fz = gz - j, r = N + 1;
  const a = heights[j * r + i], b = heights[j * r + i + 1], c = heights[(j + 1) * r + i], d = heights[(j + 1) * r + i + 1];
  // 表示の三角形（左上-左下-右上 / 右上-左下-右下）と同じ分け方で補間する
  return fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz);
}
export const inMap = (x, z) => Math.abs(x) <= HALF && Math.abs(z) <= HALF;
export const isWater = (x, z) => heightAt(x, z) < -0.7;
export const isFlat = (x, z) => { const h = heightAt(x, z); return h > -0.5 && h < 1.2; };
export const isMountain = (x, z) => heightAt(x, z) >= 1.2;
