/* Sprite-Manager: Sprites in einem GitHub-Repo verwalten, als Sheet exportieren,
   extern bearbeiten, wieder importieren und committen. */
{
'use strict';

const VERSION = '2026-12-13l';
const META = 'sprites.meta.json';
const META_FORMAT = 'gitspritemanager-meta/1';
const SHEET_FORMAT = 'gitspritesheet/1';
const PNG_KEY = 'gitspritesheet';
const MAX_CARDS = 300;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const dirOf = (p) => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const store = (() => { try { localStorage.setItem('_t', '1'); localStorage.removeItem('_t'); return localStorage; } catch { return null; } })();

// ---------- Zustand ----------
const S = {
  cfg: { owner: 'mumblemood', repo: 'Crownfall', branch: 'main', root: 'packs/beispiel_pack', token: '', remember: false },
  head: null,          // Commit-SHA, auf dem die Ansicht beruht
  sprites: new Map(),  // pfad -> {path, sha, dir, name}
  metas: new Map(),    // ordner -> {sha, data:{beschreibung, tags}-Map nach Dateiname}
  dirs: [],            // [{dir, count, missing}]
  cur: null,           // gewählter Ordner
  focus: null,         // pfad im Detailfeld
  picked: new Set(),
  pendImg: new Map(),  // pfad -> {img, png, baseSha, isNew, conflict}
  pendMeta: new Map(), // pfad -> {beschreibung, tags}
  limit: MAX_CARDS,
};

function loadCfg() {
  if (!store) return;
  try {
    const c = JSON.parse(store.getItem('gsm.cfg') || '{}');
    Object.assign(S.cfg, c);
    S.cfg.token = store.getItem('gsm.token') || sessionStorage.getItem('gsm.token') || '';
  } catch {}
}
function saveCfg() {
  if (!store) return;
  const { token, ...rest } = S.cfg;
  store.setItem('gsm.cfg', JSON.stringify(rest));
  if (S.cfg.remember) store.setItem('gsm.token', token);
  else { store.removeItem('gsm.token'); try { sessionStorage.setItem('gsm.token', token); } catch {} }
}

// ---------- Statusmeldung ----------
let statusTimer;
function status(msg, kind = '', ms = 4000) {
  const el = $('status');
  el.textContent = msg;
  el.className = 'status ' + kind;
  el.style.display = 'block';
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (el.style.display = 'none'), ms);
}

