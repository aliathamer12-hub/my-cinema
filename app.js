"use strict";
const $ = s => document.querySelector(s);
const LS_LIB = "cl_lib", LS_CFG = "cl_cfg", LS_KEY = "cl_key";
const SESSION_MS = 60 * 24 * 3600 * 1000; // شهرين
const BUILTIN = [["continue", "تابع المشاهدة"], ["favorites", "المفضلة"], ["later", "شاهد لاحقاً"]];
// built-in lists + the user's own lists (stored inside the encrypted library)
const allLists = () => [...BUILTIN.map(([id, name]) => ({ id, name })), ...(lib.lists || [])];
const listCheckboxes = checked => allLists().map(l =>
  `<label><input type="checkbox" name="${esc(l.id)}"${checked.includes(l.id) ? " checked" : ""}> ${esc(l.name)}</label>`).join("");
let view = localStorage.getItem("cl_view") || "grid";

let lib = { rev: 0, items: [] };
let tab = localStorage.getItem("cl_tab") || "continue";
let genre = "", editing = null, newPoster = null, KEY = null;
const cfg = Object.assign({ repo: defaultRepo(), privRepo: "", token: "" }, JSON.parse(localStorage.getItem(LS_CFG) || "{}"));
if (!cfg.privRepo && cfg.repo) cfg.privRepo = cfg.repo + "-private";

function defaultRepo() {
  const h = location.hostname;
  if (!h.endsWith(".github.io")) return "";
  const seg = location.pathname.split("/").filter(Boolean)[0];
  return h.split(".")[0] + "/" + (seg || h);
}

/* ---------- crypto (AES-256-GCM, PBKDF2-SHA256) ---------- */
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
function tob64(buf) { const b = new Uint8Array(buf); let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
async function decryptBytes(buf) {
  const b = new Uint8Array(buf);
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: b.subarray(0, 12) }, KEY, b.subarray(12));
}
async function encryptBytes(data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, KEY, data));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12); return out;
}
async function unlock(pw) {
  const v = await (await fetch("vault.json", { cache: "no-store" })).json();
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: ub64(v.salt), iterations: v.iter }, base, 256);
  KEY = await crypto.subtle.importKey("raw", bits, "AES-GCM", false, ["encrypt", "decrypt"]);
  await decryptBytes(ub64(v.check)); // throws if wrong password
  localStorage.setItem(LS_KEY, JSON.stringify({ k: tob64(bits), exp: Date.now() + SESSION_MS }));
}
async function restoreSession() {
  const s = JSON.parse(localStorage.getItem(LS_KEY) || "null");
  if (!s || s.exp < Date.now()) { localStorage.removeItem(LS_KEY); return false; }
  KEY = await crypto.subtle.importKey("raw", ub64(s.k), "AES-GCM", false, ["encrypt", "decrypt"]);
  return true;
}
function lock() {
  localStorage.removeItem(LS_KEY); localStorage.removeItem(LS_LIB);
  location.reload();
}

/* ---------- data ---------- */
async function load() {
  let remote = null;
  try {
    const r = await fetch("data.enc", { cache: "no-store" });
    remote = JSON.parse(new TextDecoder().decode(await decryptBytes(await r.arrayBuffer())));
  } catch (e) { console.warn("data.enc", e); }
  const local = JSON.parse(localStorage.getItem(LS_LIB) || "null");
  const rRev = remote ? (remote.rev || 0) : -1;
  const useLocal = local && local.rev > rRev;
  lib = useLocal ? local : (remote || local || lib);
  render();
  if (useLocal) { if (cfg.token) push(); else showSync("محفوظ على هذا الجهاز"); }
}
function persist() {
  try { localStorage.setItem(LS_LIB, JSON.stringify(lib)); }
  catch { showSync("مساحة الجهاز ممتلئة – فعّل المزامنة من ⚙ لحفظ الصور"); }
}

