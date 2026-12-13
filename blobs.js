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

  /**
   * Hintergrund = alles, was vom Bildrand (oder von opt.seeds) aus über hintergrundähnliche
   * Pixel erreichbar ist. Gleichfarbige Flächen innerhalb einer Figur bleiben so erhalten.
   */
  function floodOutside(img, dist, tol, extra) {
    const { width: W, height: H } = img;
    const out = new Uint8Array(W * H), q = new Int32Array(W * H);
    let qh = 0, qt = 0;
    const ok = (p) => dist[p] <= tol || (extra && extra[p]);
    const seed = (p) => { if (!out[p] && ok(p)) { out[p] = 1; q[qt++] = p; } };
    for (let x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
    for (let y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
    while (qh < qt) {
      const p = q[qh++], x = p % W;
      if (x > 0) seed(p - 1);
      if (x < W - 1) seed(p + 1);
      if (p >= W) seed(p - W);
      if (p < W * (H - 1)) seed(p + W);
    }
    return out;
  }

  /** Eingeschlossene Hintergrundflächen (z. B. zwischen Bogen und Körper) ebenfalls als Hintergrund markieren */
  function fillHoles(W, H, dist, outside, minArea, tol = 12) {
    const seen = new Uint8Array(W * H), st = [];
    for (let s = 0; s < seen.length; s++) {
      if (outside[s] || seen[s] || dist[s] > tol) continue;
      const px = [];
      seen[s] = 1; st.push(s);
      while (st.length) {
        const p = st.pop(); px.push(p);
        const x = p % W;
        for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, p - W, p + W]) {
          if (q < 0 || q >= seen.length || seen[q] || outside[q] || dist[q] > tol) continue;
          seen[q] = 1; st.push(q);
        }
      }
      if (px.length >= minArea) for (const p of px) outside[p] = 1;
    }
    return outside;
  }

  /**
   * Abgedunkelte Hintergrundfarbe (Schatten auf farbigem Grund, z. B. Lila auf Magenta):
   * Pixel ≈ k · Hintergrund. Nur bei kräftig farbigem Hintergrund sinnvoll.
   */
  function tintMask(img, bg, extra, k = 1) {
    const c = bg.rgb, d = img.data, m = new Uint8Array(img.width * img.height);
    if (extra) m.set(extra);
    const mx = Math.max(...c), mn = Math.min(...c);
    if (bg.alpha || mx - mn < 120) return m;
    const bb = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
    for (let p = 0, i = 0; p < m.length; p++, i += 4) {
      const k = (d[i] * c[0] + d[i + 1] * c[1] + d[i + 2] * c[2]) / bb;
      if (k < 0.3 || k > 1.1) continue;
      const r = Math.hypot(d[i] - k * c[0], d[i + 1] - k * c[1], d[i + 2] - k * c[2]);
      if (r < 42 * k) m[p] = 1;
    }
    return m;
  }

  /** Pixel in Hilfslinienfarbe (Zielrahmen) */
  function guideMask(img, rgb, tol = 70) {
    const d = img.data, m = new Uint8Array(img.width * img.height);
    for (let p = 0, i = 0; p < m.length; p++, i += 4)
      m[p] = Math.max(Math.abs(d[i] - rgb[0]), Math.abs(d[i + 1] - rgb[1]), Math.abs(d[i + 2] - rgb[2])) <= tol ? 1 : 0;
    return m;
  }

  /** Zielrahmen finden: hohle Rechtecke in Hilfslinienfarbe, in Lesereihenfolge */
  function findFrames(img, rgb) {
    const { width: W, height: H } = img;
    const m = guideMask(img, rgb);
    const seen = new Uint8Array(W * H), stack = [], frames = [];
    for (let s = 0; s < m.length; s++) {
      if (!m[s] || seen[s]) continue;
      let x0 = W, y0 = H, x1 = -1, y1 = -1, n = 0;
      seen[s] = 1; stack.push(s);
      while (stack.length) {
        const p = stack.pop(), x = p % W, y = (p - x) / W;
        n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const qq = ny * W + nx;
          if (m[qq] && !seen[qq]) { seen[qq] = 1; stack.push(qq); }
        }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (w < 6 || h < 6 || n > 0.6 * w * h) continue; // kein Rahmen (zu klein oder gefüllt)
      // Liniendicke abschätzen: Pixel / Umfang
      const t = Math.max(1, Math.round(n / (2 * (w + h))));
      // innen noch etwas Abstand: an der Rahmenlinie mischt JPG Hilfs- und Hintergrundfarbe
      const m2 = 2 * t + 2;
      frames.push({ x: x0, y: y0, w, h, t, inner: { x: x0 + m2, y: y0 + m2, w: w - 2 * m2, h: h - 2 * m2 } });
    }
    return { frames: orderRows(frames), mask: m };
  }

  /**
   * Bodenschatten abtrennen: flache, dunkle, wenig gesättigte Flächen im unteren Teil einer
   * Figur, die an den Hintergrund grenzen.
   */
  function dropShadow(img, b, _o, k = 1) {
    const { width: W, data: d } = img;
    const cand = new Uint8Array(b.w * b.h);
    for (let y = Math.floor(b.h * 0.6); y < b.h; y++) for (let x = 0; x < b.w; x++) {
      if (!b.mask[y * b.w + x]) continue;
      const i = ((b.y + y) * W + b.x + x) * 4;
      const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
      if (lum(d, i) < 50 * k && mx - mn < 30 * k) cand[y * b.w + x] = 1;
    }
    // Spaltenweise von unten: dunkle Schattenpixel unterhalb des untersten echten Figurpixels entfernen
    let removed = 0;
    const yb = Math.floor(b.h * 0.6);
    for (let x = 0; x < b.w; x++) for (let y = b.h - 1; y >= yb; y--) {
      const p = y * b.w + x;
      if (!b.mask[p]) continue;
      if (!cand[p]) break;
      b.mask[p] = 0; removed++;
    }
    if (!removed) return b;
    // Rahmen neu bestimmen
    let x0 = b.w, y0 = b.h, x1 = -1, y1 = -1, n = 0;
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.mask[y * b.w + x]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (!n) return b;
    const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = b.mask[(y0 + y) * b.w + x0 + x];
    return { x: b.x + x0, y: b.y + y0, w, h, n, mask };
  }

  function findBlobs(img, opt = {}) {
    const { width: W, height: H } = img;
    const bg = opt.bg || borderBg(img);
    const dist = bgDist(img, bg);
    const scale = Math.max(1, Math.min(W, H) / 200);
    const guide = opt.guide ? guideMask(img, opt.guide) : null;
    const k = opt.k ?? 1; // Freistell-Stärke: 0 = nur exakte Hintergrundfarbe, 1 = normal, 2 = kräftig
    const outside = floodOutside(img, dist, opt.tol ?? 24 * k, tintMask(img, bg, guide, k));
    fillHoles(W, H, dist, outside, Math.round((scale * 2.5) ** 2), 12 * k);
    const fig = new Uint8Array(W * H);
    for (let p = 0; p < fig.length; p++) fig[p] = outside[p] || (guide && guide[p]) ? 0 : 1;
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
      // nur, wenn sie übereinander liegen (abgesetzte Waffe, Hut) oder sich wirklich berühren; Nachbarfiguren bleiben getrennt
      const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + 1;
      const d = Math.hypot(dx, dy);
      if (d <= scale || (d <= gap && ox >= 0.5 * Math.min(a.x1 - a.x0 + 1, b.x1 - b.x0 + 1))) parent[find(a.id)] = find(b.id);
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
      return opt.keepShadow ? { x: g.x0, y: g.y0, w, h, n: g.n, mask } : dropShadow(img, { x: g.x0, y: g.y0, w, h, n: g.n, mask }, outside, k);
    });
    // Zu wenige Figuren? Dann berühren sich vermutlich Nachbarn: auffällig breite Flächen an der dünnsten Stelle teilen
    if (opt.expect) {
      let guard = 0;
      while (blobs.length < opt.expect && guard++ < opt.expect) {
        const ws = blobs.map((b) => b.w).sort((a, b) => a - b), med = ws[Math.floor(ws.length / 2)] || 1;
        const wide = blobs.map((b, i) => [b, i]).filter(([b]) => b.w > 1.45 * med).sort((a, b) => b[0].w - a[0].w)[0];
        if (!wide) break;
        const parts = splitBlob(wide[0], med);
        if (!parts) break;
        blobs.splice(wide[1], 1, ...parts);
      }
    }
    return { bg, blobs: orderRows(blobs), outside };
  }

  /** Blob an der Spalte mit der geringsten Deckung (im mittleren Bereich) senkrecht teilen */
  function splitBlob(b, med) {
    const col = new Float32Array(b.w);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.mask[y * b.w + x]) col[x]++;
    const parts = Math.round(b.w / med);
    // Schnitt nahe b.w / parts suchen
    const aim = b.w / Math.max(2, parts), lo = Math.floor(aim * 0.6), hi = Math.ceil(Math.min(b.w - aim * 0.6, aim * 1.4));
    let bx = -1, bv = Infinity;
    for (let x = lo; x <= hi; x++) { const v = col[x - 1] + col[x] + (col[x + 1] || 0); if (v < bv) { bv = v; bx = x; } }
    if (bx < 1 || bx >= b.w - 1) return null;
    const cut = (x0, x1) => {
      const w = x1 - x0, mask = new Uint8Array(w * b.h);
      let n = 0;
      for (let y = 0; y < b.h; y++) for (let x = 0; x < w; x++) if ((mask[y * w + x] = b.mask[y * b.w + x0 + x])) n++;
      return tighten({ x: b.x + x0, y: b.y, w, h: b.h, n, mask });
    };
    return [cut(0, bx), cut(bx, b.w)];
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

  /** Grober Fingerabdruck: Farbe und Deckung auf einem 8×12-Raster über dem Inhalt */
  function look(get, w, h) {
    const GX = 8, GY = 12, f = new Float32Array(GX * GY * 4);
    for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
      const x0 = Math.floor(gx * w / GX), x1 = Math.max(x0 + 1, Math.floor((gx + 1) * w / GX));
      const y0 = Math.floor(gy * h / GY), y1 = Math.max(y0 + 1, Math.floor((gy + 1) * h / GY));
      let r = 0, g = 0, b = 0, n = 0, all = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { all++; const c = get(x, y); if (c) { r += c[0]; g += c[1]; b += c[2]; n++; } }
      const o = (gy * GX + gx) * 4;
      f[o] = n ? r / n : 0; f[o + 1] = n ? g / n : 0; f[o + 2] = n ? b / n : 0; f[o + 3] = all ? n / all : 0;
    }
    return { f, ar: w / h };
  }
  function lookOfImage(im) {
    const bb = root.PNG.bbox(im) || { x: 0, y: 0, w: im.width, h: im.height };
    return look((x, y) => { const i = ((bb.y + y) * im.width + bb.x + x) * 4; return im.data[i + 3] > 127 ? [im.data[i], im.data[i + 1], im.data[i + 2]] : null; }, bb.w, bb.h);
  }
  function lookOfBlob(img, b) {
    return look((x, y) => { if (!b.mask[y * b.w + x]) return null; const i = ((b.y + y) * img.width + b.x + x) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; }, b.w, b.h);
  }
  function lookDist(a, b) {
    let s = 0, n = 0;
    for (let i = 0; i < a.f.length; i += 4) {
      const ca = a.f[i + 3] > 0.3, cb = b.f[i + 3] > 0.3;
      if (!ca && !cb) continue;
      n++;
      if (ca !== cb) { s += 0.6; continue; }
      s += Math.min(1, Math.hypot(a.f[i] - b.f[i], a.f[i + 1] - b.f[i + 1], a.f[i + 2] - b.f[i + 2]) / 200);
    }
    return (n ? s / n : 1) + 0.4 * Math.abs(Math.log(a.ar / b.ar));
  }
  /**
   * Zuordnung nach Aussehen und Reihenfolge: unabhängig davon, wie die KI die Figuren neu anordnet.
   * origs: Bild je Sprite (oder null). Rückgabe: Blob-Index je Sprite oder -1.
   */
  function assignByLook(sprites, origs, blobs, img) {
    const order = orderSprites(sprites), rankS = new Array(sprites.length);
    order.forEach((k, i) => (rankS[k] = i));
    const n = Math.max(sprites.length, blobs.length, 1), same = sprites.length === blobs.length;
    const lb = blobs.map((b) => lookOfBlob(img, b));
    const cand = [];
    sprites.forEach((sp, k) => {
      const lo = origs[k] ? lookOfImage(origs[k]) : null;
      blobs.forEach((b, i) => {
        const app = lo ? lookDist(lo, lb[i]) : 0.5;
        const ord = Math.abs(rankS[k] - i) / n;
        cand.push({ k, i, c: app + (same ? 0.8 : 0.3) * ord });
      });
    });
    cand.sort((a, b) => a.c - b.c);
    const res = new Array(sprites.length).fill(-1), used = new Set();
    for (const { k, i } of cand) if (res[k] < 0 && !used.has(i)) { res[k] = i; used.add(i); }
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
    } else if (opt.scale) {
      dw = Math.max(1, Math.round(b.w * opt.scale)); dh = Math.max(1, Math.round(b.h * opt.scale));
      tw = dw; th = dh; dx = dy = 0;
    } else {
      const p = opt.pixel || pixelSize(img, b);
      dw = Math.max(1, Math.round(b.w / p)); dh = Math.max(1, Math.round(b.h / p));
      tw = dw; th = dh; dx = dy = 0;
    }
    // Randpixel (bis 2 px neben dem Hintergrund) sind bei JPG mit der Hintergrundfarbe vermischt:
    // sie zählen für die Deckung, aber kaum für die Farbe
    const edge = new Uint8Array(b.w * b.h);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      if (!b.mask[y * b.w + x]) continue;
      search: for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= b.w || ny >= b.h || !b.mask[ny * b.w + nx]) { edge[y * b.w + x] = 1; break search; }
      }
    }
    const bgc = opt.bg;
    const nbT = opt.nearBg ?? 100;
    const nearBg = (r, g, bl) => bgc && Math.max(Math.abs(r - bgc[0]), Math.abs(g - bgc[1]), Math.abs(bl - bgc[2])) < nbT;
    // Randsäume entmischen: Randpixel = Figurfarbe + Anteil Hintergrund. Zu viel Hintergrund -> transparent,
    // sonst die reine Figurfarbe. Danach zählen Randpixel voll.
    let mask = b.mask, fix = null;
    if (opt.unmix != null && (opt.unmixBg || bgc)) {
      const u = unmix(img, b, opt.unmixBg || bgc, opt.unmix);
      mask = u.mask; fix = u.fix;
      // Rand neu bestimmen (für die Gewichtung) – entmischte Pixel sind sauber
      for (let p = 0; p < edge.length; p++) if (fix[p] >= 0 || !mask[p]) edge[p] = 0;
    }
    const at = (x, y) => { const p = y * b.w + x, f = fix && fix[p]; return f >= 0 && f !== null ? ((b.y + Math.floor(f / b.w)) * W + b.x + f % b.w) * 4 : ((b.y + y) * W + b.x + x) * 4; };
    // Palette
    let pal;
    if (opt.palette === 'orig' && orig) {
      pal = paletteOf(orig);
      // Farbanzahl-Regler verändert: Originalpalette auf weniger Farben bringen
      if (opt.colorsSet && pal.length > (opt.colors || 32)) pal = kmeans(pal, opt.colors);
    }
    if (!pal || !pal.length || (pal.length > 1024 && opt.palette !== 'orig')) {
      const samples = [];
      const step = Math.max(1, Math.floor(b.n / 15000));
      let t = 0;
      for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (mask[y * b.w + x] && !edge[y * b.w + x] && t++ % step === 0) { const i = at(x, y); if (!nearBg(d[i], d[i + 1], d[i + 2])) samples.push([d[i], d[i + 1], d[i + 2]]); }
      pal = kmeans(samples, opt.colors || 32);
    }
    // Farbkorrektur auf der Palette (bleibt dadurch pixelgenau): Helligkeit, Kontrast, Sättigung
    let outPal = pal;
    if (opt.adjust) {
      const { bright = 0, contrast = 1, sat = 1 } = opt.adjust;
      outPal = pal.map(([r, g, bl]) => {
        const l = 0.299 * r + 0.587 * g + 0.114 * bl;
        let c = [r, g, bl].map((v) => l + (v - l) * sat);
        c = c.map((v) => (v - 128) * contrast + 128 + bright);
        return c.map((v) => Math.max(0, Math.min(255, Math.round(v))));
      });
    }
    const near = new Map();
    // exakte Treffer zuerst (Originalpalette bleibt so bitgenau erhalten)
    const exact = new Map(pal.map((p, k) => [(p[0] << 16) | (p[1] << 8) | p[2], k]));
    const idx = (i) => {
      const ex = exact.get((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
      if (ex !== undefined) return ex;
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
        if (!mask[y * b.w + x]) continue;
        on++;
        const i = at(x, y);
        if (nearBg(d[i], d[i + 1], d[i + 2])) continue;
        votes[idx(i)] += edge[y * b.w + x] ? 0.15 : 1;
      }
      if (!all || on / all < (opt.cover ?? 0.5)) continue;
      let bk = 0; for (let k = 1; k < pal.length; k++) if (votes[k] > votes[bk]) bk = k;
      if (!(votes[bk] > 0)) continue;
      const o = ((dy + ty) * tw + dx + tx) * 4;
      O[o] = outPal[bk][0]; O[o + 1] = outPal[bk][1]; O[o + 2] = outPal[bk][2]; O[o + 3] = 255;
    }
    if (opt.outline) {
      const src = O.slice();
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const o = (y * tw + x) * 4;
        if (src[o + 3]) continue;
        const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([ax, ay]) => { const nx = x + ax, ny = y + ay; return nx >= 0 && ny >= 0 && nx < tw && ny < th && src[(ny * tw + nx) * 4 + 3] ? (ny * tw + nx) * 4 : -1; }).find((v) => v >= 0);
        if (nb === undefined) continue;
        // Umrissfarbe: Nachbarfarbe, je nach Stärke Richtung Dunkelviolett gezogen (selektiver Umriss)
        const m = opt.outlineMix ?? 1;
        for (let c = 0; c < 3; c++) O[o + c] = Math.round(src[nb + c] * (1 - m) + opt.outline[c] * m);
        O[o + 3] = 255;
      }
    }
    if (opt.trim) { const bb = root.PNG.bbox(out); if (bb) return root.PNG.crop(out, bb.x, bb.y, bb.w, bb.h); }
    return out;
  }

  /**
   * JPG-Randsäume entmischen. Für jedes Pixel in Randnähe (bis 3 px) wird unter den Nachbarn,
   * die mindestens so tief in der Figur liegen, die Figurfarbe F gesucht, auf deren Linie zum
   * Hintergrund B das Pixel C liegt: C ≈ F + a·(B − F). Gewählt wird die reinste (größtes a).
   * a > limit -> transparent, sonst Farbe von F. Rückgabe: neue Maske, fix[p] = Quellpixel oder -1.
   */
  function unmix(img, b, bg, limit) {
    const { width: W, data: d } = img, w = b.w, h = b.h, n = w * h;
    const mask = b.mask.slice(), fix = new Int32Array(n).fill(-1);
    // Tiefe = Abstand zum Rand der Figur (8er-Nachbarschaft), höchstens 4
    const depth = new Uint8Array(n).fill(255), q = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!mask[p]) continue;
      let border = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      for (let dy = -1; dy <= 1 && !border; dy++) for (let dx = -1; dx <= 1; dx++) if (!mask[p + dy * w + dx]) { border = true; break; }
      if (border) { depth[p] = 1; q.push(p); }
    }
    for (let qi = 0; qi < q.length; qi++) {
      const p = q[qi], x = p % w, y = (p - x) / w, dp = depth[p];
      if (dp >= 4) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const r = ny * w + nx;
        if (mask[r] && depth[r] > dp + 1) { depth[r] = dp + 1; q.push(r); }
      }
    }
    const R = 3;
    const res = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!mask[p] || depth[p] > 3) continue;
      const i = ((b.y + y) * W + b.x + x) * 4, C = [d[i], d[i + 1], d[i + 2]];
      let best = -1, ba = 0;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const r = ny * w + nx;
        if (!b.mask[r] || depth[r] < depth[p]) continue;
        const j = ((b.y + ny) * W + b.x + nx) * 4;
        const F0 = d[j], F1 = d[j + 1], F2 = d[j + 2];
        const v0 = bg[0] - F0, v1 = bg[1] - F1, v2 = bg[2] - F2, vv = v0 * v0 + v1 * v1 + v2 * v2;
        if (vv < 3600) continue; // Figurfarbe fast wie Hintergrund: nicht entscheidbar
        const a = ((C[0] - F0) * v0 + (C[1] - F1) * v1 + (C[2] - F2) * v2) / vv;
        if (a <= 0.08 || a > 1.05) continue;
        const e = Math.hypot(C[0] - F0 - a * v0, C[1] - F1 - a * v1, C[2] - F2 - a * v2);
        if (e > 14 + 30 * a) continue;
        if (a > ba) { ba = a; best = r; }
      }
      if (best >= 0) res.push([p, ba, best]);
    }
    for (const [p, a, r] of res) { if (a > limit) mask[p] = 0; else fix[p] = r; }
    // Quellpixel, die selbst transparent wurden, nicht als Farbquelle nehmen
    for (const [p] of res) if (fix[p] >= 0 && !mask[fix[p]]) fix[p] = -1;
    return { mask, fix };
  }

  /**
   * Inhalt eines Zielrahmens freistellen: Hintergrund von den Rahmenkanten her entfernen,
   * Hilfslinienfarbe ignorieren. Rückgabe wie ein Blob (Bildkoordinaten).
   */
  function frameBlob(img, inner, bg, guide, k = 1, shadow = true, keepAll = false) {
    const tol = 32 * k;
    const sub = root.PNG.crop(img, inner.x, inner.y, inner.w, inner.h);
    const dist = bgDist(sub, bg);
    const gm = guide ? guideMask(sub, guide) : null;
    const outside = floodOutside(sub, dist, tol, tintMask(sub, bg, gm, k));
    fillHoles(inner.w, inner.h, dist, outside, Math.max(4, Math.round((inner.h / 25) ** 2)), 12 * k);
    const mask = new Uint8Array(inner.w * inner.h);
    let n = 0;
    for (let p = 0; p < mask.length; p++) if (!outside[p] && !(gm && gm[p])) { mask[p] = 1; n++; }
    if (!keepAll) keepMain(mask, inner.w, inner.h);
    n = mask.reduce((a, v) => a + v, 0);
    let b = { x: inner.x, y: inner.y, w: inner.w, h: inner.h, n, mask };
    // Schatten wie bei freien Figuren abtrennen (Koordinaten relativ zum Ausschnitt)
    const local = tighten(shadow ? dropShadow(sub, { ...b, x: 0, y: 0 }, outside, k) : { ...b, x: 0, y: 0 });
    return { ...local, x: local.x + inner.x, y: local.y + inner.y };
  }

  /** Nur die Teile von nb behalten, die mit dem Blob ref zusammenhängen (8er-Nachbarschaft) */
  function keepLinked(nb, ref) {
    const { w, h } = nb, lab = new Uint8Array(w * h), st = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!nb.mask[p]) continue;
      const rx = nb.x + x - ref.x, ry = nb.y + y - ref.y;
      if (rx >= 0 && ry >= 0 && rx < ref.w && ry < ref.h && ref.mask[ry * ref.w + rx]) { lab[p] = 1; st.push(p); }
    }
    if (!st.length) return nb;
    while (st.length) {
      const p = st.pop(), x = p % w;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, q = p + dy * w + dx;
        if (nx < 0 || nx >= w || q < 0 || q >= lab.length || lab[q] || !nb.mask[q]) continue;
        lab[q] = 1; st.push(q);
      }
    }
    return tighten({ ...nb, mask: lab });
  }

  /**
   * Nur die Hauptfigur in einem Rahmen behalten: größtes Teil plus kleine, nahe Teile (Schwertspitze, Feder).
   * Teile, die am Rahmenrand angeschnitten sind und nicht zur Hauptfigur gehören, sind Nachbarn und fliegen raus.
   * frame in Bildkoordinaten. Rückgabe: Blob mit main = Rahmen des größten Teils.
   */
  function mainOnly(b, frame, opt = {}) {
    const { w, h } = b, lab = new Int32Array(w * h).fill(-1), comps = [], st = [];
    for (let s0 = 0; s0 < lab.length; s0++) {
      if (!b.mask[s0] || lab[s0] >= 0) continue;
      const c = { id: comps.length, n: 0, x0: w, y0: h, x1: -1, y1: -1 };
      lab[s0] = c.id; st.push(s0);
      while (st.length) {
        const p = st.pop(), x = p % w, y = (p - x) / w;
        c.n++; if (x < c.x0) c.x0 = x; if (x > c.x1) c.x1 = x; if (y < c.y0) c.y0 = y; if (y > c.y1) c.y1 = y;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const q = ny * w + nx;
          if (b.mask[q] && lab[q] < 0) { lab[q] = c.id; st.push(q); }
        }
      }
      comps.push(c);
    }
    if (comps.length < 1) return b;
    const main = comps.reduce((a, c) => (c.n > a.n ? c : a));
    const gap = (opt.gap ?? 0.08) * (main.y1 - main.y0 + 1) + (opt.gap === 0 ? 0 : 3);
    const touch = (c) => b.x + c.x0 <= frame.x + 1 || b.y + c.y0 <= frame.y + 1 || b.x + c.x1 >= frame.x + frame.w - 2 || b.y + c.y1 >= frame.y + frame.h - 2;
    const keep = new Uint8Array(comps.length);
    for (const c of comps) {
      if (c === main) { keep[c.id] = 1; continue; }
      const dx = Math.max(0, main.x0 - c.x1, c.x0 - main.x1), dy = Math.max(0, main.y0 - c.y1, c.y0 - main.y1);
      keep[c.id] = !touch(c) && Math.hypot(dx, dy) <= gap && c.n < main.n * (opt.part ?? 0.5) ? 1 : 0;
    }
    const mask = new Uint8Array(w * h);
    for (let p = 0; p < mask.length; p++) if (lab[p] >= 0 && keep[lab[p]]) mask[p] = 1;
    const out = tighten({ ...b, mask });
    out.main = { x: b.x + main.x0, y: b.y + main.y0, w: main.x1 - main.x0 + 1, h: main.y1 - main.y0 + 1 };
    return out;
  }

  /** Rahmen eines Blobs auf seinen Inhalt verkleinern */
  /**
   * Hintergrundreste in der Maske entfernen: Pixel nahe der Hintergrundfarbe c und abgedunkelte
   * Hintergrundfarbe (Schatten, Säume), auch in eingeschlossenen Flächen jeder Größe.
   * kc = Freistell-Stärke (0 schonend … 2 kräftig). Rückgabe: Blob auf die verbliebene Figur zugeschnitten.
   */
  function cleanBlob(img, b, c, kc = 1) {
    const { width: W, data: d } = img;
    const m = b.mask.slice(), tol = 36 + 16 * kc;
    const colored = Math.max(...c) - Math.min(...c) >= 120;
    const bb = c[0] * c[0] + c[1] * c[1] + c[2] * c[2];
    // Farbton des Hintergrunds (Buntanteil als Einheitsvektor): JPG-Mischpixel aus Figur und Hintergrund
    // tragen kräftig diesen Farbton, echte Figurfarben (bei Magenta: Lila, Rot, Haut) kaum
    const cm = (c[0] + c[1] + c[2]) / 3, cv = c.map((v) => v - cm), cl = Math.hypot(...cv) || 1, u = cv.map((v) => v / cl);
    const hueMin = Math.max(35, 75 - 25 * kc);
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) {
      const p = y * b.w + x;
      if (!m[p]) continue;
      const i = ((b.y + y) * W + b.x + x) * 4, r = d[i], g = d[i + 1], bl = d[i + 2];
      let off = Math.max(Math.abs(r - c[0]), Math.abs(g - c[1]), Math.abs(bl - c[2])) <= tol;
      if (!off && colored) {
        const t = (r * c[0] + g * c[1] + bl * c[2]) / bb;
        if (t >= 0.12 && t <= 1.1 && Math.hypot(r - t * c[0], g - t * c[1], bl - t * c[2]) < 18 + (30 + 12 * kc) * t) off = true;
      }
      if (!off && colored) {
        const pm = (r + g + bl) / 3, q0 = r - pm, q1 = g - pm, q2 = bl - pm, pr = q0 * u[0] + q1 * u[1] + q2 * u[2];
        if (pr > hueMin && Math.hypot(q0 - pr * u[0], q1 - pr * u[1], q2 - pr * u[2]) < 0.4 * pr) off = true;
      }
      if (off) m[p] = 0;
    }
    const t = tighten({ ...b, mask: m });
    return t.n ? { ...b, ...t } : b;
  }

  function tighten(b) {
    let x0 = b.w, y0 = b.h, x1 = -1, y1 = -1, n = 0;
    for (let y = 0; y < b.h; y++) for (let x = 0; x < b.w; x++) if (b.mask[y * b.w + x]) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (!n) return { ...b, n: 0 };
    const w = x1 - x0 + 1, h = y1 - y0 + 1, mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = b.mask[(y0 + y) * b.w + x0 + x];
    return { x: b.x + x0, y: b.y + y0, w, h, n, mask };
  }

  /** Nur die Hauptfigur und größere Teile behalten, JPG-Krümel am Rand verwerfen */
  function keepMain(mask, W, H) {
    const lab = new Int32Array(W * H).fill(-1), sizes = [], st = [];
    for (let s0 = 0; s0 < mask.length; s0++) {
      if (!mask[s0] || lab[s0] >= 0) continue;
      const id = sizes.length; let n = 0;
      lab[s0] = id; st.push(s0);
      while (st.length) {
        const p = st.pop(), x = p % W; n++;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, q = p + dy * W + dx;
          if (nx < 0 || nx >= W || q < 0 || q >= mask.length || !mask[q] || lab[q] >= 0) continue;
          lab[q] = id; st.push(q);
        }
      }
      sizes.push(n);
    }
    const max = Math.max(0, ...sizes);
    for (let p = 0; p < mask.length; p++) if (mask[p] && sizes[lab[p]] < max * 0.03) mask[p] = 0;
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

  root.Blobs = { cleanBlob, mainOnly, keepLinked, tighten, unmix, findBlobs, findFrames, frameBlob, assign, assignByLook, render, pixelSize, blobImage, borderBg, orderRows };
})(typeof window !== 'undefined' ? window : globalThis);