// ---------- GitHub ----------
const API = window.GSM_API || 'https://api.github.com';
let rateLeft = null;
async function gh(path, opt = {}) {
  const { raw, method = 'GET', body, allow404 } = opt;
  const res = await fetch(API + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + S.cfg.token,
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  rateLeft = res.headers.get('x-ratelimit-remaining') ?? rateLeft;
  if (allow404 && res.status === 404) return null;
  if (!res.ok) {
    let m = res.status + ' ' + res.statusText;
    try { m = (await res.json()).message || m; } catch {}
    if (res.status === 401) m = 'Token ungültig oder abgelaufen (' + m + ')';
    if (res.status === 403) m += ' (dem Token fehlt ein Recht, z. B. „Contents: Read and write“)';
    throw new Error(m);
  }
  if (raw) return new Uint8Array(await res.arrayBuffer());
  return res.status === 204 ? null : res.json();
}
const repoPath = () => `/repos/${encodeURIComponent(S.cfg.owner)}/${encodeURIComponent(S.cfg.repo)}`;
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');

// Begrenzte Parallelität
function limiter(n) {
  let active = 0;
  const q = [];
  const next = () => {
    if (active >= n || !q.length) return;
    active++;
    const { fn, res, rej } = q.shift();
    fn().then(res, rej).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((res, rej) => { q.push({ fn, res, rej }); next(); });
}
const queue = limiter(8);

// Blob-Cache: SHA -> Bytes. Inhalt zu einer SHA ändert sich nie, also auch in IndexedDB.
const blobMem = new Map();
const idb = new Promise((res) => {
  try {
    const r = indexedDB.open('gsm', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(null);
  } catch { res(null); }
});
async function idbGet(k) {
  const db = await idb; if (!db) return null;
  return new Promise((res) => { try { const r = db.transaction('blobs').objectStore('blobs').get(k); r.onsuccess = () => res(r.result || null); r.onerror = () => res(null); } catch { res(null); } });
}
async function idbPut(k, v) {
  const db = await idb; if (!db) return;
  try { db.transaction('blobs', 'readwrite').objectStore('blobs').put(v, k); } catch {}
}
function blob(sha) {
  if (!blobMem.has(sha)) {
    const p = (async () => {
      const c = await idbGet(sha);
      if (c) return new Uint8Array(c);
      const b = await queue(() => gh(`${repoPath()}/git/blobs/${sha}`, { raw: true }));
      idbPut(sha, b);
      return b;
    })();
    p.catch(() => blobMem.delete(sha));
    blobMem.set(sha, p);
  }
  return blobMem.get(sha);
}
const urlMem = new Map();
async function blobUrl(sha) {
  if (!urlMem.has(sha)) urlMem.set(sha, URL.createObjectURL(new Blob([await blob(sha)], { type: 'image/png' })));
  return urlMem.get(sha);
}
const imgUrl = (img) => PNG.encode(img).then((b) => URL.createObjectURL(new Blob([b], { type: 'image/png' })));

// ---------- Laden ----------
async function load() {
  const { root } = S.cfg;
  $('repoInfo').innerHTML = 'Lade <b>' + esc(S.cfg.owner + '/' + S.cfg.repo) + '</b> …';
  const who = await gh('/user', { allow404: true }).catch((e) => { throw new Error('Token wird von GitHub abgelehnt: ' + e.message); });
  const info = await gh(repoPath(), { allow404: true });
  if (!info) throw new Error(`Das Token sieht das Repo ${S.cfg.owner}/${S.cfg.repo} nicht. Lege das Token unter „Repository access“ mit „Only select repositories“ an und wähle dort ${S.cfg.repo} aus` + (who?.login ? ` (Token gehört zu ${who.login})` : ''));
  const ref = await gh(`${repoPath()}/git/ref/heads/${encPath(S.cfg.branch)}`, { allow404: true });
  if (!ref) throw new Error(`Branch „${S.cfg.branch}“ gibt es nicht. Standard-Branch des Repos ist „${info.default_branch}“`);
  const head = ref.object.sha;
  const commit = await gh(`${repoPath()}/git/commits/${head}`);
  const tree = await gh(`${repoPath()}/git/trees/${commit.tree.sha}?recursive=1`);
  const pre = root ? root.replace(/\/+$/, '') + '/' : '';
  const sprites = new Map(), metaSha = new Map();
  for (const e of tree.tree) {
    if (e.type !== 'blob' || !e.path.startsWith(pre)) continue;
    if (/\.png$/i.test(e.path)) sprites.set(e.path, { path: e.path, sha: e.sha, dir: dirOf(e.path), name: baseOf(e.path) });
    else if (baseOf(e.path) === META) metaSha.set(dirOf(e.path), e.sha);
  }
  const metas = new Map();
  await Promise.all([...metaSha].map(async ([dir, sha]) => {
    try {
      const j = JSON.parse(new TextDecoder().decode(await blob(sha)));
      metas.set(dir, { sha, data: j.sprites || {} });
    } catch (e) { status('Kaputte ' + META + ' in ' + dir + ': ' + e.message, 'err', 8000); metas.set(dir, { sha, data: {} }); }
  }));
  // Spielwelt (Gebiete, Personen) für die Filter: <root>/data/prototyp.json, falls vorhanden
  S.world = null;
  const worldE = tree.tree.find((e) => e.type === 'blob' && e.path === pre + 'data/prototyp.json');
  if (worldE) { try { S.world = buildWorld(JSON.parse(new TextDecoder().decode(await blob(worldE.sha))), pre); } catch (e) { console.warn('prototyp.json', e); } }
  S.head = head; S.sprites = sprites; S.metas = metas;
  for (const p of [...S.picked]) if (!sprites.has(p)) S.picked.delete(p);
  if (S.focus && !sprites.has(S.focus)) S.focus = null;
  buildDirs();
  if (!S.cur || !S.dirs.some((d) => d.dir === S.cur)) S.cur = S.dirs[0]?.dir ?? null;
  $('repoInfo').innerHTML = '<b>' + esc(S.cfg.owner + '/' + S.cfg.repo) + '</b> · ' + esc(S.cfg.branch) + ' · ' + sprites.size + ' Sprites · Stand ' + esc(head.slice(0, 7)) + (tree.truncated ? ' · <span style="color:var(--red)">Liste unvollständig</span>' : '');
  ['btnSelAll', 'btnSelNone', 'btnImport', 'btnBackup', 'btnZipImport'].forEach((b) => ($(b).disabled = false));
  renderFilters();
  render();
}

// ---------- Gebiet und Rolle ----------
const FRAKTION = { stadt: 'Stadt', dorf: 'Dorf', feind: 'Feind', diener: 'Diener', kult: 'Kult', wache: 'Wache' };
function buildWorld(d, pre) {
  const gebiete = new Map((d.gebiete || []).map((g) => [g.id, g.name || g.id]));
  const byPath = new Map(); // repo-pfad -> {gebiete:Set, rollen:Set, titel:Set, namen:Set}
  const add = (rel, p) => {
    if (!rel) return;
    const path = pre + rel;
    const e = byPath.get(path) || { gebiete: new Set(), rollen: new Set(), titel: new Set(), namen: new Set() };
    if (p.gebiet) e.gebiete.add(p.gebiet);
    if (p.fraktion) e.rollen.add('f:' + p.fraktion);
    if (p.titel) e.rollen.add('t:' + p.titel);
    if (p.titel) e.titel.add(p.titel);
    if (p.name) e.namen.add(p.name);
    byPath.set(path, e);
  };
  for (const p of d.personen || []) { add(p.bild, p); add(p.portraet, p); }
  return { gebiete, byPath, pre };
}
// Gebiete eines Sprites: Ordner unter gebiete/ und Personen, die das Bild benutzen
function areasOf(s) {
  const out = new Set();
  const m = /(^|\/)gebiete\/([^/]+)\//.exec(s.path);
  if (m) out.add(m[2].replace(/_\d+$/, ''));
  S.world?.byPath.get(s.path)?.gebiete.forEach((g) => out.add(g));
  return out;
}
const rolesOf = (s) => S.world?.byPath.get(s.path)?.rollen || new Set();
const areaName = (id) => S.world?.gebiete.get(id) || id;
function renderFilters() {
  const ga = $('fGebiet').value, ro = $('fRolle').value;
  const ca = new Map(), cr = new Map();
  for (const s of S.sprites.values()) {
    areasOf(s).forEach((a) => ca.set(a, (ca.get(a) || 0) + 1));
    rolesOf(s).forEach((r) => cr.set(r, (cr.get(r) || 0) + 1));
  }
  const areas = [...ca].sort((a, b) => areaName(a[0]).localeCompare(areaName(b[0]), 'de'));
  $('fGebiet').innerHTML = `<option value="">Alle Gebiete</option>` + areas.map(([a, n]) => `<option value="${esc(a)}">${esc(areaName(a))} (${n})</option>`).join('');
  const fr = [...cr].filter(([r]) => r.startsWith('f:')).sort(), ti = [...cr].filter(([r]) => r.startsWith('t:')).sort((a, b) => a[0].localeCompare(b[0], 'de'));
  $('fRolle').innerHTML = `<option value="">Alle Rollen</option>` + (fr.length ? `<optgroup label="Gruppe">${fr.map(([r, n]) => `<option value="${esc(r)}">${esc(FRAKTION[r.slice(2)] || r.slice(2))} (${n})</option>`).join('')}</optgroup>` : '')
    + (ti.length ? `<optgroup label="Titel">${ti.map(([r, n]) => `<option value="${esc(r)}">${esc(r.slice(2))} (${n})</option>`).join('')}</optgroup>` : '');
  $('fGebiet').value = ca.has(ga) ? ga : ''; $('fRolle').value = cr.has(ro) ? ro : '';
  $('fRolle').disabled = !cr.size;
}

function buildDirs() {
  const m = new Map();
  for (const s of S.sprites.values()) {
    const d = m.get(s.dir) || { dir: s.dir, count: 0, missing: 0, done: 0 };
    d.count++;
    if (desc(s.path).ueberarbeitet) d.done++;
    if (!desc(s.path).beschreibung) d.missing++;
    m.set(s.dir, d);
  }
  S.dirs = [...m.values()].sort((a, b) => a.dir.localeCompare(b.dir));
}

// ---------- Rasse, Alter, feste Figurengrößen ----------
const RASSEN = [['mensch', 'Mensch'], ['untot', 'Untote'], ['halbelf', 'Halbelf'], ['elf', 'Elf'], ['zwerg', 'Zwerg'], ['goblin', 'Goblin'],
  ['halbork', 'Halbork'], ['ork', 'Ork'], ['echse', 'Echsenvolk'], ['oger', 'Oger'], ['troll', 'Troll'], ['frei', 'Frei (keine feste Größe)']];
const ALTER = [['erwachsen', 'Erwachsen'], ['kind', 'Kind'], ['greis', 'Greis']];
// Sichtbare Höhe in Pixeln: [erwachsen, kind, greis]. Erwachsene wie im Spiel (rassen.gd HOEHE), Kind × 0,62, Greis × 0,94
const SIZES_DEFAULT = { mensch: [50, 31, 47], untot: [50, 31, 47], halbelf: [51, 32, 48], elf: [52, 32, 49], zwerg: [40, 25, 38], goblin: [34, 21, 32],
  halbork: [54, 33, 51], ork: [56, 35, 53], echse: [56, 35, 53], oger: [68, 42, 64], troll: [68, 42, 64] };
function sizes() {
  let own = {};
  try { own = JSON.parse(store?.getItem('gsm.sizes') || '{}'); } catch {}
  return { ...SIZES_DEFAULT, ...own };
}
const isFigure = (path) => /(^|\/)figuren\//.test(path) && !/\/deko\//.test(path);
// Vorschlag aus dem Dateinamen, wie das Spiel es macht (rassen.gd BILD)
function guessRace(path) {
  if (!isFigure(path)) return 'frei';
  const n = path.toLowerCase();
  const rules = [['monster_', 'frei'], ['waechter_', 'frei'], ['zucht/', 'frei'], ['drache', 'frei'], ['zwerg', 'zwerg'], ['dunkelelf', 'elf'], ['halbelf', 'halbelf'], ['elf', 'elf'], ['echse', 'echse'], ['goblin', 'goblin'],
    ['halbork', 'halbork'], ['oger', 'oger'], ['troll', 'troll'], ['ork', 'ork'], ['daemon', 'frei'], ['imp', 'frei'], ['seraph', 'frei'], ['geist', 'frei'],
    ['golem', 'frei'], ['waechter_', 'frei'], ['monster_', 'frei'], ['zucht/', 'frei'], ['hirsch', 'frei'], ['spinne', 'frei'], ['wolf', 'frei'], ['keiler', 'frei'],
    ['adler', 'frei'], ['rabe', 'frei'], ['falke', 'frei'], ['pferd', 'frei'], ['skarabaeus', 'frei'], ['hufspur', 'frei'], ['knochendrache', 'frei'],
    ['sandmumie', 'untot'], ['ghul', 'untot'], ['knochen', 'untot'], ['grabwaechter', 'untot'], ['todesritter', 'untot'], ['untot', 'untot']];
  for (const [k, r] of rules) if (n.includes(k)) return r;
  return 'mensch';
}
function guessAge(path) {
  const n = baseOf(path).toLowerCase();
  if (/kind|junges|jung_|maedchen|knabe/.test(n)) return 'kind';
  if (/^alte_|_alte|greis|aeltest|grossmutter|grossvater|opa|oma/.test(n)) return 'greis';
  return 'erwachsen';
}
function heightFor(rasse, alter) {
  const t = sizes()[rasse];
  return t ? t[{ erwachsen: 0, kind: 1, greis: 2 }[alter] ?? 0] : null;
}
function figInfo(path) {
  const d = desc(path);
  const rasse = d.rasse || guessRace(path), alter = d.alter || guessAge(path);
  const t = sizes()[rasse];
  return { rasse, alter, hoehe: t ? t[{ erwachsen: 0, kind: 1, greis: 2 }[alter] ?? 0] : null, vorschlag: !d.rasse || !d.alter };
}

// Beschreibung eines Sprites (mit ungespeicherten Änderungen)
const normDesc = (e) => ({ beschreibung: e?.beschreibung || '', tags: e?.tags || [], rasse: e?.rasse || '', alter: e?.alter || '', ueberarbeitet: !!e?.ueberarbeitet });
function desc(path) {
  if (S.pendMeta.has(path)) return S.pendMeta.get(path);
  return normDesc(S.metas.get(dirOf(path))?.data[baseOf(path)]);
}
function savedDesc(path) {
  return normDesc(S.metas.get(dirOf(path))?.data[baseOf(path)]);
}
const sameDesc = (a, b) => a.beschreibung === b.beschreibung && JSON.stringify(a.tags) === JSON.stringify(b.tags) && (a.rasse || '') === (b.rasse || '') && (a.alter || '') === (b.alter || '') && !!a.ueberarbeitet === !!b.ueberarbeitet;
function setDesc(path, d) {
  const old = desc(path);
  d = { beschreibung: (d.beschreibung ?? old.beschreibung).trim(), tags: (d.tags ?? old.tags).map((t) => String(t).trim()).filter(Boolean), rasse: d.rasse ?? old.rasse, alter: d.alter ?? old.alter, ueberarbeitet: !!(d.ueberarbeitet ?? old.ueberarbeitet) };
  if (sameDesc(d, savedDesc(path))) S.pendMeta.delete(path); else S.pendMeta.set(path, d);
}

// ---------- Ansicht ----------
function visible() {
  const q = $('search').value.trim().toLowerCase();
  const miss = $('onlyMissing').checked, sel = $('onlySel').checked;
  let list = [...S.sprites.values()];
  const ga = $('fGebiet').value, ro = $('fRolle').value;
  if (!q && !sel && !ga && !ro) list = list.filter((s) => s.dir === S.cur);
  if (ga) list = list.filter((s) => areasOf(s).has(ga));
  if (ro) list = list.filter((s) => rolesOf(s).has(ro));
  if (q) list = list.filter((s) => { const d = desc(s.path), w = S.world?.byPath.get(s.path); return (s.path + ' ' + d.beschreibung + ' ' + d.tags.join(' ') + (w ? ' ' + [...w.titel, ...w.namen].join(' ') : '')).toLowerCase().includes(q); });
  if (sel) list = list.filter((s) => S.picked.has(s.path));
  if (miss) list = list.filter((s) => !desc(s.path).beschreibung);
  const st = $('fStatus').value;
  if (st) list = list.filter((s) => !!desc(s.path).ueberarbeitet === (st === 'fertig'));
  return list.sort((a, b) => a.path.localeCompare(b.path, 'de', { numeric: true }));
}

function render() {
  renderFolders(); renderGrid(); renderDetail(); renderCounts();
}

function renderFolders() {
  const pre = S.cfg.root ? S.cfg.root.replace(/\/+$/, '') + '/' : '';
  $('folders').innerHTML = S.dirs.map((d) => {
    const rel = d.dir.startsWith(pre) ? d.dir.slice(pre.length) : d.dir;
    const depth = rel ? rel.split('/').length - 1 : 0;
    const label = rel ? rel.split('/').pop() : (d.dir || '/') ;
    return `<button data-dir="${esc(d.dir)}" class="${d.dir === S.cur ? 'on' : ''}" style="padding-left:${12 + depth * 14}px" title="${esc(d.dir)}">${esc(label)}<span class="n">${d.missing ? `<span class="warn" title="ohne Beschreibung">${d.missing} ohne Text · </span>` : ''}<span class="${d.done === d.count ? 'ok' : ''}" title="überarbeitet / alle">${d.done ? d.done + '/' : ''}${d.count}${d.done ? ' ✓' : ''}</span></span></button>`;
  }).join('') || '<div class="empty">Keine Ordner</div>';
}

let io;
function renderGrid() {
  const g = $('grid');
  if (!S.head) {
    g.innerHTML = `<div class="welcome"><h2>Sprites bündeln, bearbeiten, zurückspielen</h2>
      <p>Verbinde die App mit dem GitHub-Repo deines Spiels. Danach kannst du jedes Bild beschreiben und ausgewählte Bilder als ein Sheet exportieren.</p>
      <div class="steps"><div><b>1 · Auswählen</b>Ordner durchsuchen, Sprites anhaken, Beschreibungen pflegen.</div><div><b>2 · Bearbeiten</b>Sheet-PNG in Aseprite oder Photoshop bearbeiten, Raster unverändert lassen.</div><div><b>3 · Zurückspielen</b>Sheet und .json importieren, Änderungen prüfen, committen.</div></div>
      <button class="primary" id="welcomeConnect">Mit GitHub verbinden</button></div>`;
    $('welcomeConnect').onclick = openConnect;
    return;
  }
  const list = visible();
  const q = $('search').value.trim();
  const ga = $('fGebiet').value, ro = $('fRolle').value;
  const ft = [ga && areaName(ga), ro && (ro.startsWith('f:') ? FRAKTION[ro.slice(2)] || ro.slice(2) : ro.slice(2))].filter(Boolean).join(' · ');
  $('viewTitle').textContent = q ? `Suche: ${q}` + (ft ? ' · ' + ft : '') : $('onlySel').checked ? 'Auswahl' : ft || (S.cur || '/');
  if (io) io.disconnect();
  io = new IntersectionObserver((es) => {
    for (const e of es) if (e.isIntersecting) { io.unobserve(e.target); loadThumb(e.target); }
  }, { root: g, rootMargin: '300px' });
  const shown = list.slice(0, S.limit);
  g.innerHTML = shown.map((s) => {
    const d = desc(s.path);
    const chg = S.pendImg.has(s.path) || S.pendMeta.has(s.path);
    return `<div class="card${s.path === S.focus ? ' focus' : ''}${S.picked.has(s.path) ? ' picked' : ''}${d.ueberarbeitet ? ' done' : ''}" data-path="${esc(s.path)}">
      <input type="checkbox" aria-label="auswählen" ${S.picked.has(s.path) ? 'checked' : ''}>
      <button type="button" class="donebtn" title="Überarbeitet (antippen zum Umschalten)" aria-label="überarbeitet" aria-pressed="${d.ueberarbeitet}">✓</button>
      ${chg ? '<span class="dot" title="ungespeicherte Änderung"></span>' : ''}
      <div class="th check"><img class="px" alt=""></div>
      <div class="nm" title="${esc(s.path)}">${esc(s.name)}</div>
      <div class="ds ${d.beschreibung ? '' : 'none'}">${esc(d.beschreibung || 'keine Beschreibung')}</div></div>`;
  }).join('') + (list.length > shown.length ? `<button class="more" id="more">Weitere ${list.length - shown.length} anzeigen</button>` : '')
    + (list.length ? '' : '<div class="empty" style="grid-column:1/-1">Keine Sprites gefunden.</div>');
  g.querySelectorAll('.card').forEach((c) => io.observe(c));
  const more = $('more');
  if (more) more.onclick = () => { S.limit += MAX_CARDS; renderGrid(); };
}

async function loadThumb(card) {
  const p = card.dataset.path, img = card.querySelector('img');
  try {
    const pend = S.pendImg.get(p);
    img.src = pend ? (pend.url ||= await imgUrl(pend.img)) : await blobUrl(S.sprites.get(p).sha);
  } catch (e) { img.alt = '⚠'; img.title = e.message; }
}

function renderCounts() {
  $('selInfo').textContent = S.picked.size + ' ausgewählt';
  $('btnExport').disabled = !S.picked.size;
  $('btnEdit').disabled = !S.picked.size;
  const n = S.pendImg.size + S.pendMeta.size;
  $('pendCount').textContent = n;
  $('btnChanges').disabled = !n;
}

let zoom = 0;
async function renderDetail() {
  const el = $('detail');
  const s = S.focus && S.sprites.get(S.focus);
  if (!s) { el.innerHTML = '<div class="empty">Wähle ein Sprite, um es anzusehen und zu beschreiben.</div>'; return; }
  const d = desc(s.path);
  el.innerHTML = `<div class="dtop"><button class="back" id="dBack" aria-label="Detailansicht schließen">← Zurück</button><b class="dname" title="${esc(s.path)}">${esc(s.name)}</b>
    <label class="donetog"><input type="checkbox" id="dDone" ${d.ueberarbeitet ? 'checked' : ''}> Überarbeitet</label></div><div class="dbody"><div class="big check"><img class="px" id="dImg" alt=""></div>
    <div class="zoom" role="group" aria-label="Zoom">${[0, 1, 2, 4, 8].map((z) => `<button data-z="${z}" class="${z === zoom ? 'primary' : ''}">${z ? z + '×' : 'Einpassen'}</button>`).join('')}</div>
    <h2>${esc(s.name)}</h2><div class="path">${esc(s.path)}</div><div class="path" id="dSize"></div>
    <label for="dDesc">Beschreibung</label><textarea id="dDesc" placeholder="Was zeigt das Bild, wofür wird es benutzt?">${esc(d.beschreibung)}</textarea>
    <label for="dTags">Tags (durch Komma getrennt)</label><input type="text" id="dTags" value="${esc(d.tags.join(', '))}">
    ${isFigure(s.path) ? (() => { const fi = figInfo(s.path); return `<div class="cols">
      <div><label for="dRasse">Rasse</label><select id="dRasse">${RASSEN.map(([k, n]) => `<option value="${k}" ${k === fi.rasse ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div><label for="dAlter">Alter</label><select id="dAlter">${ALTER.map(([k, n]) => `<option value="${k}" ${k === fi.alter ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
      <p class="path" id="dZiel">${fi.hoehe ? `Zielhöhe ${fi.hoehe} px` : 'Keine feste Größe'}${d.rasse && d.alter ? '' : ' · aus dem Dateinamen vorgeschlagen'} · <a href="#" id="dSizes" style="color:var(--gold)">Größentabelle</a></p>`; })() : ''}
    <label class="row"><input type="checkbox" id="dPick" ${S.picked.has(s.path) ? 'checked' : ''}> Für das Sheet auswählen</label>
    <button id="dEdit">Mit Reglern bearbeiten</button>
    ${S.pendImg.has(s.path) || S.pendMeta.has(s.path) ? '<div class="pending"><p>Dieses Sprite hat ungespeicherte Änderungen.</p><button id="dRevert">Änderungen verwerfen</button></div>' : ''}</div>`;
  const im = $('dImg');
  const pend = S.pendImg.get(s.path);
  im.onload = () => {
    const fi = isFigure(s.path) ? figInfo(s.path) : null;
    $('dSize').textContent = im.naturalWidth + ' × ' + im.naturalHeight + ' px' + (fi?.hoehe && Math.abs(im.naturalHeight - fi.hoehe) > 2 ? ` · weicht von der Zielhöhe ${fi.hoehe} px ab` : '');
    if (zoom) { im.style.width = im.naturalWidth * zoom + 'px'; im.style.maxWidth = 'none'; im.style.maxHeight = 'none'; im.parentElement.style.overflow = 'auto'; }
    else { im.style.width = Math.min(im.naturalWidth * 10, 600) + "px"; }
  };
  try { im.src = pend ? (pend.url ||= await imgUrl(pend.img)) : await blobUrl(s.sha); } catch (e) { status(e.message, 'err'); }
  const upd = () => {
    setDesc(s.path, { beschreibung: $('dDesc').value, tags: $('dTags').value.split(',') });
    const card = document.querySelector(`.card[data-path="${CSS.escape(s.path)}"]`);
    if (card) {
      const nd = desc(s.path), ds = card.querySelector('.ds');
      ds.textContent = nd.beschreibung || 'keine Beschreibung';
      ds.classList.toggle('none', !nd.beschreibung);
      const has = S.pendImg.has(s.path) || S.pendMeta.has(s.path);
      const dot = card.querySelector('.dot');
      if (has && !dot) card.insertAdjacentHTML('afterbegin', '<span class="dot" title="ungespeicherte Änderung"></span>');
      if (!has && dot) dot.remove();
    }
    renderCounts();
  };
  $('dBack').onclick = closeDetail;
  if ($('dRasse')) {
    const updFig = () => { setDesc(s.path, { rasse: $('dRasse').value, alter: $('dAlter').value }); renderCounts(); renderDetail(); };
    $('dRasse').onchange = updFig; $('dAlter').onchange = updFig;
    $('dSizes').onclick = (e) => { e.preventDefault(); openSizes(); };
  }
  $('dDesc').oninput = upd; $('dTags').oninput = upd;
  $('dDesc').onchange = () => { buildDirs(); renderFolders(); };
  $('dPick').onchange = (e) => { togglePick(s.path, e.target.checked); };
  $('dDone').onchange = (e) => setDone(s.path, e.target.checked);
  $('dEdit').onclick = () => openEditor([s.path]);
  const rv = $('dRevert');
  if (rv) rv.onclick = () => { S.pendImg.delete(s.path); S.pendMeta.delete(s.path); buildDirs(); render(); };
  el.querySelectorAll('.zoom button').forEach((b) => (b.onclick = () => { zoom = +b.dataset.z; renderDetail(); }));
}

function closeDetail() {
  document.querySelector('.card.focus')?.classList.remove('focus');
  S.focus = null;
  $('detail').classList.remove('open');
  renderDetail();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && S.focus && !document.querySelector('dialog[open]')) closeDetail(); });

function openSizes() {
  const t = sizes();
  $('szBody').innerHTML = RASSEN.filter(([k]) => k !== 'frei').map(([k, n]) => `<tr><td>${n}</td>${[0, 1, 2].map((i) => `<td><input type="number" min="8" max="400" data-r="${k}" data-i="${i}" value="${t[k][i]}" aria-label="${n} ${ALTER[i][1]}"></td>`).join('')}</tr>`).join('');
  $('dlgSizes').showModal();
}
$('szSave').onclick = () => {
  const own = {};
  $('szBody').querySelectorAll('input').forEach((i) => { (own[i.dataset.r] ||= [...SIZES_DEFAULT[i.dataset.r]])[+i.dataset.i] = Math.max(8, Math.round(+i.value || 0)); });
  try { store?.setItem('gsm.sizes', JSON.stringify(own)); } catch {}
  $('dlgSizes').close(); renderDetail();
};
$('szReset').onclick = () => { try { store?.removeItem('gsm.sizes'); } catch {} openSizes(); };
$('szCancel').onclick = () => $('dlgSizes').close();
$('btnSizes').onclick = openSizes;

function togglePick(path, on) {
  if (on) S.picked.add(path); else S.picked.delete(path);
  const card = document.querySelector(`.card[data-path="${CSS.escape(path)}"]`);
  if (card) { card.classList.toggle('picked', on); card.querySelector('input').checked = on; }
  renderCounts();
}

// ---------- Ereignisse ----------
$('folders').onclick = (e) => {
  const b = e.target.closest('button[data-dir]');
  if (!b) return;
  S.cur = b.dataset.dir; S.limit = MAX_CARDS;
  $('search').value = ''; $('onlySel').checked = false; $('fGebiet').value = ''; $('fRolle').value = '';
  renderFolders(); renderGrid();
};
$('grid').onclick = (e) => {
  const c = e.target.closest('.card');
  if (!c) return;
  const p = c.dataset.path;
  if (e.target.closest('.donebtn')) { setDone(p, !desc(p).ueberarbeitet); return; }
  if (e.target.matches('input[type=checkbox]')) { togglePick(p, e.target.checked); if (p === S.focus) renderDetail(); return; }
  if (e.shiftKey || e.ctrlKey || e.metaKey) { togglePick(p, !S.picked.has(p)); return; }
  document.querySelector('.card.focus')?.classList.remove('focus');
  c.classList.add('focus');
  S.focus = p; renderDetail();
  $('detail').classList.add('open');
};
let searchT;
$('search').oninput = () => { clearTimeout(searchT); searchT = setTimeout(() => { S.limit = MAX_CARDS; renderGrid(); }, 200); };
$('onlyMissing').onchange = () => renderGrid();
$('fStatus').value = store?.getItem('gsm.status') || '';
$('fStatus').onchange = () => { try { store?.setItem('gsm.status', $('fStatus').value); } catch {} S.limit = MAX_CARDS; renderGrid(); renderFolders(); };
// Haken „überarbeitet“ setzen: Karte, Ordnerzähler und Detailansicht aktualisieren (Karte bleibt bis zum nächsten Neuaufbau sichtbar)
function setDone(p, on) {
  setDesc(p, { ueberarbeitet: on });
  const card = document.querySelector(`#grid .card[data-path="${CSS.escape(p)}"]`);
  if (card) {
    card.classList.toggle('done', on); card.querySelector('.donebtn')?.setAttribute('aria-pressed', on);
    const has = S.pendImg.has(p) || S.pendMeta.has(p), dot = card.querySelector('.dot');
    if (has && !dot) card.insertAdjacentHTML('afterbegin', '<span class="dot" title="ungespeicherte Änderung"></span>');
    if (!has && dot) dot.remove();
  }
  buildDirs(); renderFolders(); renderCounts();
  if (p === S.focus && $('dDone')) $('dDone').checked = on;
}
$('fGebiet').onchange = $('fRolle').onchange = () => { S.limit = MAX_CARDS; renderGrid(); };
$('onlySel').onchange = () => renderGrid();
$('btnSelAll').onclick = () => { visible().slice(0, S.limit).forEach((s) => S.picked.add(s.path)); renderGrid(); renderCounts(); };
$('btnSelNone').onclick = () => { S.picked.clear(); renderGrid(); renderCounts(); renderDetail(); };
window.addEventListener('beforeunload', (e) => { if (S.pendImg.size || S.pendMeta.size) { e.preventDefault(); e.returnValue = ''; } });

// ---------- Verbindung ----------
function openConnect() {
  const c = S.cfg;
  $('cfOwner').value = c.owner; $('cfRepo').value = c.repo; $('cfBranch').value = c.branch;
  $('cfRoot').value = c.root; $('cfToken').value = c.token; $('cfRemember').checked = c.remember;
  $('dlgConnect').showModal();
}
$('btnConnect').onclick = openConnect;
$('dlgConnect').addEventListener('close', async () => {
  if ($('dlgConnect').returnValue !== 'ok') return;
  Object.assign(S.cfg, {
    owner: $('cfOwner').value.trim(), repo: $('cfRepo').value.trim(), branch: $('cfBranch').value.trim(),
    root: $('cfRoot').value.trim().replace(/^\/+|\/+$/g, ''), token: $('cfToken').value.trim(), remember: $('cfRemember').checked,
  });
  saveCfg();
  await connect();
});
async function connect() {
  try { status('Lade Repository …', '', 0); await load(); status('Verbunden.', 'ok', 2000); }
  catch (e) { $('repoInfo').textContent = 'Nicht verbunden'; status('Fehler beim Laden: ' + e.message, 'err', 10000); }
}

// ---------- Export ----------
function layout(items, o) {
  const gap = o.gap;
  if (o.mode === 'grid') {
    const cw = Math.max(o.cellW || 0, ...items.map((i) => i.w));
    const ch = Math.max(o.cellH || 0, ...items.map((i) => i.h));
    const cols = o.cols || Math.max(1, Math.round(Math.sqrt(items.length * ch / cw)) || 1);
    const rows = Math.ceil(items.length / cols);
    const pos = items.map((it, k) => {
      const cx = gap + (k % cols) * (cw + gap), cy = gap + Math.floor(k / cols) * (ch + gap);
      const ox = o.align === 'tl' ? 0 : Math.floor((cw - it.w) / 2);
      const oy = o.align === 'tl' ? 0 : o.align === 'bc' ? ch - it.h : Math.floor((ch - it.h) / 2);
      return { x: cx + ox, y: cy + oy, cell: { x: cx, y: cy, w: cw, h: ch } };
    });
    return { W: gap + cols * (cw + gap), H: gap + rows * (ch + gap), pos, cw, ch, cols };
  }
  // Kompakt in Zeilen: nach Höhe sortiert, Reihenfolge im Manifest bleibt erhalten
  const area = items.reduce((s, i) => s + (i.w + gap) * (i.h + gap), 0);
  const maxW = Math.max(...items.map((i) => i.w));
  const target = Math.max(maxW + 2 * gap, Math.ceil(Math.sqrt(area * 1.15)));
  const order = items.map((_, k) => k).sort((a, b) => items[b].h - items[a].h || items[b].w - items[a].w);
  const pos = new Array(items.length);
  let x = gap, y = gap, rowH = 0, W = 0;
  for (const k of order) {
    const it = items[k];
    if (x + it.w + gap > target && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
    pos[k] = { x, y, cell: { x, y, w: it.w, h: it.h } };
    x += it.w + gap; rowH = Math.max(rowH, it.h); W = Math.max(W, x);
  }
  return { W, H: y + rowH + gap, pos };
}

let exData = null;
async function openExport() {
  const paths = [...S.picked].filter((p) => S.sprites.has(p)).sort((a, b) => a.localeCompare(b, 'de', { numeric: true }));
  if (!paths.length) return;
  status('Lade ' + paths.length + ' Bilder …', '', 0);
  try {
    const items = await Promise.all(paths.map(async (p) => {
      const pend = S.pendImg.get(p);
      const img = pend ? pend.img : await PNG.decode(await blob(S.sprites.get(p).sha));
      return { path: p, img, w: img.width, h: img.height, sha: S.sprites.get(p).sha, edited: !!pend };
    }));
    exData = { items };
    const dims = new Set(items.map((i) => i.w + '×' + i.h));
    $('exMode').value = dims.size === 1 ? 'grid' : 'rows';
    $('exGuide').checked = items.some((i) => figInfo(i.path).hoehe);
    const dirs = new Set(paths.map(dirOf));
    const name = (dirs.size === 1 ? baseOf([...dirs][0]) : 'sprites') + '_' + new Date().toLocaleDateString('sv').replaceAll('-', '');
    $('exName').value = 'sheet_' + name;
    $('status').style.display = 'none';
    updateExport();
    $('dlgExport').showModal();
  } catch (e) { status('Export fehlgeschlagen: ' + e.message, 'err', 10000); }
}
function exOpts() {
  return {
    mode: $('exMode').value, align: $('exAlign').value, gap: Math.max(0, +$('exGap').value || 0),
    cellW: +$('exCellW').value || 0, cellH: +$('exCellH').value || 0, cols: +$('exCols').value || 0,
  };
}
const GUIDE = [0, 255, 255];
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16));
const rgbHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
// Nearest-Neighbor-Skalierung (nur als Vorlage für die KI)
function scaleNN(img, w, h) {
  const out = PNG.blank(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((Math.floor(y * img.height / h)) * img.width + Math.floor(x * img.width / w)) * 4;
    out.data.set(img.data.subarray(i, i + 4), (y * w + x) * 4);
  }
  return out;
}
// Für die KI: jede Figur auf Zielhöhe, in einem Rahmen in Hilfsfarbe, auf einfarbigem Hintergrund
function guideItems(items) {
  return items.map((it) => {
    const fi = figInfo(it.path);
    const bb = PNG.bbox(it.img) || { x: 0, y: 0, w: it.w, h: it.h };
    let ref = PNG.crop(it.img, bb.x, bb.y, bb.w, bb.h);
    if (fi.hoehe) ref = scaleNN(ref, Math.max(1, Math.round(bb.w * fi.hoehe / bb.h)), fi.hoehe);
    const ih = fi.hoehe || ref.height;
    const pad = Math.max(3, Math.round(ih * 0.25)); // Platz für Waffen, Schwänze, Umhänge
    const iw = ref.width + 2 * pad;
    return { ...it, ref, fi, iw, ih, w: iw + 2, h: ih + 2 };
  });
}
async function updateExport() {
  const o = exOpts();
  const guide = $('exGuide').checked;
  document.querySelectorAll('.only-guide').forEach((e) => (e.hidden = !guide));
  $('exAlign').disabled = $('exCellW').disabled = $('exCellH').disabled = $('exCols').disabled = o.mode !== 'grid' || guide;
  if (guide) { o.mode = 'rows'; o.gap = Math.max(o.gap, 6); }
  const items = guide ? guideItems(exData.items) : exData.items;
  const L = layout(items, o);
  const sheet = PNG.blank(L.W, L.H);
  if (guide) {
    const bg = hexRgb($('exBg').value);
    for (let i = 0; i < sheet.data.length; i += 4) sheet.data.set([...bg, 255], i);
    items.forEach((it, k) => {
      const p = L.pos[k];
      // Rahmenlinie (1 px) um die Zielfläche
      for (let x = 0; x < it.w; x++) for (const y of [0, it.h - 1]) sheet.data.set([...GUIDE, 255], ((p.y + y) * L.W + p.x + x) * 4);
      for (let y = 0; y < it.h; y++) for (const x of [0, it.w - 1]) sheet.data.set([...GUIDE, 255], ((p.y + y) * L.W + p.x + x) * 4);
      it.inner = { x: p.x + 1, y: p.y + 1, w: it.iw, h: it.ih };
      it.rx = it.inner.x + Math.floor((it.iw - it.ref.width) / 2); it.ry = it.inner.y + it.ih - it.ref.height;
      // Vorlage deckend auf den Hintergrund (die KI sieht keine Transparenz)
      for (let y = 0; y < it.ref.height; y++) for (let x = 0; x < it.ref.width; x++) {
        const i = (y * it.ref.width + x) * 4;
        if (it.ref.data[i + 3] > 127) sheet.data.set([it.ref.data[i], it.ref.data[i + 1], it.ref.data[i + 2], 255], ((it.ry + y) * L.W + it.rx + x) * 4);
      }
    });
  } else items.forEach((it, k) => PNG.blit(it.img, 0, 0, it.w, it.h, sheet, L.pos[k].x, L.pos[k].y));
  exData.L = L; exData.sheet = sheet; exData.o = o; exData.guide = guide; exData.gitems = items;
  const edited = items.filter((i) => i.edited).length;
  $('exInfo').textContent = `${items.length} Sprites · Sheet ${L.W} × ${L.H} px` + (L.cw ? ` · Zelle ${L.cw} × ${L.ch}, ${L.cols} Spalten` : '') + (edited ? ` · ${edited} mit ungespeicherten Änderungen` : '');
  const url = await imgUrl(sheet);
  const z = Math.max(1, Math.min(4, Math.floor(700 / L.W)));
  $('exPreview').innerHTML = `<img class="px" src="${url}" style="width:${L.W * z}px" alt="Vorschau">`;
}
['exMode', 'exAlign', 'exCellW', 'exCellH', 'exCols', 'exGap', 'exGuide', 'exBg'].forEach((id) => ($(id).oninput = updateExport));
$('exSizes').onclick = () => openSizes();
$('btnExport').onclick = openExport;
$('exCancel').onclick = () => $('dlgExport').close();
$('exGo').onclick = async () => {
  const { L, sheet, o, guide } = exData;
  const items = exData.gitems;
  const fname = ($('exName').value.trim() || 'sheet').replace(/[\\/:*?"<>|]+/g, '_');
  const manifest = {
    format: SHEET_FORMAT,
    erstellt: new Date().toISOString(),
    bild: fname + '.png',
    quelle: { repo: S.cfg.owner + '/' + S.cfg.repo, branch: S.cfg.branch, commit: S.head },
    raster: { anordnung: o.mode, abstand: o.gap, ...(L.cw ? { zellbreite: L.cw, zellhoehe: L.ch, spalten: L.cols, ausrichtung: o.align } : {}), breite: L.W, hoehe: L.H,
      ...(guide ? { zielrahmen: true, hintergrund: $('exBg').value, hilfsfarbe: rgbHex(GUIDE) } : {}) },
    sprites: items.map((it, k) => {
      const d = desc(it.path), p = L.pos[k], fi = figInfo(it.path);
      const base = guide
        ? { pfad: it.path, x: it.rx, y: it.ry, breite: it.ref.width, hoehe: it.ref.height, zelle: { x: it.inner.x, y: it.inner.y, breite: it.inner.w, hoehe: it.inner.h },
          ziel: { x: it.inner.x, y: it.inner.y, breite: it.inner.w, hoehe: it.inner.h }, zielhoehe: fi.hoehe }
        : { pfad: it.path, x: p.x, y: p.y, breite: it.w, hoehe: it.h, zelle: { x: p.cell.x, y: p.cell.y, breite: p.cell.w, hoehe: p.cell.h } };
      return { ...base, blob: it.edited ? null : it.sha, beschreibung: d.beschreibung, tags: d.tags, ...(isFigure(it.path) ? { rasse: fi.rasse, alter: fi.alter } : {}) };
    }),
  };
  const json = JSON.stringify(manifest, null, 2);
  const png = await PNG.encode(sheet, { [PNG_KEY]: json });
  download(fname + '.png', new Blob([png], { type: 'image/png' }));
  rememberManifest(fname, json);
  setTimeout(() => download(fname + '.json', new Blob([json + '\n'], { type: 'application/json' })), 400);
  $('dlgExport').close();
  status('Sheet und Manifest heruntergeladen.', 'ok');
};
function download(name, b) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------- Import ----------
// Bild und Manifest getrennt wählen (auf Handys geht Mehrfachauswahl oft nicht)
// Exportierte Manifeste merkt sich der Browser, damit beim Import keine JSON-Datei gesucht werden muss.
// (Bilder aus Gemini kommen als JPG ohne Metadaten zurück, das eingebettete Manifest ist dann weg.)
const MAN_KEY = 'gsm.manifests', MAN_MAX = 30;
function storedManifests() { try { return JSON.parse(store?.getItem(MAN_KEY) || '[]'); } catch { return []; } }
function rememberManifest(name, json) {
  if (!store) return;
  let list = storedManifests().filter((m) => m.name !== name);
  list.unshift({ name, at: Date.now(), json });
  list = list.slice(0, MAN_MAX);
  // bei vollem Speicher ältere verwerfen
  while (list.length) { try { store.setItem(MAN_KEY, JSON.stringify(list)); break; } catch { list.pop(); } }
}
const pick = { png: null, json: null, stored: -1 };
function renderPick() {
  const list = storedManifests();
  $('pkPngName').textContent = pick.png ? pick.png.name : 'noch nicht gewählt';
  // Vorauswahl: Manifest, dessen Name im Bildnamen steckt, sonst das neueste
  if (pick.stored === -2 && list.length) {
    const n = (pick.png?.name || '').toLowerCase();
    const hit = list.findIndex((m) => n.includes(m.name.toLowerCase()));
    pick.stored = hit >= 0 ? hit : 0;
  }
  $('pkList').innerHTML = list.map((m, i) => {
    let cnt = '';
    try { cnt = JSON.parse(m.json).sprites.length + ' Sprites · '; } catch {}
    const d = new Date(m.at);
    return `<label class="row"><input type="radio" name="pkMan" value="${i}" ${!pick.json && pick.stored === i ? 'checked' : ''}> <span><b>${esc(m.name)}</b><br><span class="note">${cnt}exportiert ${esc(d.toLocaleDateString('de-DE'))} ${esc(d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }))}${i === 0 ? ' · neuestes' : ''}</span></span></label>`;
  }).join('') || '<p class="note">In diesem Browser wurde noch kein Sheet exportiert. Wähle die JSON-Datei.</p>';
  $('pkList').querySelectorAll('input[name=pkMan]').forEach((r) => (r.onchange = () => { pick.stored = +r.value; pick.json = null; renderPick(); }));
  $('pkJsonName').textContent = pick.json ? pick.json.name : list.length ? 'oder eine andere Datei wählen' : 'noch nicht gewählt (optional, wenn das Manifest im PNG steckt)';
  $('pkGo').disabled = !pick.png;
}
$('btnImport').onclick = () => { pick.png = pick.json = null; pick.stored = -2; renderPick(); $('dlgPick').showModal(); };
$('pkPng').onclick = () => $('filePng').click();
$('pkJson').onclick = () => $('fileJson').click();
$('filePng').onchange = (e) => { if (e.target.files[0]) { pick.png = e.target.files[0]; if (!pick.json) pick.stored = -2; } e.target.value = ''; renderPick(); };
$('fileJson').onchange = (e) => { if (e.target.files[0]) pick.json = e.target.files[0]; e.target.value = ''; renderPick(); };
$('pkCancel').onclick = () => $('dlgPick').close();
$('pkGo').onclick = () => {
  $('dlgPick').close();
  let json = pick.json;
  const m = !json && storedManifests()[pick.stored];
  if (m) json = new File([m.json], m.name + '.json', { type: 'application/json' });
  importFiles([pick.png, json].filter(Boolean));
};
let dragN = 0;
window.addEventListener('dragenter', (e) => { if (!S.head || !e.dataTransfer?.types.includes('Files')) return; dragN++; $('drop').style.display = 'flex'; });
window.addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('drop').style.display = 'none'; } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => { e.preventDefault(); dragN = 0; $('drop').style.display = 'none'; if (S.head) importFiles([...e.dataTransfer.files]); });

let imData = null;
async function importFiles(files) {
  try {
    const pngF = files.find((f) => /\.(png|jpe?g|webp)$/i.test(f.name) || /^image\//.test(f.type));
    const jsonF = files.find((f) => f !== pngF && (/\.json$/i.test(f.name) || /json|text/.test(f.type))) || files.find((f) => f !== pngF);
    if (!pngF) throw new Error('Bitte das Sheet-Bild wählen (und am besten die .json dazu).');
    status('Lese Sheet …', '', 0);
    const bytes = new Uint8Array(await pngF.arrayBuffer());
    const isPng = bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71;
    const sheet = isPng ? await PNG.decode(bytes) : await decodeOther(pngF);
    let man;
    if (jsonF) man = JSON.parse(await jsonF.text());
    else if (sheet.texts[PNG_KEY]) man = JSON.parse(sheet.texts[PNG_KEY]);
    else throw new Error('Kein Manifest gefunden. Wähle das PNG zusammen mit der passenden .json-Datei.');
    if (man.format !== SHEET_FORMAT || !Array.isArray(man.sprites)) throw new Error('Unbekanntes Manifest-Format.');
    const warn = [];
    const src = S.cfg.owner + '/' + S.cfg.repo;
    if (man.quelle?.repo && man.quelle.repo.toLowerCase() !== src.toLowerCase()) warn.push(`Das Sheet stammt aus ${man.quelle.repo}, verbunden ist ${src}.`);
    // Verlustbehaftet? JPG/WebP immer; PNG, wenn es keinen einzigen transparenten Pixel hat, obwohl das Raster Lücken hat
    let anyClear = false;
    for (let i = 3; i < sheet.data.length; i += 4) if (sheet.data[i] < 255) { anyClear = true; break; }
    const lossy = !isPng || (!anyClear && man.raster?.abstand > 0);
    const R = man.raster;
    const sized = !R || (R.breite === sheet.width && R.hoehe === sheet.height);
    // Passt das Seitenverhältnis noch zum Raster? Sonst wurde das Bild umgestaltet: Figuren frei erkennen
    const aspectOk = !R || Math.abs(sheet.width / sheet.height - R.breite / R.hoehe) / (R.breite / R.hoehe) < 0.03;
    if (lossy) warn.push(isPng ? 'Das Bild hat keine Transparenz mehr; der Hintergrund wird entfernt.' : `Das Bild ist ein ${/webp/i.test(pngF.type + pngF.name) ? 'WebP' : 'JPG'} ohne Transparenz und mit Kompressionsfehlern; es wird bereinigt. PNG ist besser.`);
    $('imClean').checked = lossy || !sized;
    $('imMode').value = R?.zielrahmen || !aspectOk ? 'rahmen' : 'raster';
    imData = { raw: sheet, man, warn, name: pngF.name, sized };
    $('imTitle').textContent = 'Sheet importieren';
    await buildImport();
    $('status').style.display = 'none';
    $('dlgImport').showModal();
    $('dlgImport').scrollTop = 0; requestAnimationFrame(() => { drawManual && $('imMode').value !== 'raster' && drawManual(); imBarSync(); });
  } catch (e) { status('Import fehlgeschlagen: ' + e.message, 'err', 10000); }
}

// Beschreibung aus dem Manifest; Rasse/Alter nur übernehmen, wenn sie vom Vorschlag abweichen oder schon gesetzt waren
function importDesc(sp) {
  const old = desc(sp.pfad);
  const keep = (v, saved, guess) => (v && (saved || v !== guess) ? v : saved || '');
  return {
    beschreibung: (sp.beschreibung || '').trim(), tags: (sp.tags || []).map(String).map((t) => t.trim()).filter(Boolean),
    rasse: keep(sp.rasse, old.rasse, guessRace(sp.pfad)), alter: keep(sp.alter, old.alter, guessAge(sp.pfad)), ueberarbeitet: old.ueberarbeitet,
  };
}

// ---------- Regler: global und pro Figur ----------
// Jeder Regler hat einen allgemeinen Wert (gespeichert) und optional einen eigenen Wert je Figur (b.set).
// Grau = unverändert (global: Standardwert, Figur: übernimmt den allgemeinen Wert). Bezeichnung antippen = zurücksetzen.
const nColors = (v) => Math.max(2, Math.round(2 ** (1 + 5 * v / 100)));
const SETS = [
  { g: 'Freistellen', id: 'cut', label: 'Freistellen', def: 50, step: 1, txt: (v) => `${v} · ` + (v < 35 ? 'schont die Figur' : v > 65 ? 'schneidet kräftig' : 'normal') },
  { g: 'Freistellen', id: 'unmix', label: 'JPG-Randsäume', def: 35, txt: (v) => (v >= 100 ? 'nur Farbe reinigen' : `ab ${v} % Hintergrund transparent`) },
  { g: 'Farbe', id: 'colors', label: 'Farbanzahl', def: 100, txt: (v) => (v >= 100 ? 'nicht reduziert' : `${nColors(v)} Farben`) },
  { g: 'Farbe', id: 'bright', label: 'Helligkeit', def: 50, txt: (v) => (v === 50 ? 'neutral' : (v > 50 ? '+' : '') + (v - 50) * 2 + ' %') },
  { g: 'Farbe', id: 'contrast', label: 'Kontrast', def: 50, txt: (v) => (v === 50 ? 'neutral' : (v > 50 ? '+' : '') + (v - 50) * 2 + ' %') },
  { g: 'Farbe', id: 'sat', label: 'Sättigung', def: 50, txt: (v) => (v === 0 ? 'grau' : v === 50 ? 'neutral' : (v > 50 ? '+' : '') + (v - 50) * 2 + ' %') },
  { g: 'Farbe', id: 'outline', label: 'Umriss', def: 0, txt: (v) => (v === 0 ? 'aus' : v < 40 ? 'Nachbarfarbe abgedunkelt' : v < 90 ? 'dunkel' : 'fast schwarz') },
  { g: 'Einpassen', id: 'fitTol', label: 'Toleranz', def: 50, txt: (v) => (v < 35 ? 'schont die Figur' : v > 65 ? 'schneidet kräftig' : 'normal') },
  { g: 'Einpassen', id: 'fitParts', label: 'Kleine Teile', def: 50, txt: (v) => (v === 0 ? 'nur Hauptteil' : v < 35 ? 'sehr nahe Teile' : v > 65 ? 'auch entfernte Teile' : 'nahe Teile') },
  { g: 'Einpassen', id: 'fitPad', label: 'Abstand', def: 15, txt: (v) => fitPadPx(v) + ' px' },
];
const SET = Object.fromEntries(SETS.map((d) => [d.id, d]));
const G = (() => {
  let o = {}; try { o = JSON.parse(localStorage.getItem('gsm.set') || '{}'); } catch {}
  // bis 2026-12-13i war die Farbanzahl standardmäßig reduziert (80 = 32 Farben); neuer Standard ist neutral
  if (!o._v) { if (o.colors === 80) delete o.colors; o._v = 2; try { localStorage.setItem('gsm.set', JSON.stringify(o)); } catch {} }
  return Object.fromEntries(SETS.map((d) => [d.id, o[d.id] ?? d.def])); })();
const saveG = () => { try { localStorage.setItem('gsm.set', JSON.stringify({ ...G, _v: 2 })); } catch {} };
const eff = (b, id) => b?.set?.[id] ?? G[id];
// Freistellen: unter 50 quadratisch (feiner im schonenden Bereich), darüber linear bis 2
const cutK = (b) => { const v = eff(b, 'cut'); return v < 50 ? (v / 50) ** 2 : v / 50; };
function fitPadPx(v) { const r = imData?.raw || { width: 900, height: 900 }; return Math.round(Math.max(r.width, r.height) * 0.03 * v / 100); }
const fitPad = (b) => fitPadPx(eff(b, 'fitPad'));
const fitK = (b) => eff(b, 'fitTol') / 50;
const fitParts = (b) => { const v = eff(b, 'fitParts') / 100; return { gap: 0.25 * v * v + 0.06 * v, part: v >= 1 ? 1 : 0.1 + 0.8 * v }; };
// Darstellungsoptionen für ein Sprite aus den (Figur-)Reglern
function renderOpt(b) {
  const o = eff(b, 'outline');
  return {
    // beim Bearbeiten vorhandener Sprites erst entmischen, wenn der Regler verändert wurde (sonst bleibt alles bitgenau)
    unmix: imData?.edit && eff(b, 'unmix') === SET.unmix.def ? null : eff(b, 'unmix') / 100, cover: 0.25 + 0.5 * (eff(b, 'cut') / 100), nearBg: 40 + 60 * cutK(b), cutK: cutK(b), colors: nColors(eff(b, 'colors')), colorsSet: eff(b, 'colors') !== SET.colors.def,
    adjust: { bright: (eff(b, 'bright') - 50) * 2.4, contrast: (eff(b, 'contrast') / 50) ** 1.3, sat: eff(b, 'sat') / 50 },
    outline: o > 0 ? [20, 12, 28] : null, outlineMix: 0.3 + 0.7 * o / 100,
  };
}
// Einen Regler bauen. scope: 'g' (allgemein) oder Blob-Index
function sliderRow(d, scope) {
  const el = document.createElement('div');
  el.className = 'srow'; el.dataset.id = d.id;
  el.innerHTML = `<button type="button" class="slabel" title="Antippen: ${scope === 'g' ? 'Standardwert' : 'allgemeinen Wert'} übernehmen">${esc(d.label)}</button><span class="sval"></span><input type="range" min="0" max="100" step="${d.step || 5}" aria-label="${esc(d.label)}">`;
  const inp = el.querySelector('input');
  const cur = () => (scope === 'g' ? G[d.id] : eff(imData.blobs[scope], d.id));
  const changed = () => (scope === 'g' ? G[d.id] !== d.def : imData.blobs[scope]?.set?.[d.id] != null);
  el.refresh = () => { const v = cur(); if (document.activeElement !== inp) inp.value = v; el.querySelector('.sval').textContent = d.txt(+inp.value); el.classList.toggle('grey', !changed()); };
  let t = null;
  const apply = (v) => {
    if (scope === 'g') { G[d.id] = v; saveG(); }
    else { const b = imData.blobs[scope]; b.set ||= {}; if (v == null) delete b.set[d.id]; else b.set[d.id] = v; }
    el.refresh();
    clearTimeout(t); t = setTimeout(() => settingChanged(d.id, scope), 150);
  };
  inp.oninput = () => apply(+inp.value);
  el.querySelector('.slabel').onclick = () => { if (scope === 'g') apply(d.def); else apply(null); inp.value = cur(); el.refresh(); };
  el.refresh();
  return el;
}
function sliderGroups(scope) {
  const box = document.createElement('div');
  box.className = 'sgroups';
  for (const g of [...new Set(SETS.map((d) => d.g))]) {
    const fs = document.createElement('div');
    fs.className = 'sgroup';
    fs.innerHTML = `<div class="sgh">${esc(g)}</div>`;
    for (const d of SETS.filter((d) => d.g === g)) fs.appendChild(sliderRow(d, scope));
    box.appendChild(fs);
  }
  return box;
}
const refreshSliders = () => document.querySelectorAll('#dlgImport .srow').forEach((el) => el.refresh?.());
let setBusy = false, setAgain = null;
async function settingChanged(id, scope) {
  if (!imData?.blobs && $('imMode').value !== 'raster') return;
  if (setBusy) { setAgain = [id, scope]; return; }
  setBusy = true;
  try {
    if (imData?.blobs && $('imMode').value !== 'raster') {
      const js = scope === 'g' ? imData.blobs.map((_, j) => j) : [scope];
      if (id === 'cut') { // neu freistellen, Rahmen bleiben
        ensureFrames();
        for (const j of js) { const b = imData.blobs[j]; if (scope === 'g' && b.set?.cut != null) continue; await refreeze(j, { x: b.fx, y: b.fy, w: b.fw, h: b.fh }, true); }
      } else if (id.startsWith('fit')) { // neu einpassen, wo schon eingepasst wurde (oder beim gewählten Rahmen)
        for (const j of js) { const b = imData.blobs[j]; if (scope === 'g' && (b.set?.[id] != null || !b.fitBase)) continue; await fitFrame(j, true); }
      }
    }
    await buildImport();
  } finally {
    setBusy = false;
    if (setAgain) { const a = setAgain; setAgain = null; settingChanged(...a); }
  }
}
// Zielhöhe eines Sprites: von Hand > feste Höhe > Manifest/Größentabelle; null = wie das alte Sprite
function targetH(sp, k) {
  const o = imData.hOver?.[k];
  if (o) return o;
  const mode = $('imSize').value;
  if (mode === 'fest') return Math.max(1, +$('imFixH').value || 0) || null;
  if (mode === 'orig') return null;
  return sp.zielhoehe ?? (isFigure(sp.pfad) ? heightFor(sp.rasse || figInfo(sp.pfad).rasse, sp.alter || figInfo(sp.pfad).alter) : null);
}
async function buildImport() {
  const { man, raw } = imData;
  const mode = $('imMode').value, free = mode !== 'raster';
  document.querySelectorAll('.only-raster').forEach((e) => (e.hidden = free));
  document.querySelectorAll('.only-free').forEach((e) => (e.hidden = !free));
  if (imData.blobMode !== mode) { imData.blobs = null; imData.blobMode = mode; imData.sel = imData.pend = imData.view = imData.cam = null; }
  const warn = [...imData.warn];
  let sheet = raw;
  if (!free) {
    if (!imData.sized) {
      imData.resampled ||= resample(raw, man.raster.breite, man.raster.hoehe);
      sheet = imData.resampled;
      warn.push(`Das Bild ist ${raw.width} × ${raw.height} px groß, exportiert wurde ${man.raster.breite} × ${man.raster.hoehe}. Es wird auf die Originalgröße umgerechnet.`);
    }
    imData.bg = bgColor(sheet, man);
  } else if (!imData.blobs) {
    const R = man.raster || {};
    const bgc = R.hintergrund ? { rgb: hexRgb(R.hintergrund), alpha: false } : null;
    const guide = R.hilfsfarbe ? hexRgb(R.hilfsfarbe) : null;
    imData.frameNote = '';
    if (mode === 'rahmen') {
      // Zielrahmen: bei unveränderter Bildgröße direkt aus dem Manifest, sonst im Bild suchen
      const withZiel = man.sprites.filter((sp) => sp.ziel);
      let frames = null;
      if (imData.sized && withZiel.length === man.sprites.length) frames = man.sprites.map((sp) => ({ inner: { x: sp.ziel.x, y: sp.ziel.y, w: sp.ziel.breite, h: sp.ziel.hoehe } }));
      else if (guide) {
        const ff = Blobs.findFrames(raw, guide).frames;
        if (ff.length === man.sprites.length) frames = ff;
        else imData.frameNote = `${ff.length} Zielrahmen gefunden, ${man.sprites.length} erwartet. Die Figuren werden stattdessen frei erkannt.`;
      }
      if (frames) {
        const bgFb = bgc || Blobs.borderBg(raw);
        imData.blobs = frames.map((f) => ({ ...Blobs.frameBlob(raw, f.inner, bgFb, guide, cutK(), !imData.edit || cutK() > 1, !!imData.edit), frameH: f.inner.h, fx: f.inner.x, fy: f.inner.y, fw: f.inner.w, fh: f.inner.h }));
        imData.assign = imData.sized ? man.sprites.map((_, k) => k) : Blobs.assign(man.sprites, frames.map((f) => ({ x: f.inner.x, y: f.inner.y, w: f.inner.w, h: f.inner.h })), raw, man.raster);
      }
    }
    if (!imData.blobs) {
      const fb = Blobs.findBlobs(raw, { bg: bgc || undefined, guide, expect: man.sprites.length, k: cutK(null) });
      imData.blobs = fb.blobs;
      // Bildmodelle ordnen Figuren gern neu an: nach Aussehen (und Reihenfolge) zuordnen
      const origs = await Promise.all(man.sprites.map(async (sp) => {
        const pend = S.pendImg.get(sp.pfad), cur = S.sprites.get(sp.pfad);
        try { return pend ? pend.img : cur?.sha ? await PNG.decode(await blob(cur.sha)) : null; } catch { return null; }
      }));
      imData.assign = Blobs.assignByLook(man.sprites, origs, fb.blobs, raw);
    }
    imData.blobUrls = await Promise.all(imData.blobs.map((b) => imgUrl(Blobs.blobImage(raw, b))));
    imData.bgc = bgc || Blobs.borderBg(raw); imData.guide = guide;
  }
  if (free) {
    const used = new Set(imData.assign.filter((i) => i >= 0));
    const what = imData.blobs[0]?.frameH ? 'Zielrahmen' : 'Figuren';
    warn.unshift((imData.frameNote ? imData.frameNote + ' ' : '') + `${imData.blobs.length} ${what} erkannt, ${man.sprites.length} Sprites im Manifest` + (imData.blobs.length - used.size ? `, ${imData.blobs.length - used.size} ohne Zuordnung` : '') + '. Bitte im Bild prüfen: Rahmen lassen sich verschieben und vergrößern.');
  }
  const grow = $('imGrow').checked, clean = $('imClean').checked;
  const fopt0 = { size: $('imSize').value, palette: $('imPal').value, bg: man.raster?.hintergrund ? hexRgb(man.raster.hintergrund) : null, unmixBg: imData.edit ? [255, 0, 255] : imData.bgc?.rgb || null };
  // Hintergrundreste innerhalb der Figur (eingeschlossene Flächen, Schatten in Hintergrundfarbe) immer entfernen – nicht beim Bearbeiten vorhandener Sprites
  if (!imData.edit && !imData.bgc?.alpha) fopt0.cleanBg = imData.bgc?.rgb || fopt0.bg;
  refreshSliders();
  const rows = [];
  for (const [k, sp] of man.sprites.entries()) {
    const r = { path: sp.pfad, notes: [], k };
    try {
      if (!sp.pfad || !/\.png$/i.test(sp.pfad)) throw new Error('ungültiger Pfad');
      if (free) {
        const cur = S.sprites.get(sp.pfad);
        const pend = S.pendImg.get(sp.pfad);
        const before = pend ? pend.img : cur?.sha ? await PNG.decode(await blob(cur.sha)) : null;
        r.before = before; r.isNew = !cur; r.baseSha = cur?.sha || null;
        if (cur && sp.blob && sp.blob !== cur.sha) { r.conflict = true; r.notes.push('Im Repo seit dem Export geändert'); }
        const bi = imData.assign[k];
        r.blob = bi;
        if (bi >= 0) {
          const fopt = { ...fopt0, ...renderOpt(imData.blobs[bi]) };
          const b = fopt.cleanBg ? Blobs.cleanBlob(raw, imData.blobs[bi], fopt.cleanBg, fopt.cutK) : imData.blobs[bi];
          const th = targetH(sp, k);
          if (th) r.img = Blobs.render(raw, b, before, { ...fopt, scale: th / b.h, trim: true });
          else if (fopt.size === 'ziel' && b.frameH && sp.ziel) r.img = Blobs.render(raw, b, before, { ...fopt, scale: sp.ziel.hoehe / b.frameH, trim: true });
          else r.img = Blobs.render(raw, b, before, { ...fopt, size: 'orig', target: { w: sp.breite, h: sp.hoehe } });
          if (th) r.notes.push(`Höhe ${th} px` + (imData.hOver?.[k] ? ' (von Hand)' : ''));
          r.imgChanged = !before || !PNG.same(before, r.img);
          r.notes.push(`${r.img.width} × ${r.img.height} px` + (before && (before.width !== r.img.width || before.height !== r.img.height) ? ` (vorher ${before.width} × ${before.height})` : ''));
        } else { r.imgChanged = false; r.notes.push('Keine Figur zugeordnet, Bild bleibt unverändert'); }
        if (r.isNew) r.notes.push('Neue Datei');
        r.desc = importDesc(sp);
        r.oldDesc = desc(sp.pfad);
        r.descChanged = !sameDesc(r.desc, r.oldDesc);
        rows.push(r);
        continue;
      }
      let x = sp.x, y = sp.y, w = sp.breite, h = sp.hoehe;
      if (grow && sp.zelle) {
        const c = sp.zelle;
        const cell = PNG.crop(sheet, c.x, c.y, Math.min(c.breite, sheet.width - c.x), Math.min(c.hoehe, sheet.height - c.y));
        const bb = PNG.bbox(cell);
        if (bb) {
          const x0 = Math.min(x, c.x + bb.x), y0 = Math.min(y, c.y + bb.y);
          const x1 = Math.max(x + w, c.x + bb.x + bb.w), y1 = Math.max(y + h, c.y + bb.y + bb.h);
          if (x0 !== x || y0 !== y || x1 !== x + w || y1 !== y + h) r.notes.push(`Größe ${w}×${h} → ${x1 - x0}×${y1 - y0}` + (x0 < x || y0 < y ? ', Ursprung verschoben' : ''));
          x = x0; y = y0; w = x1 - x0; h = y1 - y0;
        }
      }
      if (x < 0 || y < 0 || x + w > sheet.width || y + h > sheet.height) throw new Error('liegt außerhalb des Bildes');
      r.img = PNG.crop(sheet, x, y, w, h);
      const cur = S.sprites.get(sp.pfad);
      if (clean) {
        const orig = S.pendImg.get(sp.pfad)?.img || (cur?.sha ? await PNG.decode(await blob(cur.sha)) : null);
        const ox = orig ? sp.x - x : 0, oy = orig ? sp.y - y : 0; // Lage des Originals im Ausschnitt
        r.img = cleanSprite(r.img, orig, ox, oy, imData.bg);
      }
      r.isNew = !cur;
      r.baseSha = cur?.sha || null;
      if (cur && sp.blob && sp.blob !== cur.sha) { r.conflict = true; r.notes.push('Im Repo seit dem Export geändert'); }
      const pend = S.pendImg.get(sp.pfad);
      const before = pend ? pend.img : cur ? await PNG.decode(await blob(cur.sha)) : null;
      r.before = before;
      r.imgChanged = !before || !PNG.same(before, r.img);
      if (r.imgChanged && before && before.width === r.img.width && before.height === r.img.height) {
        let n = 0;
        for (let i = 0; i < before.data.length; i += 4) {
          const A = before.data, B = r.img.data;
          if (A[i + 3] !== B[i + 3] || (A[i + 3] && (A[i] !== B[i] || A[i + 1] !== B[i + 1] || A[i + 2] !== B[i + 2]))) n++;
        }
        r.notes.push(n + ' Pixel geändert' + (clean && n < 30 ? ' (bei JPG evtl. nur Kompressionsfehler, Vorschau prüfen)' : ''));
      }
      if (r.isNew) r.notes.push('Neue Datei');
      const nd = importDesc(sp);
      r.desc = nd;
      r.oldDesc = desc(sp.pfad);
      r.descChanged = !sameDesc(nd, r.oldDesc);
    } catch (e) { r.error = e.message; }
    rows.push(r);
  }
  imData.rows = rows;
  const changed = rows.filter((r) => !r.error && (r.imgChanged || r.descChanged));
  const errs = rows.filter((r) => r.error);
  $('imInfo').innerHTML = esc(`${imData.name}: ${rows.length} Sprites im Manifest, ${changed.length} geändert, ${rows.length - changed.length - errs.length} unverändert` + (errs.length ? `, ${errs.length} fehlerhaft` : '') + '.')
    + warn.map((w) => `<br><span style="color:var(--gold)">${esc(w)}</span>`).join('');
  const list = free ? rows : [...changed, ...errs];
  const urls = await Promise.all(list.map(async (r) => [r.before ? await imgUrl(r.before) : '', r.img ? await imgUrl(r.img) : '']));
  imData.afterUrl = new Map(list.map((r, i) => [r.k, { url: urls[i][1], img: r.img }]));
  $('imList').innerHTML = list.map((r, k) => {
    const i = rows.indexOf(r);
    const what = [r.imgChanged && 'Bild', r.descChanged && 'Beschreibung'].filter(Boolean).join(' + ');
    const on = !r.error && (r.imgChanged || r.descChanged);
    return `<div class="it"><input type="checkbox" data-i="${i}" ${r.error ? 'disabled' : on ? 'checked' : ''} aria-label="übernehmen">
      <div class="pv check">${urls[k][0] ? `<img class="px" src="${urls[k][0]}" alt="vorher">` : ''}</div><span>→</span>
      <div class="pv check">${urls[k][1] ? `<img class="px" src="${urls[k][1]}" alt="nachher">` : ''}</div>
      <div class="t"><b>${esc(r.path)}</b>${r.error ? `<span class="w">Fehler: ${esc(r.error)}</span>` : `<span>${esc(what || 'unverändert')}</span>`}
      ${r.notes.map((n) => `<br><span class="w">${esc(n)}</span>`).join('')}
      ${r.descChanged ? `<span class="old ds">${esc(r.oldDesc.beschreibung || '(leer)')}</span><span class="ds" title="${esc(r.desc.beschreibung)}">${esc(r.desc.beschreibung || '(leer)')}${r.desc.tags.length ? ' · ' + esc(r.desc.tags.join(', ')) : ''}</span>` : ''}
      ${r.error ? '' : `<label class="donetog small"><input type="checkbox" data-done="${i}" ${on ? 'checked' : 'disabled'}> Überarbeitet</label>`}</div></div>`;
  }).join('') || '<div class="empty">Keine Änderungen gegenüber dem Repo gefunden.</div>';
  // „Überarbeitet“ gilt nur für Sprites, die übernommen werden: folgt dem Übernehmen-Haken
  $('imList').querySelectorAll('input[data-i]').forEach((cb) => (cb.onchange = () => { const d = $('imList').querySelector(`input[data-done="${cb.dataset.i}"]`); if (d) { d.disabled = !cb.checked; d.checked = cb.checked; } }));
  $('imGo').disabled = !changed.length;
  // Zeile antippen: Rahmen der Figur im Bild wählen
  if (free) $('imList').querySelectorAll('.it').forEach((el) => (el.onclick = (e) => {
    if (e.target.closest('input, label')) return;
    const r = rows[+el.querySelector('input').dataset.i];
    if (r.blob >= 0) { imData.sel = r.blob; imData.pend = null; } else { imData.pend = r.k; imData.sel = null; }
    drawManual(); $('imCanvas').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }));
  // Erkannte Figuren als Übersicht
  if (free) drawManual();
}
$('imGrow').onchange = () => buildImport();

const ICON = {
  expand: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  shrink: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
};
// ---------- Rahmen bearbeiten ----------
// Jede erkannte Figur hat einen Rahmen (fx, fy, fw, fh in Bildpixeln). Rahmen lassen sich verschieben und
// an Kanten und Ecken ziehen; danach wird die Figur im neuen Rahmen neu freigestellt. Neue Rahmen gibt es
// nur für Sprites, zu denen keine Figur gefunden wurde. Zoomen: zwei Finger, Strg + Mausrad oder die Knöpfe.
let ed = null; // laufende Geste
const ptrs = new Map(); // aktive Finger/Zeiger für Pinch-Zoom
function framePad() { const r = imData.raw; return Math.max(2, Math.round(Math.min(r.width, r.height) / 100)); }

function ensureFrames() {
  const { raw } = imData, p = framePad();
  for (const b of imData.blobs) if (b.fw == null) {
    b.fx = Math.max(0, b.x - p); b.fy = Math.max(0, b.y - p);
    b.fw = Math.min(raw.width, b.x + b.w + p) - b.fx; b.fh = Math.min(raw.height, b.y + b.h + p) - b.fy;
  }
}
const ownerOf = (j) => imData.assign.indexOf(j);
const isFull = () => $('imStage').classList.contains('full');
function contentView() {
  const { raw } = imData;
  let x0 = raw.width, y0 = raw.height, x1 = 0, y1 = 0;
  for (const b of imData.blobs) { x0 = Math.min(x0, b.fx); y0 = Math.min(y0, b.fy); x1 = Math.max(x1, b.fx + b.fw); y1 = Math.max(y1, b.fy + b.fh); }
  const m = Math.round(Math.max(raw.width, raw.height) * 0.04);
  return x1 > x0 ? { x: Math.max(0, x0 - m), y: Math.max(0, y0 - m), w: Math.min(raw.width, x1 + m) - Math.max(0, x0 - m), h: Math.min(raw.height, y1 + m) - Math.max(0, y0 - m) } : { x: 0, y: 0, w: raw.width, h: raw.height };
}
// Kamera: s = Bildschirmpixel je Bildpixel, (x, y) = Bildpunkt oben links
function clampCam() {
  const c = imData.cam, cv = $('imCanvas'), { raw } = imData;
  c.s = Math.min(c.s0 * 12, Math.max(c.s0, c.s));
  const vw = cv.width / c.s, vh = cv.height / c.s;
  const V = imData.view;
  const minX = Math.min(V.x, raw.width - vw), maxX = Math.max(V.x + V.w - vw, 0);
  const minY = Math.min(V.y, raw.height - vh), maxY = Math.max(V.y + V.h - vh, 0);
  c.x = Math.min(Math.max(c.x, Math.min(minX, maxX)), Math.max(minX, maxX));
  c.y = Math.min(Math.max(c.y, Math.min(minY, maxY)), Math.max(minY, maxY));
}
function resetCam() { imData.cam = null; drawManual(); }
function zoomAt(factor, sx, sy) {
  const c = imData.cam, ix = c.x + sx / c.s, iy = c.y + sy / c.s;
  c.s *= factor; clampCam();
  c.x = ix - sx / c.s; c.y = iy - sy / c.s; clampCam();
  drawManual();
}
function drawManual() {
  const { raw, man } = imData;
  ensureFrames();
  if (imData.sel != null && imData.sel >= imData.blobs.length) imData.sel = null;
  const cv = $('imCanvas'), stage = $('imStage');
  // Figurbereich zuerst: im Vollbild bestimmt er, wie viel Platz das Bild bekommt
  const fpOn = imData.sel != null && !ed?.pinch;
  $('imFitPanel').hidden = !fpOn;
  if (fpOn) buildPanel(imData.sel);
  if (!imData.view) imData.view = contentView();
  const V = imData.view;
  // Größe der Zeichenfläche: Inhalt in voller Breite, im Vollbild der ganze Bildschirm
  let W, H;
  if (isFull()) { W = cv.clientWidth || innerWidth; H = cv.clientHeight || innerHeight; }
  else {
    const bw = stage.parentElement.clientWidth || 700;
    const s0 = Math.min(4, bw / V.w, Math.max(320, innerHeight * 0.8) / V.h);
    W = Math.round(V.w * s0); H = Math.round(V.h * s0);
  }
  if (cv.width !== W || cv.height !== H || !imData.cam) {
    cv.width = W; cv.height = H;
    const s0 = Math.min(W / V.w, H / V.h);
    const keep = imData.cam;
    imData.cam = { s0, s: s0, x: V.x - (W / s0 - V.w) / 2, y: V.y - (H / s0 - V.h) / 2 };
    if (keep && keep.s > keep.s0 * 1.01) { // Zoom beim Umbauen erhalten
      const cx = keep.x + (W / keep.s) / 2, cy = keep.y + (H / keep.s) / 2, z = keep.s / keep.s0;
      imData.cam.s = s0 * z; imData.cam.x = cx - W / imData.cam.s / 2; imData.cam.y = cy - H / imData.cam.s / 2;
    }
  }
  clampCam();
  const cam = imData.cam, f = cam.s;
  imData.cf = f;
  if (!imData.rawCanvas) {
    const c = document.createElement('canvas'); c.width = raw.width; c.height = raw.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(raw.data.buffer.slice(raw.data.byteOffset, raw.data.byteOffset + raw.data.byteLength)), raw.width, raw.height), 0, 0);
    imData.rawCanvas = c;
  }
  const g = cv.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.fillStyle = '#14121c'; g.fillRect(0, 0, cv.width, cv.height);
  g.save(); g.translate(-cam.x * f, -cam.y * f);
  g.drawImage(imData.rawCanvas, 0, 0, raw.width * f, raw.height * f);
  g.font = '600 11px Inter, sans-serif';
  const draw = (j) => {
    const b = imData.blobs[j], o = ownerOf(j), sel = imData.sel === j;
    const x = b.fx * f, y = b.fy * f, w = b.fw * f, h = b.fh * f;
    g.strokeStyle = sel ? '#7ed99a' : o >= 0 ? '#f0b94a' : '#d8d2e8';
    g.lineWidth = sel ? 2.5 : 1.5;
    g.setLineDash(o >= 0 ? [] : [4, 3]);
    g.strokeRect(x + 0.5, y + 0.5, w, h);
    g.setLineDash([]);
    const label = o >= 0 ? baseOf(man.sprites[o].pfad).replace(/\.png$/i, '') : imData.pend != null ? 'antippen: zuordnen' : 'frei';
    const tw = sel ? g.measureText(label).width + 8 : Math.min(g.measureText(label).width + 8, Math.max(w, 24)), ly = y - 15 < cam.y * f ? y : y - 15;
    g.save(); g.beginPath(); g.rect(x, ly, tw, 15); g.clip();
    g.fillStyle = sel ? '#1d3b27ee' : '#14121cdd'; g.fillRect(x, ly, tw, 15);
    g.fillStyle = '#fff'; g.fillText(label, x + 4, ly + 11); g.restore();
    if (sel && !ed?.pinch) for (const [hx, hy] of handles(b)) { g.fillStyle = '#7ed99a'; g.fillRect(hx * f - 5, hy * f - 5, 10, 10); }
  };
  imData.blobs.forEach((_, j) => { if (j !== imData.sel) draw(j); });
  if (imData.sel != null) draw(imData.sel);
  if (ed?.kind === 'new') { g.strokeStyle = '#7ed99a'; g.lineWidth = 2; g.setLineDash([4, 3]); const r = normRect(ed); g.strokeRect(r.x * f, r.y * f, r.w * f, r.h * f); g.setLineDash([]); }
  g.restore();
  // Symbole am gewählten Rahmen
  const fb = $('imFrameBtns');
  if (imData.sel != null && !ed) {
    const b = imData.blobs[imData.sel], k = cv.getBoundingClientRect().width / cv.width || 1;
    const left = cv.offsetLeft + Math.min(cv.width - 40, Math.max(0, (b.fx + b.fw - cam.x) * f + 6)) * k, top = cv.offsetTop + Math.min(cv.height - 80, Math.max(0, (b.fy - cam.y) * f)) * k;
    fb.style.left = left + 'px'; fb.style.top = top + 'px'; fb.hidden = false;
  } else fb.hidden = true;
  $('imZoomTxt').textContent = Math.round(cam.s / cam.s0 * 100) + ' %';
  drawSide();
}
function handles(b) {
  const { fx: x, fy: y, fw: w, fh: h } = b;
  return [[x, y, 'nw'], [x + w / 2, y, 'n'], [x + w, y, 'ne'], [x + w, y + h / 2, 'e'], [x + w, y + h, 'se'], [x + w / 2, y + h, 's'], [x, y + h, 'sw'], [x, y + h / 2, 'w']];
}
function normRect(d) {
  return { x: Math.round(Math.min(d.x0, d.x1)), y: Math.round(Math.min(d.y0, d.y1)), w: Math.round(Math.abs(d.x1 - d.x0)), h: Math.round(Math.abs(d.y1 - d.y0)) };
}
// Leiste unter dem Bild: fehlende Sprites und der gewählte Rahmen
function drawSide() {
  const { man } = imData;
  const missing = man.sprites.map((sp, k) => k).filter((k) => imData.assign[k] < 0);
  if (imData.pend != null && imData.assign[imData.pend] >= 0) imData.pend = null;
  $('imMissing').innerHTML = missing.length
    ? `<span>Ohne Figur:</span>` + missing.map((k) => `<button type="button" class="chip${imData.pend === k ? ' on' : ''}" data-k="${k}">${esc(baseOf(man.sprites[k].pfad))}</button>`).join('')
      + (imData.pend != null ? `<span class="hint">Jetzt eine freie Figur antippen oder im Bild einen Rahmen um die Figur ziehen.</span>` : '')
    : '<span>Alle Sprites haben eine Figur.</span>';
  $('imMissing').querySelectorAll('.chip').forEach((c) => (c.onclick = () => { imData.pend = imData.pend === +c.dataset.k ? null : +c.dataset.k; imData.sel = null; drawManual(); }));
  $('imHint').hidden = imData.sel != null;
}
// Bereich der gewählten Figur: Vorschau, Zuordnung, Höhe und eigene Regler
function buildPanel(j) {
  const { man } = imData;
  const o = ownerOf(j), key = j + ':' + o;
  const body = $('fpBody');
  if (imData.panelKey !== key) {
    imData.panelKey = key;
    const th = o >= 0 ? targetH(man.sprites[o], o) : null;
    body.innerHTML = `<div class="fprow"><label for="imSelK">Figur gehört zu</label><select id="imSelK"><option value="-1">niemandem</option>${man.sprites.map((sp, k) => `<option value="${k}" ${k === o ? 'selected' : ''}>${esc(baseOf(sp.pfad))}</option>`).join('')}</select><button type="button" id="imAssignTo">Zuordnen zu …</button></div>
      ${o >= 0 ? `<div class="fprow"><label for="imSelH">Höhe</label><input type="number" id="imSelH" min="4" max="512" value="${th || ''}" placeholder="alt"><span class="hint">px</span></div>` : ''}
      <p class="hint">Eigene Werte nur für diese Figur. Grau = allgemeiner Wert, Bezeichnung antippen = zurück zum allgemeinen Wert.</p>`;
    body.appendChild(sliderGroups(j));
    $('fpTitle').textContent = o >= 0 ? baseOf(man.sprites[o].pfad) : 'Freie Figur';
    if ($('imSelH')) $('imSelH').onchange = () => { (imData.hOver ||= {})[o] = Math.max(4, Math.round(+$('imSelH').value)) || null; buildImport(); };
    $('imAssignTo').onclick = () => openAssign(j);
    $('imSelK').onchange = () => {
      const v = +$('imSelK').value;
      imData.assign.forEach((b, k) => { if (b === j) imData.assign[k] = -1; });
      if (v >= 0) imData.assign[v] = j;
      buildImport();
    };
  } else body.querySelectorAll('.srow').forEach((el) => el.refresh?.());
  const a = imData.afterUrl?.get(o);
  $('fpPrev').innerHTML = a?.url ? `<img class="px" src="${a.url}" alt="Vorschau" style="height:${Math.min(160, a.img.height * 3)}px"><span>${a.img.width} × ${a.img.height} px</span>` : '<span class="hint">Freie Figur: erst einem Sprite zuordnen</span>';
}
function deleteFrame(j) {
  imData.blobs.splice(j, 1); imData.blobUrls.splice(j, 1);
  imData.assign = imData.assign.map((a) => (a === j ? -1 : a > j ? a - 1 : a));
  imData.sel = null; buildImport();
}
// Rahmen auf die Umrisse der Figur bringen: Nachbarteile am Rand verwerfen; ist die Figur selbst
// angeschnitten, den Rahmen dort erweitern, bis sie ganz drin ist.
async function fitFrame(j, quiet) {
  const { raw } = imData;
  let b = imData.blobs[j];
  // Ausgangsrahmen merken: Regler-Änderungen passen immer wieder von hier aus ein
  b.fitBase ||= { fx: b.fx, fy: b.fy, fw: b.fw, fh: b.fh };
  const base = b.fitBase;
  if (await refreeze(j, { x: base.fx, y: base.fy, w: base.fw, h: base.fh }, true, true) === false) { status('Im Rahmen wurde keine Figur gefunden. Toleranz kleiner stellen?', 'err', 4000); return; }
  b = imData.blobs[j];
  for (let it = 0; it < 6; it++) {
    const t = { l: b.x <= b.fx + 1, r: b.x + b.w >= b.fx + b.fw - 1, o: b.y <= b.fy + 1, u: b.y + b.h >= b.fy + b.fh - 1 };
    if (!t.l && !t.r && !t.o && !t.u) break;
    const gx = Math.round(b.w * 0.25) + 4, gy = Math.round(b.h * 0.25) + 4;
    const x0 = Math.max(0, b.fx - (t.l ? gx : 0)), y0 = Math.max(0, b.fy - (t.o ? gy : 0));
    const x1 = Math.min(raw.width, b.fx + b.fw + (t.r ? gx : 0)), y1 = Math.min(raw.height, b.fy + b.fh + (t.u ? gy : 0));
    if (x1 - x0 === b.fw && y1 - y0 === b.fh) break; // Bildrand erreicht
    if (await refreeze(j, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, true, true) === false) break;
    b = imData.blobs[j];
  }
  const p = fitPad(b);
  Object.assign(b, { fx: Math.max(0, b.x - p), fy: Math.max(0, b.y - p) });
  b.fw = Math.min(raw.width, b.x + b.w + p) - b.fx; b.fh = Math.min(raw.height, b.y + b.h + p) - b.fy;
  b.manual = true;
  if (!quiet) await buildImport();
}
async function refreeze(j, rect, keep, fit) {
  const { raw } = imData;
  const r = { x: Math.max(0, rect.x), y: Math.max(0, rect.y) };
  r.w = Math.min(raw.width, rect.x + rect.w) - r.x; r.h = Math.min(raw.height, rect.y + rect.h) - r.y;
  if (r.w < 4 || r.h < 4) return false;
  const ob = j != null ? imData.blobs[j] : null;
  const kk = fit ? fitK(ob) : cutK(ob);
  let b = Blobs.frameBlob(raw, r, imData.bgc, imData.guide, kk, !imData.edit || kk > 1, !!imData.edit && !fit);
  // beim Neu-Freistellen nur die Teile behalten, die zur bisherigen Figur gehören
  if (keep && j != null && b.n && !fit) b = Blobs.keepLinked(b, imData.blobs[j]);
  // angeschnittene Nachbarn im Rahmen verwerfen
  if (b.n && (fit || !imData.edit)) b = Blobs.mainOnly(b, r, fit ? fitParts(ob) : {});
  if (!b.n) { if (!keep) status('In diesem Rahmen ist keine Figur (nur Hintergrund).', 'err', 5000); return false; }
  Object.assign(b, { fx: r.x, fy: r.y, fw: r.w, fh: r.h, manual: keep ? imData.blobs[j].manual : true });
  if (j != null && imData.blobs[j].frameH) b.frameH = imData.blobs[j].frameH;
  if (j != null && keep && imData.blobs[j].fitBase) b.fitBase = imData.blobs[j].fitBase;
  if (j != null && imData.blobs[j].set) b.set = imData.blobs[j].set; // Figur-Regler bleiben
  const url = await imgUrl(Blobs.blobImage(raw, b));
  if (j == null) { imData.blobs.push(b); imData.blobUrls.push(url); return imData.blobs.length - 1; }
  imData.blobs[j] = b; imData.blobUrls[j] = url; return j;
}
{
  const cv = $('imCanvas');
  const scr = (e) => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  const pos = (e) => { const [sx, sy] = scr(e), c = imData.cam; return [sx / c.s + c.x, sy / c.s + c.y]; };
  const hitR = (e) => (e.pointerType === 'touch' ? 18 : 9) / imData.cf * (cv.width / cv.getBoundingClientRect().width);
  const pinchInfo = () => { const [a, b] = [...ptrs.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, mx: (a[0] + b[0]) / 2, my: (a[1] + b[1]) / 2 }; };
  cv.addEventListener('pointerdown', (e) => {
    if (!imData?.raw || !imData.blobs) return;
    try { cv.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
    ptrs.set(e.pointerId, scr(e));
    if (ptrs.size === 2) { // zweiter Finger: laufende Geste abbrechen, Pinch beginnen
      if (ed?.start) Object.assign(imData.blobs[ed.j], ed.start);
      const p = pinchInfo(), c = imData.cam;
      ed = { pinch: true, d0: p.d, mx0: p.mx, my0: p.my, s0: c.s, ix: c.x + p.mx / c.s, iy: c.y + p.my / c.s };
      drawManual(); return;
    }
    if (ptrs.size > 2) return;
    const [x, y] = pos(e), R = hitR(e);
    const inside = (b) => x >= b.fx && x <= b.fx + b.fw && y >= b.fy && y <= b.fy + b.fh;
    let hit = null;
    if (imData.sel != null) {
      const b = imData.blobs[imData.sel];
      const h = handles(b).find(([hx, hy]) => Math.abs(hx - x) <= R && Math.abs(hy - y) <= R);
      if (h) hit = { kind: 'size', j: imData.sel, h: h[2] };
      else if (inside(b)) hit = { kind: 'move', j: imData.sel };
    }
    if (!hit) {
      const js = imData.blobs.map((b, j) => j).filter((j) => inside(imData.blobs[j])).sort((a, c) => imData.blobs[a].fw * imData.blobs[a].fh - imData.blobs[c].fw * imData.blobs[c].fh);
      if (js.length) {
        const j = js[0];
        if (imData.pend != null && ownerOf(j) < 0) { imData.assign[imData.pend] = j; imData.pend = null; imData.sel = j; ptrs.clear(); buildImport(); return; }
        imData.sel = j; hit = { kind: 'move', j };
      } else if (imData.pend != null) hit = { kind: 'new' };
      else hit = { kind: 'pan', cx: imData.cam.x, cy: imData.cam.y, ssx: scr(e)[0], ssy: scr(e)[1] };
    }
    const b = hit.j != null ? imData.blobs[hit.j] : null;
    ed = { ...hit, sx: x, sy: y, x0: x, y0: y, x1: x, y1: y, start: b && { fx: b.fx, fy: b.fy, fw: b.fw, fh: b.fh }, moved: false };
    drawManual();
  });
  cv.addEventListener('pointermove', (e) => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, scr(e));
    if (ed?.pinch) {
      if (ptrs.size < 2) return;
      const p = pinchInfo(), c = imData.cam;
      c.s = ed.s0 * p.d / ed.d0; clampCam();
      c.x = ed.ix - p.mx / c.s; c.y = ed.iy - p.my / c.s; clampCam();
      drawManual(); return;
    }
    const [x, y] = imData?.raw && imData.cam ? pos(e) : [0, 0];
    if (!ed) {
      if (imData?.sel != null && e.pointerType === 'mouse') {
        const R = hitR(e), h = handles(imData.blobs[imData.sel]).find(([hx, hy]) => Math.abs(hx - x) <= R && Math.abs(hy - y) <= R);
        cv.style.cursor = h ? h[2] + '-resize' : 'default';
      } else cv.style.cursor = imData?.pend != null ? 'crosshair' : 'default';
      return;
    }
    if (ed.kind === 'pan') {
      const [sx, sy] = scr(e), c = imData.cam;
      if (Math.abs(sx - ed.ssx) + Math.abs(sy - ed.ssy) > 3) ed.moved = true;
      c.x = ed.cx - (sx - ed.ssx) / c.s; c.y = ed.cy - (sy - ed.ssy) / c.s; clampCam(); drawManual(); return;
    }
    ed.x1 = x; ed.y1 = y;
    const dx = x - ed.sx, dy = y - ed.sy;
    if (Math.abs(dx) + Math.abs(dy) > 1) ed.moved = true;
    if (ed.kind !== 'new') {
      const b = imData.blobs[ed.j], s = ed.start;
      let { fx, fy, fw, fh } = s;
      if (ed.kind === 'move') { fx += dx; fy += dy; }
      else {
        if (ed.h.includes('w')) { fx = Math.min(s.fx + s.fw - 4, s.fx + dx); fw = s.fx + s.fw - fx; }
        if (ed.h.includes('e')) fw = Math.max(4, s.fw + dx);
        if (ed.h.includes('n')) { fy = Math.min(s.fy + s.fh - 4, s.fy + dy); fh = s.fy + s.fh - fy; }
        if (ed.h.includes('s')) fh = Math.max(4, s.fh + dy);
      }
      Object.assign(b, { fx: Math.round(fx), fy: Math.round(fy), fw: Math.round(fw), fh: Math.round(fh) });
    }
    drawManual();
  });
  const end = async (e, cancel) => {
    ptrs.delete(e.pointerId);
    if (!ed) return;
    if (ed.pinch) { if (ptrs.size === 0) { ed = null; drawManual(); } return; }
    const g = ed; ed = null;
    if (g.kind === 'pan') { if (!g.moved) imData.sel = null; drawManual(); return; }
    if (g.kind === 'new') {
      const r = normRect(g);
      if (!cancel && r.w >= 4 && r.h >= 4) {
        const j = await refreeze(null, r);
        if (j !== false) { imData.assign[imData.pend] = j; imData.pend = null; imData.sel = j; await buildImport(); return; }
      }
      drawManual(); return;
    }
    const b = imData.blobs[g.j];
    if (cancel || !g.moved) { Object.assign(b, g.start); drawManual(); return; }
    const ok = await refreeze(g.j, { x: b.fx, y: b.fy, w: b.fw, h: b.fh });
    if (ok === false) Object.assign(b, g.start);
    await buildImport();
  };
  cv.addEventListener('pointerup', (e) => end(e, false));
  cv.addEventListener('pointercancel', (e) => end(e, true));
  cv.addEventListener('wheel', (e) => {
    if (!imData?.cam || !(e.ctrlKey || e.metaKey || isFull())) return; // Strg + Rad (Trackpad-Pinch), im Vollbild immer
    e.preventDefault();
    const [sx, sy] = scr(e);
    zoomAt(Math.exp(-e.deltaY * 0.0025), sx, sy);
  }, { passive: false });
  const mid = () => [cv.width / 2, cv.height / 2];
  $('imZoomIn').onclick = () => zoomAt(1.5, ...mid());
  $('imZoomOut').onclick = () => zoomAt(1 / 1.5, ...mid());
  $('imZoomReset').onclick = () => resetCam();
  $('imFull').onclick = async () => {
    const st = $('imStage'), on = !isFull();
    st.classList.toggle('full', on);
    $('imFull').innerHTML = on ? ICON.shrink : ICON.expand;
    $('imFull').title = on ? 'Vollbild verlassen' : 'Vollbild';
    try { if (on && st.requestFullscreen) await st.requestFullscreen(); else if (!on && document.fullscreenElement) await document.exitFullscreen(); } catch {}
    imData.cam = null; drawManual();
  };
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && isFull()) { $('imStage').classList.remove('full'); $('imFull').innerHTML = ICON.expand; }
    if (imData?.blobs && $('dlgImport').open) { imData.cam = null; drawManual(); }
  });
  $('imFitBtn').onclick = () => imData.sel != null && fitFrame(imData.sel);

  $('imDelBtn').onclick = () => imData.sel != null && deleteFrame(imData.sel);
  $('fpClose').onclick = () => { imData.sel = null; drawManual(); };
}
$('imClean').onchange = () => buildImport();
$('imGlobal').appendChild(sliderGroups('g'));
['imMode', 'imSize', 'imPal'].forEach((id) => ($(id).onchange = () => buildImport()));