/* ---------- posters (decrypted on demand) ---------- */
const posterCache = new Map();
async function posterURL(p) {
  if (!p || /^(data:|https?:|blob:)/.test(p)) return p;
  if (posterCache.has(p)) return posterCache.get(p);
  const job = fetch(p.replace(/\.\w+$/, ".bin")).then(r => { if (!r.ok) throw 0; return r.arrayBuffer(); })
    .then(decryptBytes).then(b => URL.createObjectURL(new Blob([b])));
  posterCache.set(p, job);
  return job.catch(() => { posterCache.delete(p); return ""; });
}
const io = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return;
  io.unobserve(e.target);
  const url = await posterURL(e.target.dataset.p);
  if (url) { const img = new Image(); img.alt = ""; img.src = url; e.target.querySelector(".ph").after(img); }
}), { rootMargin: "400px" });

/* ---------- render ---------- */
function visible() {
  const q = $("#q").value.trim().toLowerCase();
  let arr = lib.items.filter(it =>
    (tab === "all" || it.lists.includes(tab)) && (!genre || it.genre === genre) &&
    (!q || it.title.toLowerCase().includes(q)));
  const s = $("#sort").value;
  if (s === "rating") arr.sort((a, b) => (+b.rating || 0) - (+a.rating || 0));
  else if (s === "year") arr.sort((a, b) => (+b.year || 0) - (+a.year || 0));
  else if (s === "title") arr.sort((a, b) => a.title.localeCompare(b.title, "ar"));
  return arr;
}
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }

function render() {
  if (tab !== "all" && !allLists().some(l => l.id === tab)) tab = "continue";
  const count = id => lib.items.filter(i => i.lists.includes(id)).length;
  $("#tabs").innerHTML = [...allLists(), { id: "all", name: "الكل" }].map(l =>
    `<button data-tab="${esc(l.id)}" class="${l.id === tab ? "on" : ""}">${esc(l.name)} <b>${l.id === "all" ? lib.items.length : count(l.id)}</b></button>`).join("") +
    `<button class="add-list" data-add="1" title="قائمة جديدة">＋ قائمة</button>`;
  $("#listEditBtn").hidden = !(lib.lists || []).some(l => l.id === tab);
  $("#pickBtn").hidden = tab === "all";
  $("#grid").classList.toggle("list", view === "list");
  $("#viewBtn").textContent = view === "list" ? "▦" : "☰";
  const pool = lib.items.filter(it => tab === "all" || it.lists.includes(tab));
  const genres = [...new Set(pool.map(i => i.genre).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ar"));
  if (genre && !genres.includes(genre)) genre = "";
  $("#genres").innerHTML = ["", ...genres].map(g =>
    `<button data-g="${esc(g)}" class="${g === genre ? "on" : ""}">${g ? esc(g) : "الكل"}</button>`).join("");
  $("#genreList").innerHTML = [...new Set(lib.items.map(i => i.genre).filter(Boolean))].map(g => `<option value="${esc(g)}">`).join("");

  const arr = visible();
  $("#empty").hidden = arr.length > 0;
  io.disconnect();
  $("#grid").innerHTML = arr.map((it, n) => `
    <article class="card" data-id="${esc(it.id)}" style="animation-delay:${Math.min(n, 24) * 15}ms">
      <div class="poster" data-p="${esc(it.poster || "")}">
        <div class="ph">${esc(it.title)}</div>
        ${it.rating ? `<span class="badge">${esc(it.rating)}</span>` : ""}
        ${it.lists.includes("favorites") && tab !== "favorites" ? `<span class="heart">♥</span>` : ""}
        ${it.season ? `<span class="ep">الموسم ${it.season} • الحلقة ${it.episode || 1}</span>` : ""}
      </div>
      <h3 title="${esc(it.title)}">${esc(it.title)}</h3>
      <p>${esc([it.year, it.genre].filter(Boolean).join(" • "))}</p>
      <p class="sub">${it.rating ? `<span class="star">★ ${esc(it.rating)}</span>` : ""}${it.season ? ` الموسم ${it.season} • الحلقة ${it.episode || 1}` : ""}${it.lists.includes("favorites") ? ` <span class="fav">♥</span>` : ""}</p>
    </article>`).join("");
  document.querySelectorAll(".poster[data-p]").forEach(el => el.dataset.p && io.observe(el));
}

/* ---------- editor ---------- */
async function openEditor(it) {
  editing = it || null; newPoster = null;
  const f = $("#form");
  f.reset();
  $("#dlgTitle").textContent = it ? it.title : "إضافة عنوان";
  $("#delBtn").hidden = !it;
  const d = it || { lists: tab === "all" ? ["later"] : [tab] };
  for (const k of ["title", "year", "rating", "genre", "season", "episode"]) f.elements[k].value = d[k] ?? "";
  $("#edLists").innerHTML = listCheckboxes(d.lists);
  $("#posterPreview").src = "";
  pickedMeta = null; $("#ac").hidden = true; updateLinks(d);
  $("#dlg").returnValue = ""; $("#dlg").showModal();
  if (d.poster) $("#posterPreview").src = await posterURL(d.poster);
}

function resizeImage(file) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const W = 400, H = 600, c = document.createElement("canvas");
      c.width = W; c.height = H;
      const r = Math.max(W / img.width, H / img.height), w = img.width * r, h = img.height * r;
      c.getContext("2d").drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      URL.revokeObjectURL(img.src);
      res(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = rej;
    img.src = URL.createObjectURL(file);
  });
}

