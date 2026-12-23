(function () {
"use strict";

const BUCKET = "gb-restaurant-photos";
const PEOPLE = ["Guilherme", "Bianca"];
const cfg = window.GB_CONFIG || {};
const configured = Boolean(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY) &&
  !cfg.SUPABASE_URL.includes("COLE_AQUI") && !cfg.SUPABASE_ANON_KEY.includes("COLE_AQUI");
const libOk = Boolean(window.supabase && window.supabase.createClient);
const sb = configured && libOk ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;

const $ = (id) => document.getElementById(id);
const savedPerson = localStorage.getItem("gb-person");
let person = PEOPLE.includes(savedPerson) ? savedPerson : "Guilherme";
let restaurants = [], ratings = [];
let selectedPhotos = [], realtimeChannel = null;
let photos = [];
let gal = { id: null, list: [], i: 0 };
let editingRatingIds = {};
const RATING_BLOCKS = [["Guilherme", "guilherme", "DO GUILHERME"], ["Bianca", "bianca", "DA BIANCA"]];
let toastTimer = null, reloadTimer = null;

/* ---------- utilidades ---------- */
function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}
function localDate() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function prettyDate(value) {
  if (!value) return "Data não informada";
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
}
function esc(value = "") {
  return String(value).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function scoreText(value) {
  return value == null ? "—" : Number(value).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
function newId() {
  return (crypto.randomUUID && crypto.randomUUID()) || (Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
}

function ratingSummary(id) {
  const items = ratings.filter(r => r.restaurant_id === id).sort((a, b) =>
    (b.visit_date || "").localeCompare(a.visit_date || "") || (b.created_at || "").localeCompare(a.created_at || ""));
  const avg = items.length ? items.reduce((a, r) => a + Number(r.score), 0) / items.length : null;
  const people = new Set(items.map(i => i.person_name)).size;
  return { avg, count: items.length, items, people };
}
function personStats(items, name) {
  const mine = items.filter(i => i.person_name === name);
  return { count: mine.length, avg: mine.length ? mine.reduce((a, r) => a + Number(r.score), 0) / mine.length : null };
}
function norm(t) {
  return String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLocaleLowerCase("pt-BR");
}
function photoUrl(path) {
  if (!path || !sb) return "";
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
function photosOf(r) {
  const list = photos.filter(p => p.restaurant_id === r.id)
    .map(p => ({ id: p.id, path: p.photo_path, date: p.taken_at || r.visit_date, dish: p.dish || "", description: p.description || "" }));
  if (r.photo_path && !list.some(p => p.path === r.photo_path)) list.push({ id: null, path: r.photo_path, date: r.visit_date, dish: "", description: "" });
  return list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}
function removePhoto(path) {
  if (!path || !sb) return;
  sb.storage.from(BUCKET).remove([path]).catch(() => {});
}

/* ---------- textos, links e notas ---------- */
const CUISINES = ["Japonesa", "Pizza", "Hambúrguer", "Brasileira", "Italiana", "Churrasco", "Frutos do mar", "Doces e sobremesas", "Padaria e café", "Pastel e lanches", "Mexicana", "Árabe", "Chinesa", "Vegetariana"];
const PRICE_LABEL = { 1: "$", 2: "$$", 3: "$$$", 4: "$$$$" };
const PRICE_WORD = { 1: "econômico", 2: "moderado", 3: "caro", 4: "muito caro" };
const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "na", "no", "nas", "nos", "em", "com", "para", "por"]);
const RETURN_LABEL = { sim: "Sim", talvez: "Talvez", nao: "Não" };
const CRITERIA = [["food", "Comida"], ["service", "Atendimento"], ["ambience", "Ambiente"]];

function capWord(w) {
  const i = w.search(/[a-zà-ÿ]/i);
  return i < 0 ? w : w.slice(0, i) + w[i].toLocaleUpperCase("pt-BR") + w.slice(i + 1);
}
// "paulo pizza" vira "Paulo Pizza"; palavras que já têm maiúscula (BBQ, McDonald's) ficam como estão
function titleCase(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean)
    .map((w, i) => /[A-ZÀ-Ý]/.test(w) ? w : (i > 0 && SMALL_WORDS.has(w) ? w : capWord(w))).join(" ");
}
// "Kentaro (Barra Shopping)" vira nome "Kentaro" e detalhe "Barra Shopping"
function splitName(raw) {
  const m = String(raw || "").trim().match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  return m && m[1] ? { name: m[1].trim(), extra: m[2].trim() } : { name: String(raw || "").trim(), extra: "" };
}
function shownName(r) { return splitName(r.name).name; }
// reaproveita a grafia que já existe ("barra" vira "Barra") para o campo não ficar torto
function canon(value, key) {
  const v = String(value || "").trim();
  if (!v) return null;
  const hit = restaurants.map(r => r[key]).find(x => x && norm(x) === norm(v));
  return hit || titleCase(v);
}
function shortDate(value) {
  return value ? new Date(value + "T12:00:00").toLocaleDateString("pt-BR") : "sem data";
}
function addressText(r) {
  const a = (r.address || "").trim();
  return /^https?:\/\//i.test(a) ? "" : a;
}
function mapQuery(r) {
  return [splitName(r.name).name, addressText(r), r.city, "Rio de Janeiro", "RJ"].filter(Boolean).join(", ");
}
function mapLink(r) {
  const a = (r.address || "").trim();
  if (/^https?:\/\//i.test(a)) return a;
  return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(mapQuery(r));
}
function directionsLink(r) {
  const a = (r.address || "").trim();
  const dest = /^https?:\/\//i.test(a) ? mapQuery(r) : [addressText(r) || splitName(r.name).name, r.city, "Rio de Janeiro", "RJ"].filter(Boolean).join(", ");
  return "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(dest);
}
function webLink(r) {
  const w = (r.website || "").trim();
  if (!w || /\s/.test(w)) return null;
  if (w[0] === "@") return { url: "https://www.instagram.com/" + w.slice(1), label: "Instagram" };
  if (/^https?:\/\//i.test(w)) return { url: w, label: /instagram\.com/i.test(w) ? "Instagram" : "Site" };
  if (/[./]/.test(w)) return { url: "https://" + w, label: /instagram\.com/i.test(w) ? "Instagram" : "Site" };
  return { url: "https://www.instagram.com/" + w, label: "Instagram" };
}
function band(v) {
  if (v === null || v === undefined) return "none";
  return v >= 9 ? "great" : v >= 7 ? "good" : v >= 5 ? "ok" : "low";
}
function scoreBar(v) {
  return v === null || v === undefined ? "" : `<span class="bar band-${band(v)}"><i style="width:${Math.max(3, Math.round(v * 10))}%"></i></span>`;
}
function dbError(err) {
  const m = (err && err.message) || "";
  return /column|schema cache/i.test(m) ? "O banco ainda não tem os campos novos. Rode o migracao-melhorias.sql no Supabase." : m;
}
// só manda campo novo para o banco quando ele já foi criado (ou quando há valor preenchido)
let hasV2 = true;
function withExtras(row, extras) {
  Object.keys(extras).forEach(k => { if (hasV2 || extras[k] !== null) row[k] = extras[k]; });
  return row;
}

function extrasHTML(p, v = {}) {
  const n = k => (v[k] === null || v[k] === undefined) ? "" : esc(v[k]);
  const opt = (val, label) => `<option value="${val}"${v.would_return === val ? " selected" : ""}>${label}</option>`;
  const hasCrit = CRITERIA.some(([k]) => v[k + "_score"] != null);
  return `<div class="extras">
    <div class="field"><label for="${p}-dish">PRATO PEDIDO OU DESTAQUE DA VISITA</label><input id="${p}-dish" maxlength="140" placeholder="Ex.: Mil-folhas de chocolate" value="${n("dish")}"></div>
    <div class="field"><label for="${p}-return">VOLTARIA?</label><select id="${p}-return"><option value="">Não informar</option>${opt("sim", "Sim")}${opt("talvez", "Talvez")}${opt("nao", "Não")}</select></div>
    <details class="criteria-details"${hasCrit ? " open" : ""}><summary>Notas separadas: comida, atendimento e ambiente</summary>
      <div class="criteria-grid">${CRITERIA.map(([k, l]) => `<div class="field"><label for="${p}-${k}">${l.toUpperCase()}</label><input id="${p}-${k}" type="number" min="0" max="10" step="0.1" inputmode="decimal" placeholder="0 a 10" value="${n(k + "_score")}"></div>`).join("")}</div>
    </details>
  </div>`;
}
function readExtras(p, who) {
  const num = (k, label) => {
    const raw = $(`${p}-${k}`).value.trim();
    if (raw === "") return null;
    const x = Number(raw);
    if (!Number.isFinite(x) || x < 0 || x > 10) throw new Error(`${label} de ${who}: use uma nota entre 0 e 10.`);
    return x;
  };
  return {
    dish: $(`${p}-dish`).value.trim() || null,
    would_return: $(`${p}-return`).value || null,
    food_score: num("food", "Comida"),
    service_score: num("service", "Atendimento"),
    ambience_score: num("ambience", "Ambiente")
  };
}
function fillExtras(p, v = {}) {
  $(`${p}-dish`).value = v.dish || "";
  $(`${p}-return`).value = v.would_return || "";
  CRITERIA.forEach(([k]) => { $(`${p}-${k}`).value = v[k + "_score"] ?? ""; });
  const d = $(`${p}-dish`).closest(".extras").querySelector("details");
  d.open = CRITERIA.some(([k]) => v[k + "_score"] != null);
}
function noteHint(el, hint) {
  const len = el.value.trim().length;
  hint.textContent = len === 0 ? "Conte o que pediram e o que mais marcou nessa visita."
    : len < 40 ? "Dá para ir um pouco além: como estava o prato, o atendimento, se voltariam?" : "";
}
function injectExtras() {
  RATING_BLOCKS.forEach(([, key]) => {
    const field = $(key + "-score").closest(".rating-field");
    field.querySelector(`label[for="${key}-note"]`).insertAdjacentHTML("beforebegin", extrasHTML(key));
    const note = $(key + "-note");
    const hint = document.createElement("small");
    hint.className = "note-hint";
    note.insertAdjacentElement("afterend", hint);
    noteHint(note, hint);
    note.addEventListener("input", () => noteHint(note, hint));
    note.closest("form").addEventListener("reset", () => setTimeout(() => noteHint(note, hint), 0));
  });
}

/* ---------- modais ---------- */
function setAppHeight() {
  const vv = window.visualViewport;
  const root = document.documentElement.style;
  root.setProperty("--app-h", (vv ? vv.height : window.innerHeight) + "px");
  root.setProperty("--app-top", (vv ? vv.offsetTop : 0) + "px");
}
setAppHeight();
window.addEventListener("resize", setAppHeight);
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", setAppHeight);
  window.visualViewport.addEventListener("scroll", setAppHeight);
}
document.addEventListener("focusin", e => {
  if (e.target.matches("input, textarea, select")) {
    setTimeout(() => { setAppHeight(); e.target.scrollIntoView({ block: "center", behavior: "smooth" }); }, 350);
  }
});
let lockY = 0;
function lockScroll() {
  if (document.body.style.position === "fixed") return;
  lockY = window.scrollY;
  Object.assign(document.body.style, { position: "fixed", top: `-${lockY}px`, left: "0", right: "0", width: "100%" });
}
function unlockScroll() {
  if (document.body.style.position !== "fixed") return;
  Object.assign(document.body.style, { position: "", top: "", left: "", right: "", width: "" });
  window.scrollTo({ top: lockY, behavior: "instant" });
}
function openModal(id) {
  $(id).classList.remove("hidden");
  $(id).setAttribute("aria-hidden", "false");
  lockScroll();
}
function resetRestaurantForm() {
  delete $("restaurant-form").dataset.editId; delete $("restaurant-form").dataset.mode;
  $("modal-title").innerHTML = "Adicionar <em>restaurante.</em>";
  $("save-restaurant").textContent = "Salvar experiência";
}
function closeModal(id) {
  if (id === "detail-modal") {
    detailPushed = false;
    if (location.hash.startsWith("#restaurante=")) history.replaceState(null, "", location.pathname + location.search);
  }
  $(id).classList.add("hidden");
  $(id).setAttribute("aria-hidden", "true");
  if (id === "restaurant-modal") resetRestaurantForm();
  if (document.querySelectorAll(".modal:not(.hidden)").length === 0) unlockScroll();
}
// fechar pelo X, fundo ou Esc: se o card foi aberto por nós, o "voltar" do navegador faz o trabalho
function closeByUser(id) {
  if (id === "detail-modal" && detailPushed) history.back();
  else closeModal(id);
}
function routeFromHash() {
  const m = location.hash.match(/^#restaurante=(.+)$/);
  if (m) {
    if (restaurants.some(r => r.id === m[1])) { closeModal("gallery-modal"); openDetail(m[1], { noPush: true }); }
  } else {
    closeModal("gallery-modal");
    closeModal("detail-modal");
  }
}
function syncPersonUI() {
  $("person-select").value = person;
}

/* ---------- dados ---------- */
async function loadData() {
  if (!sb) return;
  const [restRes, rateRes, photoRes] = await Promise.all([
    sb.from("gb_restaurants").select("*").order("visit_date", { ascending: false }),
    sb.from("gb_ratings").select("*"),
    sb.from("gb_photos").select("*").order("created_at", { ascending: true })
  ]);
  if (restRes.error || rateRes.error) {
    console.error(restRes.error, rateRes.error);
    toast("Não foi possível carregar. Confira o config.js e se o schema.sql foi executado.");
    loaded = true;
    document.body.classList.remove("loading");
    $("ranking-list").innerHTML = '<div class="empty-state"><h3>Não consegui carregar o ranking.</h3><p>Confira a internet e tente de novo em instantes.</p></div>';
    return;
  }
  restaurants = restRes.data || [];
  ratings = rateRes.data || [];
  if (photoRes.error) console.warn("Galeria indisponível (rode o migracao-fotos.sql no Supabase):", photoRes.error.message);
  photos = photoRes.error ? [] : (photoRes.data || []);
  hasV2 = !restaurants.length || ("cuisine" in restaurants[0]);
  loaded = true;
  fillFilters();
  render();
  if (!routed) { routed = true; routeFromHash(); }
}
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(loadData, 350);
}

/* ---------- ranking ---------- */
const PAGE = 24;
let shown = PAGE, loaded = false, routed = false, detailPushed = false;
const filters = { city: "", cuisine: "", min: "", year: "" };

function visitsOf(items) {
  const sorted = [...items].sort((a,b)=>(a.visit_date||"").localeCompare(b.visit_date||"") || (a.created_at||"").localeCompare(b.created_at||""));
  const visits = [];
  for (const it of sorted) {
    let v = visits[visits.length-1];
    if (!v || v.items.some(i=>i.person_name===it.person_name)) { v = { date: it.visit_date, items: [] }; visits.push(v); }
    v.items.push(it);
  }
  return visits.reverse();
}
function visitInfo(r, s) {
  const visits = visitsOf(s.items);
  const last = visits.length ? visits[0].date : r.visit_date;
  return visits.length > 1 ? `Última visita em ${shortDate(last)} · ${visits.length} visitas` : `Visitado em ${shortDate(last)}`;
}
function subLine(r) {
  const nm = splitName(r.name);
  const parts = [r.city, nm.extra && norm(nm.extra) !== norm(r.city || "") ? nm.extra : "", r.cuisine, r.price_range ? PRICE_LABEL[r.price_range] : ""].filter(Boolean);
  return parts.join(" · ") || "Uma experiência do casal";
}
function altText(r) {
  const dishes = [...new Set(ratingSummary(r.id).items.map(i => i.dish).filter(Boolean))].slice(0, 3);
  return `Foto de ${shownName(r)}${r.city ? ", em " + r.city : ""}${dishes.length ? ". Pratos pedidos: " + dishes.join(", ") : ""}`;
}
function photoHTML(r, cls) {
  return r.photo_path
    ? `<img class="${cls}" data-gallery="1" src="${esc(photoUrl(r.photo_path))}" alt="${esc(altText(r))}" loading="lazy">`
    : `<div class="${cls} placeholder">G&amp;B</div>`;
}
function posNumber(c) {
  if (c.mode !== "score") return `<span class="pos-chip" title="Posição no ranking">#${c.pos || "—"}</span>`;
  return `${c.pos ? String(c.pos).padStart(2, "0") : "—"}${c.tied ? "<small>empate</small>" : ""}`;
}
function cardHTML(r, c) {
  const label = c.s.people === 2 ? "NOTA DO CASAL" : c.s.people === 1 ? "NOTA PARCIAL" : "SEM NOTAS";
  return `<article class="rank-card" data-id="${esc(r.id)}" tabindex="0" role="button" aria-label="Ver ${esc(shownName(r))}">
    <div class="rank-number ${c.pos && c.pos <= 3 && c.mode === "score" ? "top" : ""}">${posNumber(c)}</div>${photoHTML(r, "rank-photo")}
    <div class="rank-info"><h3>${esc(shownName(r))}</h3><p>${esc(subLine(r))}</p><div class="rank-meta">${visitsOf(c.s.items).length>1?"📁 ":""}${esc(visitInfo(r, c.s))} · ${c.s.count} ${c.s.count === 1 ? "avaliação" : "avaliações"}</div></div>
    <div class="rank-score band-${band(c.avg)}"><strong>${scoreText(c.avg)}</strong>${scoreBar(c.avg)}<small>${label}</small></div><div class="rank-arrow">↗</div>
  </article>`;
}
function podiumHTML(r, c) {
  return `<article class="podium-card medal-${c.pos}" data-id="${esc(r.id)}" tabindex="0" role="button" aria-label="Ver ${esc(shownName(r))}">
    <div class="podium-photo">${photoHTML(r, "podium-img")}<span class="medal">${c.pos}º</span>${c.tied ? '<em class="tie-tag">empate</em>' : ""}</div>
    <h3>${esc(shownName(r))}</h3><p>${esc(subLine(r))}</p>
    <div class="podium-score band-${band(c.avg)}"><strong>${scoreText(c.avg)}</strong>${scoreBar(c.avg)}</div>
  </article>`;
}

function fillFilters() {
  const uniq = arr => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
  const years = [...new Set([...ratings.map(i => i.visit_date), ...restaurants.map(r => r.visit_date)].filter(Boolean).map(d => d.slice(0, 4)))].sort().reverse();
  const set = (id, label, values) => {
    const el = $(id), key = el.dataset.key;
    el.innerHTML = `<option value="">${label}</option>` + values.map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join("");
    el.value = values.includes(filters[key]) ? filters[key] : "";
    filters[key] = el.value;
  };
  set("f-city", "Todos os bairros", uniq(restaurants.map(r => r.city)));
  set("f-cuisine", "Todas as culinárias", uniq(restaurants.map(r => r.cuisine)));
  set("f-year", "Todos os anos", years);
  $("f-min").value = filters.min;
  const opts = arr => arr.map(v => `<option value="${esc(v)}">`).join("");
  $("city-list").innerHTML = opts(uniq(restaurants.map(r => r.city)));
  $("cuisine-list").innerHTML = opts(uniq([...CUISINES, ...restaurants.map(r => r.cuisine)]));
}

function render() {
  const mode = $("sort-select").value;
  const sum = new Map(restaurants.map(r => [r.id, ratingSummary(r.id)]));
  const avgOf = new Map(restaurants.map(r => { const a = sum.get(r.id).avg; return [r.id, a === null ? null : Math.round(a * 100) / 100]; }));
  const lastOf = new Map(restaurants.map(r => {
    const d = sum.get(r.id).items.map(i => i.visit_date).filter(Boolean).sort();
    return [r.id, d.length ? d[d.length - 1] : (r.visit_date || "")];
  }));
  const byLast = (a, b) => lastOf.get(b.id).localeCompare(lastOf.get(a.id));

  // posição real: sempre pela média; médias iguais dividem a mesma posição
  const byScore = restaurants.filter(r => avgOf.get(r.id) !== null)
    .sort((a, b) => (avgOf.get(b.id) - avgOf.get(a.id)) || byLast(a, b));
  const position = new Map(), posCount = new Map();
  byScore.forEach((r, i) => {
    const prev = byScore[i - 1];
    const p = prev && avgOf.get(prev.id) === avgOf.get(r.id) ? position.get(prev.id) : i + 1;
    position.set(r.id, p);
    posCount.set(p, (posCount.get(p) || 0) + 1);
  });

  const sorted = [...restaurants].sort((a, b) => {
    if (mode === "recent") return byLast(a, b);
    if (mode === "oldest") return -byLast(a, b);
    if (mode === "name") return shownName(a).localeCompare(shownName(b), "pt-BR");
    return ((avgOf.get(b.id) ?? -1) - (avgOf.get(a.id) ?? -1)) || byLast(a, b);
  });

  const q = norm($("search-input").value);
  const activeFilters = Object.values(filters).filter(Boolean).length;
  const filtered = sorted.filter(r => {
    const s = sum.get(r.id);
    if (q && !norm(`${r.name} ${r.city || ""} ${r.cuisine || ""} ${s.items.map(i => i.dish || "").join(" ")}`).includes(q)) return false;
    if (filters.city && r.city !== filters.city) return false;
    if (filters.cuisine && r.cuisine !== filters.cuisine) return false;
    if (filters.min && !((avgOf.get(r.id) ?? -1) >= Number(filters.min))) return false;
    if (filters.year) {
      const years = s.items.length ? s.items.map(i => i.visit_date || "") : [r.visit_date || ""];
      if (!years.some(d => d.startsWith(filters.year))) return false;
    }
    return true;
  });

  // estatísticas (empates no melhor avaliado mostram todos os empatados)
  $("stat-count").textContent = restaurants.length;
  const top = byScore.length ? avgOf.get(byScore[0].id) : null;
  const bests = byScore.filter(r => avgOf.get(r.id) === top);
  $("stat-best").textContent = top === null ? "—" : scoreText(top);
  $("stat-best-name").textContent = !bests.length ? "Aguardando avaliações"
    : bests.length <= 2 ? bests.map(shownName).join(" e ")
    : `${shownName(bests[0])}, ${shownName(bests[1])} e mais ${bests.length - 2}`;
  const avg = byScore.length ? byScore.reduce((a, r) => a + avgOf.get(r.id), 0) / byScore.length : null;
  $("stat-average").textContent = avg === null ? "—" : scoreText(avg);
  document.body.classList.toggle("loading", !loaded);

  // foto do topo: o prato do restaurante mais bem avaliado que tiver foto
  const heroR = byScore.find(r => r.photo_path || photosOf(r).length);
  const heroPath = heroR && (heroR.photo_path || photosOf(heroR)[0].path);
  if (heroPath) {
    $("hero-image").style.backgroundImage = `linear-gradient(90deg,rgba(17,17,15,.05),rgba(17,17,15,.2)),url("${photoUrl(heroPath)}")`;
    $("hero-kicker").textContent = "DESTAQUE DO RANKING";
    $("hero-title").textContent = shownName(heroR);
    $("hero-sub").textContent = "NOTA " + scoreText(avgOf.get(heroR.id));
  }

  // barra de busca e filtros
  $("search-clear").classList.toggle("hidden", !$("search-input").value);
  $("filters-count").textContent = activeFilters;
  $("filters-count").classList.toggle("hidden", !activeFilters);
  $("filters-toggle").classList.toggle("on", activeFilters > 0);
  const n = filtered.length;
  $("results-count").textContent = (q || activeFilters)
    ? `${n} de ${restaurants.length} ${restaurants.length === 1 ? "restaurante" : "restaurantes"}`
    : `${restaurants.length} ${restaurants.length === 1 ? "restaurante" : "restaurantes"}`;
  $("sort-note").textContent = mode === "score" ? "" :
    `${mode === "recent" ? "Mais recentes primeiro" : mode === "oldest" ? "Mais antigos primeiro" : "Em ordem alfabética"}. O # é a posição no ranking.`;
  $("rank-rule").classList.toggle("hidden", mode !== "score" || !byScore.length);

  $("empty-state").classList.toggle("hidden", !(loaded && restaurants.length === 0));
  $("ranking-list").classList.toggle("hidden", restaurants.length === 0);
  $("no-results").classList.toggle("hidden", !(restaurants.length > 0 && filtered.length === 0));
  if (!loaded) return;

  const ctx = r => ({ s: sum.get(r.id), avg: avgOf.get(r.id), pos: position.get(r.id), tied: (posCount.get(position.get(r.id)) || 0) > 1, mode });
  const podiumMode = mode === "score" && !q && !activeFilters && filtered.filter(r => avgOf.get(r.id) !== null).length >= 3;
  const podium = podiumMode ? filtered.slice(0, 3) : [];
  const rest = podiumMode ? filtered.slice(3) : filtered;
  $("podium").classList.toggle("hidden", !podium.length);
  $("podium").innerHTML = podium.map(r => podiumHTML(r, ctx(r))).join("");

  const slice = rest.slice(0, shown);
  let html = "", lastYear = "";
  slice.forEach(r => {
    if (mode === "recent" || mode === "oldest") {
      const y = (lastOf.get(r.id) || "").slice(0, 4);
      if (y && y !== lastYear) { html += `<h4 class="year-head">${esc(y)}</h4>`; lastYear = y; }
    }
    html += cardHTML(r, ctx(r));
  });
  $("ranking-list").innerHTML = html;
  $("load-more-wrap").classList.toggle("hidden", rest.length <= shown);
  $("load-more").textContent = `Mostrar mais (${rest.length - shown} restantes)`;
}

/* ---------- adicionar ---------- */
function clearPhotoUI() {
  selectedPhotos = [];
  $("restaurant-photo").value = "";
  ["guilherme-photos","bianca-photos"].forEach(id => { const el = $(id); if (el) el.value = ""; });
  $("photo-preview").removeAttribute("src");
  $("photo-preview").classList.add("hidden");
  $("photo-label").innerHTML = "<strong>Escolher fotos</strong><small>Pode escolher várias · JPG, PNG ou WEBP</small>";
}
function openAdd() {
  if (!sb) toast(libOk ? "Falta configurar o Supabase no config.js. Dá para preencher, mas só salva depois disso." : "Não consegui carregar a biblioteca do Supabase. Confira a internet.");
  $("restaurant-form").reset();
  document.querySelectorAll(".criteria-details").forEach(d => { d.open = false; });
  resetRestaurantForm();
  $("restaurant-error").textContent = "";
  $("visit-date").value = localDate();
  editingRatingIds = {};
  RATING_BLOCKS.forEach(([, key, rotulo]) => {
    const h = $(key + "-score").closest(".rating-field");
    h.classList.remove("hidden");
    h.querySelector("h3").textContent = "AVALIAÇÃO " + rotulo;
  });
  clearPhotoUI();
  openModal("restaurant-modal");
  if (matchMedia("(pointer:fine)").matches) $("restaurant-name").focus();
}

/* ---------- detalhe ---------- */
function openDetail(id, opts = {}) {
  const r = restaurants.find(x => x.id === id);
  if (!r) return;
  const s = ratingSummary(id), pics = photosOf(r), img = photoUrl(r.photo_path || (pics[0] && pics[0].path));
  const nm = splitName(r.name);
  const dates = visitsOf(s.items).map(v => v.date);
  const lastVisit = dates.length ? dates[0] : r.visit_date;
  const box = name => {
    const p = personStats(s.items, name);
    return `<div class="rating-box"><span>${name.toUpperCase()}</span><strong class="band-${band(p.avg)}">${scoreText(p.avg)}</strong><p>${p.count ? p.count + (p.count === 1 ? " avaliação" : " avaliações") + (p.count > 1 ? " (média)" : "") : "Ainda sem avaliação."}</p></div>`;
  };
  const critAvg = k => {
    const v = s.items.map(i => i[k + "_score"]).filter(x => x !== null && x !== undefined).map(Number);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
  };
  const critHTML = CRITERIA.map(([k, l]) => {
    const a = critAvg(k);
    return a === null ? "" : `<div class="crit"><span>${l}</span><strong>${scoreText(a)}</strong>${scoreBar(a)}</div>`;
  }).join("");
  const retLine = PEOPLE.map(name => {
    const it = s.items.find(i => i.person_name === name && i.would_return);
    return it ? `${name}: ${RETURN_LABEL[it.would_return]}` : null;
  }).filter(Boolean).join(" · ");
  const web = webLink(r);
  const addr = addressText(r);
  const links = `<div class="detail-links"><a href="${esc(mapLink(r))}" target="_blank" rel="noopener">Ver no mapa</a>${web ? `<a href="${esc(web.url)}" target="_blank" rel="noopener">${esc(web.label)}</a>` : ""}</div>`;
  const historyItemHTML = it => {
    const crit = CRITERIA.filter(([k]) => it[k + "_score"] !== null && it[k + "_score"] !== undefined)
      .map(([k, l]) => `<span>${l} <b>${scoreText(it[k + "_score"])}</b></span>`).join("");
    return `
    <div class="history-item">
      <div class="history-head"><span>${esc(it.person_name.toUpperCase())} · ${esc(prettyDate(it.visit_date))}</span><strong class="band-${band(Number(it.score))}">${scoreText(it.score)}</strong></div>
      ${it.dish ? `<p class="dish"><b>Pediu:</b> ${esc(it.dish)}</p>` : ""}
      ${crit ? `<div class="crit-chips">${crit}</div>` : ""}
      ${it.would_return ? `<span class="return-tag ret-${esc(it.would_return)}">Voltaria: ${esc(RETURN_LABEL[it.would_return] || "")}</span>` : ""}
      ${it.note ? `<p>${esc(it.note)}</p>` : ""}
      <div class="history-actions"><button type="button" class="link-btn" data-edit="${esc(it.id)}">Editar</button><button type="button" class="link-btn" data-del="${esc(it.id)}">Excluir</button></div>
    </div>`;
  };
  const visitList = visitsOf(s.items);
  const visitDates = visitList.map(v => v.date);
  const historyHTML = visitList.map(v => {
    const d = v.date;
    const items = v.items;
    const avg = items.reduce((a,i)=>a+Number(i.score),0)/items.length;
    const dayPics = pics.filter(q => q.date === d);
    if (visitDates.length > 1) {
      const thumb = dayPics[0] ? dayPics[0].path : r.photo_path;
      const scores = PEOPLE.map(n => { const it = items.find(i => i.person_name === n); return it ? `${n} ${scoreText(it.score)}` : `${n} —`; }).join(" · ");
      const inner = items.map(it => historyItemHTML(it)).join("");
      return `<div class="visit-card"><button type="button" class="visit-card-head" data-visit-toggle="${esc(d)}">
        ${thumb ? `<img class="visit-thumb" src="${esc(photoUrl(thumb))}" alt="">` : `<div class="visit-thumb placeholder">G&amp;B</div>`}
        <span class="visit-card-info"><strong>📁 Visita de ${esc(prettyDate(d))}</strong><small>${esc(scores)}${dayPics.length ? " · " + dayPics.length + " foto(s)" : ""}</small></span>
        <span class="visit-card-score band-${band(avg)}"><strong>${scoreText(avg)}</strong><small>MÉDIA DA VISITA</small></span>
      </button><div class="visit-card-body hidden" id="visit-${esc(d)}">
        ${dayPics.length ? `<button type="button" class="link-btn" data-visit-photos="${esc(d)}">Ver fotos desta visita</button>` : ""}
        ${inner}
        <button type="button" class="btn btn-gold" data-again="1" style="margin-top:10px">＋ Avaliar novamente este restaurante</button>
      </div></div>`;
    }
    return items.map(it => historyItemHTML(it)).join("");
  }).join("");
  const sub = [r.city, nm.extra && norm(nm.extra) !== norm(r.city || "") ? nm.extra : "", r.cuisine, r.price_range ? `${PRICE_LABEL[r.price_range]} (${PRICE_WORD[r.price_range]})` : ""].filter(Boolean).join(" · ");
  $("detail-content").innerHTML = `
    <div class="detail-cover${img ? " has-photo" : ""}">${pics.length > 1 ? `<span class="photo-count">${pics.length} fotos</span>` : ""}${img ? `<img src="${esc(img)}" alt="${esc(altText(r))}">` : ""}<div class="detail-cover-title"><div class="modal-kicker">${dates.length > 1 ? "ÚLTIMA VISITA" : "VISITA"} · ${esc(prettyDate(lastVisit).toUpperCase())}</div><h2 id="detail-name">${esc(nm.name)}</h2></div></div>
    <div class="detail-body">
      <div class="detail-topline"><span>${esc(sub || "Bairro não informado")}</span><span>MÉDIA <strong class="detail-average band-${band(s.avg)}">${scoreText(s.avg)}</strong> / 10</span></div>
      ${links}
      <div class="detail-rating-grid">${box("Guilherme")}${box("Bianca")}</div>
      ${critHTML ? `<div class="crit-grid">${critHTML}</div>` : ""}
      ${retLine ? `<p class="return-line">Voltariam? ${esc(retLine)}</p>` : ""}
      <div class="history"><h4>${visitDates.length>1?"📁 PASTA DE VISITAS · MÉDIA GERAL "+scoreText(s.avg):"HISTÓRICO DE AVALIAÇÕES"}</h4>${historyHTML || '<p class="muted">Nenhuma avaliação ainda.</p>'}</div>
      ${r.general_note ? `<div class="detail-general"><strong>LEMBRETE DA VISITA</strong><br>${esc(r.general_note)}</div>` : ""}
      <div class="detail-actions">
        <button type="button" class="btn btn-gold" id="add-rating">＋ Nova avaliação de ${esc(person)}</button>
        <button type="button" class="btn btn-quiet" id="share-restaurant">Compartilhar</button>
        <button type="button" class="btn btn-quiet" id="edit-restaurant">Editar restaurante</button>
        <button type="button" class="btn btn-quiet" id="delete-restaurant">Excluir</button>
      </div>
      <div id="inline-rating" class="inline-rating hidden"></div>
    </div>`;
  openModal("detail-modal");
  // o endereço do restaurante vira link: o botão voltar do navegador fecha o card
  if (!opts.noPush) {
    const h = "#restaurante=" + id;
    if (location.hash !== h) { history.pushState({ gb: "detail" }, "", h); detailPushed = true; }
  }
  if (img) document.querySelector(".detail-cover").onclick = () => openGallery(r.id, 0);
  $("add-rating").onclick = () => openNewExperience(r);
  $("share-restaurant").onclick = () => shareRestaurant(r, s);
  $("edit-restaurant").onclick = () => showRestaurantEditor(r);
  $("delete-restaurant").onclick = () => deleteRestaurant(r);
  document.querySelectorAll("[data-visit-toggle]").forEach(b => b.onclick = () => { const el = $("visit-" + b.dataset.visitToggle); if (el) el.classList.toggle("hidden"); });
  document.querySelectorAll("[data-again]").forEach(b => b.onclick = () => openNewExperience(r));
  document.querySelectorAll("[data-visit-photos]").forEach(b => b.onclick = () => { const idx = pics.findIndex(q => q.date === b.dataset.visitPhotos); openGallery(r.id, Math.max(0, idx)); });
  document.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => showRatingEditor(r, ratings.find(x => x.id === b.dataset.edit)));
  document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteRating(r, b.dataset.del));
}

async function shareRestaurant(r, s) {
  const url = location.href.split("#")[0] + "#restaurante=" + r.id;
  const data = { title: `${shownName(r)} | G&B`, text: `${shownName(r)}: nota ${scoreText(s.avg)} no nosso ranking gastronômico.`, url };
  try {
    if (navigator.share) { await navigator.share(data); return; }
  } catch (e) {
    if (e && e.name === "AbortError") return;
  }
  try { await navigator.clipboard.writeText(url); toast("Link copiado."); }
  catch (e) { toast("Não consegui copiar. Copie o endereço da barra do navegador."); }
}

function openNewExperience(r) {
  showRestaurantEditor(r);
  $("modal-title").innerHTML = "Nova <em>experiência.</em>";
  $("save-restaurant").textContent = "Salvar experiência";
  $("visit-date").value = localDate();
  editingRatingIds = {};
  RATING_BLOCKS.forEach(([, key]) => { $(key + "-score").value = ""; $(key + "-note").value = ""; fillExtras(key, {}); });
  $("restaurant-form").dataset.mode = "experience";
}
function showRatingEditor(r, existing) {
  const who = existing ? existing.person_name : person;
  const box = $("inline-rating");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="field"><label for="edit-date">DATA DA VISITA</label><input id="edit-date" type="date" value="${esc(existing?.visit_date || localDate())}"></div>
    <div class="field" style="margin-top:12px"><label for="edit-score">NOTA DE ${esc(who.toUpperCase())} (0 A 10)</label><input id="edit-score" type="number" min="0" max="10" step="0.1" inputmode="decimal" value="${existing ? esc(existing.score) : ""}" placeholder="Ex.: 8,5"></div>
    ${extrasHTML("edit", existing || {})}
    <div class="field" style="margin-top:12px"><label for="edit-note">OBSERVAÇÃO DE ${esc(who.toUpperCase())}</label><textarea id="edit-note" rows="3" maxlength="1500" placeholder="O que pediram, o que mais gostou, se voltaria...">${existing ? esc(existing.note || "") : ""}</textarea><small class="note-hint" id="edit-hint"></small></div>
    <div class="field" style="margin-top:12px"><label for="edit-photos">FOTOS DESTA VISITA</label><input id="edit-photos" type="file" accept="image/png,image/jpeg,image/webp" multiple><small class="note-hint">Opcional. Entram na galeria com a data e o prato desta visita.</small></div>
    <button type="button" class="btn btn-gold" id="save-rating" style="margin-top:13px">${existing ? "Salvar alterações" : "Salvar avaliação de " + esc(who)}</button>`;
  noteHint($("edit-note"), $("edit-hint"));
  $("edit-note").addEventListener("input", () => noteHint($("edit-note"), $("edit-hint")));
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  $("save-rating").onclick = async () => {
    const raw = $("edit-score").value;
    const score = Number(raw);
    if (raw === "" || !Number.isFinite(score) || score < 0 || score > 10) { toast("Informe uma nota entre 0 e 10."); return; }
    let extras;
    try { extras = readExtras("edit", who); } catch (err) { toast(err.message); return; }
    const row = withExtras({ score, note: $("edit-note").value.trim() || null, visit_date: $("edit-date").value || localDate() }, extras);
    const btn = $("save-rating");
    btn.disabled = true;
    const { error } = existing
      ? await sb.from("gb_ratings").update(row).eq("id", existing.id)
      : await sb.from("gb_ratings").insert({ ...row, restaurant_id: r.id, person_name: who });
    if (error) { btn.disabled = false; toast("Erro ao salvar a nota: " + dbError(error)); return; }
    const files = Array.from(($("edit-photos") || {}).files || []);
    for (const f of files) {
      try {
        const path = await uploadPhoto(f);
        await sb.from("gb_photos").insert({ restaurant_id: r.id, photo_path: path, taken_at: row.visit_date, dish: extras.dish || null, description: row.note || null });
        if (!r.photo_path) { await sb.from("gb_restaurants").update({ photo_path: path }).eq("id", r.id); r.photo_path = path; }
      } catch (e) { toast("Nota salva, mas uma foto falhou: " + e.message); }
    }
    toast(existing ? "Avaliação atualizada!" : "Avaliação adicionada!");
    await loadData();
    openDetail(r.id);
  };
}
async function deleteRating(r, ratingId) {
  if (!confirm("Excluir esta avaliação?")) return;
  const { error } = await sb.from("gb_ratings").delete().eq("id", ratingId);
  if (error) { toast("Não foi possível excluir: " + error.message); return; }
  toast("Avaliação excluída.");
  await loadData();
  openDetail(r.id);
}

function showRestaurantEditor(r) {
  $("restaurant-form").reset();
  $("restaurant-error").textContent = "";
  clearPhotoUI();
  $("restaurant-name").value = r.name;
  $("visit-date").value = r.visit_date;
  $("restaurant-city").value = r.city || "";
  $("restaurant-cuisine").value = r.cuisine || "";
  $("restaurant-price").value = r.price_range || "";
  $("restaurant-address").value = r.address || "";
  $("restaurant-link").value = r.website || "";
  document.querySelectorAll(".criteria-details").forEach(d => { d.open = false; });
  $("general-note").value = r.general_note || "";
  // mostra a última avaliação de cada um para poder corrigir a nota aqui mesmo
  editingRatingIds = {};
  RATING_BLOCKS.forEach(([nome, key, rotulo]) => {
    const ultima = ratingSummary(r.id).items.find(x => x.person_name === nome);
    const bloco = $(key + "-score").closest(".rating-field");
    bloco.classList.remove("hidden");
    bloco.querySelector("h3").textContent = "AVALIAÇÃO " + rotulo + (ultima ? " · " + prettyDate(ultima.visit_date) : "");
    if (ultima) {
      editingRatingIds[nome] = ultima.id;
      $(key + "-score").value = ultima.score;
      $(key + "-note").value = ultima.note || "";
      fillExtras(key, ultima);
    }
  });
  if (r.photo_path) {
    $("photo-preview").src = photoUrl(r.photo_path);
    $("photo-preview").classList.remove("hidden");
    $("photo-label").innerHTML = "<strong>Adicionar mais fotos</strong><small>As fotos atuais continuam na galeria</small>";
  }
  $("modal-title").innerHTML = "Editar <em>restaurante.</em>";
  $("save-restaurant").textContent = "Salvar alterações";
  $("restaurant-form").dataset.editId = r.id; delete $("restaurant-form").dataset.mode;
  closeModal("detail-modal");
  openModal("restaurant-modal");
}

async function deleteRestaurant(r) {
  if (!confirm(`Excluir "${r.name}" e todas as avaliações desse restaurante?`)) return;
  const { error } = await sb.from("gb_restaurants").delete().eq("id", r.id);
  if (error) { toast("Não foi possível excluir: " + error.message); return; }
  photosOf(r).forEach(p => removePhoto(p.path));
  closeModal("detail-modal");
  toast("Restaurante excluído.");
  await loadData();
}

/* ---------- galeria ---------- */
function openGallery(id, start) {
  const r = restaurants.find(x => x.id === id);
  if (!r) return;
  const list = photosOf(r);
  if (!list.length) return;
  gal = { id, list, i: Math.min(Math.max(start || 0, 0), list.length - 1) };
  $("gallery-title").textContent = r.name;
  showGallery();
  openModal("gallery-modal");
}
function showGallery() {
  const p = gal.list[gal.i];
  $("gallery-img").src = photoUrl(p.path);
  const gr = restaurants.find(x => x.id === gal.id);
  $("gallery-img").alt = `${gr ? altText(gr) : "Foto"}. Foto ${gal.i + 1} de ${gal.list.length}, de ${prettyDate(p.date)}`;
  $("gallery-count").textContent = `${gal.i + 1} / ${gal.list.length}`;
  $("gallery-dish").textContent = p.dish || "Prato sem nome";
  $("gallery-desc").textContent = p.description || "";
  $("gallery-desc").classList.toggle("hidden", !p.description);
  $("gallery-date").textContent = prettyDate(p.date);
  const gr2 = restaurants.find(x => x.id === gal.id);
  $("gallery-cover").textContent = gr2 && gr2.photo_path === p.path ? "★ Foto de capa do ranking" : "Usar como foto do ranking";
  $("gallery-prev").classList.toggle("hidden", gal.list.length < 2);
  $("gallery-next").classList.toggle("hidden", gal.list.length < 2);
  $("gallery-thumbs").classList.toggle("hidden", gal.list.length < 2);
  $("gallery-thumbs").innerHTML = gal.list.map((q, k) =>
    `<button type="button" class="${k === gal.i ? "on" : ""}" data-k="${k}" aria-label="Foto ${k + 1}"><img src="${esc(photoUrl(q.path))}" alt="" loading="lazy"></button>`).join("");
  $("gallery-thumbs").querySelectorAll("button").forEach(b => b.onclick = () => { gal.i = Number(b.dataset.k); showGallery(); });
  const on = $("gallery-thumbs").querySelector(".on");
  if (on) on.scrollIntoView({ inline: "center", block: "nearest" });
}
function galleryStep(d) {
  if (gal.list.length < 2) return;
  gal.i = (gal.i + d + gal.list.length) % gal.list.length;
  showGallery();
}
async function setGalleryCover() {
  const p = gal.list[gal.i], r = restaurants.find(x => x.id === gal.id);
  if (!p || !r) return;
  const { error } = await sb.from("gb_restaurants").update({ photo_path: p.path }).eq("id", r.id);
  if (error) { toast("Não foi possível trocar a capa: " + error.message); return; }
  toast("Foto de capa atualizada.");
  await loadData(); gal.list = photosOf(restaurants.find(x => x.id === gal.id)); showGallery();
}
async function editGalleryPhoto() {
  const p = gal.list[gal.i], r = restaurants.find(x => x.id === gal.id);
  if (!p || !r) return;
  const dish = prompt("Nome do prato:", p.dish || ""); if (dish === null) return;
  const description = prompt("Descrição do prato:", p.description || ""); if (description === null) return;
  const values = { dish: dish.trim() || null, description: description.trim() || null };
  let error;
  if (p.id && p.dish) ({ error } = await sb.from("gb_photos").update(values).eq("restaurant_id", r.id).eq("dish", p.dish));
  else if (p.id) ({ error } = await sb.from("gb_photos").update(values).eq("id", p.id));
  else ({ error } = await sb.from("gb_photos").insert({ restaurant_id: r.id, photo_path: p.path, taken_at: p.date || r.visit_date, ...values }));
  if (error) { toast("Não foi possível salvar: " + error.message); return; }
  toast("Prato atualizado."); await loadData();
  gal.list = photosOf(restaurants.find(x => x.id === gal.id));
  gal.i = Math.max(0, gal.list.findIndex(q => q.path === p.path)); showGallery();
}
async function addGalleryPhotos(files, mode) {
  const r = restaurants.find(x => x.id === gal.id), cur = gal.list[gal.i];
  if (!files.length || !r) return;
  let dish, description, date;
  if (mode === "outro") {
    dish = prompt("Nome do outro prato:", ""); if (dish === null) return;
    description = prompt("Descrição desse prato:", ""); if (description === null) return;
    date = cur ? cur.date : r.visit_date;
  } else {
    dish = cur ? cur.dish : ""; description = cur ? cur.description : "";
    date = cur ? cur.date : r.visit_date;
    if (!dish) { dish = prompt("Nome do prato:", ""); if (dish === null) return;
      description = prompt("Descrição do prato:", ""); if (description === null) return; }
  }
  let lastPath = null;
  for (const file of files) {
    try {
      const path = await uploadPhoto(file); lastPath = path;
      const { error } = await sb.from("gb_photos").insert({ restaurant_id: r.id, photo_path: path, taken_at: date || null, dish: (dish||"").trim() || null, description: (description||"").trim() || null });
      if (error) throw error;
      if (!r.photo_path) { await sb.from("gb_restaurants").update({ photo_path: path }).eq("id", r.id); r.photo_path = path; }
    } catch (e) { toast("Uma foto falhou: " + e.message); }
  }
  toast(files.length > 1 ? "Fotos adicionadas." : "Foto adicionada.");
  await loadData();
  gal.list = photosOf(restaurants.find(x => x.id === gal.id));
  gal.i = Math.max(0, gal.list.findIndex(q => q.path === lastPath)); showGallery();
}
async function deleteGalleryPhoto() {
  const p = gal.list[gal.i], r = restaurants.find(x => x.id === gal.id);
  if (!p || !r || !confirm("Excluir esta foto?")) return;
  if (p.id) {
    const { error } = await sb.from("gb_photos").delete().eq("id", p.id);
    if (error) { toast("Não foi possível excluir: " + error.message); return; }
  }
  if (r.photo_path === p.path) {
    const next = gal.list.find(q => q.path !== p.path);
    const { error } = await sb.from("gb_restaurants").update({ photo_path: next ? next.path : null }).eq("id", r.id);
    if (error) { toast("Não foi possível trocar a capa: " + error.message); return; }
  }
  removePhoto(p.path);
  toast("Foto excluída.");
  await loadData();
  const again = restaurants.find(x => x.id === gal.id);
  const left = again ? photosOf(again) : [];
  if (left.length) { gal.list = left; gal.i = Math.min(gal.i, left.length - 1); showGallery(); openDetail(gal.id); openModal("gallery-modal"); }
  else { closeModal("gallery-modal"); if (again) openDetail(gal.id); }
}

/* ---------- foto ---------- */
async function shrinkImage(file) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.85));
    if (blob && blob.size < file.size) return blob;
  } catch (e) { /* usa o arquivo original */ }
  return file;
}
async function uploadPhoto(file) {
  if (!file) return null;
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw new Error("Use uma foto JPG, PNG ou WEBP.");
  if (file.size > 25 * 1024 * 1024) throw new Error("A foto é grande demais. Escolha uma de até 25 MB.");
  const blob = await shrinkImage(file);
  if (blob.size > 8 * 1024 * 1024) throw new Error("A foto continua acima de 8 MB. Escolha outra.");
  const type = blob.type || file.type;
  const ext = type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
  const path = `${newId()}.${ext}`;
  const { error } = await sb.storage.from(BUCKET).upload(path, blob, { contentType: type, upsert: false });
  if (error) throw error;
  return path;
}

/* ---------- salvar restaurante ---------- */
function readEvaluations() {
  return PEOPLE.map(name => {
    const key = name.toLowerCase();
    const raw = $(`${key}-score`).value.trim();
    const note = $(`${key}-note`).value.trim();
    const extras = readExtras(key, name);
    if (raw === "") {
      if (note !== "" || Object.values(extras).some(v => v !== null)) throw new Error(`Informe a nota de ${name} para salvar a observação, o prato ou as outras informações.`);
      return { person_name: name, score: null, note, extras };
    }
    const score = Number(raw);
    if (!Number.isFinite(score) || score < 0 || score > 10) throw new Error(`A nota de ${name} deve estar entre 0 e 10.`);
    return { person_name: name, score, note, extras };
  });
}

async function saveRestaurant(e) {
  e.preventDefault();
  if (!sb) { toast("Falta configurar o Supabase no config.js."); return; }
  const form = $("restaurant-form");
  const errorEl = $("restaurant-error");
  const btn = $("save-restaurant");
  errorEl.textContent = "";
  btn.disabled = true;
  btn.textContent = "Salvando...";
  const newPaths = [];
  let createdId = null;
  try {
    const editId = form.dataset.editId;
    const nm = splitName($("restaurant-name").value);
    const payload = {
      name: titleCase(nm.name),
      visit_date: $("visit-date").value,
      city: canon($("restaurant-city").value, "city"),
      general_note: $("general-note").value.trim() || null,
      updated_at: new Date().toISOString()
    };
    const extraFields = {
      cuisine: canon($("restaurant-cuisine").value, "cuisine"),
      price_range: Number($("restaurant-price").value) || null,
      address: $("restaurant-address").value.trim() || nm.extra || null,
      website: $("restaurant-link").value.trim() || null
    };
    withExtras(payload, extraFields);
    if (!payload.name || !payload.visit_date) throw new Error("Preencha o nome e a data da visita.");
    const evals = readEvaluations().filter(ev => ev.score !== null);

    // mesmo restaurante de novo: soma uma avaliação nova em vez de duplicar
    let existing = null;
    if (!editId) {
      existing = restaurants.find(x => norm(shownName(x)) === norm(payload.name)) || null;
      if (existing) {
        if (!evals.length) throw new Error(`"${existing.name}" já está no ranking. Informe pelo menos uma nota para somar uma nova avaliação.`);
        if (!confirm(`"${existing.name}" já está no ranking.\n\nSomar essas notas como uma nova avaliação nele? (OK = sim, Cancelar = voltar)`)) return;
      }
    }

    const photoGroups = [
      { files: selectedPhotos, dish: null, description: null },
      { files: Array.from($("guilherme-photos").files || []), dish: $("guilherme-dish-name").value.trim() || $("guilherme-dish").value.trim() || null, description: $("guilherme-dish-desc").value.trim() || null },
      { files: Array.from($("bianca-photos").files || []), dish: $("bianca-dish-name").value.trim() || $("bianca-dish").value.trim() || null, description: $("bianca-dish-desc").value.trim() || null }
    ];
    const photoRows = [];
    for (const g of photoGroups) for (const f of g.files) { const path = await uploadPhoto(f); newPaths.push(path); photoRows.push({ photo_path: path, dish: g.dish, description: g.description }); }

    let restaurantId = editId;
    if (editId) {
      const cur = restaurants.find(x => x.id === editId);
      if (newPaths.length && !(cur && cur.photo_path)) payload.photo_path = newPaths[0];
      const { error } = await sb.from("gb_restaurants").update(payload).eq("id", editId);
      if (error) throw error;
    } else if (existing) {
      restaurantId = existing.id;
      const fill = {};
      if (newPaths.length && !existing.photo_path) fill.photo_path = newPaths[0];
      Object.keys(extraFields).forEach(k => { if (extraFields[k] && !existing[k]) fill[k] = extraFields[k]; });
      if (Object.keys(fill).length) {
        const { error } = await sb.from("gb_restaurants").update(fill).eq("id", restaurantId);
        if (error) throw error;
      }
    } else {
      if (newPaths.length) payload.photo_path = newPaths[0];
      payload.created_by = person;
      const { data, error } = await sb.from("gb_restaurants").insert(payload).select().single();
      if (error) throw error;
      restaurantId = createdId = data.id;
    }

    if (editId && form.dataset.mode === "experience") {
      if (!evals.length) throw new Error("Informe pelo menos uma nota para a nova experiência.");
      const rows = evals.map(ev => withExtras({ restaurant_id: editId, person_name: ev.person_name, score: ev.score, note: ev.note || null, visit_date: payload.visit_date }, ev.extras));
      const { error } = await sb.from("gb_ratings").insert(rows);
      if (error) throw error;
    } else if (editId) {
      for (const ev of evals) {
        const rid = editingRatingIds[ev.person_name];
        const res = rid
          ? await sb.from("gb_ratings").update(withExtras({ score: ev.score, note: ev.note || null }, ev.extras)).eq("id", rid)
          : await sb.from("gb_ratings").insert(withExtras({ restaurant_id: editId, person_name: ev.person_name, score: ev.score, note: ev.note || null, visit_date: payload.visit_date }, ev.extras));
        if (res.error) throw res.error;
      }
    } else if (evals.length) {
      const rows = evals.map(ev => withExtras({
        restaurant_id: restaurantId, person_name: ev.person_name, score: ev.score,
        note: ev.note || null, visit_date: payload.visit_date
      }, ev.extras));
      const { error } = await sb.from("gb_ratings").insert(rows);
      if (error) {
        if (createdId) { await sb.from("gb_restaurants").delete().eq("id", createdId); newPaths.forEach(removePhoto); }
        throw error;
      }
    }

    let photoWarn = false;
    if (newPaths.length) {
      const { error } = await sb.from("gb_photos").insert(photoRows.map(p => ({ restaurant_id: restaurantId, taken_at: payload.visit_date, ...p })));
      if (error) { console.error(error); photoWarn = true; }
    }
    closeModal("restaurant-modal");
    toast(photoWarn ? "Salvo, mas a galeria precisa do migracao-fotos.sql no Supabase." : editId ? "Restaurante atualizado!" : existing ? "Nova avaliação somada à média!" : "Experiência registrada!");
    await loadData();
  } catch (err) {
    console.error(err);
    errorEl.textContent = dbError(err) || "Ocorreu um erro ao salvar.";
  } finally {
    btn.disabled = false;
    btn.textContent = form.dataset.mode === "experience" ? "Salvar experiência" : form.dataset.editId ? "Salvar alterações" : "Salvar experiência";
  }
}

/* ---------- tempo real ---------- */
function subscribeRealtime() {
  if (realtimeChannel) sb.removeChannel(realtimeChannel);
  realtimeChannel = sb.channel("gb-live-ranking-public")
    .on("postgres_changes", { event: "*", schema: "public", table: "gb_restaurants" }, scheduleReload)
    .on("postgres_changes", { event: "*", schema: "public", table: "gb_ratings" }, scheduleReload)
    .subscribe();
}

/* ---------- eventos ---------- */
function bind() {
  injectExtras();
  $("person-select").addEventListener("change", e => {
    person = e.target.value;
    localStorage.setItem("gb-person", person);
    toast(`Agora você está avaliando como ${person}.`);
  });
  ["hero-add", "section-add", "empty-add", "nav-add"].forEach(id => $(id).addEventListener("click", openAdd));
  $("nav-ranking").addEventListener("click", () => $("ranking-section").scrollIntoView({ behavior: "smooth" }));
  $("restaurant-form").addEventListener("submit", saveRestaurant);
  ["guilherme-score","bianca-score"].forEach(id => $(id).addEventListener("input", () => {
    const vals = ["guilherme-score","bianca-score"].map(i => Number($(i).value)).filter(v => v > 0);
    $("form-average").textContent = vals.length ? "Média do casal: " + scoreText(vals.reduce((a,b)=>a+b,0)/vals.length) : "";
  }));
  $("restaurant-photo").addEventListener("change", e => {
    selectedPhotos = Array.from(e.target.files || []);
    if (selectedPhotos.length) {
      const n = selectedPhotos.length;
      $("photo-label").innerHTML = `<strong>${n === 1 ? esc(selectedPhotos[0].name) : n + " fotos selecionadas"}</strong><small>${n === 1 ? "Foto selecionada" : "Todas entram na galeria"}</small>`;
      $("photo-preview").src = URL.createObjectURL(selectedPhotos[0]);
      $("photo-preview").classList.remove("hidden");
    }
  });
  const redo = () => { shown = PAGE; render(); };
  $("sort-select").addEventListener("change", redo);
  $("search-input").addEventListener("input", redo);
  $("search-clear").addEventListener("click", () => { $("search-input").value = ""; $("search-input").focus(); redo(); });
  $("filters-toggle").addEventListener("click", () => {
    const open = $("filters-panel").classList.toggle("hidden") === false;
    $("filters-toggle").setAttribute("aria-expanded", String(open));
  });
  ["f-city", "f-cuisine", "f-min", "f-year"].forEach(id => $(id).addEventListener("change", e => { filters[e.target.dataset.key] = e.target.value; redo(); }));
  $("filters-clear").addEventListener("click", () => {
    Object.keys(filters).forEach(k => { filters[k] = ""; });
    $("search-input").value = "";
    fillFilters();
    redo();
  });
  $("load-more").addEventListener("click", () => { shown += PAGE; render(); });
  const openFrom = e => {
    const img = e.target.closest("img[data-gallery]");
    const card = e.target.closest("[data-id]");
    if (!card) return;
    if (img) { e.stopPropagation(); openGallery(card.dataset.id, 0); return; }
    openDetail(card.dataset.id);
  };
  ["ranking-list", "podium"].forEach(id => {
    $(id).addEventListener("click", openFrom);
    $(id).addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target.matches("[data-id]")) { e.preventDefault(); openDetail(e.target.dataset.id); }
    });
  });
  window.addEventListener("popstate", routeFromHash);
  document.querySelectorAll("[data-close='true']").forEach(el =>
    el.addEventListener("click", () => closeByUser(el.closest(".modal").id)));
  $("gallery-prev").addEventListener("click", () => galleryStep(-1));
  $("gallery-next").addEventListener("click", () => galleryStep(1));
  $("gallery-del").addEventListener("click", deleteGalleryPhoto);
  $("gallery-cover").addEventListener("click", setGalleryCover);
  $("gallery-edit").addEventListener("click", editGalleryPhoto);
  $("gallery-add-input").addEventListener("change", e => { const fs = Array.from(e.target.files); e.target.value = ""; addGalleryPhotos(fs, "mesmo"); });
  $("gallery-other-input").addEventListener("change", e => { const fs = Array.from(e.target.files); e.target.value = ""; addGalleryPhotos(fs, "outro"); });
  let touchX = null;
  $("gallery-stage").addEventListener("touchstart", e => { touchX = e.touches[0].clientX; }, { passive: true });
  $("gallery-stage").addEventListener("touchend", e => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 50) galleryStep(dx < 0 ? 1 : -1);
  });
  document.addEventListener("keydown", e => {
    const galleryOpen = !$("gallery-modal").classList.contains("hidden");
    if (galleryOpen && e.key === "ArrowLeft") { galleryStep(-1); return; }
    if (galleryOpen && e.key === "ArrowRight") { galleryStep(1); return; }
    if (e.key === "Escape") {
      if (galleryOpen) { closeModal("gallery-modal"); return; }
      document.querySelectorAll(".modal:not(.hidden)").forEach(m => closeByUser(m.id));
    }
  });
}

bind();
syncPersonUI();
if (!sb) {
  toast(libOk ? "Configure a URL e a chave pública do Supabase no arquivo config.js." : "Não consegui carregar a biblioteca do Supabase. Confira a internet.");
  $("ranking-list").innerHTML = '<div class="empty-state"><h3>Falta conectar o banco de dados.</h3><p>Abra o arquivo LEIA-ME.txt e siga as etapas do Supabase.</p></div>';
} else {
  document.body.classList.add("loading");
  $("ranking-list").innerHTML = '<div class="skeleton-card"></div>'.repeat(4);
  loadData();
  subscribeRealtime();
}

})();