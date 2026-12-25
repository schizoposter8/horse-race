// ---------------------------------------------------------------------------
// The 3D race track: an oval with rails, grandstand, trees and a camera.
// Used in two modes:
//   mode="home"  — the landing page: the field gallops laps while a camera
//                  dollies alongside them
//   mode="race"  — the game: the race is run down the home straight, left to
//                  right, in front of the grandstand. The camera holds a
//                  side-on broadcast shot from the infield, slightly above,
//                  so all four lanes and the six track cards stay readable.
// The four horse photos stand on the track as upright cutouts that always turn
// to face the camera, mirrored so they point the way they are running.
// ---------------------------------------------------------------------------

import { useEffect, useRef } from "react";
import * as THREE from "three";
import { HORSES_HD, RIG } from "./horsesHD.js";

const SUIT_KEYS = ["S", "H", "D", "C"];
const SUIT_SYM = { S: "♠", H: "♥", D: "♦", C: "♣" };
const IS_RED = { H: true, D: true };
const STEPS = 7; // gate → six track cards → past the wire

// ---- track geometry: two straights joined by two half-circles --------------
const A = 18;           // half the length of each straight
const R = 14;           // turn radius, measured to the middle of the track
const W = 10.4;         // track width
const TURN = Math.PI * R;
const L = 4 * A + 2 * TURN; // one lap along the middle of the track
// lane offsets across the track: positive is the grandstand side (far from the
// race camera), so Spades runs the far lane and Clubs the near one
const LANE = { S: 3.6, H: 1.2, D: -1.2, C: -3.6 };
const HORSE_H = { home: 2.8, race: 3.7 };

// the race course along the home straight. On that straight x equals the lap
// distance d, and the infield camera sees -x as "to the right", so horses start
// at +x and run toward -x.
const X0 = 15.3;        // where a horse stands at the gate (step 0)
const STEP = 4.35;      // distance covered by one card
const stepX = (k) => X0 - k * STEP;
// the wire sits well clear of the sixth line; the winner's last stride is
// stretched (see trackX) so it still gallops cleanly through it
const WIRE_X = stepX(6.85);
const trackX = (k) => stepX(k <= 6 ? k : 6 + (k - 6) * 1.55);
// Each photo is cropped differently (Clubs is at full stretch, Diamonds has the
// least horse in its frame), so equal frame heights give unequal horses. These
// were measured from the photos: they make the visible horse cover the same
// area in each one.
const HORSE_FIT = { S: 0.928, H: 0.975, D: 0.946, C: 0.947 };

/** Point d units along the lap, shifted `off` units outward. Also returns the
 *  direction of travel (tx, tz) and the outward direction (nx, nz). */
function pt(d, off = 0) {
  d = ((d % L) + L) % L;
  let x, z, tx, tz, nx, nz;
  if (d < A) {
    x = d; z = R; tx = 1; tz = 0; nx = 0; nz = 1;
  } else if (d < A + TURN) {
    const al = Math.PI / 2 - (d - A) / R;
    nx = Math.cos(al); nz = Math.sin(al);
    x = A + R * nx; z = R * nz; tx = nz; tz = -nx;
  } else if (d < 3 * A + TURN) {
    x = A - (d - A - TURN); z = -R; tx = -1; tz = 0; nx = 0; nz = -1;
  } else if (d < 3 * A + 2 * TURN) {
    const al = -Math.PI / 2 - (d - 3 * A - TURN) / R;
    nx = Math.cos(al); nz = Math.sin(al);
    x = -A + R * nx; z = R * nz; tx = nz; tz = -nx;
  } else {
    x = -A + (d - 3 * A - 2 * TURN); z = R; tx = 1; tz = 0; nx = 0; nz = 1;
  }
  return { x: x + nx * off, z: z + nz * off, tx, tz, nx, nz };
}

// small deterministic random so the scenery is the same on every device
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- painted textures (no image files needed) ------------------------------
function canvasTex(w, h, draw, opts = {}) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (opts.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  return t;
}

/** Tileable cloud-like noise, 0..1, as a size*size array. */
function noiseField(size, cells, octaves, seed) {
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let o = 0; o < octaves; o++) {
    const r = rng(seed + o * 101), n = cells << o;
    const grid = new Float32Array(n * n);
    for (let i = 0; i < grid.length; i++) grid[i] = r();
    // the smooth step along one axis is the same for every row, so work it out once
    const i0 = new Int32Array(size), i1 = new Int32Array(size), f = new Float32Array(size);
    for (let x = 0; x < size; x++) {
      const u = (x / size) * n, a = Math.floor(u), t = u - a;
      i0[x] = a % n; i1[x] = (a + 1) % n; f[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0, k = 0; y < size; y++) {
      const a = i0[y] * n, b = i1[y] * n, fy = f[y];
      for (let x = 0; x < size; x++, k++) {
        const p = grid[a + i0[x]], q = grid[b + i0[x]];
        const top = p + (grid[a + i1[x]] - p) * f[x], bot = q + (grid[b + i1[x]] - q) * f[x];
        out[k] += (top + (bot - top) * fy) * amp;
      }
    }
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Colours every pixel of a square canvas from a function of its index. */
function paintPixels(g, size, fn) {
  const im = g.createImageData(size, size), px = im.data, c = [0, 0, 0, 255];
  for (let i = 0, k = 0; k < size * size; i += 4, k++) {
    c[3] = 255; fn(k, c);
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = c[3];
  }
  g.putImageData(im, 0, 0);
}

/** Harrowed racing dirt, with hoof prints: a colour map and a height map. */
function dirtTextures() {
  const S = 512, broad = noiseField(S, 4, 5, 11), fine = noiseField(S, 64, 3, 12), r = rng(13);
  const prints = [];
  for (let i = 0; i < 46; i++) prints.push([r() * S, r() * S, 5.5 + r() * 2.5, (r() - 0.5) * 0.9, 0.2 + r() * 0.55]);
  const stamp = (g, dark, light) => prints.forEach(([x, y, q, a, o]) => {
    // drawn again across the edges so the tile has no seams
    for (const dx of [-S, 0, S]) for (const dy of [-S, 0, S]) {
      if (x + dx < -12 || x + dx > S + 12 || y + dy < -12 || y + dy > S + 12) continue;
      g.save(); g.translate(x + dx, y + dy); g.rotate(a); g.globalAlpha = o; g.lineCap = "round";
      g.strokeStyle = light; g.lineWidth = q * 0.5; g.beginPath(); g.ellipse(1.4, 1.6, q * 1.25, q, 0, 0.95, 5.33); g.stroke();
      g.strokeStyle = dark; g.lineWidth = q * 0.75; g.beginPath(); g.ellipse(0, 0, q * 1.1, q * 0.85, 0, 0.95, 5.33); g.stroke();
      g.restore();
    }
  });
  // harrow teeth: 32 fine furrows across the track, wandering a little
  const furrow = (k) => Math.sin(((((k / S) | 0) + broad[k] * 26) / S) * Math.PI * 2 * 32);
  const map = canvasTex(S, S, (g) => {
    paintPixels(g, S, (k, c) => {
      const v = 0.86 + (broad[k] - 0.5) * 0.2 + (fine[k] - 0.5) * 0.4 + furrow(k) * 0.04;
      c[0] = 212 * v; c[1] = 169 * v; c[2] = 126 * v;
    });
    stamp(g, "rgba(74,46,24,.42)", "rgba(236,196,146,.32)");
  }, { repeat: true });
  const bump = canvasTex(S, S, (g) => {
    paintPixels(g, S, (k, c) => { c[0] = c[1] = c[2] = 128 + (fine[k] - 0.5) * 130 + furrow(k) * 26; });
    stamp(g, "rgba(20,20,20,.8)", "rgba(235,235,235,.6)");
  }, { repeat: true });
  bump.colorSpace = THREE.NoColorSpace;
  return { map, bump };
}

function grassTexture() {
  const S = 512, broad = noiseField(S, 5, 4, 5), fine = noiseField(S, 128, 2, 6), r = rng(7);
  return canvasTex(S, S, (g) => {
    paintPixels(g, S, (k, c) => {
      const x = k % S;
      // mown stripes, with a soft edge between them
      const stripe = Math.tanh(Math.sin((x / S) * Math.PI * 2) * 7) * 0.075;
      const v = 0.9 + stripe + (broad[k] - 0.5) * 0.22 + (fine[k] - 0.5) * 0.45;
      const dry = Math.max(0, broad[k] - 0.55) * 90;
      c[0] = 124 * v + dry * 0.7; c[1] = 151 * v + dry * 0.3; c[2] = 86 * v;
    });
    g.lineWidth = 1;
    for (let i = 0; i < 5200; i++) {                       // single blades
      const x = r() * S, y = r() * S, t = r();
      g.strokeStyle = t > 0.5 ? "rgba(206,216,150,.20)" : "rgba(38,60,28,.24)";
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 4, y - 3 - r() * 5); g.stroke();
    }
  }, { repeat: true });
}

/** Large soft light and dark patches laid over the ground to hide the tiling. */
function patchTexture(rgb, strength, seed) {
  const S = 128, n = noiseField(S, 3, 4, seed);
  return canvasTex(S, S, (g) => paintPixels(g, S, (k, c) => {
    c[0] = rgb[0]; c[1] = rgb[1]; c[2] = rgb[2];
    c[3] = Math.max(0, Math.min(1, (n[k] - 0.42) * 3.2)) * 255 * strength;
  }), { repeat: true });
}

/** The whole sky, wrapped round a dome: blue overhead, haze at the horizon,
 *  and lit cumulus clouds. x is the compass direction, y runs zenith→horizon. */
function skyTexture(S) {
  const n = noiseField(S, 6, S > 512 ? 7 : 6, 41), m = noiseField(S, 3, 3, 47);
  return canvasTex(S, S, (g) => {
    const at = (x, y) => {
      const k = Math.min(S - 1, Math.max(0, y)) * S + ((x + S) % S);
      return n[k] * 0.8 + m[k] * 0.35;
    };
    const mix = (a, b, t) => a + (b - a) * t;
    paintPixels(g, S, (k, c) => {
      const x = k % S, y = (k / S) | 0, v = y / S;        // v: 0 zenith, 1 horizon
      const t = Math.pow(v, 1.7);
      let R0 = mix(44, 196, t), G0 = mix(112, 220, t), B0 = mix(196, 238, t);
      // clouds flatten and bunch up toward the horizon, then fade into the haze
      const d = at(x, y) - 0.60 + v * 0.045;
      const cover = Math.max(0, Math.min(1, d * 9)) * Math.min(1, (1 - v) * 9);
      if (cover > 0) {
        const lit = Math.max(0, Math.min(1, 0.72 + (at(x, y) - at(x + ((S / 100) | 0), y - ((S / 57) | 0))) * 5.5 - Math.max(0, d - 0.06) * 0.9));
        const w = cover * 0.95;
        R0 = mix(R0, mix(158, 255, lit), w); G0 = mix(G0, mix(174, 253, lit), w); B0 = mix(B0, mix(196, 249, lit), w);
      }
      c[0] = R0; c[1] = G0; c[2] = B0;
    });
  }, { repeat: true });
}

/** Clear night sky: deep blue overhead, a glow at the horizon, and stars. */
function nightSkyTexture() {
  const r = rng(131);
  return canvasTex(1024, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, "#030712"); gr.addColorStop(0.5, "#0A1730"); gr.addColorStop(0.82, "#1A2C4E"); gr.addColorStop(1, "#33476B");
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 520; i++) {
      const y = Math.pow(r(), 0.8) * h * 0.88, q = r();
      g.globalAlpha = (0.25 + r() * 0.75) * (1 - y / h);
      g.fillStyle = q > 0.85 ? "#FFE9C4" : q > 0.7 ? "#C9DAFF" : "#FFFFFF";
      g.beginPath(); g.arc(r() * w, y, q > 0.94 ? 1.25 : 0.4 + r() * 0.45, 0, 7); g.fill();
    }
    g.globalAlpha = 1;
  }, { repeat: true });
}