function saveEditor() {
  const f = $("#form").elements;
  const title = f.title.value.trim();
  if (!title) return;
  const it = editing || { id: "u" + Date.now().toString(36), lists: [] };
  Object.assign(it, {
    title, year: f.year.value.trim(), rating: f.rating.value.trim(), genre: f.genre.value.trim(),
    lists: [...$("#edLists").querySelectorAll("input:checked")].map(c => c.name),
  });
  if (pickedMeta) { it.imdb = pickedMeta.imdb; it.type = pickedMeta.type; }
  const s = parseInt(f.season.value), e = parseInt(f.episode.value);
  if (s) { it.season = s; it.episode = e || 1; } else { delete it.season; delete it.episode; }
  if (newPoster) it.poster = newPoster;
  else if (f.posterUrl.value.trim()) it.poster = f.posterUrl.value.trim();
  if (!editing) lib.items.unshift(it);
  commit();
}

function commit() {
  lib.rev = Date.now();
  persist(); render();
  if (cfg.token && cfg.repo) push();
  else showSync("محفوظ على هذا الجهاز");
}

/* ---------- GitHub sync: encrypted → public site repo, plain → private repo ---------- */
let pushing = false, again = false;
async function gh(repo, path, opt = {}) {
  const r = await fetch(`https://api.github.com/repos/${repo}/contents/${path}`, {
    ...opt, headers: { Authorization: "Bearer " + cfg.token, Accept: "application/vnd.github+json" },
  });
  if (!r.ok && r.status !== 404) throw new Error(r.status + " " + (await r.text()).slice(0, 120));
  return r.status === 404 ? null : r.json();
}
async function put(repo, path, b64content, message) {
  const cur = await gh(repo, path);
  await gh(repo, path, { method: "PUT", body: JSON.stringify({ message, content: b64content, sha: cur?.sha }) });
}
async function push() {
  if (pushing) { again = true; return; }
  pushing = true; showSync("جاري المزامنة…");
  try {
    for (const it of lib.items) {
      if (!it.poster || !it.poster.startsWith("data:")) continue;
      const raw = ub64(it.poster.split(",")[1]);
      await put(cfg.repo, `posters/${it.id}.bin`, tob64(await encryptBytes(raw)), "poster");
      if (cfg.privRepo) await put(cfg.privRepo, `posters/${it.id}.jpg`, tob64(raw), "poster: " + it.title);
      it.poster = `posters/${it.id}.jpg`; persist();
    }
    const json = JSON.stringify({ rev: lib.rev, updated: new Date().toISOString().slice(0, 10), lists: lib.lists || [], items: lib.items }, null, 1);
    const bytes = new TextEncoder().encode(json);
    await put(cfg.repo, "data.enc", tob64(await encryptBytes(bytes)), "update");
    if (cfg.privRepo) await put(cfg.privRepo, "library.json", tob64(bytes), "update library");
    showSync("تمت المزامنة ✓", 2500);
  } catch (e) {
    showSync("فشلت المزامنة – سيُعاد لاحقاً"); console.error(e);
  } finally {
    pushing = false;
    if (again) { again = false; push(); }
  }
}
let syncT;
function showSync(msg, hideAfter) {
  const el = $("#syncBadge"); el.textContent = msg; el.hidden = false;
  clearTimeout(syncT); if (hideAfter) syncT = setTimeout(() => el.hidden = true, hideAfter);
}