// ---------- Bereinigung verlustbehafteter Bilder (JPG, Bilder ohne Alpha) ----------
async function decodeOther(file) {
  const bm = await createImageBitmap(file, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = document.createElement('canvas');
  c.width = bm.width; c.height = bm.height;
  const g = c.getContext('2d');
  g.drawImage(bm, 0, 0);
  const d = g.getImageData(0, 0, bm.width, bm.height);
  return { width: d.width, height: d.height, data: new Uint8Array(d.data.buffer), texts: {} };
}
// Flächenmittel auf neue Größe (glättet nebenbei JPG-Rauschen beim Verkleinern)
function resample(src, W, H) {
  const out = PNG.blank(W, H), sx = src.width / W, sy = src.height / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const x0 = Math.floor(x * sx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
    const y0 = Math.floor(y * sy), y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    const acc = [0, 0, 0, 0]; let n = 0;
    for (let yy = y0; yy < y1 && yy < src.height; yy++) for (let xx = x0; xx < x1 && xx < src.width; xx++) {
      const i = (yy * src.width + xx) * 4;
      for (let k = 0; k < 4; k++) acc[k] += src.data[i + k];
      n++;
    }
    const o = (y * W + x) * 4;
    for (let k = 0; k < 4; k++) out.data[o + k] = Math.round(acc[k] / n);
  }
  return out;
}
// Hintergrundfarbe: häufigste Farbe in den Lücken zwischen den Zellen (sonst am Rand)
function bgColor(img, man) {
  const used = new Uint8Array(img.width * img.height);
  for (const sp of man.sprites) {
    const c = sp.zelle || { x: sp.x, y: sp.y, breite: sp.breite, hoehe: sp.hoehe };
    for (let y = Math.max(0, c.y); y < Math.min(img.height, c.y + c.hoehe); y++)
      for (let x = Math.max(0, c.x); x < Math.min(img.width, c.x + c.breite); x++) used[y * img.width + x] = 1;
  }
  const cnt = new Map();
  const add = (i) => { const d = img.data; const k = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3; const e = cnt.get(k) || [0, 0, 0, 0]; e[0]++; e[1] += d[i]; e[2] += d[i + 1]; e[3] += d[i + 2]; cnt.set(k, e); };
  for (let p = 0; p < used.length; p++) if (!used[p]) add(p * 4);
  if (!cnt.size) for (const [x, y] of [[0, 0], [img.width - 1, 0], [0, img.height - 1], [img.width - 1, img.height - 1]]) add((y * img.width + x) * 4);
  const best = [...cnt.values()].sort((a, b) => b[0] - a[0])[0];
  return [best[1] / best[0], best[2] / best[0], best[3] / best[0]].map(Math.round);
}
const d2 = (a, i, r, g, b) => (a[i] - r) ** 2 + (a[i + 1] - g) ** 2 + (a[i + 2] - b) ** 2;
// Abstand mit Gewicht auf Helligkeit: JPG hält die Helligkeit genau, Farbe nur grob (Chroma-Subsampling)
const dj = (a, i, r, g, b) => {
  const dr = a[i] - r, dg = a[i + 1] - g, db = a[i + 2] - b;
  const y = 0.299 * dr + 0.587 * dg + 0.114 * db, cb = db - y, cr = dr - y;
  return y * y + 0.2 * (cb * cb + cr * cr);
};
// Sprite bereinigen: Hintergrund -> transparent, unveränderte Pixel exakt wie im Original,
// alle anderen Farben auf die Palette des Originals.
function cleanSprite(img, orig, ox, oy, bg) {
  const out = PNG.blank(img.width, img.height), D = img.data, O = out.data;
  let pal = null;
  if (orig) {
    const m = new Map();
    for (let i = 0; i < orig.data.length; i += 4) if (orig.data[i + 3] === 255) m.set((orig.data[i] << 16) | (orig.data[i + 1] << 8) | orig.data[i + 2], 1);
    if (m.size <= 1024) pal = [...m.keys()].map((c) => [c >> 16, (c >> 8) & 255, c & 255]);
  }
  pal ||= [];
  const SNAP = 24 ** 2;
  const BG = 40 ** 2, SAME = 22 ** 2;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4;
    const tx = x - ox, ty = y - oy;
    const inO = orig && tx >= 0 && ty >= 0 && tx < orig.width && ty < orig.height;
    const j = inO ? (ty * orig.width + tx) * 4 : -1;
    const oa = inO ? orig.data[j + 3] : 0;
    if (inO && oa === 255 && dj(D, i, orig.data[j], orig.data[j + 1], orig.data[j + 2]) <= SAME) { O.set(orig.data.subarray(j, j + 4), i); continue; }
    if (inO && oa > 0 && oa < 255) { O.set(orig.data.subarray(j, j + 4), i); continue; } // Halbtransparenz (Schatten) übernehmen
    const isBg = d2(D, i, bg[0], bg[1], bg[2]) <= (oa === 0 ? 70 ** 2 : BG); // außerhalb der alten Form strenger (JPG-Säume)
    if (isBg && oa === 0) continue; // bleibt transparent
    if (isBg && oa === 255) { // Originalpixel war sichtbar, jetzt Hintergrundfarbe: wurde wohl gelöscht, außer die Farbe ist dunkel wie der Umriss
      if (d2(orig.data, j, bg[0], bg[1], bg[2]) <= BG) { O.set(orig.data.subarray(j, j + 4), i); }
      continue;
    }
    // nächste Palettenfarbe; neue Farben werden selbst Teil der Palette (fasst JPG-Rauschen zusammen)
    let c = null, bd = SNAP;
    for (const p of pal) { const d = dj(D, i, p[0], p[1], p[2]); if (d <= bd) { bd = d; c = p; } }
    if (!c) { c = [D[i], D[i + 1], D[i + 2]]; pal.push(c); }
    O[i] = c[0]; O[i + 1] = c[1]; O[i + 2] = c[2]; O[i + 3] = 255;
  }
  return out;
}
$('imCancel').onclick = () => $('dlgImport').close();
$('imGo').onclick = async () => {
  let n = 0;
  for (const cb of $('imList').querySelectorAll('input[data-i]:checked')) {
    const r = imData.rows[+cb.dataset.i];
    if (r.imgChanged) {
      const old = S.pendImg.get(r.path);
      if (old?.url) URL.revokeObjectURL(old.url);
      S.pendImg.set(r.path, { img: r.img, isNew: r.isNew, conflict: r.conflict, baseSha: r.baseSha });
      if (r.isNew && !S.sprites.has(r.path)) S.sprites.set(r.path, { path: r.path, sha: null, dir: dirOf(r.path), name: baseOf(r.path), isNew: true });
    }
    if (r.descChanged) setDesc(r.path, r.desc);
    const dn = $('imList').querySelector(`input[data-done="${cb.dataset.i}"]`);
    if (dn) setDesc(r.path, { ueberarbeitet: dn.checked });
    n++;
  }
  $('dlgImport').close();
  buildDirs(); render();
  status(n + ' Änderungen vorgemerkt. Über „Änderungen“ committen.', 'ok', 6000);
};