/** Rolling hills and a far line of woods, tiled round the horizon. */
function horizonTexture() {
  const r = rng(61);
  return canvasTex(2048, 256, (g, w, h) => {
    const wave = (x, k, p) => Math.sin((x / w) * Math.PI * 2 * k + p);
    [["#A9C0CC", 70, 24, 1], ["#8FAEAE", 104, 20, 2.4], ["#7B9C86", 138, 14, 4.1]].forEach(([col, y0, a, p], i) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) g.lineTo(x, y0 + a * (wave(x, 2 + i, p) * 0.6 + wave(x, 5 + i, p * 2) * 0.3 + wave(x, 11, p) * 0.12));
      g.lineTo(w, h); g.fill();
    });
    for (let pass = 0; pass < 3; pass++) {
      const top = (x) => 176 + pass * 21 - Math.abs(wave(x, 23 + pass * 8, pass)) * 9 - wave(x, 61 + pass * 6, 2) * 4 - wave(x, 7, pass) * 5;
      g.fillStyle = `hsl(104,${17 + pass * 3}%,${37 - pass * 5}%)`;
      g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += 4) g.lineTo(x, top(x)); g.lineTo(w, h); g.fill();
      for (let i = 0; i < 5200; i++) {
        const x = r() * w, d = Math.pow(r(), 1.6) * 34, y = top(x) - 3 + d;
        g.fillStyle = `hsla(${84 + r() * 34},${18 + r() * 12}%,${42 - pass * 5 - d * 0.42 + r() * 11}%,.75)`;
        g.beginPath(); g.ellipse(x, y, 1.6 + r() * 3.4, 1.2 + r() * 2.2, 0, 0, 7); g.fill();
      }
    }
  }, { repeat: true });
}

/** One broadleaf tree: trunk, limbs and a few thousand sunlit leaves. */
function treeTexture(seed) {
  const r = rng(seed);
  return canvasTex(320, 384, (g, w, h) => {
    const cx = w / 2, hue = 84 + r() * 26;
    g.strokeStyle = "#4A3928"; g.lineCap = "round";
    const limb = (x, y, a, len, wd) => {
      const x2 = x + Math.sin(a) * len, y2 = y - Math.cos(a) * len;
      g.lineWidth = wd; g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
      if (wd > 3) { limb(x2, y2, a - 0.25 - r() * 0.4, len * 0.72, wd * 0.62); limb(x2, y2, a + 0.25 + r() * 0.4, len * 0.72, wd * 0.62); }
    };
    limb(cx, h, (r() - 0.5) * 0.1, 100, 15);
    // clumps of leaves, back ones first, each lit from the upper right
    const clumps = [];
    const lean = (r() - 0.5) * 30, wide = 88 + r() * 24, tall = 88 + r() * 20;
    for (let i = 0; i < 38; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r());
      clumps.push([cx + lean * Math.sin(a) + Math.cos(a) * d * wide, 152 + Math.sin(a) * d * tall, 20 + r() * 26]);
    }
    clumps.sort((p, q) => q[1] - p[1]);
    clumps.forEach(([x, y, q]) => {
      const height = 1 - (y - 50) / 215;
      for (let i = 0; i < 430; i++) {
        const a = r() * Math.PI * 2, d = Math.pow(r(), 0.6) * q;
        const lx = Math.cos(a) * d, ly = Math.sin(a) * d * 0.86;
        const light = (lx * 0.45 - ly * 0.9) / q;           // -1 shade … 1 sun
        const l = 17 + height * 13 + light * 11 + r() * 11;
        g.fillStyle = `hsl(${hue - 6 - light * 12 + r() * 14},${24 + r() * 13}%,${Math.max(8, l)}%)`;
        g.beginPath(); g.ellipse(x + lx, y + ly, 1.1 + r() * 2, 0.8 + r() * 1.3, r() * 3, 0, 7); g.fill();
      }
    });
  });
}

/** A row of people; `standing` shows legs, otherwise they are seated. */
function peopleTexture(seed, standing) {
  const r = rng(seed);
  const skin = ["#F0C8A4", "#E2AE86", "#C58A5E", "#94603C", "#6A4329"];
  const hair = ["#2B1D14", "#4A3220", "#7A5430", "#C49A56", "#8E8A86", "#171310"];
  const shirt = ["#E9E5DC", "#D3D9DF", "#4A5568", "#8A5A5C", "#B9A57A", "#7C909F", "#C9A5A8", "#8E9A84", "#3A3C42", "#D8CCB6", "#A27A66", "#77707F", "#F0EDE6", "#A9B4BE"];
  const pick = (a) => a[Math.floor(r() * a.length)];
  // softened a touch, the way a camera focused on the horses would see them
  return canvasTex(2048, 128, (out, w, h) => {
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const g = cv.getContext("2d");
    const blob = (x, y, rx, ry) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, 7); g.fill(); };
    const person = (x, top, k, shade) => {
      const sk = pick(skin), sh = pick(shirt), sw = (standing ? 9.6 : 11) * k, neck = top + 18.5 * k, hip = standing ? 80 : h + 4;
      if (standing) {
        g.fillStyle = pick(["#2A3040", "#4B5A70", "#B9AC94", "#1F1F22", "#6E6152"]);
        const apart = 1 + r() * 3; g.fillRect(x - 7 - apart / 2, hip - 3, 7, h); g.fillRect(x + apart / 2, hip - 3, 7, h);
      }
      const lean = (r() - 0.5) * 5;
      const body = () => {
        g.beginPath(); g.moveTo(x + lean - 3, neck - 3);
        g.bezierCurveTo(x + lean - 5, neck + 3, x - sw, neck + 1, x - sw, neck + 13); g.lineTo(x - sw * 0.86, hip); g.lineTo(x + sw * 0.86, hip);
        g.lineTo(x + sw, neck + 13); g.bezierCurveTo(x + sw, neck + 1, x + lean + 5, neck + 3, x + lean + 3, neck - 3); g.closePath();
      };
      g.fillStyle = sh; body(); g.fill();
      if (r() < 0.32) {                                     // open jacket over a pale shirt
        g.fillStyle = "rgba(240,236,228,.8)"; g.beginPath(); g.moveTo(x + lean - 3, neck - 1); g.lineTo(x + lean + 3, neck - 1); g.lineTo(x, neck + 26); g.fill();
      }
      const gr = g.createLinearGradient(x - sw, 0, x + sw, 0);
      gr.addColorStop(0, "rgba(0,0,0,.4)"); gr.addColorStop(0.45, "rgba(0,0,0,.06)"); gr.addColorStop(0.8, "rgba(255,255,255,.12)"); gr.addColorStop(1, "rgba(0,0,0,.16)");
      g.fillStyle = gr; body(); g.fill();
      // arms: down, raised, or holding something up in front
      const act = r(), d = r() > 0.5 ? 1 : -1;
      g.lineCap = "round"; g.lineWidth = 5.4 * k;
      if (act < 0.16) {
        const up = act < 0.05 ? [-1, 1] : [d];
        up.forEach((q) => {
          g.strokeStyle = sh; g.beginPath(); g.moveTo(x + q * sw * 0.8, neck + 8); g.lineTo(x + q * (sw + 3), top + 9); g.stroke();
          g.fillStyle = sk; blob(x + q * (sw + 3.4), top + 4, 2.9, 3.6);
        });
      } else if (act < 0.42) {
        g.strokeStyle = sh; g.beginPath(); g.moveTo(x - sw * 0.8, neck + 12); g.lineTo(x - 2, neck + 24); g.moveTo(x + sw * 0.8, neck + 12); g.lineTo(x + 2, neck + 24); g.stroke();
        g.fillStyle = sk; blob(x, neck + 23, 3.6, 3);
        g.fillStyle = pick(["#F4F1EA", "#1B1C20", "#E9D28A", "#F4F1EA"]); g.fillRect(x - 3, neck + 14, 6.5, 8);
      }
      // head, turned a little toward the horses
      const hx = x + lean, hy = top + 8.5 * k;
      g.fillStyle = sk; g.fillRect(hx - 2.6, neck - 7, 5.2, 7); blob(hx, hy, 5.9 * k, 7.6 * k);
      g.fillStyle = "rgba(40,15,5,.26)"; blob(hx - 2.6, hy + 1, 3.2 * k, 6.4 * k);
      const t = r();
      if (t < 0.2) {
        g.fillStyle = pick(["#EFE6D0", "#DDBFC3", "#CDB682", "#F3F0EA", "#3A4759"]);
        blob(hx, hy - 4.4 * k, 11.5 * k, 2.9 * k); g.beginPath(); g.ellipse(hx, hy - 5 * k, 6.2 * k, 5.6 * k, 0, Math.PI, 0); g.fill();
        g.fillStyle = "rgba(40,30,30,.55)"; g.fillRect(hx - 6.2 * k, hy - 6.6 * k, 12.4 * k, 1.8);
      } else if (t < 0.34) {                                // a cap
        g.fillStyle = pick(["#33415A", "#7F3B40", "#E8E4DA", "#2B2C30"]);
        g.beginPath(); g.ellipse(hx, hy - 2.6 * k, 6.2 * k, 6 * k, 0, Math.PI, 0); g.fill(); g.fillRect(hx - 1, hy - 3.6 * k, 9 * k, 1.9);
      } else {
        g.fillStyle = pick(hair); g.beginPath(); g.ellipse(hx - 0.6, hy - 2 * k, 6.5 * k, 6.7 * k, 0, Math.PI * 0.9, Math.PI * 2.02); g.fill();
        if (t > 0.66) { g.beginPath(); g.ellipse(hx - 4.6 * k, hy + 3.4 * k, 3 * k, 8 * k, 0.1, 0, 7); g.fill(); }
      }
      if (shade) { g.save(); g.globalCompositeOperation = "source-atop"; g.fillStyle = `rgba(34,30,38,${shade})`; g.fillRect(x - sw - 8, top - 8, sw * 2 + 16, h); g.restore(); }
    };
    // two ranks: a darker one behind, then the front one over it
    const rank = (gap, y0, jitter, skip, k, shade) => {
      for (let x = 16; x < w - 16; x += gap * (0.72 + r() * 0.56)) if (r() > skip) person(x, y0 + r() * jitter, k * (0.92 + r() * 0.15), shade);
    };
    if (standing) { rank(27, 6, 12, 0.3, 0.95, 0.24); rank(32, 12, 16, 0.3, 1, 0); }
    else { rank(21, 4, 16, 0.08, 0.92, 0.24); rank(25, 24, 20, 0.12, 1, 0); }
    const soft = document.createElement("canvas"); soft.width = w * 0.55; soft.height = h * 0.55;
    const sg = soft.getContext("2d"); sg.imageSmoothingQuality = "high"; sg.drawImage(cv, 0, 0, soft.width, soft.height);
    out.drawImage(soft, 0, 0, w, h); out.globalAlpha = 0.45; out.drawImage(cv, 0, 0); out.globalAlpha = 1;
  }, { repeat: true });
}