/* ---------- events ---------- */
$("#tabs").onclick = e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.add) {
    const name = (prompt("اسم القائمة الجديدة:") || "").trim(); if (!name) return;
    const id = "c" + Date.now().toString(36);
    (lib.lists ||= []).push({ id, name }); tab = id;
  } else tab = b.dataset.tab;
  localStorage.setItem("cl_tab", tab);
  if (b.dataset.add) { commit(); openPicker(tab); } else render();
  b.scrollIntoView({ inline: "nearest", block: "nearest" }); scrollTo(0, 0);
};
$("#listEditBtn").onclick = () => {
  const l = (lib.lists || []).find(x => x.id === tab); if (!l) return;
  const name = prompt("اسم القائمة (اتركه فارغاً لحذف القائمة):", l.name);
  if (name === null) return;
  if (name.trim()) l.name = name.trim();
  else {
    if (!confirm(`حذف قائمة "${l.name}"؟ العناوين نفسها ما تنحذف، بس تنشال من هذه القائمة.`)) return;
    lib.lists = lib.lists.filter(x => x !== l);
    lib.items.forEach(i => i.lists = i.lists.filter(x => x !== l.id));
    tab = "all";
  }
  commit();
};
/* ---------- pick many existing titles for a list ---------- */
let pickList = null, picked = new Set();
const pio = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return; pio.unobserve(e.target);
  const url = await posterURL(e.target.dataset.p);
  if (url) e.target.querySelector("img").src = url;
}), { root: null, rootMargin: "300px" });
function openPicker(listId) {
  const l = allLists().find(x => x.id === listId); if (!l) return;
  pickList = listId;
  picked = new Set(lib.items.filter(i => i.lists.includes(listId)).map(i => i.id));
  $("#pickTitle").textContent = `إضافة أفلام إلى «${l.name}»`;
  $("#pickQ").value = "";
  renderPicker();
  $("#picker").returnValue = ""; $("#picker").showModal();
}
function renderPicker() {
  const q = $("#pickQ").value.trim().toLowerCase();
  const arr = lib.items.filter(i => !q || i.title.toLowerCase().includes(q));
  pio.disconnect();
  $("#pickGrid").innerHTML = arr.map(i => `
    <button type="button" class="pick${picked.has(i.id) ? " on" : ""}" data-id="${esc(i.id)}" data-p="${esc(i.poster || "")}">
      <span class="pp"><img alt=""><i>${esc(i.title)}</i></span><b>${esc(i.title)}</b>
    </button>`).join("") || `<p class="hint">ما في نتائج</p>`;
  $("#pickGrid").querySelectorAll(".pick[data-p]").forEach(el => el.dataset.p && pio.observe(el));
  $("#pickCount").textContent = `محدد: ${picked.size}`;
}
$("#pickBtn").onclick = () => openPicker(tab);
$("#pickQ").oninput = renderPicker;
$("#pickGrid").onclick = e => {
  const b = e.target.closest(".pick"); if (!b) return;
  const id = b.dataset.id;
  picked.has(id) ? picked.delete(id) : picked.add(id);
  b.classList.toggle("on", picked.has(id));
  $("#pickCount").textContent = `محدد: ${picked.size}`;
};
$("#picker").onclose = () => {
  if ($("#picker").returnValue !== "save" || !pickList) return;
  let changed = 0;
  for (const it of lib.items) {
    const has = it.lists.includes(pickList), want = picked.has(it.id);
    if (want && !has) { it.lists.push(pickList); changed++; }
    else if (!want && has) { it.lists = it.lists.filter(x => x !== pickList); changed++; }
  }
  if (changed) commit();
};