// ---------- Commit ----------
async function openCommit() {
  const items = [...new Set([...S.pendImg.keys(), ...S.pendMeta.keys()])].sort();
  const urls = await Promise.all(items.map(async (p) => {
    const pi = S.pendImg.get(p);
    if (!pi) return ['', ''];
    const sp = S.sprites.get(p);
    return [sp?.sha ? await blobUrl(sp.sha) : '', pi.url ||= await imgUrl(pi.img)];
  }));
  $('cmList').innerHTML = items.map((p, k) => {
    const pi = S.pendImg.get(p), pm = S.pendMeta.get(p);
    const what = [pi && (pi.isNew ? 'neues Bild' : 'Bild'), pm && 'Beschreibung'].filter(Boolean).join(' + ');
    return `<div class="it"><input type="checkbox" data-p="${esc(p)}" checked aria-label="auswählen">
      <div class="pv check">${urls[k][0] ? `<img class="px" src="${urls[k][0]}" alt="vorher">` : ''}</div><span>${pi ? '→' : ''}</span>
      <div class="pv check">${urls[k][1] ? `<img class="px" src="${urls[k][1]}" alt="nachher">` : ''}</div>
      <div class="t"><b>${esc(p)}</b><span>${esc(what)}</span>${pi?.conflict ? '<br><span class="w">Im Repo seit dem Export geändert, wird überschrieben</span>' : ''}
      ${pm ? `<br><span>${esc(pm.beschreibung || '(leer)')}</span>` : ''}</div></div>`;
  }).join('');
  const ni = S.pendImg.size, nm = S.pendMeta.size;
  $('cmMsg').value = 'Sprites: ' + [ni && `${ni} Bild${ni > 1 ? 'er' : ''} aktualisiert`, nm && `${nm} Beschreibung${nm > 1 ? 'en' : ''}`].filter(Boolean).join(', ');
  $('cmBranch').value = S.cfg.branch;
  $('dlgCommit').showModal();
}
$('btnChanges').onclick = openCommit;
$('cmCancel').onclick = () => $('dlgCommit').close();
const cmChecked = () => [...$('cmList').querySelectorAll('input[data-p]:checked')].map((c) => c.dataset.p);
$('cmDiscard').onclick = () => {
  for (const p of cmChecked()) {
    S.pendImg.delete(p); S.pendMeta.delete(p);
    const sp = S.sprites.get(p);
    if (sp?.isNew) S.sprites.delete(p);
  }
  $('dlgCommit').close(); buildDirs(); render();
};
$('cmGo').onclick = async () => {
  const paths = cmChecked();
  if (!paths.length) return;
  const msg = $('cmMsg').value.trim() || 'Sprites aktualisiert';
  const target = $('cmBranch').value.trim() || S.cfg.branch;
  $('cmGo').disabled = true;
  try {
    const R = repoPath();
    status('Commit wird vorbereitet …', '', 0);
    // Ziel-Branch bestimmen, ggf. anlegen
    let ref = await gh(`${R}/git/ref/heads/${encPath(target)}`, { allow404: true });
    if (!ref) {
      const base = await gh(`${R}/git/ref/heads/${encPath(S.cfg.branch)}`);
      ref = await gh(`${R}/git/refs`, { method: 'POST', body: { ref: 'refs/heads/' + target, sha: base.object.sha } });
    }
    const parent = ref.object.sha;
    const pc = await gh(`${R}/git/commits/${parent}`);
    const entries = [];
    const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
    const imgs = paths.filter((p) => S.pendImg.has(p));
    let done = 0;
    await Promise.all(imgs.map((p) => queue(async () => {
      const png = await PNG.encode(S.pendImg.get(p).img);
      const b = await gh(`${R}/git/blobs`, { method: 'POST', body: { content: toB64(png), encoding: 'base64' } });
      entries.push({ path: p, mode: '100644', type: 'blob', sha: b.sha });
      status(`Lade Bilder hoch … ${++done}/${imgs.length}`, '', 0);
    })));
    // Beschreibungen: aktuelle Meta-Datei am Ziel lesen und nur geänderte Einträge setzen
    const byDir = new Map();
    for (const p of paths.filter((p) => S.pendMeta.has(p))) {
      if (!byDir.has(dirOf(p))) byDir.set(dirOf(p), []);
      byDir.get(dirOf(p)).push(p);
    }
    for (const [dir, ps] of byDir) {
      const mp = (dir ? dir + '/' : '') + META;
      const cur = await gh(`${R}/contents/${encPath(mp)}?ref=${parent}`, { raw: true, allow404: true });
      let data = { format: META_FORMAT, sprites: {} };
      if (cur) { data = JSON.parse(new TextDecoder().decode(cur)); data.sprites ||= {}; }
      for (const p of ps) {
        const d = S.pendMeta.get(p), k = baseOf(p);
        const e = { ...(data.sprites[k] || {}) };
        if (d.beschreibung) e.beschreibung = d.beschreibung; else delete e.beschreibung;
        if (d.tags.length) e.tags = d.tags; else delete e.tags;
        if (d.rasse) e.rasse = d.rasse; else delete e.rasse;
        if (d.alter) e.alter = d.alter; else delete e.alter;
        if (d.ueberarbeitet) e.ueberarbeitet = true; else delete e.ueberarbeitet;
        if (Object.keys(e).length) data.sprites[k] = e; else delete data.sprites[k];
      }
      const sorted = {};
      Object.keys(data.sprites).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })).forEach((k) => (sorted[k] = data.sprites[k]));
      const out = { format: META_FORMAT, ...data, sprites: sorted };
      entries.push({ path: mp, mode: '100644', type: 'blob', content: JSON.stringify(out, null, 2) + '\n' });
    }
    status('Erzeuge Commit …', '', 0);
    const tree = await gh(`${R}/git/trees`, { method: 'POST', body: { base_tree: pc.tree.sha, tree: entries } });
    const c = await gh(`${R}/git/commits`, { method: 'POST', body: { message: msg, tree: tree.sha, parents: [parent] } });
    await gh(`${R}/git/refs/heads/${encPath(target)}`, { method: 'PATCH', body: { sha: c.sha, force: false } });
    for (const p of paths) { S.pendImg.delete(p); S.pendMeta.delete(p); }
    $('dlgCommit').close();
    if (target !== S.cfg.branch) { S.cfg.branch = target; saveCfg(); }
    await load();
    status(`Commit ${c.sha.slice(0, 7)} auf ${target} erstellt.`, 'ok', 8000);
  } catch (e) {
    status('Commit fehlgeschlagen: ' + e.message + '. Nichts wurde verändert, deine Änderungen sind noch da.', 'err', 0);
  } finally { $('cmGo').disabled = false; }
};
$('status').onclick = () => ($('status').style.display = 'none');

