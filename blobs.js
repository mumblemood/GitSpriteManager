/* Freie Sheets einlesen: Wenn ein Bild nicht mehr dem exportierten Raster entspricht
   (z. B. von einer KI neu gezeichnet, anders angeordnet, als JPG gespeichert),
   werden die Figuren als zusammenhängende Flächen erkannt, den Sprites des
   Manifests zugeordnet und einzeln auf Pixelgröße und Palette gebracht. */
(function (root) {
  'use strict';

  const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

  /** Hintergrundfarbe: häufigste Farbe am Bildrand */
  function borderBg(img) {
    const { width: W, height: H, data: d } = img;
    const cnt = new Map();
    const add = (x, y) => {
      const i = (y * W + x) * 4;
      if (d[i + 3] < 128) { cnt.set(-1, (cnt.get(-1) || 0) + 1); return; }
      const k = (d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | d[i + 2] >> 4;
      const e = cnt.get(k) || [0, 0, 0, 0]; e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; cnt.set(k, e);
    };
    for (let x = 0; x < W; x++) { add(x, 0); add(x, H - 1); }
    for (let y = 0; y < H; y++) { add(0, y); add(W - 1, y); }
    let best = null, bn = -1;
    for (const [k, e] of cnt) { const n = k === -1 ? e : e[0]; if (n > bn) { bn = n; best = k === -1 ? null : e; } }
    return best ? { rgb: [best[1] / best[0], best[2] / best[0], best[3] / best[0]].map(Math.round), alpha: false } : { rgb: [0, 0, 0], alpha: true };
  }

  /** Abstand jedes Pixels zum Hintergrund (0..255) */
  function bgDist(img, bg) {
    const { width: W, height: H, data: d } = img;
    const out = new Uint8Array(W * H);
    for (let p = 0, i = 0; p < out.length; p++, i += 4) {
      if (bg.alpha) out[p] = d[i + 3];
      else out[p] = d[i + 3] < 128 ? 0 : Math.max(Math.abs(d[i] - bg.rgb[0]), Math.abs(d[i + 1] - bg.rgb[1]), Math.abs(d[i + 2] - bg.rgb[2]));
    }
    return out;
  }

  /** Chamfer-Abstandstransformation zu den gesetzten Pixeln einer Maske */
  function distTo(mask, W, H) {
    const INF = 1e9, D = new Float32Array(W * H);
    for (let p = 0; p < D.length; p++) D[p] = mask[p] ? 0 : INF;
    const a = 1, b = 1.414;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const p = y * W + x; let v = D[p];
      if (x > 0) v = Math.min(v, D[p - 1] + a);
      if (y > 0) { v = Math.min(v, D[p - W] + a); if (x > 0) v = Math.min(v, D[p - W - 1] + b); if (x < W - 1) v = Math.min(v, D[p - W + 1] + b); }
      D[p] = v;
    }
    for (let y = H - 1; y >= 0; y--) for (let x = W - 1; x >= 0; x--) {
      const p = y * W + x; let v = D[p];
      if (x < W - 1) v = Math.min(v, D[p + 1] + a);
      if (y < H - 1) { v = Math.min(v, D[p + W] + a); if (x < W - 1) v = Math.min(v, D[p + W + 1] + b); if (x > 0) v = Math.min(v, D[p + W - 1] + b); }
      D[p] = v;
    }
    return D;
  }

  /**
   * Findet die Figuren im Bild.
   * Rückgabe: {bg, blobs:[{x,y,w,h,mask}], fig} – mask ist w*h (1 = gehört zur Figur).
   * Flache, dunkle Bodenschatten werden abgetrennt: Es zählen nur Pixel nahe an deutlich
   * sichtbarem Inhalt.
   */
  function findBlobs(img, opt = {}) {
    const { width: W, height: H } = img;
    const bg = opt.bg || borderBg(img);
    const dist = bgDist(img, bg);
    const scale = Math.max(1, Math.min(W, H) / 200);
    const hi = opt.hi ?? 45, lo = opt.lo ?? 12;
    const core = new Uint8Array(W * H);
    for (let p = 0; p < core.length; p++) core[p] = dist[p] > hi ? 1 : 0;
    const dt = distTo(core, W, H);
    const reach = opt.reach ?? Math.max(1.5, scale * 1.4);
    const fig = new Uint8Array(W * H);
    for (let p = 0; p < fig.length; p++) fig[p] = dist[p] > lo && dt[p] <= reach ? 1 : 0;
    // Zusammenhangskomponenten (8er-Nachbarschaft)
    const lab = new Int32Array(W * H).fill(-1);
    const comps = [];
    const stack = [];
    for (let s = 0; s < fig.length; s++) {
      if (!fig[s] || lab[s] >= 0) continue;
      const c = { x0: W, y0: H, x1: -1, y1: -1, n: 0, id: comps.length };
      lab[s] = c.id; stack.push(s);
      while (stack.length) {
        const p = stack.pop(), x = p % W, y = (p - x) / W;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const q = ny * W + nx;
          if (fig[q] && lab[q] < 0) { lab[q] = c.id; stack.push(q); }
        }
      }
      comps.push(c);
    }
    // Kleine Stücke (Federn, Funken, abgesetzte Speerspitzen) mit nahen großen Teilen vereinen
    const gap = opt.gap ?? Math.max(2, Math.round(scale * 3));
    const parent = comps.map((c) => c.id);
    const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    const total = comps.reduce((s, c) => s + c.n, 0);
    const big = comps.filter((c) => c.n > total * 0.01);
    for (const c of comps) {
      if (c.n > total * 0.01) continue;
      let best = null, bd = Infinity;
      for (const b of big) {
        const dx = Math.max(0, b.x0 - c.x1, c.x0 - b.x1), dy = Math.max(0, b.y0 - c.y1, c.y0 - b.y1);
        const d = Math.hypot(dx, dy);
        if (d < bd) { bd = d; best = b; }
      }
      if (best && bd <= gap * 3) parent[c.id] = best.id;
    }
    // Große Teile vereinen, wenn sie sich fast berühren
    for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
      const a = big[i], b = big[j];
      const dx = Math.max(0, b.x0 - a.x1, a.x0 - b.x1), dy = Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
      if (Math.hypot(dx, dy) <= gap) parent[find(a.id)] = find(b.id);
    }
    const groups = new Map();
    for (const c of comps) {
      const r = find(c.id);
      const g = groups.get(r) || { x0: W, y0: H, x1: -1, y1: -1, n: 0, ids: new Set() };
      g.x0 = Math.min(g.x0, c.x0); g.y0 = Math.min(g.y0, c.y0); g.x1 = Math.max(g.x1, c.x1); g.y1 = Math.max(g.y1, c.y1);
      g.n += c.n; g.ids.add(c.id); groups.set(r, g);
    }
    const minN = opt.minArea ?? Math.max(12, total * 0.004);
    const blobs = [...groups.values()].filter((g) => g.n >= minN).map((g) => {
      const w = g.x1 - g.x0 + 1, h = g.y1 - g.y0 + 1, mask = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const l = lab[(g.y0 + y) * W + g.x0 + x];
        if (l >= 0 && g.ids.has(l)) mask[y * w + x] = 1;
      }
      return { x: g.x0, y: g.y0, w, h, n: g.n, mask };
    });
    return { bg, blobs: orderRows(blobs) };
  }

  /** In Zeilen ordnen (von oben nach unten), in jeder Zeile von links nach rechts */
  function orderRows(blobs) {
    const s = [...blobs].sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2));
    const rows = [];
    for (const b of s) {
      const cy = b.y + b.h / 2;
      const r = rows.find((r) => cy >= r.y0 && cy <= r.y1);
      if (r) { r.items.push(b); r.y0 = Math.min(r.y0, b.y); r.y1 = Math.max(r.y1, b.y + b.h); }
      else rows.push({ y0: b.y, y1: b.y + b.h, items: [b] });
    }
    rows.sort((a, b) => a.y0 - b.y0);
    return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
  }

  /** Sprites des Manifests in Lesereihenfolge (Zeilen des Sheets) */
  function orderSprites(sprites) {
    return orderRows(sprites.map((sp, k) => ({ x: sp.x, y: sp.y, w: sp.breite, h: sp.hoehe, k }))).map((b) => b.k);
  }

  /**
   * Zuordnung Figur -> Sprite. Bei gleicher Anzahl nach Lesereihenfolge, sonst nach
   * relativer Lage und Seitenverhältnis. Rückgabe: Array je Sprite-Index -> Blob-Index oder -1.
   */
  function assign(sprites, blobs, img, raster) {
    const order = orderSprites(sprites);
    const res = new Array(sprites.length).fill(-1);
    if (order.length === blobs.length) { order.forEach((k, i) => (res[k] = i)); return res; }
    const RW = raster?.breite || 1, RH = raster?.hoehe || 1;
    const cand = [];
    sprites.forEach((sp, k) => blobs.forEach((b, i) => {
      const px = Math.hypot((sp.x + sp.breite / 2) / RW - (b.x + b.w / 2) / img.width, (sp.y + sp.hoehe / 2) / RH - (b.y + b.h / 2) / img.height);
      const ar = Math.abs(Math.log((sp.breite / sp.hoehe) / (b.w / b.h)));
      cand.push({ k, i, c: px + 0.3 * ar });
    }));
    cand.sort((a, b) => a.c - b.c);
    const usedB = new Set();
    for (const { k, i } of cand) if (res[k] < 0 && !usedB.has(i)) { res[k] = i; usedB.add(i); }
    return res;
  }

  /** Größe eines KI-"Pixels" schätzen (Periode der Farbkanten), 1 = echtes Pixelbild */
  function pixelSize(img, b) {
    const { width: W, data: d } = img;
    const best = (len, edge) => {
      let bp = 1, bs = 0;
      const tot = edge.reduce((s, v) => s + v, 0) || 1;
      const scores = [];
      for (let p = 1.5; p <= 16; p += 0.02) {
        let c = 0, s = 0;
        for (let x = 0; x < len; x++) { const a = (2 * Math.PI * x) / p; c += edge[x] * Math.cos(a); s += edge[x] * Math.sin(a); }
        scores.push([p, Math.hypot(c, s) / tot]);
      }
      const max = Math.max(...scores.map((v) => v[1]));
      // größte Periode, die fast so stark ist wie die stärkste (kleinere sind Oberschwingungen)
      for (const [p, v] of scores) if (v >= max * 0.8 && p > bp) { bp = p; bs = v; }
      return { p: bp, s: bs };
    };
    const ex = new Float32Array(b.w), ey = new Float32Array(b.h);
    for (let y = 1; y < b.h; y++) for (let x = 1; x < b.w; x++) {
      if (!b.mask[y * b.w + x]) continue;
      const i = ((b.y + y) * W + b.x + x) * 4;
      ex[x] += Math.abs(lum(d, i) - lum(d, i - 4));
      ey[y] += Math.abs(lum(d, i) - lum(d, i - W * 4));
    }
    const a = best(b.w, ex), c = best(b.h, ey);
    const p = (a.p * a.s + c.p * c.s) / (a.s + c.s || 1);
    return Math.max(a.s, c.s) < 0.08 ? 1 : p;
  }

  // ---------- Palette ----------
  function kmeans(samples, k, iters = 10) {
    if (samples.length <= k) return samples.map((s) => s.slice());
    const cent = [samples[0].slice()];
    const dd = new Float64Array(samples.length).fill(Infinity);
    while (cent.length < k) {
      const c = cent[cent.length - 1];
      let bi = 0, bd = -1;
      samples.forEach((s, i) => { const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2; if (d < dd[i]) dd[i] = d; if (dd[i] > bd) { bd = dd[i]; bi = i; } });
      if (bd <= 0) break;
      cent.push(samples[bi].slice());
    }
    for (let it = 0; it < iters; it++) {
      const acc = cent.map(() => [0, 0, 0, 0]);
      for (const s of samples) {
        let bi = 0, bd = Infinity;
        cent.forEach((c, i) => { const d = (s[0] - c[0]) ** 2 + (s[1] - c[1]) ** 2 + (s[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = i; } });
        const a = acc[bi]; a[0] += s[0]; a[1] += s[1]; a[2] += s[2]; a[3]++;
      }
      acc.forEach((a, i) => { if (a[3]) cent[i] = [a[0] / a[3], a[1] / a[3], a[2] / a[3]]; });
    }
    return cent.map((c) => c.map(Math.round));
  }

  function paletteOf(img) {
    const m = new Map();
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] === 255) m.set((img.data[i] << 16) | (img.data[i + 1] << 8) | img.data[i + 2], 1);
    return [...m.keys()].map((c) => [c >> 16, (c >> 8) & 255, c & 255]);
  }

  /**
   * Eine erkannte Figur in ein Sprite umrechnen.
   * opt.size: 'orig' (Größe des alten Sprites, Figur auf dessen Inhalt eingepasst)
   *           oder 'raster' (eigene Pixelgröße aus dem erkannten KI-Pixelraster)
   * opt.palette: 'orig' (Farben des alten Sprites) oder 'neu' (aus dem neuen Bild, opt.colors Farben)
   * opt.outline: Farbe [r,g,b] für einen 1-px-Umriss oder null
   */
  function render(img, b, orig, opt) {
    const { width: W, data: d } = img;
    let tw, th, dx, dy, dw, dh;
    if (opt.size === 'orig' && (orig || opt.target)) {
      tw = orig ? orig.width : opt.target.w; th = orig ? orig.height : opt.target.h;
      const ob = (orig && root.PNG.bbox(orig)) || { x: 0, y: 0, w: tw, h: th };
      let s = ob.h / b.h;
      if (b.w * s > tw) s = tw / b.w;
      dw = Math.max(1, Math.round(b.w * s)); dh = Math.max(1, Math.round(b.h * s));
      dy = Math.min(th - dh, Math.max(0, ob.y + ob.h - dh));
      dx = Math.min(tw - dw, Math.max(0, Math.round(ob.x + ob.w / 2 - dw / 2)));
    } else {
      const p = opt.pixel || pixelSize(img, b);
      dw = Math.max(1, Math.round(b.w / p)); dh = Math.max(1, Math.round(b.h / p));
      tw = dw; th = dh; dx = dy = 0;
    }
    // Palette
    let pal;
    if (opt.palette === 'orig' && orig) pal = paletteOf(orig);
    if (!pal || !pal.length || pal.length > 1024) {
      const samples = [];
      const step = Math.max(1, Math.floor(b.n / 15000));
      let t = 0;
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.mask[y * b.w + x] && t++ % step === 0) { const i = ((b.y + y) * W + b.x + x) * 4; samples.push([d[i], d[i + 1], d[i + 2]]); }
      pal = kmeans(samples, opt.colors || 32);
    }
    const near = new Map();
    const idx = (i) => {
      const key = (d[i] >> 2) << 12 | (d[i + 1] >> 2) << 6 | d[i + 2] >> 2;
      let r = near.get(key);
      if (r === undefined) {
        let bd = Infinity; r = 0;
        for (let k = 0; k < pal.length; k++) { const p = pal[k], e = (d[i] - p[0]) ** 2 + (d[i + 1] - p[1]) ** 2 + (d[i + 2] - p[2]) ** 2; if (e < bd) { bd = e; r = k; } }
        near.set(key, r);
      }
      return r;
    };
    // Mehrheitsentscheidung je Zielpixel: häufigste Palettenfarbe im Quellfeld, transparent wenn überwiegend leer
    const out = root.PNG.blank(tw, th), O = out.data;
    const votes = new Float32Array(pal.length);
    const sx = b.w / dw, sy = b.h / dh;
    for (let ty = 0; ty < dh; ty++) for (let tx = 0; tx < dw; tx++) {
      // innere 60 % des Feldes: Kanten zwischen KI-Pixeln sind oft verwaschen
      const fx0 = (tx + 0.2) * sx, fx1 = (tx + 0.8) * sx, fy0 = (ty + 0.2) * sy, fy1 = (ty + 0.8) * sy;
      const x0 = Math.floor(fx0), x1 = Math.max(x0 + 1, Math.ceil(fx1)), y0 = Math.floor(fy0), y1 = Math.max(y0 + 1, Math.ceil(fy1));
      votes.fill(0); let on = 0, all = 0;
      for (let y = y0; y < y1 && y < b.h; y++) for (let x = x0; x < x1 && x < b.w; x++) {
        all++;
        if (!b.mask[y * b.w + x]) continue;
        on++; votes[idx(((b.y + y) * W + b.x + x) * 4)]++;
      }
      if (!all || on / all < 0.5) continue;
      let bk = 0; for (let k = 1; k < pal.length; k++) if (votes[k] > votes[bk]) bk = k;
      const o = ((dy + ty) * tw + dx + tx) * 4;
      O[o] = pal[bk][0]; O[o + 1] = pal[bk][1]; O[o + 2] = pal[bk][2]; O[o + 3] = 255;
    }
    if (opt.outline) {
      const src = O.slice();
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const o = (y * tw + x) * 4;
        if (src[o + 3]) continue;
        const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([ax, ay]) => { const nx = x + ax, ny = y + ay; return nx >= 0 && ny >= 0 && nx < tw && ny < th && src[(ny * tw + nx) * 4 + 3]; });
        if (nb) { O[o] = opt.outline[0]; O[o + 1] = opt.outline[1]; O[o + 2] = opt.outline[2]; O[o + 3] = 255; }
      }
    }
    return out;
  }

  /** Ausschnitt eines Blobs als Vorschaubild (Originalauflösung, Hintergrund transparent) */
  function blobImage(img, b) {
    const out = root.PNG.blank(b.w, b.h);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      if (!b.mask[y * b.w + x]) continue;
      const i = ((b.y + y) * img.width + b.x + x) * 4, o = (y * b.w + x) * 4;
      out.data[o] = img.data[i]; out.data[o + 1] = img.data[i + 1]; out.data[o + 2] = img.data[i + 2]; out.data[o + 3] = 255;
    }
    return out;
  }

  root.Blobs = { findBlobs, assign, render, pixelSize, blobImage, borderBg };
})(typeof window !== 'undefined' ? window : globalThis);