$("#viewBtn").onclick = () => { view = view === "list" ? "grid" : "list"; localStorage.setItem("cl_view", view); render(); };
$("#genres").onclick = e => { const b = e.target.closest("button"); if (!b) return; genre = b.dataset.g; render(); };
$("#q").oninput = render;
$("#sort").onchange = render;
$("#grid").onclick = e => { const c = e.target.closest(".card"); if (c) openEditor(lib.items.find(i => i.id === c.dataset.id)); };
$("#addBtn").onclick = () => openEditor(null);
$("#posterFile").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  newPoster = await resizeImage(f); $("#posterPreview").src = newPoster;
};
$("#form").elements.posterUrl.oninput = e => { if (!newPoster) $("#posterPreview").src = e.target.value; };
$("#dlg").onclose = () => { if ($("#dlg").returnValue === "save") saveEditor(); };
$("#delBtn").onclick = () => {
  if (!editing || !confirm(`حذف "${editing.title}"؟`)) return;
  lib.items = lib.items.filter(i => i !== editing);
  $("#dlg").close(); commit();
};

/* ---------- movie info: search + auto-fill (Cinemeta / IMDb data, no key needed) ---------- */
const META = "https://v3-cinemeta.strem.io";
const GENRES_AR = { Action: "اكشن", Adventure: "مغامرة", Animation: "رسوم متحركة", Biography: "سيرة ذاتية", Comedy: "كوميدي",
  Crime: "جريمة", Documentary: "وثائقي", Drama: "دراما", Family: "عائلي", Fantasy: "فانتازيا", History: "تاريخي", Horror: "رعب",
  Music: "موسيقي", Musical: "موسيقي", Mystery: "غموض", Romance: "رومانسي", "Sci-Fi": "خيال علمي", Sport: "رياضي",
  Thriller: "اثارة", War: "حرب", Western: "غربي", "Reality-TV": "واقعي", "Talk-Show": "حواري", "Game-Show": "مسابقات" };
let pickedMeta = null, acTimer, acSeq = 0;

async function searchTitles(q) {
  const get = type => fetch(`${META}/catalog/${type}/top/search=${encodeURIComponent(q)}.json`)
    .then(r => r.json()).then(j => (j.metas || []).slice(0, 6)).catch(() => []);
  const [m, s] = await Promise.all([get("movie"), get("series")]);
  const out = [];
  for (let i = 0; i < 6; i++) { if (m[i]) out.push(m[i]); if (s[i]) out.push(s[i]); }
  const ql = q.toLowerCase();
  return out.sort((a, b) => (b.name.toLowerCase().startsWith(ql) ? 1 : 0) - (a.name.toLowerCase().startsWith(ql) ? 1 : 0)).slice(0, 8);
}
async function getDetails(type, id) {
  try {
    const m = (await (await fetch(`${META}/meta/${type}/${id}.json`)).json()).meta || {};
    return {
      imdb: id, type, title: m.name, year: String(m.year || m.releaseInfo || "").slice(0, 4),
      rating: m.imdbRating || "", genre: (m.genres || m.genre || []).map(g => GENRES_AR[g] || g)[0] || "",
      poster: `https://images.metahub.space/poster/medium/${id}/img`,
    };
  } catch { return null; }
}
function looksLikeName(s) { return s.length >= 2 && !/^(img|dsc|pxl|screenshot|photo|image|whatsapp)\b|^\d+$/i.test(s); }

function updateLinks(it) {
  const t = (it && it.title) || "", y = (it && it.year) || "";
  const q = encodeURIComponent(t);
  $("#links").innerHTML = !t ? "" : [
    `<a class="imdb" target="_blank" rel="noopener" href="${it.imdb ? `https://www.imdb.com/title/${it.imdb}/` : `https://www.imdb.com/find/?q=${q}`}">IMDb${it.rating ? " ★ " + esc(it.rating) : ""}</a>`,
    `<a target="_blank" rel="noopener" href="https://www.rottentomatoes.com/search?search=${q}">Rotten Tomatoes</a>`,
    `<a target="_blank" rel="noopener" href="https://letterboxd.com/search/${q}/">Letterboxd</a>`,
    `<a target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(t + " " + y + " trailer")}">الإعلان ▶</a>`,
    `<a target="_blank" rel="noopener" href="https://www.google.com/search?q=${encodeURIComponent(t + " " + y)}">Google</a>`,
  ].join("");
  const w = $("#watchBtn");
  w.hidden = !t;
  // JustWatch: shows where the title is legally available to stream in Iraq (works on any network)
  w.href = `https://www.justwatch.com/iq/search?q=${q}`;
}

