// ---------------------------------------------------------------------------
// Two self-contained helpers: the QR code on the join screens, and the
// shareable picture of the winner.
// ---------------------------------------------------------------------------

// ---- QR codes (byte mode, medium error correction, up to 106 characters) ----
// version → [data bytes per block, error-correction bytes per block, blocks]
const QR_SPEC = [null, [16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]];
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function errorBytes(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rem = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); });
  }
  return rem.slice(data.length);
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** How hard a pattern is to scan; the mask with the lowest score is used. */
function penalty(m) {
  const n = m.length;
  let p = 0, dark = 0;
  const line = (get) => {
    let run = 1, bits = "";
    for (let i = 0; i < n; i++) {
      bits += get(i);
      if (i && get(i) === get(i - 1)) { run += 1; if (run === 5) p += 3; else if (run > 5) p += 1; } else run = 1;
    }
    for (let i = 0; i + 11 <= n; i++) { const t = bits.slice(i, i + 11); if (t === "10111010000" || t === "00001011101") p += 40; }
  };
  for (let i = 0; i < n; i++) { line((k) => m[i][k]); line((k) => m[k][i]); }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    dark += m[r][c];
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
}

/** The QR pattern for some text: rows of 0/1, or null if the text is too long. */
export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = QR_SPEC.findIndex((q) => q && bytes.length + 2 <= q[0] * q[2]);
  if (v < 0) return null;
  const [dn, en, nb] = QR_SPEC[v], size = 17 + 4 * v;

  let bits = "0100" + bytes.length.toString(2).padStart(8, "0") + bytes.map((b) => b.toString(2).padStart(8, "0")).join("");
  bits += "0".repeat(Math.min(4, dn * nb * 8 - bits.length));
  bits += "0".repeat((8 - (bits.length % 8)) % 8);
  const data = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; data.length < dn * nb; i++) data.push(i % 2 ? 0x11 : 0xec);
  const blocks = Array.from({ length: nb }, (_, i) => data.slice(i * dn, (i + 1) * dn));
  const ecs = blocks.map((b) => errorBytes(b, en));
  const out = [];
  for (let i = 0; i < dn; i++) blocks.forEach((b) => out.push(b[i]));
  for (let i = 0; i < en; i++) ecs.forEach((b) => out.push(b[i]));
  const stream = out.map((b) => b.toString(2).padStart(8, "0")).join("");

  const m = Array.from({ length: size }, () => new Array(size).fill(0));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const put = (r, c, d) => { if (r >= 0 && c >= 0 && r < size && c < size) { m[r][c] = d ? 1 : 0; fixed[r][c] = true; } };
  [[3, 3], [3, size - 4], [size - 4, 3]].forEach(([y, x]) => {
    for (let r = -4; r <= 4; r++) for (let c = -4; c <= 4; c++) { const d = Math.max(Math.abs(r), Math.abs(c)); put(y + r, x + c, d !== 2 && d !== 4); }
  });
  if (v > 1) for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) put(size - 7 + r, size - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  for (let i = 8; i < size - 8; i++) { put(6, i, i % 2 === 0); put(i, 6, i % 2 === 0); }
  const format = (mask) => {
    let rem = mask;                                        // medium level is 00
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >> 9) * 0x537);
    const f = ((mask << 10) | rem) ^ 0x5412, bit = (i) => (f >> i) & 1;
    for (let i = 0; i <= 5; i++) put(i, 8, bit(i));
    put(7, 8, bit(6)); put(8, 8, bit(7)); put(8, 7, bit(8));
    for (let i = 9; i < 15; i++) put(8, 14 - i, bit(i));
    for (let i = 0; i < 8; i++) put(8, size - 1 - i, bit(i));
    for (let i = 8; i < 15; i++) put(size - 15 + i, 8, bit(i));
    put(size - 8, 8, 1);
  };
  format(0);
  let k = 0;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++) for (let j = 0; j < 2; j++) {
      const c = right - j, r = ((right + 1) & 2) === 0 ? size - 1 - i : i;
      if (!fixed[r][c]) { m[r][c] = k < stream.length ? +stream[k] : 0; k += 1; }
    }
  }
  const flip = (mask) => { for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (!fixed[r][c] && MASKS[mask](r, c)) m[r][c] ^= 1; };
  let best = 0, score = Infinity;
  for (let i = 0; i < 8; i++) { flip(i); format(i); const p = penalty(m); if (p < score) { score = p; best = i; } flip(i); }
  flip(best); format(best);
  return m;
}

// ---- the winner card ---------------------------------------------------------
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });

/** The sharp horse pictures are stored in pieces (body and jointed legs) for the
 *  running animation. Put one back together exactly as it was photographed. */
function assembleHorse(sheet, rig) {
  const cv = document.createElement("canvas"); cv.width = rig.w; cv.height = rig.h;
  const g = cv.getContext("2d");
  const draw = (leg, names) => names.forEach((n) => {
    const p = rig.pieces.find((q) => q[0] === leg && q[1] === n);
    if (p) g.drawImage(sheet, p[6], p[7], p[4], p[5], p[2], p[3], p[4], p[5]);
  });
  ["fh", "ff"].forEach((l) => draw(l, ["foot", "cannon", "upper"]));    // far legs, then body, then near legs
  g.drawImage(sheet, 0, 0, rig.w, rig.h, 0, 0, rig.w, rig.h);
  ["nh", "nf"].forEach((l) => draw(l, ["foot", "cannon"]));
  return cv;
}