// ---------- Start ----------
loadCfg();
document.title = 'Sprite-Manager';

// ---------- Zuordnen zu … (alle Sprites der Datenbank) ----------
let asFor = null, asIo = null;
function openAssign(j) {
  asFor = j;
  const o = ownerOf(j);
  $('asInfo').textContent = 'Figur ' + (j + 1) + (o >= 0 ? ' ist zurzeit ' + baseOf(imData.man.sprites[o].pfad) + ' zugeordnet.' : ' ist noch keinem Sprite zugeordnet.') + ' Tippe auf das Sprite, das sie ersetzen soll.';
  const pre = S.cfg.root ? S.cfg.root.replace(/\/+$/, '') + '/' : '';
  const curDir = o >= 0 ? dirOf(imData.man.sprites[o].pfad) : S.cur;
  $('asDir').innerHTML = '<option value="">Alle Ordner</option>' + S.dirs.map((d) => `<option value="${esc(d.dir)}" ${d.dir === curDir ? 'selected' : ''}>${esc(d.dir.startsWith(pre) ? d.dir.slice(pre.length) || '/' : d.dir)} (${d.count})</option>`).join('');
  $('asGebiet').innerHTML = $('fGebiet').innerHTML; $('asRolle').innerHTML = $('fRolle').innerHTML; $('asRolle').disabled = $('fRolle').disabled;
  $('asGebiet').value = ''; $('asRolle').value = ''; $('asSearch').value = ''; $('asStatus').value = $('fStatus').value;
  renderAssign();
  $('dlgAssign').showModal();
  $('dlgAssign').scrollTop = 0;
}
function renderAssign() {
  const q = $('asSearch').value.trim().toLowerCase(), dir = $('asDir').value, ga = $('asGebiet').value, ro = $('asRolle').value;
  let list = [...S.sprites.values()].filter((s) => !s.isNew);
  if (dir && !q) list = list.filter((s) => s.dir === dir || s.dir.startsWith(dir + '/'));
  if (ga) list = list.filter((s) => areasOf(s).has(ga));
  if (ro) list = list.filter((s) => rolesOf(s).has(ro));
  if (q) list = list.filter((s) => { const d = desc(s.path), w = S.world?.byPath.get(s.path); return (s.path + ' ' + d.beschreibung + ' ' + d.tags.join(' ') + (w ? ' ' + [...w.titel, ...w.namen].join(' ') : '')).toLowerCase().includes(q); });
  const ast = $('asStatus').value;
  if (ast) list = list.filter((s) => !!desc(s.path).ueberarbeitet === (ast === 'fertig'));
  list.sort((a, b) => a.path.localeCompare(b.path, 'de', { numeric: true }));
  const o = ownerOf(asFor), cur = o >= 0 ? imData.man.sprites[o].pfad : null;
  const shown = list.slice(0, 400);
  if (asIo) asIo.disconnect();
  asIo = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { asIo.unobserve(e.target); loadThumb(e.target); } }, { root: $('dlgAssign'), rootMargin: '300px' });
  $('asGrid').innerHTML = shown.map((s) => { const d = desc(s.path); return `<div class="card${s.path === cur ? ' cur' : ''}" data-path="${esc(s.path)}" tabindex="0"><div class="th check"><img class="px" alt=""></div><div class="nm" title="${esc(s.path)}">${esc(s.name)}</div><div class="ds ${d.beschreibung ? '' : 'none'}">${esc(d.beschreibung || dirOf(s.path))}</div></div>`; }).join('')
    + (list.length > shown.length ? `<div class="empty" style="grid-column:1/-1">${list.length - shown.length} weitere – bitte Suche oder Filter nutzen.</div>` : '')
    + (list.length ? '' : '<div class="empty" style="grid-column:1/-1">Keine Sprites gefunden.</div>');
  $('asGrid').querySelectorAll('.card').forEach((c) => asIo.observe(c));
}
async function assignBlobTo(j, path) {
  const { man } = imData;
  let k = man.sprites.findIndex((sp) => sp.pfad === path);
  if (k < 0) { // Sprite war nicht im Sheet: als weiteren Eintrag aufnehmen
    const s = S.sprites.get(path), pend = S.pendImg.get(path);
    const im = pend ? pend.img : await PNG.decode(await blob(s.sha));
    const d = desc(path);
    man.sprites.push({ pfad: path, x: 0, y: 0, breite: im.width, hoehe: im.height, blob: s.sha, beschreibung: d.beschreibung, tags: d.tags, rasse: d.rasse || undefined, alter: d.alter || undefined, nachtraeglich: true });
    imData.assign.push(-1);
    k = man.sprites.length - 1;
  }
  imData.assign.forEach((b, i) => { if (b === j) imData.assign[i] = -1; });
  imData.assign[k] = j;
  imData.panelKey = null;
  await buildImport();
}
$('asGrid').onclick = async (e) => {
  const c = e.target.closest('.card'); if (!c) return;
  $('dlgAssign').close();
  try { await assignBlobTo(asFor, c.dataset.path); } catch (err) { status('Zuordnen fehlgeschlagen: ' + err.message, 'err', 6000); }
};
$('asGrid').onkeydown = (e) => { if (e.key === 'Enter' && e.target.closest('.card')) e.target.click(); };
let asT;
$('asSearch').oninput = () => { clearTimeout(asT); asT = setTimeout(renderAssign, 200); };
$('asDir').onchange = $('asGebiet').onchange = $('asRolle').onchange = $('asStatus').onchange = renderAssign;
$('asClose').onclick = () => $('dlgAssign').close();