/** Clipped hedge with a row of flowers along the bottom. */
function hedgeTexture() {
  const r = rng(91);
  return canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = "#24431F"; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4200; i++) {
      const y = r() * h, l = 15 + (1 - y / h) * 19 + r() * 11;
      g.fillStyle = `hsl(${96 + r() * 20},40%,${l}%)`;
      g.beginPath(); g.ellipse(r() * w, y, 1.4 + r() * 2, 1 + r() * 1.3, r() * 3, 0, 7); g.fill();
    }
    const cols = ["#F6F1E7", "#D8434B", "#F0C24B", "#E58AA5"];
    for (let i = 0; i < 520; i++) {
      g.fillStyle = cols[Math.floor(r() * cols.length)]; g.globalAlpha = 0.75 + r() * 0.25;
      g.beginPath(); g.arc(r() * w, h - 3 - r() * 17, 1.4 + r() * 1.8, 0, 7); g.fill();
    }
  }, { repeat: true });
}

/** The glass front of the clubhouse above the crowd. */
function windowTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = "#DDD7C6"; g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 14, w, h);
    gr.addColorStop(0, "#A9C6D8"); gr.addColorStop(0.45, "#54707F"); gr.addColorStop(1, "#263843");
    g.fillStyle = gr; g.fillRect(8, 14, w - 16, h - 30);
    g.fillStyle = "rgba(255,255,255,.2)"; g.beginPath(); g.moveTo(28, 14); g.lineTo(58, 14); g.lineTo(30, h - 16); g.lineTo(8, h - 16); g.fill();
    g.fillStyle = "#F2EEE2"; g.fillRect(w / 2 - 2, 14, 4, h - 30); g.fillRect(8, 48, w - 16, 3);
  }, { repeat: true });
}

/** Swags of bunting hung along the front of the roof. */
function buntingTexture() {
  return canvasTex(256, 64, (g, w) => {
    const q = 64;
    for (let i = 0; i < w / q; i++) {
      ["#A5474D", "#EFEADD", "#3C6B54"].forEach((c, k) => {
        g.fillStyle = c; g.beginPath(); g.ellipse(i * q + q / 2, 0, q / 2 - k * 9, 54 - k * 16, 0, 0, Math.PI); g.fill();
      });
      g.strokeStyle = "rgba(0,0,0,.13)"; g.lineWidth = 2;
      for (let a = 0.3; a < 3; a += 0.4) { g.beginPath(); g.moveTo(i * q + q / 2, 0); g.lineTo(i * q + q / 2 + Math.cos(a) * 30, Math.sin(a) * 52); g.stroke(); }
    }
  }, { repeat: true });
}

function waterTexture() {
  const S = 256, n = noiseField(S, 6, 4, 71);
  return canvasTex(S, S, (g) => paintPixels(g, S, (k, c) => {
    const y = (k / S) | 0, v = n[k] + Math.sin(y * 0.55 + n[k] * 14) * 0.09;
    c[0] = 58 + v * 78; c[1] = 104 + v * 84; c[2] = 134 + v * 86;
  }), { repeat: true });
}

function softDot(inner, outer) {
  return canvasTex(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    gr.addColorStop(0, inner); gr.addColorStop(1, outer);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  });
}

function checkerTexture(nx, ny) {
  return canvasTex(nx * 16, ny * 16, (g) => {
    for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
      g.fillStyle = (i + j) % 2 ? "#1D1D1D" : "#FFFFFF";
      g.fillRect(i * 16, j * 16, 16, 16);
    }
  });
}

function badgeTexture(s) {
  return canvasTex(96, 96, (g) => {
    g.fillStyle = "#FBF7EA";
    g.beginPath(); g.arc(48, 48, 43, 0, 7); g.fill();
    g.lineWidth = 5; g.strokeStyle = "rgba(0,0,0,.55)"; g.stroke();
    g.fillStyle = IS_RED[s] ? "#D63A3A" : "#131009";
    g.font = "bold 62px Georgia, 'Times New Roman', serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(SUIT_SYM[s], 48, 52);
  });
}

/** A track card board: face-down (numbered) or the revealed card. */
function cardTexture(card, n) {
  return canvasTex(128, 176, (g, w, h) => {
    const rr = (x, y, ww, hh, rad) => {
      g.beginPath();
      g.moveTo(x + rad, y); g.arcTo(x + ww, y, x + ww, y + hh, rad);
      g.arcTo(x + ww, y + hh, x, y + hh, rad); g.arcTo(x, y + hh, x, y, rad);
      g.arcTo(x, y, x + ww, y, rad); g.closePath();
    };
    if (!card) {
      rr(2, 2, w - 4, h - 4, 14); g.fillStyle = "#1D3560"; g.fill();
      g.save(); g.clip();
      g.strokeStyle = "#2E4F8C"; g.lineWidth = 6;
      for (let i = -h; i < w + h; i += 16) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + h, h); g.stroke(); }
      g.restore();
      rr(2, 2, w - 4, h - 4, 14); g.lineWidth = 5; g.strokeStyle = "#F4EFDF"; g.stroke();
      g.fillStyle = "#F4EFDF"; g.font = "bold 76px Impact, 'Arial Narrow', sans-serif";
      g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(n), w / 2, h / 2 + 4);
    } else {
      const s = card.slice(-1), rank = card.slice(0, -1);
      rr(2, 2, w - 4, h - 4, 14); g.fillStyle = "#FBF7EA"; g.fill();
      g.lineWidth = 4; g.strokeStyle = "rgba(0,0,0,.5)"; g.stroke();
      g.fillStyle = IS_RED[s] ? "#D63A3A" : "#131009";
      g.textAlign = "center"; g.textBaseline = "middle";
      // corner indices (rank over suit), mirrored in the opposite corner
      const corner = () => {
        g.font = `bold ${rank.length > 1 ? 26 : 30}px Georgia, 'Times New Roman', serif`; g.fillText(rank, 22, 24);
        g.font = "bold 24px Georgia, 'Times New Roman', serif"; g.fillText(SUIT_SYM[s], 22, 50);
      };
      corner();
      g.save(); g.translate(w, h); g.rotate(Math.PI); corner(); g.restore();
      // one big pip in the middle
      g.font = "bold 74px Georgia, 'Times New Roman', serif"; g.fillText(SUIT_SYM[s], w / 2, h / 2 + 4);
    }
  });
}

