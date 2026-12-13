#!/usr/bin/env python3
"""
jpg_zu_png.py – macht aus einem KI-Bild (JPG, neu angeordnet, falsche Größe) ein
sauberes PNG-Sheet, das der GitSpriteManager im Modus "Raster" verlustfrei einliest.

Ablauf (wie der Import "Frei" der App):
  1. Hintergrund vom Bildrand her entfernen (auch abgedunkelte Schatten in Hintergrundfarbe
     und Hilfslinien), Löcher zwischen Arm und Körper ebenfalls.
  2. Figuren als zusammenhängende Flächen finden, kleine Teile (Waffen, Funken) anhängen,
     zusammengewachsene Nachbarn teilen.
  3. Figuren den Sprites des Manifests zuordnen: nach Reihenfolge und, wenn das exportierte
     Sheet angegeben ist (--original), nach Aussehen.
  4. Jede Figur per Mehrheitsentscheid auf die Zielhöhe verkleinern (zielhoehe aus dem
     Manifest, sonst Tabelle Rasse × Alter), Farben auf eine kleine Palette bringen,
     Alpha nur 0 oder 255.
  5. Ausgabe: <name>_sauber.png (Sheet) + <name>_sauber.json (neues Manifest) und
     einzeln/<datei>.png je Sprite.

Benötigt: Python 3.9+, Pillow, NumPy   (pip install pillow numpy)

Beispiele:
  python jpg_zu_png.py gemini.jpg sheet_figuren.json
  python jpg_zu_png.py gemini.jpg sheet_figuren.json --original sheet_figuren.png
  python jpg_zu_png.py gemini.jpg sheet_figuren.json --bereich haendlerin.png=410,120,90,160
  python jpg_zu_png.py gemini.jpg sheet_figuren.json --vorschau   (zeigt die erkannten Bereiche)
"""
import argparse
import json
import math
import os
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageDraw

# Zielhöhen in Pixeln: erwachsen, kind, greis (wie in der App, Crownfall rassen.gd)
GROESSEN = {
    "mensch": (50, 31, 47), "untot": (50, 31, 47), "halbelf": (51, 32, 48), "elf": (52, 32, 49),
    "zwerg": (40, 25, 38), "goblin": (34, 21, 32), "halbork": (54, 33, 51), "ork": (56, 35, 53),
    "echse": (56, 35, 53), "oger": (68, 42, 64), "troll": (68, 42, 64),
}
ALTER = {"erwachsen": 0, "kind": 1, "greis": 2}


# ---------------------------------------------------------------- Hilfen
def flood(ok, seeds):
    """Alle Pixel, die von seeds über ok-Pixel (4er-Nachbarschaft) erreichbar sind."""
    H, W = ok.shape
    okf = ok.ravel()
    out = np.zeros(H * W, bool)
    q = deque()
    for p in seeds:
        if okf[p] and not out[p]:
            out[p] = True
            q.append(p)
    while q:
        p = q.popleft()
        x = p % W
        for n in (p - 1 if x > 0 else -1, p + 1 if x < W - 1 else -1, p - W, p + W):
            if 0 <= n < H * W and okf[n] and not out[n]:
                out[n] = True
                q.append(n)
    return out.reshape(H, W)


def label(mask, diag=True):
    """Zusammenhangskomponenten. Rückgabe: Label-Bild (-1 = leer), Liste der Komponenten."""
    H, W = mask.shape
    mf = mask.ravel()
    lab = np.full(H * W, -1, np.int32)
    comps = []
    offs = [(-1, -1), (0, -1), (1, -1), (-1, 0), (1, 0), (-1, 1), (0, 1), (1, 1)] if diag else [(0, -1), (-1, 0), (1, 0), (0, 1)]
    for s in np.flatnonzero(mf):
        if lab[s] >= 0:
            continue
        cid = len(comps)
        lab[s] = cid
        st = [s]
        n = 0
        x0 = y0 = 10**9
        x1 = y1 = -1
        while st:
            p = st.pop()
            y, x = divmod(p, W)
            n += 1
            x0 = min(x0, x); x1 = max(x1, x); y0 = min(y0, y); y1 = max(y1, y)
            for dx, dy in offs:
                nx, ny = x + dx, y + dy
                if 0 <= nx < W and 0 <= ny < H:
                    qq = ny * W + nx
                    if mf[qq] and lab[qq] < 0:
                        lab[qq] = cid
                        st.append(qq)
        comps.append({"id": cid, "n": n, "x0": x0, "y0": y0, "x1": x1, "y1": y1})
    return lab.reshape(H, W), comps