const titleInput = $("#form").elements.title;
titleInput.addEventListener("input", () => {
  pickedMeta = null;
  clearTimeout(acTimer);
  const q = titleInput.value.trim();
  if (q.length < 2) { $("#ac").hidden = true; return; }
  acTimer = setTimeout(async () => {
    const seq = ++acSeq;
    $("#ac").hidden = false; $("#ac").innerHTML = `<p class="hint">جاري البحث…</p>`;
    const res = await searchTitles(q);
    if (seq !== acSeq) return;
    $("#ac").innerHTML = res.length ? res.map(r => `
      <button type="button" data-id="${esc(r.id)}" data-type="${esc(r.type)}">
        <img src="${esc(r.poster || "")}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">
        <span><b>${esc(r.name)}</b><small>${esc(r.releaseInfo || "")} • ${r.type === "series" ? "مسلسل" : "فيلم"}</small></span>
      </button>`).join("") : `<p class="hint">ما لقيت نتائج — تقدر تكمل بالاسم اللي كتبته</p>`;
  }, 300);
});
titleInput.addEventListener("blur", () => setTimeout(() => $("#ac").hidden = true, 200));
$("#ac").addEventListener("mousedown", e => e.preventDefault());
$("#ac").onclick = async e => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  $("#ac").hidden = true;
  const d = await getDetails(b.dataset.type, b.dataset.id); if (!d) return;
  pickedMeta = d;
  const f = $("#form").elements;
  f.title.value = d.title; f.year.value = d.year; f.rating.value = d.rating;
  if (d.genre) f.genre.value = d.genre;
  if (!newPoster) { f.posterUrl.value = d.poster; $("#posterPreview").src = d.poster; }
  updateLinks({ ...d });
};