/** Draw the picture. d: { suit, sym, suitName, red, img, giving: [{name,n}],
 *  drinking: [{name,n}], race, site, night }. Resolves to a PNG blob. */
export async function winnerCard(d) {
  const W = 1080, H = 1350;
  const sheet = await loadImg(d.img);
  const horse = d.rig ? assembleHorse(sheet, d.rig) : sheet;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d");
  const display = "Haettenschweiler, 'Arial Narrow', 'Franklin Gothic Medium', Impact, sans-serif";
  const body = "ui-rounded, 'Segoe UI', system-ui, sans-serif";
  const fit = (text, font, size, max) => { g.font = font(size); while (size > 24 && g.measureText(text).width > max) { size -= 2; g.font = font(size); } return size; };
  const box = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };

  // sky with rays fanning out behind the horse, then the dirt
  const sky = g.createLinearGradient(0, 0, 0, 800);
  (d.night ? ["#050B1C", "#152B52", "#35507A"] : ["#2F7FC4", "#8CC3EA", "#E3F0F6"]).forEach((c, i) => sky.addColorStop(i / 2, c));
  g.fillStyle = sky; g.fillRect(0, 0, W, 800);
  g.save(); g.translate(W / 2, 560);
  const ray = g.createRadialGradient(0, 0, 60, 0, 0, 900);
  ray.addColorStop(0, "rgba(240,194,75,.55)"); ray.addColorStop(1, "rgba(240,194,75,0)");
  g.fillStyle = ray;
  for (let i = 0; i < 24; i++) { const a = (i / 24) * Math.PI * 2; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, 1000, a, a + 0.13); g.fill(); }
  g.restore();
  g.fillStyle = d.night ? "#1D3B24" : "#4C8A45"; g.fillRect(0, 690, W, 50);
  const dirt = g.createLinearGradient(0, 735, 0, 850); dirt.addColorStop(0, "#A97C52"); dirt.addColorStop(1, "#7C5535");
  g.fillStyle = dirt; g.fillRect(0, 735, W, 120);

  // headline
  g.textAlign = "center"; g.textBaseline = "alphabetic";
  g.fillStyle = "#F0C24B"; g.shadowColor = "rgba(0,0,0,.55)"; g.shadowBlur = 14; g.shadowOffsetY = 4;
  g.font = `800 34px ${body}`; g.fillText(`RACE ${d.race} · AND THE WINNER IS`, W / 2, 84);
  const head = `${d.sym} ${d.suitName.toUpperCase()} ${d.sym}`;
  fit(head, (s) => `${s}px ${display}`, 170, W - 100);
  g.fillStyle = "#FFFFFF"; g.fillText(head, W / 2, 236);

  // the horse, standing on its shadow
  const hw = 830, hh = (hw * horse.height) / horse.width;
  g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0;
  g.save(); g.translate(W / 2, 806); g.scale(1, 0.09);
  const sh = g.createRadialGradient(0, 0, 20, 0, 0, 400); sh.addColorStop(0, "rgba(0,0,0,.6)"); sh.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = sh; g.fillRect(-420, -420, 840, 840); g.restore();
  g.drawImage(horse, (W - hw) / 2, 812 - hh, hw, hh);

  // finish-line strip, then the two lists
  for (let i = 0; i < 36; i++) for (let j = 0; j < 2; j++) { g.fillStyle = (i + j) % 2 ? "#141414" : "#FFFFFF"; g.fillRect(i * 30, 850 + j * 18, 30, 18); }
  g.fillStyle = "#07301E"; g.fillRect(0, 886, W, H - 886);
  const list = (x, title, color, rows, none) => {
    const w = 482, y = 916, h = 340;
    box(x, y, w, h, 26); g.fillStyle = "rgba(255,255,255,.07)"; g.fill();
    g.textAlign = "left"; g.fillStyle = color; g.font = `44px ${display}`; g.fillText(title, x + 28, y + 60);
    if (!rows.length) { g.fillStyle = "#C9C2AC"; g.font = `italic 500 30px ${body}`; g.fillText(none, x + 28, y + 112); }
    const shown = rows.length > 5 ? rows.slice(0, 4) : rows;
    shown.forEach((r, i) => {
      const ly = y + 114 + i * 46;
      g.textAlign = "right"; g.fillStyle = color; g.font = `800 32px ${body}`; g.fillText(String(r.n), x + w - 28, ly);
      g.textAlign = "left"; g.fillStyle = "#F4EFDF"; fit(r.name, (s) => `700 ${s}px ${body}`, 32, w - 130); g.fillText(r.name, x + 28, ly);
    });
    if (shown.length < rows.length) { g.textAlign = "left"; g.fillStyle = "#C9C2AC"; g.font = `600 28px ${body}`; g.fillText(`and ${rows.length - shown.length} more`, x + 28, y + 114 + 4 * 46); }
  };
  list(46, "GIVING OUT SIPS", "#F0C24B", d.giving, "Nobody backed it");
  list(552, "DRINKING", "#FF9A9A", d.drinking, "Everybody's safe");
  g.textAlign = "center"; g.fillStyle = "#C9C2AC"; g.font = `600 28px ${body}`;
  g.fillText(`${d.site}  ·  Please drink responsibly`, W / 2, 1310);

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("no picture"))), "image/png"));
}