def border_bg(rgb):
    H, W, _ = rgb.shape
    edge = np.concatenate([rgb[0], rgb[-1], rgb[:, 0], rgb[:, -1]]).astype(int)
    keys = (edge[:, 0] >> 4) << 8 | (edge[:, 1] >> 4) << 4 | edge[:, 2] >> 4
    k = np.bincount(keys).argmax()
    return edge[keys == k].mean(0).round().astype(int)


def hexrgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)])


def tint_mask(rgb, bg):
    """Abgedunkelte Hintergrundfarbe (Schatten auf Magenta): Pixel ≈ k · Hintergrund."""
    if bg.max() - bg.min() < 120:
        return np.zeros(rgb.shape[:2], bool)
    f = rgb.astype(np.float32)
    k = (f @ bg) / float(bg @ bg)
    r = np.linalg.norm(f - k[..., None] * bg, axis=2)
    return (k >= 0.3) & (k <= 1.1) & (r < 42)


def tighten(b):
    ys, xs = np.nonzero(b["mask"])
    if not len(ys):
        return None
    y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
    return {"x": b["x"] + x0, "y": b["y"] + y0, "mask": b["mask"][y0:y1 + 1, x0:x1 + 1]}


def drop_shadow(rgb, b):
    """Dunkle, graue Pixel unten in jeder Spalte (Bodenschatten) entfernen."""
    m = b["mask"].copy()
    h, w = m.shape
    sub = rgb[b["y"]:b["y"] + h, b["x"]:b["x"] + w].astype(int)
    lum = sub @ np.array([0.299, 0.587, 0.114])
    cand = (lum < 50) & (sub.max(2) - sub.min(2) < 30)
    yb = int(h * 0.6)
    for x in range(w):
        for y in range(h - 1, yb - 1, -1):
            if not m[y, x]:
                continue
            if not cand[y, x]:
                break
            m[y, x] = False
    return tighten({**b, "mask": m}) or b


def keep_main(mask):
    lab, comps = label(mask)
    if not comps:
        return mask
    mx = max(c["n"] for c in comps)
    keep = np.array([c["n"] >= mx * 0.03 for c in comps])
    return mask & keep[np.maximum(lab, 0)] & (lab >= 0)


# ---------------------------------------------------------------- Erkennung
def background(rgb, bg, guide=None, tol=24):
    dist = np.abs(rgb.astype(int) - bg).max(2)
    extra = tint_mask(rgb, bg)
    if guide is not None:
        extra |= np.abs(rgb.astype(int) - guide).max(2) <= 70
    H, W = dist.shape
    seeds = list(range(W)) + list(range((H - 1) * W, H * W)) + [y * W for y in range(H)] + [y * W + W - 1 for y in range(H)]
    out = flood((dist <= tol) | extra, seeds)
    # eingeschlossene Hintergrundflächen
    scale = max(1, min(W, H) / 200)
    lab, comps = label((dist <= 12) & ~out, diag=False)
    minA = round((scale * 2.5) ** 2)
    big = np.array([c["n"] >= minA for c in comps] + [False])
    out |= big[lab] & (lab >= 0)
    return out, dist