/* ---------- bulk add: many covers at once ---------- */
let bulkItems = [];
const nameFromFile = f => f.name.replace(/\.[^.]+$/, "").replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();
async function addBulkFiles(files) {
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    try { bulkItems.push({ title: nameFromFile(f), poster: await resizeImage(f) }); } catch {}
  }
  renderBulk();
  bulkItems.forEach(b => { if (!b.meta && !b.tried) guessBulk(b); });
}
// Guess the title from the file name and pull year / rating / genre
async function guessBulk(b, q = b.title) {
  b.tried = true;
  if (!looksLikeName(q)) return;
  const [top] = await searchTitles(q);
  if (!top) { b.meta = null; return renderBulkRow(b); }
  b.meta = await getDetails(top.type, top.id);
  if (b.meta && !b.edited) b.title = b.meta.title;
  renderBulkRow(b);
}
function renderBulkRow(b) {
  const i = bulkItems.indexOf(b); if (i < 0) return;
  const row = $(`#bulkRows .bulk-row[data-i="${i}"]`); if (!row) return;
  const inp = row.querySelector("input");
  if (document.activeElement !== inp) inp.value = b.title;
  row.querySelector(".guess").textContent = b.meta
    ? `✓ ${b.meta.title} ${b.meta.year}${b.meta.rating ? " ★" + b.meta.rating : ""}` : (b.tried ? "" : "");
}
function renderBulk() {
  $("#bulkTitle").textContent = `إضافة متعددة (${bulkItems.length})`;
  $("#bulkSave").disabled = !bulkItems.length;
  $("#bulkRows").innerHTML = bulkItems.map((b, i) => `
    <div class="bulk-row" data-i="${i}">
      <img src="${b.poster}" alt="">
      <button type="button" class="rm" aria-label="إزالة">✕</button>
      <input value="${esc(b.title)}" placeholder="الاسم">
      <span class="guess">${b.meta ? esc(`✓ ${b.meta.title} ${b.meta.year}${b.meta.rating ? " ★" + b.meta.rating : ""}`) : ""}</span>
    </div>`).join("");
}
$("#bulkFiles").onchange = async e => {
  const files = [...e.target.files]; e.target.value = "";
  if (!files.length) return;
  bulkItems = [];
  const d = $("#bulk");
  $("#bulkLists").innerHTML = listCheckboxes([tab === "all" ? "later" : tab]);
  $("#bulkGenre").value = "";
  $("#bulkRows").innerHTML = `<p class="hint">جاري تجهيز ${files.length} صورة…</p>`;
  d.returnValue = ""; d.showModal();
  await addBulkFiles(files);
};
$("#bulkMore").onchange = async e => { const files = [...e.target.files]; e.target.value = ""; await addBulkFiles(files); };
let bulkTimer;
$("#bulkRows").oninput = e => {
  const r = e.target.closest(".bulk-row"); if (!r) return;
  const b = bulkItems[r.dataset.i];
  b.title = e.target.value; b.edited = true; b.meta = null;
  r.querySelector(".guess").textContent = "";
  clearTimeout(bulkTimer);
  bulkTimer = setTimeout(() => guessBulk(b, b.title.trim()), 600);
};
$("#bulkRows").onclick = e => {
  if (!e.target.classList.contains("rm")) return;
  bulkItems.splice(e.target.closest(".bulk-row").dataset.i, 1); renderBulk();
};
$("#bulk").onclose = () => {
  if ($("#bulk").returnValue !== "save" || !bulkItems.length) { bulkItems = []; return; }
  const lists = [...document.querySelectorAll("#bulkLists input:checked")].map(c => c.name);
  const genre = $("#bulkGenre").value.trim(), t = Date.now().toString(36);
  const added = bulkItems.filter(b => b.title.trim()).map((b, i) => {
    const m = b.meta || {};
    const it = { id: `u${t}${i}`, title: b.title.trim(), year: m.year || "", rating: m.rating || "",
      genre: genre || m.genre || "", lists: lists.length ? lists : ["later"], poster: b.poster };
    if (m.imdb) { it.imdb = m.imdb; it.type = m.type; }
    return it;
  });
  lib.items.unshift(...added);
  bulkItems = [];
  commit();
  showSync(`أُضيف ${added.length} عنوان`, cfg.token ? 0 : 3000);
};

$("#settingsBtn").onclick = () => {
  $("#sRepo").value = cfg.repo; $("#sPriv").value = cfg.privRepo; $("#sToken").value = cfg.token;
  const s = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
  $("#sStatus").textContent = (cfg.token ? "المزامنة مفعّلة." : "المزامنة غير مفعّلة — الإضافات تُحفظ على هذا الجهاز فقط.") +
    (s.exp ? " الجلسة تنتهي في " + new Date(s.exp).toLocaleDateString("ar") : "");
  $("#settings").returnValue = ""; $("#settings").showModal();
};
$("#settings").onclose = () => {
  if ($("#settings").returnValue !== "save") return;
  cfg.repo = $("#sRepo").value.trim(); cfg.privRepo = $("#sPriv").value.trim(); cfg.token = $("#sToken").value.trim();
  localStorage.setItem(LS_CFG, JSON.stringify(cfg));
  if (cfg.token && cfg.repo) push();
};
$("#lockBtn").onclick = lock;

$("#lockForm").onsubmit = async e => {
  e.preventDefault();
  const btn = $("#lockForm button"), err = $("#lockErr");
  btn.disabled = true; err.textContent = "";
  try { await unlock($("#pw").value); start(); }
  catch { err.textContent = "الرمز غير صحيح"; KEY = null; }
  btn.disabled = false;
};

async function start() {
  document.body.classList.remove("locked");
  $("#lockScreen").hidden = true;
  await load();
}

// Always pick up new versions: check for an updated service worker on every open, reload once when it takes over
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then(r => r.update()).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
restoreSession().then(ok => ok ? start() : ($("#lockScreen").hidden = false, $("#pw").focus()));
