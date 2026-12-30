// 買った土地。地図を7×7の49マス（1マス400m）に分けて、となりから順番に買っていく
import { isFlat, HALF } from './terrain.js';

export const TILE = 400, NT = 7;
const START = [15, 16, 22, 23, 29, 30];  // 最初から持っている土地（西がわの平地）
const at = v => Math.max(0, Math.min(NT - 1, Math.floor((v + HALF) / TILE)));

const FLAT = Array.from({ length: NT * NT }, (_, k) => {
  let n = 0;
  for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) if (isFlat((k % NT) * TILE - HALF + 20 + i * 40, Math.floor(k / NT) * TILE - HALF + 20 + j * 40)) n++;
  return n / 100; // 平らで使いやすい土地のわりあい
});

export class Land {
  constructor(list = START) { this.own = new Uint8Array(NT * NT); for (const k of list) if (this.own[k] !== undefined) this.own[k] = 1; this.version = 1; }
  index(x, z) { return at(z) * NT + at(x); }
  /** 境目ぴったりの場所は、どちらかを持っていればよい */
  owned(x, z) { for (const a of [-1, 1]) for (const b of [-1, 1]) if (this.own[this.index(x + a, z + b)]) return true; return false; }
  center(k) { return { x: (k % NT + 0.5) * TILE - HALF, z: (Math.floor(k / NT) + 0.5) * TILE - HALF }; }
  get count() { return this.own.reduce((a, b) => a + b, 0); }
  /** 広げるほど、次の土地は高くなる。山や海が多い土地は安い */
  price(k) { const n = Math.max(0, this.count - START.length); return Math.round((2 + n * 1.1) * (0.25 + 0.75 * FLAT[k]) * 10) * 1e7; }
  flat(k) { return FLAT[k]; }
  canBuy(k) {
    if (this.own[k]) return false;
    const x = k % NT, z = Math.floor(k / NT);
    return [[x - 1, z], [x + 1, z], [x, z - 1], [x, z + 1]].some(([a, b]) => a >= 0 && b >= 0 && a < NT && b < NT && this.own[b * NT + a]);
  }
  buy(k) { this.own[k] = 1; this.version++; }
  list() { return [...this.own].flatMap((v, k) => (v ? [k] : [])); }
}