def find_blobs(rgb, bg, guide=None, expect=None):
    H, W, _ = rgb.shape
    outside, _ = background(rgb, bg, guide)
    fig = ~outside
    if guide is not None:
        fig &= np.abs(rgb.astype(int) - guide).max(2) > 70
    lab, comps = label(fig)
    scale = max(1, min(W, H) / 200)
    gap = max(2, round(scale * 3))
    total = sum(c["n"] for c in comps) or 1
    parent = list(range(len(comps)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    def d(a, b):
        dx = max(0, b["x0"] - a["x1"], a["x0"] - b["x1"])
        dy = max(0, b["y0"] - a["y1"], a["y0"] - b["y1"])
        return math.hypot(dx, dy)

    big = [c for c in comps if c["n"] > total * 0.01]
    for c in comps:
        if c["n"] > total * 0.01 or not big:
            continue
        b = min(big, key=lambda b: d(b, c))
        if d(b, c) <= gap * 3:
            parent[c["id"]] = b["id"]
    for i, a in enumerate(big):
        for b in big[i + 1:]:
            ox = min(a["x1"], b["x1"]) - max(a["x0"], b["x0"]) + 1
            dd = d(a, b)
            if dd <= scale or (dd <= gap and ox >= 0.5 * min(a["x1"] - a["x0"] + 1, b["x1"] - b["x0"] + 1)):
                parent[find(a["id"])] = find(b["id"])
    groups = {}
    for c in comps:
        groups.setdefault(find(c["id"]), []).append(c)
    blobs = []
    minN = max(12, total * 0.004)
    for g in groups.values():
        n = sum(c["n"] for c in g)
        if n < minN:
            continue
        x0 = min(c["x0"] for c in g); y0 = min(c["y0"] for c in g)
        x1 = max(c["x1"] for c in g); y1 = max(c["y1"] for c in g)
        ids = np.array([c["id"] for c in g])
        mask = np.isin(lab[y0:y1 + 1, x0:x1 + 1], ids)
        blobs.append(drop_shadow(rgb, {"x": x0, "y": y0, "mask": mask}))
    # zu wenige? zusammengewachsene Nachbarn an der dünnsten Spalte teilen
    if expect:
        for _ in range(expect):
            if len(blobs) >= expect:
                break
            med = sorted(b["mask"].shape[1] for b in blobs)[len(blobs) // 2]
            wide = [b for b in blobs if b["mask"].shape[1] > 1.45 * med]
            if not wide:
                break
            b = max(wide, key=lambda b: b["mask"].shape[1])
            parts = split_blob(b, med)
            if not parts:
                break
            i = blobs.index(b)
            blobs[i:i + 1] = parts
    return order_rows(blobs)


def split_blob(b, med):
    m = b["mask"]
    h, w = m.shape
    col = m.sum(0).astype(float)
    parts = max(2, round(w / med))
    aim = w / parts
    lo, hi = int(aim * 0.6), int(math.ceil(min(w - aim * 0.6, aim * 1.4)))
    best, bx = None, -1
    for x in range(max(1, lo), min(hi, w - 1) + 1):
        v = col[x - 1] + col[x] + (col[x + 1] if x + 1 < w else 0)
        if best is None or v < best:
            best, bx = v, x
    if bx < 1 or bx >= w - 1:
        return None
    a = tighten({"x": b["x"], "y": b["y"], "mask": m[:, :bx]})
    c = tighten({"x": b["x"] + bx, "y": b["y"], "mask": m[:, bx:]})
    return [p for p in (a, c) if p]


def box(b):
    h, w = b["mask"].shape
    return b["x"], b["y"], w, h


def order_rows(items, key=box):
    s = sorted(items, key=lambda b: key(b)[1] + key(b)[3] / 2)
    rows = []
    for b in s:
        x, y, w, h = key(b)
        cy = y + h / 2
        for r in rows:
            if r["y0"] <= cy <= r["y1"]:
                r["items"].append(b); r["y0"] = min(r["y0"], y); r["y1"] = max(r["y1"], y + h)
                break
        else:
            rows.append({"y0": y, "y1": y + h, "items": [b]})
    rows.sort(key=lambda r: r["y0"])
    return [b for r in rows for b in sorted(r["items"], key=lambda b: key(b)[0])]


def region_blob(rgb, rect, bg, guide=None):
    """Von Hand gesetzter Bereich: Hintergrund von den Rändern des Bereichs her entfernen."""
    x, y, w, h = rect
    sub = rgb[y:y + h, x:x + w]
    out, dist = background(sub, bg, guide, tol=32)
    mask = keep_main(~out)
    return drop_shadow(rgb, tighten({"x": x, "y": y, "mask": mask}) or {"x": x, "y": y, "mask": np.ones((h, w), bool)})


# ---------------------------------------------------------------- Zuordnung
def look(rgb, mask):
    """8×12-Fingerabdruck: mittlere Farbe und Deckung je Feld."""
    h, w = mask.shape
    f = np.zeros((12, 8, 4))
    for gy in range(12):
        for gx in range(8):
            y0, y1 = gy * h // 12, max(gy * h // 12 + 1, (gy + 1) * h // 12)
            x0, x1 = gx * w // 8, max(gx * w // 8 + 1, (gx + 1) * w // 8)
            m = mask[y0:y1, x0:x1]
            if m.size:
                f[gy, gx, 3] = m.mean()
                if m.any():
                    f[gy, gx, :3] = rgb[y0:y1, x0:x1][m].mean(0)
    return f, w / h


def look_dist(a, b):
    fa, ara = a
    fb, arb = b
    ca, cb = fa[..., 3] > 0.3, fb[..., 3] > 0.3
    use = ca | cb
    if not use.any():
        return 1.0
    diff = np.where(ca != cb, 0.6, np.minimum(1, np.linalg.norm(fa[..., :3] - fb[..., :3], axis=2) / 200))
    return diff[use].mean() + 0.4 * abs(math.log(ara / arb))


def assign(sprites, blobs, rgb, origs):
    order = order_rows(list(range(len(sprites))), key=lambda k: (sprites[k]["x"], sprites[k]["y"], sprites[k]["breite"], sprites[k]["hoehe"]))
    rank = {k: i for i, k in enumerate(order)}
    n = max(len(sprites), len(blobs), 1)
    same = len(sprites) == len(blobs)
    lb = [look(rgb[b["y"]:b["y"] + b["mask"].shape[0], b["x"]:b["x"] + b["mask"].shape[1]], b["mask"]) for b in blobs]
    cand = []
    for k in range(len(sprites)):
        lo = None
        if origs and origs[k] is not None:
            o = origs[k]
            a = o[..., 3] > 127
            if a.any():
                ys, xs = np.nonzero(a)
                o = o[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
                lo = look(o[..., :3], o[..., 3] > 127)
        for i in range(len(blobs)):
            app = look_dist(lo, lb[i]) if lo else 0.5
            cand.append((app + (0.8 if same else 0.3) * abs(rank[k] - i) / n, k, i))
    cand.sort()
    res, used = [-1] * len(sprites), set()
    for _, k, i in cand:
        if res[k] < 0 and i not in used:
            res[k] = i
            used.add(i)
    return res


# ---------------------------------------------------------------- Verkleinern
def kmeans(samples, k, iters=10):
    if len(samples) <= k:
        return samples.astype(float)
    rng = np.random.default_rng(1)
    cent = [samples[0].astype(float)]
    dd = np.full(len(samples), np.inf)
    while len(cent) < k:
        dd = np.minimum(dd, ((samples - cent[-1]) ** 2).sum(1))
        if dd.max() <= 0:
            break
        cent.append(samples[dd.argmax()].astype(float))
    cent = np.array(cent)
    for _ in range(iters):
        lab = ((samples[:, None, :] - cent[None]) ** 2).sum(2).argmin(1)
        for i in range(len(cent)):
            sel = samples[lab == i]
            if len(sel):
                cent[i] = sel.mean(0)
    return cent.round()


def mischfarben(pal, bg):
    """Palettenfarben, die nur eine Mischung aus einer anderen Palettenfarbe und dem Hintergrund sind."""
    bg = np.asarray(bg, float)
    res = np.zeros(len(pal), bool)
    if bg.max() - bg.min() < 120:  # nur bei kräftigem Hintergrund (Magenta) eindeutig
        return res
    for i, c in enumerate(pal):
        for j, p in enumerate(pal):
            if i == j:
                continue
            d = bg - p
            t = float(np.dot(c - p, d) / (np.dot(d, d) or 1))
            if 0.15 <= t <= 0.9 and np.linalg.norm(c - (p + t * d)) < 18:
                res[i] = True
                break
    return res


def entmischen(sub, m, bg, grenze):
    """JPG-Randsäume entmischen (wie die App): Randpixel C ≈ F + a·(B − F) mit F = reinste
    Figurfarbe unter den Nachbarn, die mindestens so tief in der Figur liegen.
    a > grenze -> transparent, sonst Farbe von F. Rückgabe: neue Maske, Farben, entmischt-Maske."""
    h, w = m.shape
    # Tiefe (Abstand zum Figurrand, 8er-Nachbarschaft, höchstens 4)
    depth = np.where(m, 255, 0).astype(np.int32)
    cur = m.copy()
    for k in range(1, 5):
        p = np.pad(cur, 1, constant_values=False)
        inner = np.ones_like(cur)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                inner &= p[1 + dy:1 + dy + h, 1 + dx:1 + dx + w]
        ring = cur & ~inner
        depth[ring] = k
        cur = inner
    f = sub.astype(np.float32)
    B = np.asarray(bg, np.float32)
    zone = m & (depth <= 3)
    best_a = np.zeros((h, w), np.float32)
    best_c = f.copy()
    R = 3
    fp = np.pad(f, ((R, R), (R, R), (0, 0)))
    mp = np.pad(m, R, constant_values=False)
    dp = np.pad(depth, R, constant_values=0)
    for dy in range(-R, R + 1):
        for dx in range(-R, R + 1):
            if not dx and not dy:
                continue
            F = fp[R + dy:R + dy + h, R + dx:R + dx + w]
            ok = zone & mp[R + dy:R + dy + h, R + dx:R + dx + w] & (dp[R + dy:R + dy + h, R + dx:R + dx + w] >= depth)
            v = B - F
            vv = (v * v).sum(2)
            a = ((f - F) * v).sum(2) / np.maximum(vv, 1)
            e = np.linalg.norm(f - F - a[..., None] * v, axis=2)
            ok &= (vv >= 3600) & (a > 0.08) & (a <= 1.05) & (e <= 14 + 30 * a) & (a > best_a)
            best_a[ok] = a[ok]
            best_c[ok] = F[ok]
    hit = best_a > 0
    m2 = m & ~(hit & (best_a > grenze))
    col = np.where((hit & m2)[..., None], best_c, f)
    return m2, col.round().astype(int), hit


def edge_mask(m):
    """Pixel bis 2 px neben dem Hintergrund (bei JPG mit Hintergrundfarbe vermischt)."""
    p = np.pad(m, 2, constant_values=False)
    inner = np.ones_like(m)
    h, w = m.shape
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            inner &= p[2 + dy:2 + dy + h, 2 + dx:2 + dx + w]
    return m & ~inner


def render(rgb, b, th, tw=None, bg=None, palette=None, colors=32, outline=None, saum=None):
    m = b["mask"]
    h, w = m.shape
    sub = rgb[b["y"]:b["y"] + h, b["x"]:b["x"] + w].astype(int)
    sauber = np.zeros(m.shape, bool)
    if saum is not None and bg is not None:
        m, sub, sauber = entmischen(sub, m, bg, saum)
    s = th / h
    if tw is not None and w * s > tw:
        s = tw / w
    dw, dh = max(1, round(w * s)), max(1, round(h * s))
    edge = edge_mask(m) & ~sauber
    near_bg = (np.abs(sub - bg).max(2) < 100) if bg is not None else np.zeros(m.shape, bool)
    if palette is None or not len(palette):
        smp = sub[m & ~edge & ~near_bg]
        if len(smp) > 15000:
            smp = smp[:: len(smp) // 15000 + 1]
        palette = kmeans(smp, colors) if len(smp) else np.array([[0, 0, 0]])
    pal = np.asarray(palette, float)
    blend = mischfarben(pal, bg) if bg is not None else np.zeros(len(pal), bool)
    idx = ((sub[..., None, :] - pal) ** 2).sum(3).argmin(2)
    wgt = np.where(edge, 0.15, 1.0) * (m & ~near_bg)
    out = np.zeros((dh, dw, 4), np.uint8)
    sx, sy = w / dw, h / dh
    for ty in range(dh):
        y0 = int((ty + 0.2) * sy); y1 = max(y0 + 1, math.ceil((ty + 0.8) * sy))
        for tx in range(dw):
            x0 = int((tx + 0.2) * sx); x1 = max(x0 + 1, math.ceil((tx + 0.8) * sx))
            mm = m[y0:y1, x0:x1]
            if not mm.size or mm.mean() < 0.5:
                continue
            votes = np.bincount(idx[y0:y1, x0:x1].ravel(), weights=wgt[y0:y1, x0:x1].ravel(), minlength=len(pal))
            votes[blend] = 0  # JPG-Mischfarbe aus Figur und Hintergrund: zählt nicht
            if votes.max() <= 0:
                continue
            out[ty, tx, :3] = pal[votes.argmax()]
            out[ty, tx, 3] = 255
    if outline is not None:
        a = out[..., 3] > 0
        p = np.pad(a, 1)
        nb = p[:-2, 1:-1] | p[2:, 1:-1] | p[1:-1, :-2] | p[1:-1, 2:]
        ring = nb & ~a
        out[ring, :3] = outline
        out[ring, 3] = 255
    a = out[..., 3] > 0
    if a.any():
        ys, xs = np.nonzero(a)
        out = out[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    return out


def ist_figur(pfad):
    return "figuren/" in pfad and "/deko/" not in pfad


REGELN = [("monster_", "frei"), ("waechter_", "frei"), ("zucht/", "frei"), ("drache", "frei"), ("zwerg", "zwerg"),
          ("dunkelelf", "elf"), ("halbelf", "halbelf"), ("elf", "elf"), ("echse", "echse"), ("goblin", "goblin"),
          ("halbork", "halbork"), ("oger", "oger"), ("troll", "troll"), ("ork", "ork"), ("daemon", "frei"), ("imp", "frei"),
          ("seraph", "frei"), ("geist", "frei"), ("golem", "frei"), ("hirsch", "frei"), ("spinne", "frei"), ("wolf", "frei"),
          ("keiler", "frei"), ("adler", "frei"), ("rabe", "frei"), ("falke", "frei"), ("pferd", "frei"), ("skarabaeus", "frei"),
          ("sandmumie", "untot"), ("ghul", "untot"), ("knochen", "untot"), ("grabwaechter", "untot"),
          ("todesritter", "untot"), ("untot", "untot")]


def rasse_von(pfad):
    """Vorschlag aus dem Dateinamen wie in der App (wenn das Manifest keine Rasse nennt)."""
    n = pfad.lower()
    for k, r in REGELN:
        if k in n:
            return r
    return "mensch"


def alter_von(pfad):
    import re
    n = os.path.basename(pfad).lower()
    if re.search(r"kind|junges|jung_|maedchen|knabe", n):
        return "kind"
    if re.search(r"^alte_|_alte|greis|aeltest|grossmutter|grossvater|opa|oma", n):
        return "greis"
    return "erwachsen"


def zielhoehe(sp):
    if sp.get("zielhoehe"):
        return int(sp["zielhoehe"])
    pfad = sp.get("pfad", "")
    if not ist_figur(pfad):
        return None
    rasse = sp.get("rasse") or rasse_von(pfad)
    alter = sp.get("alter") or alter_von(pfad)
    if rasse in GROESSEN:
        return GROESSEN[rasse][ALTER.get(alter, 0)]
    return None


# ---------------------------------------------------------------- Hauptprogramm
def main():
    ap = argparse.ArgumentParser(description="KI-Bild (JPG) + Manifest -> sauberes PNG-Sheet für den GitSpriteManager")
    ap.add_argument("bild", help="Bild von Gemini / Nano Banana (JPG oder PNG)")
    ap.add_argument("manifest", help="JSON-Manifest des Exports")
    ap.add_argument("--original", help="exportiertes Sheet (PNG): bessere Zuordnung und Originalfarben")
    ap.add_argument("--farben", choices=["neu", "original"], default="neu", help="Palette aus dem neuen Bild (Standard) oder vom alten Sprite (braucht --original)")
    ap.add_argument("--saum", default="35", metavar="PROZENT",
                    help="JPG-Randsäume entfernen: Randpixel mit mehr als PROZENT Hintergrundfarbe werden transparent, "
                         "die übrigen bekommen die reine Figurfarbe (Standard 35, 'aus' schaltet es ab)")
    ap.add_argument("--umriss", action="store_true", help="1-px-Umriss in Dunkelviolett ergänzen")
    ap.add_argument("--bereich", action="append", default=[], metavar="DATEI=x,y,b,h",
                    help="Bereich von Hand setzen, z. B. haendlerin.png=410,120,90,160 (Pixel im KI-Bild); mehrfach möglich")
    ap.add_argument("--vorschau", action="store_true", help="nur die erkannten Bereiche als <name>_bereiche.png speichern")
    ap.add_argument("--ausgabe", help="Ausgabeordner (Standard: neben dem Bild)")
    a = ap.parse_args()

    man = json.load(open(a.manifest, encoding="utf-8"))
    sprites = man["sprites"]
    R = man.get("raster", {})
    rgb = np.asarray(Image.open(a.bild).convert("RGB"))
    bg = hexrgb(R["hintergrund"]) if R.get("hintergrund") else border_bg(rgb)
    guide = hexrgb(R["hilfsfarbe"]) if R.get("hilfsfarbe") else None
    print(f"Bild {rgb.shape[1]} × {rgb.shape[0]} px, Hintergrund {tuple(int(v) for v in bg)}, {len(sprites)} Sprites im Manifest")

    blobs = find_blobs(rgb, bg, guide, expect=len(sprites))
    print(f"{len(blobs)} Figuren erkannt")

    origs = None
    if a.original:
        sheet = np.asarray(Image.open(a.original).convert("RGBA"))
        origs = [sheet[sp["y"]:sp["y"] + sp["hoehe"], sp["x"]:sp["x"] + sp["breite"]] for sp in sprites]
    zu = assign(sprites, blobs, rgb, origs)

    # Bereiche von Hand: ersetzen die automatische Erkennung für diese Sprites
    namen = {os.path.basename(sp["pfad"]): k for k, sp in enumerate(sprites)}
    for spec in a.bereich:
        try:
            name, r = spec.split("=")
            rect = [int(v) for v in r.split(",")]
            k = namen[name if name.endswith(".png") else name + ".png"]
        except (ValueError, KeyError):
            sys.exit(f"--bereich {spec!r}: erwartet DATEI=x,y,b,h mit einer Datei aus dem Manifest")
        blobs.append(region_blob(rgb, rect, bg, guide))
        zu[k] = len(blobs) - 1
        print(f"  {name}: Bereich von Hand {rect}")

    stem = os.path.splitext(os.path.basename(a.bild))[0]
    out_dir = a.ausgabe or os.path.dirname(os.path.abspath(a.bild))
    os.makedirs(out_dir, exist_ok=True)

    # Vorschau der Bereiche
    prev = Image.fromarray(rgb).convert("RGB")
    dr = ImageDraw.Draw(prev)
    for i, b in enumerate(blobs):
        x, y, w, h = box(b)
        k = zu.index(i) if i in zu else -1
        dr.rectangle([x, y, x + w - 1, y + h - 1], outline=(240, 185, 74) if k >= 0 else (150, 150, 150), width=2)
        txt = f"{i + 1}" + (f" {os.path.basename(sprites[k]['pfad'])}" if k >= 0 else " frei")
        dr.rectangle([x, y - 12, x + 6 * len(txt) + 4, y], fill=(20, 18, 28))
        dr.text((x + 2, y - 12), txt, fill=(255, 255, 255))
    pv = os.path.join(out_dir, stem + "_bereiche.png")
    prev.save(pv)
    print(f"Vorschau der Bereiche: {pv}")
    if a.vorschau:
        return

    outline = (20, 12, 28) if a.umriss else None
    saum = None if a.saum.lower() in ("aus", "off", "0") else float(a.saum.rstrip("%")) / 100
    imgs = []
    for k, sp in enumerate(sprites):
        name = os.path.basename(sp["pfad"])
        i = zu[k]
        if i < 0:
            print(f"  {name}: keine Figur gefunden (mit --bereich setzen)")
            imgs.append(None)
            continue
        b = blobs[i]
        th = zielhoehe(sp)
        tw = None
        if not th:  # kein Figurmaß: in die alte Größe einpassen
            th, tw = sp["hoehe"], sp["breite"]
        pal = None
        if a.farben == "original" and origs is not None:
            o = origs[k]
            pal = np.unique(o[o[..., 3] == 255][:, :3], axis=0)
            if len(pal) > 1024:
                pal = None
        im = render(rgb, b, th, tw, bg=bg, palette=pal, outline=outline, saum=saum)
        imgs.append(im)
        print(f"  {name}: Figur {i + 1}, {im.shape[1]} × {im.shape[0]} px")

    # Neues Sheet in Zeilen packen (transparent, 4 px Abstand)
    gap = 4
    maxw = max(256, int(math.sqrt(sum((im.shape[0] + gap) * (im.shape[1] + gap) for im in imgs if im is not None)) * 1.3))
    x = y = gap
    rowh = 0
    pos = []
    for im in imgs:
        if im is None:
            pos.append(None)
            continue
        h, w = im.shape[:2]
        if x + w + gap > maxw and x > gap:
            x, y, rowh = gap, y + rowh + gap, 0
        pos.append((x, y))
        x += w + gap
        rowh = max(rowh, h)
    W = max([p[0] + im.shape[1] for p, im in zip(pos, imgs) if p] + [1]) + gap
    H = max([p[1] + im.shape[0] for p, im in zip(pos, imgs) if p] + [1]) + gap
    sheet = np.zeros((H, W, 4), np.uint8)
    new = dict(man)
    new["bild"] = stem + "_sauber.png"
    new["raster"] = {"anordnung": "rows", "abstand": gap, "breite": int(W), "hoehe": int(H)}
    new_sprites = []
    einzel = os.path.join(out_dir, "einzeln")
    os.makedirs(einzel, exist_ok=True)
    for sp, im, p in zip(sprites, imgs, pos):
        if im is None:
            continue
        h, w = im.shape[:2]
        sheet[p[1]:p[1] + h, p[0]:p[0] + w] = im
        Image.fromarray(im, "RGBA").save(os.path.join(einzel, os.path.basename(sp["pfad"])))
        s2 = {k: v for k, v in sp.items() if k not in ("ziel",)}
        s2.update({"x": p[0], "y": p[1], "breite": int(w), "hoehe": int(h), "zelle": {"x": p[0], "y": p[1], "breite": int(w), "hoehe": int(h)}})
        new_sprites.append(s2)
    new["sprites"] = new_sprites
    png = os.path.join(out_dir, stem + "_sauber.png")
    js = os.path.join(out_dir, stem + "_sauber.json")
    Image.fromarray(sheet, "RGBA").save(png)
    json.dump(new, open(js, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    print(f"Fertig: {png}\n        {js}\n        {einzel}/ ({len(new_sprites)} Sprites)")
    print("In der App: Import, beide Dateien wählen, Modus „Raster“.")


if __name__ == "__main__":
    main()