// ---------- Optionen-Menü ----------
{
  const menu = $('menu'), btn = $('btnMenu');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.onclick = (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); };
  menu.addEventListener('click', (e) => { if (e.target.closest('button')) close(); });
  document.addEventListener('click', (e) => { if (!menu.hidden && !e.target.closest('.menuwrap')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
}

// ---------- Backup als ZIP ----------
function backupScope(v) {
  if (v === 'all') return [...S.sprites.values()];
  if (v === 'view') return visible();
  return [...S.sprites.values()].filter((s) => s.dir === S.cur);
}
$('btnBackup').onclick = () => {
  const n = (v) => backupScope(v).length;
  $('bkDirTxt').textContent = `Aktueller Ordner: ${S.cur || '/'} (${n('dir')} Sprites)`;
  $('bkViewTxt').textContent = `Aktuelle Ansicht mit Filter und Suche (${n('view')} Sprites)`;
  $('bkAllTxt').textContent = `Alle Sprites (${n('all')})`;
  $('bkNote').textContent = 'Bilder, die noch nicht im Browser liegen, werden von GitHub geladen. Bei sehr vielen Sprites dauert das ein paar Minuten.';
  if ($('bkSave').href) URL.revokeObjectURL($('bkSave').href);
  $('bkSave').hidden = true; $('bkSave').removeAttribute('href'); $('bkGo').hidden = false; $('bkGo').disabled = false;
  document.querySelectorAll('input[name=bkScope]').forEach((r) => (r.disabled = false));
  $('dlgBackup').showModal();
};
$('bkCancel').onclick = () => $('dlgBackup').close();
$('bkGo').onclick = async () => {
  const scope = document.querySelector('input[name=bkScope]:checked').value;
  const list = backupScope(scope);
  $('bkGo').disabled = true;
  document.querySelectorAll('input[name=bkScope]').forEach((r) => (r.disabled = true));
  try {
    const files = [], dirs = new Set();
    let done = 0;
    await Promise.all(list.map(async (s) => {
      const pend = S.pendImg.get(s.path);
      const data = pend ? await PNG.encode(pend.img) : await blob(s.sha);
      files.push({ name: s.path, data: new Uint8Array(data) });
      dirs.add(s.dir);
      if (++done % 25 === 0 || done === list.length) $('bkNote').textContent = `Lade ${done} von ${list.length} Sprites …`;
    }));
    for (const dir of dirs) {
      const sprites = {};
      for (const s of list) if (s.dir === dir) { const d = desc(s.path); if (d.beschreibung || d.tags.length || d.rasse || d.alter || d.ueberarbeitet) sprites[s.name] = Object.fromEntries(Object.entries(d).filter(([, v]) => (Array.isArray(v) ? v.length : v))); }
      files.push({ name: (dir ? dir + '/' : '') + META, data: JSON.stringify({ format: META_FORMAT, sprites }, null, 2) + '\n' });
    }
    files.sort((a, b) => a.name.localeCompare(b.name));
    files.unshift({ name: 'gitspritemanager-backup.json', data: JSON.stringify({ format: 'gitspritemanager-backup/1', erstellt: new Date().toISOString(), repo: S.cfg.owner + '/' + S.cfg.repo, branch: S.cfg.branch, commit: S.head, sprites: list.length, umfang: scope }, null, 2) });
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    // Nach langem Laden lassen Browser einen automatischen Download oft nicht mehr zu: Speichern per Tippen
    const zip = Zip.write(files), a = $('bkSave');
    a.href = URL.createObjectURL(zip); a.download = `sprites_backup_${S.cfg.repo}_${stamp}.zip`;
    a.textContent = `ZIP speichern (${(zip.size / 1048576).toFixed(1)} MB)`;
    a.hidden = false; $('bkGo').hidden = true;
    $('bkNote').textContent = `Fertig: ${list.length} Sprites. Zum Speichern auf „ZIP speichern“ tippen.`;
  } catch (e) { $('bkNote').textContent = 'Backup fehlgeschlagen: ' + e.message; $('bkGo').disabled = false; }
};
// Git-Blob-SHA (wie GitHub sie berechnet), um unveränderte Dateien ohne Download zu erkennen
async function gitSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length); all.set(head); all.set(bytes, head.length);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-1', all))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
$('btnZipImport').onclick = () => { $('fileZip').value = ''; $('fileZip').click(); };
$('fileZip').onchange = async () => {
  const f = $('fileZip').files[0];
  if (!f) return;
  try {
    status('Lese ZIP …', '', 0);
    const entries = await Zip.read(new Uint8Array(await f.arrayBuffer()));
    const pre = S.cfg.root ? S.cfg.root.replace(/\/+$/, '') + '/' : '';
    let img = 0, same = 0, dsc = 0, skipped = 0;
    for (const e of entries) {
      if (/\.png$/i.test(e.name)) {
        if (!e.name.startsWith(pre)) { skipped++; continue; }
        const cur = S.sprites.get(e.name);
        if (cur?.sha && cur.sha === await gitSha(e.data) && !S.pendImg.has(e.name)) { same++; continue; }
        const im = await PNG.decode(e.data);
        const old = S.pendImg.get(e.name);
        if (old?.url) URL.revokeObjectURL(old.url);
        S.pendImg.set(e.name, { img: im, isNew: !cur, conflict: false, baseSha: cur?.sha || null });
        if (!cur) S.sprites.set(e.name, { path: e.name, sha: null, dir: dirOf(e.name), name: baseOf(e.name), isNew: true });
        img++;
      }
    }
    for (const e of entries) {
      if (baseOf(e.name) !== META) continue;
      const dir = dirOf(e.name);
      if (!(dir + '/').startsWith(pre) && dir !== pre.replace(/\/$/, '')) continue;
      const j = JSON.parse(new TextDecoder().decode(e.data));
      for (const [name, d] of Object.entries(j.sprites || {})) {
        const path = (dir ? dir + '/' : '') + name;
        if (!S.sprites.has(path)) continue;
        const before = desc(path);
        setDesc(path, normDesc(d));
        if (!sameDesc(before, desc(path))) dsc++;
      }
    }
    buildDirs(); renderFilters(); render();
    status(`Backup eingelesen: ${img} Bilder und ${dsc} Beschreibungen weichen ab und sind unter „Änderungen“ vorgemerkt, ${same} Bilder unverändert` + (skipped ? `, ${skipped} außerhalb des Ordners übersprungen` : '') + '.', img + dsc ? 'ok' : '', 10000);
  } catch (e) { status('ZIP konnte nicht gelesen werden: ' + e.message, 'err', 10000); }
};

// ---------- Vorhandene Sprites mit den Reglern bearbeiten ----------
// Die Sprites werden nebeneinander auf ein transparentes Blatt gelegt und laufen durch denselben Editor wie ein Import:
// Rahmen, Freistellen, Randsäume, Farben, Umriss. Größe und Palette bleiben dabei standardmäßig wie im Original.
async function openEditor(paths) {
  try {
    status('Bereite Sprites vor …', '', 0);
    const items = [];
    for (const p of paths) {
      const s = S.sprites.get(p); if (!s) continue;
      const pend = S.pendImg.get(p);
      const img = pend ? pend.img : await PNG.decode(await blob(s.sha));
      items.push({ s, img });
    }
    if (!items.length) throw new Error('Keine Sprites gewählt.');
    const pad = 6, gap = 4, maxW = 1200;
    let x = gap, y = gap, rowH = 0;
    const pos = items.map(({ img }) => {
      const w = img.width + 2 * pad, h = img.height + 2 * pad;
      if (x + w + gap > maxW && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
      const r = { x, y, w, h }; x += w + gap; rowH = Math.max(rowH, h); return r;
    });
    const W = Math.max(...pos.map((r) => r.x + r.w)) + gap, H = Math.max(...pos.map((r) => r.y + r.h)) + gap;
    const sheet = PNG.blank(W, H);
    items.forEach(({ img }, i) => PNG.blit(img, 0, 0, img.width, img.height, sheet, pos[i].x + pad, pos[i].y + pad));
    const man = {
      format: SHEET_FORMAT, bearbeiten: true, raster: { anordnung: 'rows', abstand: gap, breite: W, hoehe: H },
      sprites: items.map(({ s, img }, i) => {
        const d = desc(s.path);
        return { pfad: s.path, x: pos[i].x + pad, y: pos[i].y + pad, breite: img.width, hoehe: img.height, blob: s.sha,
          ziel: { x: pos[i].x, y: pos[i].y, breite: pos[i].w, hoehe: pos[i].h }, beschreibung: d.beschreibung, tags: d.tags, rasse: d.rasse || undefined, alter: d.alter || undefined };
      }),
    };
    $('imMode').value = 'rahmen'; $('imSize').value = 'orig'; $('imPal').value = 'orig'; $('imFixH').hidden = true;
    imData = { raw: { ...sheet, texts: {} }, man, warn: ['Bearbeiten ohne Import: Größe und Palette bleiben wie im Original, solange du die Regler nicht änderst.'], name: items.length === 1 ? items[0].s.name : `${items.length} Sprites`, sized: true, edit: true };
    await buildImport();
    $('status').style.display = 'none';
    $('imTitle').textContent = 'Sprites bearbeiten';
    $('dlgImport').showModal();
    $('dlgImport').scrollTop = 0; requestAnimationFrame(() => { drawManual(); imBarSync(); });
  } catch (e) { status('Bearbeiten nicht möglich: ' + e.message, 'err', 8000); }
}
$('btnEdit').onclick = () => openEditor([...S.picked]);

// ---------- Greifbare Scrollleiste für Vollbild-Dialoge ----------
function fullScroll(dlg, bar) {
  const thumb = bar.firstElementChild;
  const sync = () => {
    const head = dlg.querySelector('.fhead');
    const top = head ? head.offsetHeight : 0;
    bar.style.top = top + 'px';
    dlg.style.setProperty('--fh', top + 'px');
    const H = dlg.clientHeight, S = dlg.scrollHeight, track = bar.clientHeight;
    bar.hidden = S <= H + 2;
    const th = Math.max(44, track * H / S);
    thumb.style.height = th + 'px';
    thumb.style.top = ((track - th) * dlg.scrollTop / Math.max(1, S - H)) + 'px';
  };
  dlg.addEventListener('scroll', sync);
  addEventListener('resize', sync);
  new ResizeObserver(sync).observe(dlg.querySelector('.in'));
  let drag = null;
  const go = (clientY, off) => {
    const r = bar.getBoundingClientRect(), th = thumb.offsetHeight;
    const t = Math.min(1, Math.max(0, (clientY - r.top - off) / Math.max(1, r.height - th)));
    dlg.scrollTop = t * (dlg.scrollHeight - dlg.clientHeight);
  };
  bar.addEventListener('pointerdown', (e) => {
    const tr = thumb.getBoundingClientRect();
    const off = e.target === thumb ? e.clientY - tr.top : thumb.offsetHeight / 2;
    drag = off; bar.setPointerCapture(e.pointerId); go(e.clientY, off); e.preventDefault();
  });
  bar.addEventListener('pointermove', (e) => { if (drag != null) go(e.clientY, drag); });
  bar.addEventListener('pointerup', () => (drag = null));
  bar.addEventListener('pointercancel', () => (drag = null));
  return sync;
}
const imBarSync = fullScroll($('dlgImport'), $('imBar'));
addEventListener('resize', () => { if ($('dlgImport').open && imData?.blobs && $('imMode').value !== 'raster') drawManual(); });

$('appVersion').textContent = 'Version ' + VERSION;
render();
if (S.cfg.token) connect();

// Für Tests
window.GSM = { S, layout, load, desc, setDesc, get imData() { return imData; } };
}