// ---- geometry helpers ------------------------------------------------------
/** A flat band that follows the lap between two offsets. */
function ribbon(o1, o2, y, d0 = 0, d1 = L, n = 260, uScale = 0.09) {
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const d = d0 + (i / n) * (d1 - d0);
    const a = pt(d, o1), b = pt(d, o2);
    pos.push(a.x, y, a.z, b.x, y, b.z);
    uv.push(d * uScale, 0, d * uScale, 1);
    if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** The grass inside the track. */
function infield(off, y, n = 200, uvScale = 0.11) {
  const pos = [0, y, 0], uv = [0, 0], idx = [];
  for (let i = 0; i <= n; i++) {
    const p = pt((i / n) * L, off);
    pos.push(p.x, y, p.z); uv.push(p.x * uvScale, p.z * uvScale);
    if (i < n) idx.push(0, i + 1, i + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

class LapCurve extends THREE.Curve {
  constructor(off, y) { super(); this.off = off; this.y = y; }
  getPoint(t, target = new THREE.Vector3()) {
    const p = pt(t * L, this.off);
    return target.set(p.x, this.y, p.z);
  }
}

// ---------------------------------------------------------------------------
function createScene(host, imgs, live) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;      // rolls off bright highlights like a camera
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // phones get a smaller shadow map and a little less dust
  const small = Math.min(window.screen?.width || 9999, window.screen?.height || 9999) < 600;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;opacity:0;transition:opacity .7s ease";
  host.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xC4DCEE);
  scene.fog = new THREE.Fog(0xC6DAE6, 60, 330);
  const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.5, 600);

  const sky = new THREE.HemisphereLight(0xDDE9F6, 0x9A8D70, 1.75);
  scene.add(sky);
  // late-afternoon sun, from behind the infield camera's right shoulder
  const SUN = new THREE.Vector3(-26, 40, -30);
  const sun = new THREE.DirectionalLight(0xFFEBC8, 2.7);
  sun.castShadow = true;
  sun.shadow.mapSize.set(small ? 1024 : 2048, small ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -27, right: 27, top: 20, bottom: -20, near: 5, far: 120 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  const disposables = [];
  const keep = (x) => { disposables.push(x); return x; };
  const std = (o) => keep(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.95, metalness: 0, ...o }));
  const cast = (m, c = true, rc = true) => { m.castShadow = c; m.receiveShadow = rc; return m; };
  const lam = (o) => keep(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, ...o }));
  const basic = (o) => keep(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, ...o }));
  const add = (geo, mat, parent = scene) => { const m = new THREE.Mesh(keep(geo), mat); parent.add(m); return m; };

  // ---- sky dome and the far horizon ----
  const dome = add(new THREE.SphereGeometry(420, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2),
    basic({ map: keep(skyTexture(small ? 512 : 1024)), fog: false, toneMapped: false, depthWrite: false }));
  dome.material.map.repeat.set(3, 1);
  dome.renderOrder = -10; dome.position.y = -6;
  const hz = keep(horizonTexture()); hz.repeat.set(3, 1); hz.wrapT = THREE.ClampToEdgeWrapping;
  const hills = add(new THREE.CylinderGeometry(290, 290, 46, 64, 1, true),
    basic({ map: hz, fog: false, toneMapped: false, transparent: true, depthWrite: false }));
  hills.position.y = 14; hills.renderOrder = -9;

  // ---- ground, infield, dirt ----
  const grass = keep(grassTexture());
  const farGrass = grass.clone(); keep(farGrass); farGrass.repeat.set(70, 70); farGrass.needsUpdate = true;
  grass.anisotropy = farGrass.anisotropy = 8;
  const ground = cast(add(new THREE.PlaneGeometry(700, 700), std({ map: farGrass, color: 0xE4E6D2 })), false);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.03;
  cast(add(infield(-(W / 2 + 0.2), 0), std({ map: grass })), false);
  // broad worn and shaded patches so the grass does not look tiled
  const wear = add(infield(-(W / 2 + 0.2), 0.012, 200, 0.023),
    lam({ map: keep(patchTexture([40, 54, 26], 0.26, 81)), transparent: true, depthWrite: false }));
  wear.renderOrder = 1;

  const dirt = dirtTextures(); keep(dirt.map); keep(dirt.bump);
  dirt.map.anisotropy = 8;
  dirt.map.repeat.set(2, 2); dirt.bump.repeat.set(2, 2);
  cast(add(ribbon(-W / 2, W / 2, 0.02), std({ map: dirt.map, bumpMap: dirt.bump, bumpScale: 2.2 })), false);
  const damp = add(ribbon(-W / 2, W / 2, 0.028, 0, L, 260, 0.031),
    lam({ map: keep(patchTexture([84, 56, 34], 0.3, 83)), transparent: true, depthWrite: false }));
  damp.renderOrder = 1;
  // loose dirt thrown up along both edges, where the harrow does not reach
  [[-W / 2 - 0.3, -W / 2 + 0.55], [W / 2 + 0.3, W / 2 - 0.55]].forEach(([a, b]) => {
    const e = add(ribbon(a, b, 0.034, 0, L, 260, 0.2), lam({ map: keep(canvasTex(128, 64, (g, w, h) => {
      const q = rng(97);
      for (let i = 0; i < 900; i++) {
        const t = 1 - Math.pow(q(), 0.7);
        g.fillStyle = q() > 0.5 ? `rgba(120,80,46,${0.5 * (1 - t)})` : `rgba(168,120,76,${0.6 * (1 - t)})`;
        g.beginPath(); g.arc(q() * w, h - (0.12 + t * 0.85) * h, 1 + q() * 2.4, 0, 7); g.fill();
      }
    }, { repeat: true })), transparent: true, depthWrite: false }));
    e.renderOrder = 1;
  });

  // a pond in the infield
  const water = keep(waterTexture()); water.repeat.set(2, 1);
  const bank = cast(add(new THREE.CircleGeometry(1.07, 48), std({ color: 0x8C7A55 })), false);
  bank.rotation.x = -Math.PI / 2; bank.scale.set(9, 4.4, 1); bank.position.set(-5, 0.02, -1.5);
  const pond = cast(add(new THREE.CircleGeometry(1, 48), std({ map: water, roughness: 0.25 })), false);
  pond.rotation.x = -Math.PI / 2; pond.scale.copy(bank.scale); pond.position.set(-5, 0.03, -1.5);

  // step lines across the dirt: where the horses stand after each move
  const lineMat = basic({ color: 0xFFFFFF, transparent: true, opacity: 0.5, depthWrite: false });
  for (let k = 0; k < STEPS; k++) {
    const d = stepX(k);
    add(ribbon(-W / 2, W / 2, 0.04, d - 0.1, d + 0.1, 2), lineMat).renderOrder = 2;
  }

  // suit markers painted on the dirt at the head of each lane
  const laneMarks = [];
  SUIT_KEYS.forEach((s) => {
    const m = add(new THREE.PlaneGeometry(1.5, 1.5), basic({ map: keep(badgeTexture(s)), transparent: true, toneMapped: false, depthWrite: false }));
    m.renderOrder = 2;
    m.rotation.x = Math.PI / 2;            // flat on the ground, reading upright from the infield
    m.position.set(X0 + 2.3, 0.05, R + LANE[s]);
    laneMarks.push(m);
  });

  // ---- rails ----
  const railMat = std({ color: 0xF7F7F4, roughness: 0.42 });
  const postGeo = keep(new THREE.CylinderGeometry(0.055, 0.055, 1.05, 6));
  const railOffs = [-(W / 2 + 0.35), W / 2 + 0.35];
  const dummy = new THREE.Object3D();
  const innerRail = new THREE.Group();                    // hidden on the start page, where it would cross the horses' legs
  scene.add(innerRail);
  railOffs.forEach((off, side) => {
    const to = side ? scene : innerRail;
    add(new THREE.TubeGeometry(new LapCurve(off, 1.05), 260, 0.085, 8, true), railMat, to).castShadow = true;
    add(new THREE.TubeGeometry(new LapCurve(off, 0.6), 260, 0.045, 5, true), railMat, to).castShadow = true;
    const posts = new THREE.InstancedMesh(postGeo, railMat, 70);
    for (let i = 0; i < 70; i++) {
      const p = pt((i / 70) * L, off);
      dummy.position.set(p.x, 0.525, p.z); dummy.updateMatrix(); posts.setMatrixAt(i, dummy.matrix);
    }
    posts.castShadow = true; posts.frustumCulled = false; to.add(posts);
  });

  // ---- the wire: checkered line and a finish arch ----
  const checker = keep(checkerTexture(16, 2));
  const wire = add(new THREE.PlaneGeometry(1.5, W), std({ map: keep(checkerTexture(2, 12)), polygonOffset: true, polygonOffsetFactor: -2 }));
  wire.receiveShadow = true;
  wire.rotation.x = -Math.PI / 2; wire.position.set(WIRE_X, 0.05, R);
  const archMat = std({ color: 0xF7F7F4, roughness: 0.4 });
  [-(W / 2 + 0.75), W / 2 + 0.75].forEach((o) => {
    const p = add(new THREE.CylinderGeometry(0.16, 0.16, 5.6, 10), archMat);
    p.position.set(WIRE_X, 2.8, R + o); cast(p);
    const ball = add(new THREE.SphereGeometry(0.34, 14, 10), std({ color: 0xC0282A, roughness: 0.3 }));
    ball.position.set(WIRE_X, 5.8, R + o);
  });
  const beam = add(new THREE.BoxGeometry(0.3, 0.9, W + 1.5), std({ map: checker, roughness: 0.6 }));
  beam.position.set(WIRE_X, 5.05, R); cast(beam);
  // BoxGeometry maps the texture on every face; the long faces are the ones seen
  checker.wrapS = THREE.RepeatWrapping;

  // ---- grandstand, outside the home straight ----
  const stand = new THREE.Group();
  stand.position.set(0, 0, R + W / 2 + 3.2);
  scene.add(stand);
  const box = (w, h, d, mat, x, y, z) => { const m = cast(add(new THREE.BoxGeometry(w, h, d), mat, stand)); m.position.set(x, y, z); return m; };
  const cream = std({ color: 0xEDE7D8 }), stone = std({ color: 0xB9B4A8 }), green = std({ color: 0x4C6F5D, roughness: 0.6 });
  const SW = 40;                                          // how long the stand is
  // paved apron between the rail and the seats
  const apron = cast(add(new THREE.PlaneGeometry(SW + 8, 5), std({ color: 0xC2BCAF }), stand), false);
  apron.rotation.x = -Math.PI / 2; apron.position.set(0, 0.015, -0.6);
  box(SW, 1.1, 0.3, cream, 0, 0.55, 0.6);
  // tiers of seats, each with its own row of people
  const crowdTex = [0, 1, 2].map((i) => keep(peopleTexture(300 + i * 7, false)));
  crowdTex.forEach((t) => { t.wrapT = THREE.ClampToEdgeWrapping; });
  const crowdRows = [];
  const personMat = (map, color) => lam({ map, color, alphaTest: 0.5 });
  const rowMats = Array.from({ length: 14 }, (_, i) => personMat(crowdTex[i % 3], new THREE.Color().setScalar(1.06 - i * 0.03)));
  const planeRow = (w, h, shift, tiles) => {
    const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setX(i, uv.getX(i) * tiles + shift);
    return g;
  };
  for (let i = 0; i < 14; i++) {
    const y = 0.85 + i * 0.49, z = 1.3 + i * 0.42;
    box(SW, 0.49, 0.46, stone, 0, y - 0.245, z + 0.2);
    const row = cast(add(planeRow(SW - 0.4, 1.35, i * 0.37, 1.13), rowMats[i], stand), false);
    row.position.set(0, y + 0.42, z); row.rotation.y = Math.PI;
    crowdRows.push({ m: row, y: y + 0.42, p: i * 1.9 });
  }
  // people standing at the rail
  const railFolk = add(planeRow(SW + 2, 1.75, 0.2, 1.05), personMat(keep(peopleTexture(411, true)), 0xFFFFFF), stand);
  cast(railFolk, true, true); railFolk.position.set(0, 0.88, -0.75); railFolk.rotation.y = Math.PI;
  // clubhouse behind, with glass along the top
  box(SW + 0.8, 12.4, 0.8, cream, 0, 6.2, 8.2);
  const win = keep(windowTexture()); win.repeat.set(16, 1);
  const glass = cast(add(new THREE.PlaneGeometry(SW, 2.5), std({ map: win, emissiveMap: win, roughness: 0.35 }), stand), false);
  glass.position.set(0, 9.35, 7.75); glass.rotation.y = Math.PI;
  // roof, gutter, bunting, columns and flags
  const roof = box(SW + 2, 0.32, 10.6, green, 0, 11.35, 3.6); roof.rotation.x = 0.07;
  box(SW + 2, 0.55, 0.22, std({ color: 0xF3EEDF, roughness: 0.5 }), 0, 11.55, -1.75);
  const bunt = keep(buntingTexture()); bunt.repeat.set(5, 1); bunt.wrapT = THREE.ClampToEdgeWrapping;
  const swag = add(new THREE.PlaneGeometry(SW + 2, 1.15), lam({ map: bunt, alphaTest: 0.5 }), stand);
  swag.position.set(0, 10.72, -1.8); swag.rotation.y = Math.PI;
  for (let i = -3; i <= 3; i++) {
    const c = cast(add(new THREE.CylinderGeometry(0.13, 0.16, 11.2, 10), archMat, stand));
    c.position.set(i * 6.4, 5.6, 0.35);
  }
  const flags = [], flagGeo = keep(new THREE.PlaneGeometry(1.9, 1.05, 8, 1)); flagGeo.translate(-0.95, 0, 0);
  [0xA84B50, 0xD9B65C, 0x4A7560, 0xF1EDE2, 0x4A7560, 0xD9B65C, 0xA84B50].forEach((c, i) => {
    const x = (i - 3) * 6.6;
    add(new THREE.CylinderGeometry(0.045, 0.06, 3, 6), archMat, stand).position.set(x, 13, 0);
    const g = keep(flagGeo.clone());
    const f = new THREE.Mesh(g, lam({ color: c })); f.position.set(x, 13.9, 0); stand.add(f);
    flags.push({ g, p: i * 1.3 });
  });

  // a clipped hedge and flowers either side of the stand, all the way round
  const hedgeTex = keep(hedgeTexture());
  const hedgeMat = std({ map: hedgeTex });
  const hedgeStrip = (off, h0, h1, d0, d1) => {
    const pos = [], uv = [], idx = [], n = 160;
    for (let i = 0; i <= n; i++) {
      const d = d0 + (i / n) * (d1 - d0), p = pt(d, off);
      pos.push(p.x, h0, p.z, p.x, h1, p.z); uv.push(d * 0.16, 0, d * 0.16, 1);
      if (i < n) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return cast(add(g, hedgeMat));
  };
  hedgeStrip(W / 2 + 2.6, 0, 0.95, A + 5, L - A - 5);
  const hedgeTop = cast(add(ribbon(W / 2 + 2.6, W / 2 + 3.5, 0.95, A + 5, L - A - 5, 160, 0.16), hedgeMat));
  hedgeTop.receiveShadow = true;

  // ---- trees around the outside: painted cards that all face the infield,
  // which is where every camera shot is taken from ----
  const r = rng(77);
  const treeMats = [];
  const treeMat = (map) => { const m = basic({ map, alphaTest: 0.45 }); treeMats.push(m); return m; };
  const KINDS = 4, perKind = 46;
  const treeGeo = keep(new THREE.PlaneGeometry(1, 1.2)); treeGeo.translate(0, 0.6, 0);
  const shadeGeo = keep(new THREE.CircleGeometry(1, 20)); shadeGeo.rotateX(-Math.PI / 2);
  const shade = new THREE.InstancedMesh(shadeGeo,
    basic({ map: keep(softDot("rgba(14,28,8,.62)", "rgba(14,28,8,0)")), transparent: true, depthWrite: false }), KINDS * perKind);
  const col = new THREE.Color();
  for (let kind = 0; kind < KINDS; kind++) {
    const tex = keep(treeTexture(500 + kind * 13));
    const inst = new THREE.InstancedMesh(treeGeo, treeMat(tex), perKind);
    for (let i = 0; i < perKind; i++) {
      const p = pt(r() * L, W / 2 + 8 + Math.pow(r(), 0.8) * 46);
      const behindStand = p.z > R + 2 && Math.abs(p.x) < 27;   // keep the grandstand clear
      const x = p.x, z = behindStand ? p.z + 13 : p.z;
      const s = 6.5 + r() * 5;
      dummy.position.set(x, -0.15, z); dummy.rotation.set(0, Math.atan2(-x, -z), 0);
      dummy.scale.set(s * (r() > 0.5 ? 1 : -1), s * (0.9 + r() * 0.35), 1);
      dummy.updateMatrix(); inst.setMatrixAt(i, dummy.matrix);
      const v = 0.86 + r() * 0.3; inst.setColorAt(i, col.setRGB(v * (0.94 + r() * 0.14), v, v * 0.94));
      dummy.position.set(x + s * 0.12, 0.02, z + s * 0.1); dummy.rotation.set(0, 0, 0); dummy.scale.set(s * 0.52, 1, s * 0.4);
      dummy.updateMatrix(); shade.setMatrixAt(kind * perKind + i, dummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true; inst.instanceColor.needsUpdate = true; inst.frustumCulled = false;
    scene.add(inst);
  }
  shade.frustumCulled = false; shade.renderOrder = 1; scene.add(shade);

  // ---- the six track cards, on poles along the far rail, one above each step ----
  const boardGeo = keep(new THREE.PlaneGeometry(2.9, 3.9));
  const poleGeo = keep(new THREE.CylinderGeometry(0.07, 0.07, 3.6, 6));
  const poleMat = std({ color: 0xF4EFDF, roughness: 0.5 });
  const boards = [], boardPoles = [];
  for (let k = 1; k < STEPS; k++) {
    const p = pt(stepX(k), W / 2 + 1.5);
    const pole = add(poleGeo, poleMat); pole.position.set(p.x, 1.8, p.z); pole.castShadow = true;
    const mat = basic({ map: null, transparent: true, alphaTest: 0.5, toneMapped: false });
    const m = new THREE.Mesh(boardGeo, mat);
    m.position.set(p.x, 5.5, p.z);
    scene.add(m);
    boardPoles.push(pole);
    boards.push({ mesh: m, mat, tex: null, shown: undefined, flipAt: 0, spin: 0 });
  }
  function setBoard(i, card) {
    const b = boards[i];
    if (b.tex) b.tex.dispose();
    b.tex = cardTexture(card, i + 1);
    b.mat.map = b.tex; b.mat.needsUpdate = true;
    b.shown = card || null;
  }

  // ---- horses ----
  const loader = new THREE.TextureLoader();
  const shadowTex = keep(softDot("rgba(0,0,0,.5)", "rgba(0,0,0,0)"));
  const ringGeo = keep(new THREE.RingGeometry(1.5, 1.9, 40));
  const horses = {};
  SUIT_KEYS.forEach((s, i) => {
    const rig = makeHorse(s); keep(rig.geo);
    const tex = loader.load(HORSES_HD[s], () => { h.ready = true; });
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; keep(tex);
    const mesh = new THREE.Mesh(rig.geo, basic({ map: tex, color: 0xFFF8EC, transparent: true, alphaTest: 0.2, toneMapped: false }));
    mesh.castShadow = true; mesh.frustumCulled = false;
    mesh.customDepthMaterial = keep(new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking, map: tex, alphaTest: 0.5, side: THREE.DoubleSide,
    }));
    mesh.rotation.order = "YXZ";
    const shadow = new THREE.Mesh(keep(new THREE.PlaneGeometry(1, 1)),
      basic({ map: shadowTex, transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2;
    const badge = new THREE.Sprite(keep(new THREE.SpriteMaterial({ map: keep(badgeTexture(s)), depthTest: false, transparent: true, toneMapped: false })));
    badge.renderOrder = 5;
    const ring = new THREE.Mesh(ringGeo, basic({ color: 0xF0C24B, transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2; ring.visible = false;
    shadow.renderOrder = 3;
    scene.add(shadow, ring, mesh, badge);
    const h = {
      s, mesh, shadow, badge, ring, rig, ready: false, stride: i * 1.7, gait: 0, rear: 0, dustDue: 0, aspect: rig.aspect, facing: 1,
      cur: 0, from: 0, to: 0, target: null, t0: 0, moving: 0,
      stumbleAt: -99, phase: i * 1.7, pos: new THREE.Vector3(), d: 0,
    };
    horses[s] = h;
  });

  // ---- dust and flying dirt kicked up by the hooves ----
  const ND = small ? 150 : 240;
  const puffs = Array.from({ length: ND }, () => ({ life: 1, span: 1, x: 0, y: -9, z: 0, vx: 0, vy: 0, vz: 0, size: 0, clod: 0 }));
  const dGeo = keep(new THREE.BufferGeometry());
  const dPos = new THREE.BufferAttribute(new Float32Array(ND * 3), 3), dLook = new THREE.BufferAttribute(new Float32Array(ND * 3), 3);
  dGeo.setAttribute("position", dPos); dGeo.setAttribute("look", dLook);
  const dMat = keep(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: { uPx: { value: 500 } },
    vertexShader: `attribute vec3 look; varying vec2 vL; uniform float uPx;
      void main() { vec4 p = modelViewMatrix * vec4(position, 1.0); vL = look.yz;
        gl_PointSize = look.x * uPx / max(1.0, -p.z); gl_Position = projectionMatrix * p; }`,
    fragmentShader: `varying vec2 vL;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0;
        float soft = pow(max(0.0, 1.0 - d), 1.4), hard = step(d, 0.8);
        float a = mix(soft, hard, vL.y) * vL.x; if (a < 0.01) discard;
        gl_FragColor = vec4(mix(vec3(0.80, 0.66, 0.49), vec3(0.36, 0.23, 0.13), vL.y), a); }`,
  }));
  const dust = new THREE.Points(dGeo, dMat); dust.frustumCulled = false; dust.renderOrder = 4; scene.add(dust);
  let nextPuff = 0;
  function kick(h, p, hgt, clod) {
    const q = puffs[nextPuff]; nextPuff = (nextPuff + 1) % ND;
    const rear = Math.random() < 0.7 ? 0.75 : -0.9;         // mostly from the hind feet
    const back = clod ? 2 + Math.random() * 3.5 : 0.4 + Math.random() * 1.6;
    q.life = 0; q.clod = clod; q.span = clod ? 0.65 : 0.7 + Math.random() * 0.7;
    q.x = p.x + p.tx * rear * hgt * 0.4; q.z = p.z + p.tz * rear * hgt * 0.4 + (Math.random() - 0.5) * 0.4; q.y = 0.12;
    q.vx = p.tx * back; q.vz = p.tz * back + (Math.random() - 0.5) * 0.8;
    q.vy = clod ? 2 + Math.random() * 3 : 0.4 + Math.random() * 0.7;
    q.size = clod ? 0.05 + Math.random() * 0.08 : 0.8 + Math.random() * 0.9;
  }

  // ---- night racing: floodlight masts, and everything that changes after dark ----
  const lampOff = new THREE.Color(0xC9CED2), lampOn = new THREE.Color(0xFFFDF2);
  const lampMat = basic({ color: 0xC9CED2, toneMapped: false, fog: false });
  const glowMat = keep(new THREE.SpriteMaterial({
    map: keep(softDot("rgba(255,250,230,1)", "rgba(255,240,205,0)")), blending: THREE.AdditiveBlending,
    transparent: true, opacity: 0, depthWrite: false, fog: false, toneMapped: false,
  }));
  const mastMat = std({ color: 0xAEB4B8, roughness: 0.5 });
  const mastGeo = keep(new THREE.CylinderGeometry(0.12, 0.2, 17, 8)), headGeo = keep(new THREE.BoxGeometry(3.4, 1.5, 0.35)), lampGeo = keep(new THREE.CircleGeometry(0.29, 14));
  // [distance round the lap, how far outside the track]
  [[A + 8.5, 3.6], [L - A - 8.5, 3.6], [A + TURN * 0.62, 5], [L - A - TURN * 0.62, 5], [A + TURN + 8, 5], [3 * A + TURN - 8, 5]].forEach(([d, o]) => {
    const p = pt(d, W / 2 + o);
    const m = new THREE.Group(); m.position.set(p.x, 0, p.z); m.rotation.y = Math.atan2(-p.x, -p.z); scene.add(m);
    const pole = new THREE.Mesh(mastGeo, mastMat); pole.position.y = 8.5; m.add(pole);
    const head = new THREE.Mesh(headGeo, mastMat); head.position.y = 17.2; m.add(head);
    for (let i = 0; i < 8; i++) {
      const l = new THREE.Mesh(lampGeo, lampMat); l.position.set(-1.2 + (i % 4) * 0.8, 16.86 + Math.floor(i / 4) * 0.7, 0.2); m.add(l);
    }
    const glow = new THREE.Sprite(glowMat); glow.position.set(0, 17.2, 0.6); glow.scale.set(11, 11, 1); m.add(glow);
  });
  const tint = (day, night) => { const a = new THREE.Color(day), b = new THREE.Color(night), c = new THREE.Color(); return (k) => c.copy(a).lerp(b, k); };
  const mixes = {
    sky: tint(0xDDE9F6, 0x5C78A8), earth: tint(0x9A8D70, 0x2A3A33), sun: tint(0xFFEBC8, 0xF2F6FF),
    fog: tint(0xC6DAE6, 0x0F1C30), hills: tint(0xFFFFFF, 0x1C2A42), trees: tint(0xFFFFFF, 0x4A5C5E),
    horse: tint(0xFFF8EC, 0xD9E0EA), glass: tint(0x000000, 0xFFC873),
  };
  let dark = -1, nightDome = null;
  function setDark(k) {
    if (k === dark) return;
    dark = k;
    if (k > 0 && !nightDome) {                            // painted only if a night race happens
      nightDome = new THREE.Mesh(dome.geometry, basic({ map: keep(nightSkyTexture()), fog: false, toneMapped: false, depthWrite: false, transparent: true }));
      nightDome.material.map.repeat.set(3, 1); nightDome.renderOrder = -9.5; scene.add(nightDome);
    }
    if (nightDome) { nightDome.visible = k > 0; nightDome.material.opacity = k; }
    sky.color.copy(mixes.sky(k)); sky.groundColor.copy(mixes.earth(k)); sky.intensity = 1.75 - 0.55 * k;
    sun.color.copy(mixes.sun(k)); sun.intensity = 2.7 - 0.55 * k;
    sun.shadow.intensity = 1 - 0.42 * k;                  // several masts light the track, so shadows are softer
    scene.fog.color.copy(mixes.fog(k)); scene.background.copy(scene.fog.color);
    scene.fog.near = 60 - 22 * k; scene.fog.far = 330 - 215 * k;
    hills.material.color.copy(mixes.hills(k));
    treeMats.forEach((m) => m.color.copy(mixes.trees(k)));
    SUIT_KEYS.forEach((s) => horses[s].mesh.material.color.copy(mixes.horse(k)));
    glass.material.emissive.copy(mixes.glass(k)); glass.material.emissiveIntensity = 0.75;
    lampMat.color.copy(lampOff).lerp(lampOn, k); glowMat.opacity = 0.85 * k;
  }

  // ---- camera state ----
  const camPos = new THREE.Vector3(0, 30, -56);
  const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
  const camLook = new THREE.Vector3(0, 0, 0);
  const wantPos = new THREE.Vector3(), wantLook = new THREE.Vector3();
  const right = new THREE.Vector3();
  let snap = true;                 // jump straight to the first shot
  const seen = { roundId: null, drawIdx: null, flipped: 0, winner: null };
  let homeD = 0;

  function resize() {
    const w = host.clientWidth || 1, hgt = host.clientHeight || 1;
    renderer.setSize(w, hgt, false);
    camera.aspect = w / hgt;
    camera.updateProjectionMatrix();
    dMat.uniforms.uPx.value = renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360));
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  resize();

  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

  let raf = 0, last = performance.now() / 1000;
  function frame(ms) {
    raf = requestAnimationFrame(frame);
    const now = ms / 1000;
    const dt = Math.min(0.05, Math.max(0, now - last));
    last = now;
    const { mode, round, racing, night } = live.current;
    const home = mode === "home" || !round;
    const narrow = camera.aspect < 1.25;

    // day and night fade into each other
    const wantDark = night ? 1 : 0;
    if (dark < 0) setDark(wantDark);
    else if (dark !== wantDark) setDark(wantDark > dark ? Math.min(1, dark + dt * 0.8) : Math.max(0, dark - dt * 0.8));

    // a photo finish runs in slow motion: legs, dust and dirt all slow together
    const held = !home && !!round.held;
    const slow = held ? dt * 0.42 : dt;
    // two or more horses on the sixth line: the next card could end it
    const tight = !home && !round.winner && racing && SUIT_KEYS.filter((s) => round.positions[s] >= STEPS - 1).length >= 2;

    // ---------- where should every horse be? ----------
    if (home) {
      homeD -= dt * 9.5;
      SUIT_KEYS.forEach((s, i) => {
        const h = horses[s];
        h.d = homeD - [0, -3.1, 1.9, -5.4][i] - Math.sin(now * 0.55 + h.phase) * 1.5;
        h.moving = 1;
      });
    } else {
      const fresh = seen.roundId !== round.roundId;
      if (fresh) {
        boards.forEach((b, i) => { b.flipAt = 0; setBoard(i, i < round.flipped ? round.trackSuits[i] : null); });
        seen.flipped = round.flipped;
      }
      const drew = !fresh && seen.drawIdx !== null && round.drawIdx !== seen.drawIdx;
      const drawnSuit = drew && round.lastCard ? round.lastCard.slice(-1) : null;
      // suits of the track cards turned over by this draw
      const knocked = drew ? round.trackSuits.slice(seen.flipped, round.flipped).map((c) => c.slice(-1)) : [];
      SUIT_KEYS.forEach((s) => {
        const h = horses[s];
        const tgt = Math.min(round.positions[s], STEPS);
        const stumble = round.lastFlip === s && !round.winner;
        // where the drawn horse got to before any track card knocked it back
        const pre = s === drawnSuit ? Math.min(h.target + 1, STEPS) : h.target;
        if (fresh || h.target === null) {
          h.cur = h.from = h.to = h.target = tgt; h.moving = 0; h.stumbleAt = -99; h.next = null;
        } else if (drew && s === drawnSuit && knocked.includes(s) && pre !== tgt) {
          // its own suit came up on the track: gallop forward on the draw, then
          // fall back when that card turns over
          h.from = h.cur; h.to = pre; h.t0 = now + 0.5;
          h.dur = 1.1;
          h.next = { to: tgt, t0: now + 2.1 };
          h.target = tgt;
        } else if (drew && held && tgt === STEPS - 1 && round.winner !== s) {
          // the horses it beat strain for the line too, but come up short
          h.from = h.cur; h.to = tgt + 0.1; h.t0 = now + 0.5; h.dur = 2.6; h.next = null;
        } else if (tgt !== h.target) {
          // a beat after the reveal, later if knocked back
          h.from = h.cur; h.to = h.target = tgt;
          h.dur = held ? 2.4 : 1.1;
          h.t0 = now + (stumble ? 2.1 : 0.5);
          h.next = null;
        }
        if (drew && (stumble || knocked.includes(s))) h.stumbleAt = now + 1.8;
        if (h.cur !== h.to) {
          const t = (now - h.t0) / (h.dur || 1.1);
          if (t >= 1) { h.cur = h.to; h.moving = 0; }
          else if (t > 0) { h.cur = h.from + (h.to - h.from) * ease(t); h.moving = 1; }
          else h.moving = 0;
        } else h.moving = 0;
        // the second leg, once the first has finished
        if (h.next && h.cur === h.to && now >= h.next.t0) {
          h.from = h.cur; h.to = h.next.to; h.t0 = h.next.t0; h.next = null;
        }
        h.d = trackX(h.cur);
      });

      // track cards turn over a moment after the gallop that triggered them
      if (round.flipped > seen.flipped) {
        for (let i = seen.flipped; i < round.flipped; i++) boards[i].flipAt = now + 1.4;
        seen.flipped = round.flipped;
      }
      boards.forEach((b, i) => {
        if (b.flipAt && now >= b.flipAt) { b.flipAt = 0; b.spin = 1; setBoard(i, round.trackSuits[i]); }
      });

      seen.roundId = round.roundId; seen.drawIdx = round.drawIdx; seen.winner = round.winner;
    }

    // ---------- place the horses ----------
    camera.position.copy(camPos); camera.lookAt(camLook); camera.updateMatrixWorld();
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    SUIT_KEYS.forEach((s) => {
      const h = horses[s];
      const p = pt(h.d, LANE[s]);
      const won = !home && !held && round.winner === s;
      const idle = !home && racing && !round.winner && !h.moving;
      h.stride += slow * 13;
      const stride = h.stride;
      h.gait += ((h.moving ? 1 : 0) - h.gait) * Math.min(1, dt * (h.moving ? 14 : 5));
      h.rear += ((won ? 1 : 0) - h.rear) * Math.min(1, dt * 5);
      const bob = 0;
      h.pos.set(p.x, bob, p.z);

      // face the way it is running, as seen from this camera
      const side = -(p.tx * right.x + p.tz * right.z);   // horses travel against d
      if (Math.abs(side) > 0.16) h.facing = side > 0 ? 1 : -1;

      // the near lane is closer to the camera and would look bigger; scale each
      // horse by its distance against the middle of the track so all four read
      // the same size, whatever the camera angle
      const mid = pt(h.d, 0);
      tmpV.set(mid.x, 1.6, mid.z);
      const near = THREE.MathUtils.clamp(camPos.distanceTo(tmpV2.set(p.x, 1.6, p.z)) / camPos.distanceTo(tmpV), 0.75, 1.3);
      const hgt = (home ? HORSE_H.home : HORSE_H.race) * HORSE_FIT[s] * near;
      h.mesh.position.copy(h.pos);
      h.mesh.scale.set(h.facing * hgt, hgt, 1);
      h.mesh.rotation.y = Math.atan2(camPos.x - p.x, camPos.z - p.z);
      let roll = h.gait * Math.sin(stride - 0.4) * 0.028;       // rocks from hind feet to fore
      const st = now - h.stumbleAt;
      if (st > 0 && st < 0.7) roll -= Math.sin((st / 0.7) * Math.PI) * 0.26;       // pitch forward
      if (won) roll += (0.5 - 0.5 * Math.cos(Math.min(1, (now % 2.6) / 1.2) * Math.PI * 2)) * 0.2; // rear up
      h.mesh.rotation.z = roll * h.facing;
      h.rig.pose(h.gait, stride / (Math.PI * 2), now + h.phase, won ? h.rear * step01(0.02, 0.12, roll) : 0, slow);

      h.shadow.position.set(p.x, 0.06, p.z);
      h.shadow.scale.set(hgt * h.aspect * 0.8, 0.9, 1);
      h.shadow.rotation.z = Math.atan2(-p.tz, p.tx);

      const dist = camPos.distanceTo(h.pos);
      const bs = THREE.MathUtils.clamp(dist * 0.034, 0.75, 2.6);
      h.badge.position.set(p.x, hgt + bob + 0.25 + bs * 0.5, p.z);
      h.badge.scale.set(bs, bs, 1);
      h.badge.visible = !home;

      if (h.moving) {
        h.dustDue += slow * (small ? 26 : 38);
        while (h.dustDue > 1) { h.dustDue -= 1; kick(h, p, hgt, Math.random() < 0.26 ? 1 : 0); }
      }

      h.ring.visible = won;
      if (won) { h.ring.position.set(p.x, 0.07, p.z); h.ring.rotation.z = now * 0.8; }
    });

    puffs.forEach((q, i) => {
      if (q.life < 1) {
        q.life = Math.min(1, q.life + slow / q.span);
        q.vy -= slow * (q.clod ? 11 : 0.5); q.x += q.vx * slow; q.y = Math.max(0.05, q.y + q.vy * slow); q.z += q.vz * slow;
      }
      dPos.setXYZ(i, q.x, q.y, q.z);
      const f = 1 - q.life;
      dLook.setXYZ(i, q.size * (q.clod ? 1 : 1 + q.life * 1.6), q.life >= 1 ? 0 : q.clod ? Math.min(1, f * 3) : 0.5 * f * Math.min(1, q.life * 8), q.clod);
    });
    dPos.needsUpdate = dLook.needsUpdate = true;

    // the crowd shifts about, and jumps when there is a winner
    const cheer = !home && (round.winner || tight) ? 1 : 0;
    crowdRows.forEach((c) => { c.m.position.y = c.y + (cheer ? Math.abs(Math.sin(now * (held ? 3 : 6) + c.p)) * (tight ? 0.09 : 0.16) : Math.sin(now * 1.3 + c.p) * 0.018); });
    flags.forEach((f) => {
      const a = f.g.attributes.position;
      for (let i = 0; i < a.count; i++) { const x = a.getX(i); a.setZ(i, Math.sin(now * 5 + x * 3.2 + f.p) * 0.17 * -x); }
      a.needsUpdate = true;
    });
    water.offset.set(now * 0.006, now * 0.004);

    // card boards turn to the camera, with a spin when they flip
    boards.forEach((b) => {
      if (b.spin > 0) b.spin = Math.max(0, b.spin - dt * 1.7);
      b.mesh.rotation.y = Math.atan2(camPos.x - b.mesh.position.x, camPos.z - b.mesh.position.z) + ease(b.spin) * Math.PI * 2;
      b.mesh.visible = !home;
    });
    innerRail.visible = !home && !round.winner;            // nor should it cross the winner's
    boardPoles.forEach((m) => { m.visible = !home; });
    laneMarks.forEach((m) => { m.visible = !home; });

    // ---------- choose the shot ----------
    const dolly = (p, din, up, lookY) => {
      wantPos.set(p.x - p.nx * din, up, p.z - p.nz * din);
      wantLook.set(p.x, lookY, p.z);
    };
    let rate = 2.4;
    if (home) {
      // ride alongside the field; on a tall page keep the horses in the lower third
      const band = host.clientHeight < 340;
      const p = pt(homeD + 1.6, 0);
      if (band) dolly(p, 15, 3.0, 1.5);
      else dolly(p, narrow ? 25 : 21.5, 3.2, narrow ? 6.9 : 6.2);
      rate = 5;
    } else if (held) {
      // the finish-line camera: low, just past the wire, looking along the noses
      wantPos.set(WIRE_X + 2.4, 3.3, R - (narrow ? 19 : 14.5));
      wantLook.set(WIRE_X + 0.3, 1.9, R + 0.4);
      rate = 3.2;
    } else if (round.winner) {
      // the winner's close-up: a slow arc on the infield side
      const h = horses[round.winner];
      // (kept ahead of the horse, so the finish arch sits behind it, not in the way)
      const a = 0.5 + Math.sin(now * 0.3) * 0.35;
      const near = host.clientHeight < 300 ? 8.6 : 12;       // closer on a phone, where the picture is small
      wantPos.set(h.pos.x - Math.sin(a) * near, near * 0.32, h.pos.z - Math.cos(a) * near);
      wantLook.set(h.pos.x, near < 12 ? 2.4 : 1.9, h.pos.z);
      rate = 1.6;
    } else {
      // the broadcast shot: side-on from the infield, slightly above, pulled
      // back just far enough to keep the whole straight in frame
      const elev = 0.5;
      const half = tight ? 14.5 : 21.2;                      // half the width to keep in view
      // on very wide screens fitting the width alone would crop the near rail, so
      // never come closer than the distance that keeps the track's full depth in view
      const dist = Math.max(half / (Math.tan((camera.fov * Math.PI) / 360) * camera.aspect), tight ? 21 : 26.5);
      const push = tight ? 1 : 0;                            // creep in on the wire when it is this close
      const cx = 0.3 + Math.sin(now * 0.13) * 0.5 - push * 6.2;   // a slow, small drift
      // "lift" aims the camera higher, which drops the track lower in the frame and
      // leaves the top for scenery (and for anything floating over the picture)
      const ly = (tight ? 2.7 : 4.4) + (live.current.lift || 0) * (tight ? 0.4 : 1);
      wantLook.set(cx, ly, R + 2.4);
      wantPos.set(cx, ly + Math.sin(elev) * dist, R + 2.4 - Math.cos(elev) * dist);
      rate = tight ? 0.9 : 1.7;
    }
    const k = snap ? 1 : 1 - Math.exp(-dt * rate);
    snap = false;
    camPos.lerp(wantPos, k); camLook.lerp(wantLook, k);
    camera.position.copy(camPos); camera.lookAt(camLook);

    // keep the sharp shadows where the action is
    const f = home ? pt(homeD + 1.6, 0) : { x: round.winner ? horses[round.winner].pos.x : 0, z: R };
    sun.target.position.set(f.x, 0, f.z); sun.position.copy(sun.target.position).add(SUN);
    dome.position.x = hills.position.x = camPos.x; dome.position.z = hills.position.z = camPos.z;
    if (nightDome) nightDome.position.copy(dome.position);

    renderer.render(scene, camera);
    if (!shown) { shown = true; canvas.style.opacity = "1"; }
  }
  let shown = false;
  raf = requestAnimationFrame(frame);

  return {
    dispose() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      boards.forEach((b) => b.tex && b.tex.dispose());
      disposables.forEach((x) => x.dispose && x.dispose());
      sun.dispose();
      renderer.dispose();
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
}

/** Fills its parent, which must be positioned and have a size.
 *  onFail is called if this device cannot draw 3D, so the caller can fall back. */
/* ---------------- how a horse moves ----------------
   Each photo has been cut at its real joints into a body and four legs. The
   joints are driven through a gallop: every leg lands reaching forward, passes
   under the body, pushes off behind, then folds and swings through. Angles are
   in degrees from straight down, positive toward the head.
   Columns: point in the stride, forearm/thigh, cannon bone, hoof. */
const FORE_GAIT = [
  [0, 30, 30, 60], [0.06, 18, 16, 46], [0.13, -2, -4, 42], [0.2, -24, -28, 24], [0.26, -34, -44, -8],
  [0.35, -30, -86, -98], [0.47, -4, -106, -150], [0.6, 28, -72, -125], [0.72, 50, -16, -60], [0.82, 54, 28, 2], [0.92, 44, 42, 48],
];
const HIND_GAIT = [
  [0, 6, 36, 64], [0.06, -4, 24, 46], [0.13, -16, 6, 42], [0.2, -34, -20, 24], [0.26, -44, -36, -8],
  [0.35, -48, -36, -66], [0.46, -38, 18, -52], [0.6, -14, 58, 0], [0.72, 6, 68, 25], [0.83, 14, 60, 45], [0.92, 13, 49, 60],
];
// a left-lead gallop: hind, hind, fore, fore, then all four off the ground
const FOOTFALL = { fh: 0, nh: 0.14, ff: 0.3, nf: 0.45 };
const STANCE = 0.27, RAD = Math.PI / 180;
const step01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A smooth curve through a gait table (it wraps round). */
function gaitAt(table, t, out) {
  const n = table.length;
  let i = n - 1;
  while (i > 0 && table[i][0] > t) i -= 1;
  const at = (k) => table[(k + n) % n], when = (k) => at(k)[0] + Math.floor(k / n);
  const t1 = when(i), t2 = when(i + 1), u = (t - t1) / (t2 - t1);
  for (let c = 1; c < 4; c++) {
    const p1 = at(i)[c], p2 = at(i + 1)[c];
    const m1 = ((p2 - at(i - 1)[c]) / (t2 - when(i - 1))) * (t2 - t1), m2 = ((at(i + 2)[c] - p1) / (when(i + 2) - t1)) * (t2 - t1);
    const u2 = u * u, u3 = u2 * u;
    out[c - 1] = (2 * u3 - 3 * u2 + 1) * p1 + (u3 - 2 * u2 + u) * m1 + (3 * u2 - 2 * u3) * p2 + (u3 - u2) * m2;
  }
  return out;
}

/** Builds the jointed horse. Units: 1 = the height of the picture, ground at 0. */
function makeHorse(s) {
  const R = RIG[s], H = R.h, asp = R.w / H;
  const ux = (x) => (x / R.w - 0.5) * asp, uy = (y) => -y / H;
  const J = {};
  Object.keys(R.joints).forEach((k) => { J[k] = R.joints[k].map(([x, y]) => [(x - 0.5) * asp, -y * asp]); });
  const ang = (a, b) => Math.atan2(b[0] - a[0], a[1] - b[1]);
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const legs = {};
  Object.keys(J).forEach((k) => {
    const [P, K, F, T] = J[k];
    legs[k] = {
      P, K, F, T, rest: [ang(P, K), ang(K, F), ang(F, T)], l: [len(P, K), len(K, F), len(F, T)],
      now: [0, 0, 0], k: [0, 0], f: [0, 0], t: [0, 0], dy: 0, down: false,
    };
  });
  const tuck = -0.022 * asp;                               // sets the far foreleg back under the chest
  // how far down each leg reaches when the horse stands; the legs are evened up
  // so all four hooves meet the ground together
  const STAND = { f: [3, 0, 42], h: [-13, 1, 42] };
  const reach = (k) => { const g = legs[k], a = STAND[k[1] === "f" ? "f" : "h"]; return g.P[1] - g.l[0] * Math.cos(a[0] * RAD) - g.l[1] * Math.cos(a[1] * RAD) - g.l[2] * Math.cos(a[2] * RAD); };
  const ground = (reach("nh") + reach("nf")) / 2;
  Object.keys(legs).forEach((k) => { legs[k].dy = ground - reach(k); });

  const px = [], py = [], uv = [], idx = [], part = [];
  const vert = (x, y, u, v, m) => { px.push(ux(x)); py.push(uy(y)); uv.push(u / R.w, 1 - v / R.t); part.push(m); return px.length - 1; };
  const piece = (leg, name) => {
    const [, , x, y, w, h, u, v] = R.pieces.find((q) => q[0] === leg && q[1] === name), m = [leg, name];
    const a = vert(x, y, u, v, m), b = vert(x + w, y, u + w, v, m), c = vert(x, y + h, u, v + h, m), d = vert(x + w, y + h, u + w, v + h, m);
    idx.push(a, c, b, b, c, d);
  };
  ["fh", "ff"].forEach((l) => ["foot", "cannon", "upper"].forEach((n) => piece(l, n)));
  const b0 = px.length, NX = 56, NY = 38;
  for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) { const x = (i / NX) * R.w, y = (j / NY) * H; vert(x, y, x, y, null); }
  const nB = px.length - b0;

  // how much each point of the body follows the thigh, forearm, tail, neck, rider
  const wt = { nh: new Float32Array(nB), nf: new Float32Array(nB), tail: new Float32Array(nB), neck: new Float32Array(nB), rider: new Float32Array(nB) };
  const dock = { S: 0.262, H: 0.252, D: 0.272, C: 0.248 }[s];
  const D = [(dock - 0.5) * asp, -(s === "H" ? 0.31 : 0.27) * asp], N = [(0.72 - 0.5) * asp, -0.27 * asp];
  for (let q = 0; q < nB; q++) {
    const X = px[b0 + q] / asp + 0.5, Y = -py[b0 + q] / asp;
    ["nh", "nf"].forEach((l) => {
      const [P, K] = R.joints[l], ll = Math.hypot(K[0] - P[0], K[1] - P[1]), dx = (K[0] - P[0]) / ll, dy = (K[1] - P[1]) / ll;
      const along = ((X - P[0]) * dx + (Y - P[1]) * dy) / ll, across = Math.abs((X - P[0]) * dy - (Y - P[1]) * dx);
      wt[l][q] = step01(-0.15, 0.62, along) * Math.max(1 - step01(0.05, 0.1, across), step01(0.35, 0.7, along) * (1 - step01(0.12, 0.17, across)));
    });
    wt.tail[q] = X < dock + 0.012 && Y < 0.46 ? step01(dock + 0.012, dock - 0.05, X) : 0;
    wt.neck[q] = step01(0.7, 0.88, X) * (1 - step01(0.3, 0.42, Y));
    wt.rider[q] = step01(0.22, 0.12, Y) * step01(0.43, 0.48, X) * (1 - step01(0.68, 0.76, X));
  }
  // cells that move with a leg are drawn after the rest, so a leg passes over the belly
  const cells = [];
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) { const q = j * (NX + 1) + i; cells.push([wt.nh[q] + wt.nf[q], q]); }
  cells.sort((a, b) => a[0] - b[0]).forEach(([, q]) => { const a = b0 + q, b = a + 1, c = a + NX + 1, d = c + 1; idx.push(a, c, b, b, c, d); });
  ["nh", "nf"].forEach((l) => ["foot", "cannon"].forEach((n) => piece(l, n)));

  const geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array(px.length * 3), 3);
  pos.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute("position", pos); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx);
  const want = [0, 0, 0];
  let lift = 0;

  /** gait 0 standing … 1 galloping; phase in strides; rear 0…1 paws the air. */
  function pose(gait, phase, now, rear, dt) {
    const cyc = phase - Math.floor(phase);
    let low = 9, lowDown = 9;
    Object.keys(legs).forEach((k, n) => {
      const g = legs[k], front = k[1] === "f";
      const t = (((cyc - FOOTFALL[k]) % 1) + 1) % 1;
      gaitAt(front ? FORE_GAIT : HIND_GAIT, t, want);
      g.down = gait > 0.5 && t < STANCE;
      const st = STAND[front ? "f" : "h"], shift = Math.sin(now * 0.7 + n * 1.7) * 1.2;
      for (let i = 0; i < 3; i++) {
        let a = st[i] + (i < 2 ? shift : 0);
        a += (want[i] - a) * gait;
        if (rear && front) a += ([48, -62, -95][i] + Math.sin(now * 7 + n * 2.4) * 14 - a) * rear;
        g.now[i] = a * RAD;
      }
      const py0 = g.P[1] + (k[0] === "f" ? g.dy : 0), extra = k[0] === "f" ? 0 : g.dy;
      g.k[0] = g.P[0] + (k === "ff" ? tuck : 0) + Math.sin(g.now[0]) * g.l[0]; g.k[1] = py0 - Math.cos(g.now[0]) * g.l[0] + extra;
      g.f[0] = g.k[0] + Math.sin(g.now[1]) * g.l[1]; g.f[1] = g.k[1] - Math.cos(g.now[1]) * g.l[1];
      g.t[0] = g.f[0] + Math.sin(g.now[2]) * g.l[2]; g.t[1] = g.f[1] - Math.cos(g.now[2]) * g.l[2];
      low = Math.min(low, g.t[1], g.f[1]);
      if (g.down) lowDown = Math.min(lowDown, g.t[1]);
    });
    // keep whichever hoof is carrying the weight on the ground; float in between
    const aim = gait > 0.5 ? (lowDown < 9 ? -lowDown : -ground + 0.03) : -low;
    lift += (Math.max(-ground - 0.05, Math.min(-ground + 0.05, aim)) - lift) * (lift === 0 ? 1 : Math.min(1, dt * 16));

    const turn = (q, x, y, ox, oy, a, nx, ny) => { const c = Math.cos(a), sn = Math.sin(a); pos.setXYZ(q, nx + (x - ox) * c - (y - oy) * sn, ny + (x - ox) * sn + (y - oy) * c + lift, 0); };
    for (let q = 0; q < part.length; q++) {
      const m = part[q];
      if (!m) continue;
      const g = legs[m[0]];
      if (m[1] === "upper") turn(q, px[q], py[q], g.P[0], g.P[1], g.now[0] - g.rest[0], g.P[0] + (m[0] === "ff" ? tuck : 0), g.P[1] + g.dy);
      else if (m[1] === "cannon") turn(q, px[q], py[q], g.K[0], g.K[1], g.now[1] - g.rest[1], g.k[0], g.k[1]);
      else turn(q, px[q], py[q], g.F[0], g.F[1], g.now[2] - g.rest[2], g.f[0], g.f[1]);
    }
    const w2 = phase * Math.PI * 2;
    const nod = gait * Math.sin(w2 + 0.4) * 0.05 + (1 - gait) * (Math.sin(now * 0.9) * 0.03 - 0.03);
    const rx = gait * Math.sin(w2 - 0.6) * 0.008, ry = gait * Math.cos(w2 - 0.6) * 0.012;
    for (let q = 0; q < nB; q++) {
      const i = b0 + q;
      let x = px[i], y = py[i];
      for (let l = 0; l < 2; l++) {
        const k = l ? "nf" : "nh", w = wt[k][q];
        if (!w) continue;
        const g = legs[k], a = (g.now[0] - g.rest[0]) * w, c = Math.cos(a), sn = Math.sin(a), dx = x - g.P[0], dy = y - g.P[1];
        x = g.P[0] + dx * c - dy * sn; y = g.P[1] + dx * sn + dy * c + g.dy * w;
      }
      const wn = wt.neck[q];
      if (wn) { const a = nod * wn, dx = x - N[0], dy = y - N[1]; x += -dy * a; y += dx * a; }
      const wr = wt.rider[q];
      if (wr) { x += rx * wr; y += ry * wr; }
      const wT = wt.tail[q];
      if (wT) {
        // the tail streams out behind at speed and hangs when standing
        const far = Math.min(1, (D[0] - x) / (0.24 * asp));
        const a = (gait * Math.sin(w2 * 1.0 - far * 3.6) * 0.16 * far + (1 - gait) * (0.75 * Math.sqrt(Math.max(0, far)) + Math.sin(now * 1.6) * 0.07 * far)) * wT;
        const c = Math.cos(a), sn = Math.sin(a), dx = x - D[0], dy = y - D[1];
        x = D[0] + dx * c - dy * sn; y = D[1] + dx * sn + dy * c;
      }
      pos.setXYZ(i, x, y + lift, 0);
    }
    pos.needsUpdate = true;
  }
  return { geo, pose, aspect: asp, legs };
}

export default function RaceScene({ mode = "race", imgs, round, racing, night = false, lift = 0, onFail }) {
  const hostRef = useRef(null);
  const live = useRef({ mode, round, racing, night, lift });
  live.current = { mode, round, racing, night, lift };
  useEffect(() => {
    let api = null;
    try {
      api = createScene(hostRef.current, imgs, live);
    } catch (e) {
      console.warn("3D track unavailable, using the flat track:", e && e.message);
      if (onFail) onFail();
    }
    return () => { if (api) api.dispose(); };
    // the scene reads the latest props from `live` every frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div style={{ position: "absolute", inset: 0 }} aria-hidden="true">
      <div ref={hostRef} style={{ position: "absolute", inset: 0 }} />
      {/* a faint darkening toward the corners, as a camera lens gives */}
      <div style={{ position: "absolute", inset: 0, pointerEvents: "none", background: "radial-gradient(ellipse at 50% 55%, rgba(0,0,0,0) 62%, rgba(20,14,6,.2) 100%)" }} />
    </div>
  );
}
