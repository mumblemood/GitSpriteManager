/* PNG lesen und schreiben, verlustfrei, ohne Canvas.
   Canvas arbeitet intern mit vormultipliziertem Alpha und kann halbtransparente
   Pixel verfälschen. Für Pixelart wollen wir jedes Byte exakt behalten. */
(function (root) {
  'use strict';

  const SIG = [137, 80, 78, 71, 13, 10, 26, 10];

  const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes, start, end) {
    let c = 0xffffffff;
    for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  async function pipe(bytes, stream) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
  }
  const inflate = (b) => pipe(b, new DecompressionStream('deflate'));
  const deflate = (b) => pipe(b, new CompressionStream('deflate'));

  function paeth(a, b, c) {
    const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  }

  function unfilter(raw, pos, w, h, bpp, rowBytes, out) {
    let prev = new Uint8Array(rowBytes);
    for (let y = 0; y < h; y++) {
      const f = raw[pos++];
      const row = out.subarray(y * rowBytes, (y + 1) * rowBytes);
      for (let i = 0; i < rowBytes; i++) {
        const x = raw[pos + i], a = i >= bpp ? row[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        let v;
        switch (f) {
          case 0: v = x; break;
          case 1: v = x + a; break;
          case 2: v = x + b; break;
          case 3: v = x + ((a + b) >> 1); break;
          case 4: v = x + paeth(a, b, c); break;
          default: throw new Error('PNG: unbekannter Filter ' + f);
        }
        row[i] = v & 0xff;
      }
      pos += rowBytes;
      prev = row;
    }
    return pos;
  }

  const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

  /** Dekodiert PNG-Bytes in {width, height, data: Uint8Array RGBA, texts: {}} */
  async function decode(bytes) {
    bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    for (let i = 0; i < 8; i++) if (bytes[i] !== SIG[i]) throw new Error('Keine PNG-Datei');
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 8, ihdr = null, palette = null, trns = null;
    const idat = [], texts = {};
    const dec = new TextDecoder();
    while (pos < bytes.length) {
      const len = dv.getUint32(pos), type = dec.decode(bytes.subarray(pos + 4, pos + 8));
      const d = bytes.subarray(pos + 8, pos + 8 + len);
      if (type === 'IHDR') {
        ihdr = { w: dv.getUint32(pos + 8), h: dv.getUint32(pos + 12), depth: d[8], ct: d[9], il: d[12] };
      } else if (type === 'PLTE') palette = d;
      else if (type === 'tRNS') trns = d;
      else if (type === 'IDAT') idat.push(d);
      else if (type === 'tEXt') {
        const z = d.indexOf(0);
        texts[dec.decode(d.subarray(0, z))] = new TextDecoder('latin1').decode(d.subarray(z + 1));
      } else if (type === 'iTXt') {
        const z = d.indexOf(0), key = dec.decode(d.subarray(0, z));
        if (d[z + 1] === 0) {
          let p = z + 3;
          p = d.indexOf(0, p) + 1; // Sprach-Tag
          p = d.indexOf(0, p) + 1; // übersetztes Schlüsselwort
          texts[key] = dec.decode(d.subarray(p));
        }
      } else if (type === 'IEND') break;
      pos += 12 + len;
    }
    if (!ihdr) throw new Error('PNG ohne IHDR');
    const { w, h, depth, ct, il } = ihdr;
    const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ct];
    if (!channels) throw new Error('PNG: Farbtyp ' + ct + ' nicht unterstützt');
    const total = idat.reduce((s, c) => s + c.length, 0);
    const z = new Uint8Array(total);
    let o = 0;
    for (const c of idat) { z.set(c, o); o += c.length; }
    const raw = await inflate(z);
    const bitsPP = channels * depth, bpp = Math.max(1, bitsPP >> 3);
    const out = new Uint8Array(w * h * 4);

    // Ein Pixel aus einer entfilterten Zeile lesen
    const maxv = (1 << depth) - 1;
    function sample(row, idx) {
      if (depth === 8) return row[idx];
      if (depth === 16) return row[idx * 2]; // oberes Byte
      const bit = idx * depth, byte = row[bit >> 3], shift = 8 - depth - (bit & 7);
      return (byte >> shift) & maxv;
    }
    const scale = depth < 8 ? 255 / maxv : 1;
    const t16 = (i) => (trns[i] << 8) | trns[i + 1];
    function put(row, x, dst) {
      const s = x * channels;
      let r, g, b, a = 255;
      if (ct === 3) {
        const i = sample(row, x);
        r = palette[i * 3]; g = palette[i * 3 + 1]; b = palette[i * 3 + 2];
        if (trns && i < trns.length) a = trns[i];
      } else if (ct === 0 || ct === 4) {
        const v = sample(row, s);
        r = g = b = Math.round(v * scale);
        if (ct === 4) a = sample(row, s + 1);
        else if (trns) {
          const key = t16(0);
          const vv = depth === 16 ? (row[s * 2] << 8) | row[s * 2 + 1] : v;
          if (vv === key) a = 0;
        }
      } else {
        r = sample(row, s); g = sample(row, s + 1); b = sample(row, s + 2);
        if (ct === 6) a = sample(row, s + 3);
        else if (trns) {
          const rr = depth === 16 ? (row[s * 2] << 8) | row[s * 2 + 1] : r;
          const gg = depth === 16 ? (row[s * 2 + 2] << 8) | row[s * 2 + 3] : g;
          const bb = depth === 16 ? (row[s * 2 + 4] << 8) | row[s * 2 + 5] : b;
          if (rr === t16(0) && gg === t16(2) && bb === t16(4)) a = 0;
        }
      }
      out[dst] = r; out[dst + 1] = g; out[dst + 2] = b; out[dst + 3] = a;
    }

    const passes = il ? ADAM7 : [[0, 0, 1, 1]];
    let rp = 0;
    for (const [x0, y0, dx, dy] of passes) {
      const pw = Math.ceil((w - x0) / dx), ph = Math.ceil((h - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      const rowBytes = Math.ceil((pw * bitsPP) / 8);
      const buf = new Uint8Array(rowBytes * ph);
      rp = unfilter(raw, rp, pw, ph, bpp, rowBytes, buf);
      for (let y = 0; y < ph; y++) {
        const row = buf.subarray(y * rowBytes, (y + 1) * rowBytes);
        for (let x = 0; x < pw; x++) put(row, x, ((y0 + y * dy) * w + x0 + x * dx) * 4);
      }
    }
    return { width: w, height: h, data: out, texts };
  }

  function chunk(type, data) {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
    return out;
  }

  /** Kodiert RGBA-Daten als PNG (8 bit RGBA). texts: {Schlüssel: Text} als iTXt (UTF-8). */
  async function encode(img, texts) {
    const { width: w, height: h, data } = img;
    const rowBytes = w * 4;
    const filtered = new Uint8Array((rowBytes + 1) * h);
    const cand = [0, 1, 2, 3, 4].map(() => new Uint8Array(rowBytes));
    const zero = new Uint8Array(rowBytes);
    for (let y = 0; y < h; y++) {
      const row = data.subarray(y * rowBytes, (y + 1) * rowBytes);
      const prev = y ? data.subarray((y - 1) * rowBytes, y * rowBytes) : zero;
      let best = 0, bestSum = Infinity;
      for (let f = 0; f < 5; f++) {
        const c = cand[f];
        let sum = 0;
        for (let i = 0; i < rowBytes; i++) {
          const a = i >= 4 ? row[i - 4] : 0, b = prev[i], cc = i >= 4 ? prev[i - 4] : 0;
          const p = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, cc);
          const v = (row[i] - p) & 0xff;
          c[i] = v;
          sum += v < 128 ? v : 256 - v;
        }
        if (sum < bestSum) { bestSum = sum; best = f; }
      }
      filtered[y * (rowBytes + 1)] = best;
      filtered.set(cand[best], y * (rowBytes + 1) + 1);
    }
    const ihdr = new Uint8Array(13);
    const dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h);
    ihdr[8] = 8; ihdr[9] = 6;
    const parts = [new Uint8Array(SIG), chunk('IHDR', ihdr)];
    const enc = new TextEncoder();
    for (const [k, v] of Object.entries(texts || {})) {
      const kb = enc.encode(k), vb = enc.encode(v);
      const d = new Uint8Array(kb.length + 5 + vb.length);
      d.set(kb, 0); // danach: 0, Kompression 0, Methode 0, Sprache "", übersetzt ""
      d.set(vb, kb.length + 5);
      parts.push(chunk('iTXt', d));
    }
    parts.push(chunk('IDAT', await deflate(filtered)), chunk('IEND', new Uint8Array(0)));
    const len = parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }

  /** Neues leeres (transparentes) Bild */
  function blank(w, h) { return { width: w, height: h, data: new Uint8Array(w * h * 4) }; }

  /** Rechteck kopieren: src(sx,sy,w,h) -> dst(dx,dy) */
  function blit(src, sx, sy, w, h, dst, dx, dy) {
    for (let y = 0; y < h; y++) {
      const s = ((sy + y) * src.width + sx) * 4, d = ((dy + y) * dst.width + dx) * 4;
      dst.data.set(src.data.subarray(s, s + w * 4), d);
    }
  }

  function crop(src, x, y, w, h) { const o = blank(w, h); blit(src, x, y, w, h, o, 0, 0); return o; }

  /** Kleinstes Rechteck mit nicht-transparenten Pixeln, oder null */
  function bbox(img) {
    let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++)
        if (img.data[(y * img.width + x) * 4 + 3]) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  /** Gleiche Pixel? Voll transparente Pixel gelten unabhängig von ihrer Farbe als gleich. */
  function same(a, b) {
    if (a.width !== b.width || a.height !== b.height) return false;
    const A = a.data, B = b.data;
    for (let i = 0; i < A.length; i += 4) {
      if (A[i + 3] !== B[i + 3]) return false;
      if (A[i + 3] === 0) continue;
      if (A[i] !== B[i] || A[i + 1] !== B[i + 1] || A[i + 2] !== B[i + 2]) return false;
    }
    return true;
  }

  root.PNG = { decode, encode, blank, blit, crop, bbox, same, crc32 };
})(typeof window !== 'undefined' ? window : globalThis);
