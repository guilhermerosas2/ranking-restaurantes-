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
    .map(p => ({ id: p.id, path: p.photo_path, date: p.taken_at || r.visit_date }));
  if (r.photo_path && !list.some(p => p.path === r.photo_path)) list.push({ id: null, path: r.photo_path, date: r.visit_date });
  return list.sort((a, b) => (b.date || "").localeCompare(a.date || ""));
}
function removePhoto(path) {
  if (!path || !sb) return;
  sb.storage.from(BUCKET).remove([path]).catch(() => {});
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
  delete $("restaurant-form").dataset.editId;
  $("modal-title").innerHTML = "Adicionar <em>restaurante.</em>";
  $("save-restaurant").textContent = "Salvar experiência";
}
function closeModal(id) {
  $(id).classList.add("hidden");
  $(id).setAttribute("aria-hidden", "true");
  if (id === "restaurant-modal") resetRestaurantForm();
  if (document.querySelectorAll(".modal:not(.hidden)").length === 0) unlockScroll();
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
    return;
  }
  restaurants = restRes.data || [];
  ratings = rateRes.data || [];
  if (photoRes.error) console.warn("Galeria indisponível (rode o migracao-fotos.sql no Supabase):", photoRes.error.message);
  photos = photoRes.error ? [] : (photoRes.data || []);
  render();
}
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(loadData, 350);
}

/* ---------- ranking ---------- */
function render() {
  const mode = $("sort-select").value;
  const avgOf = new Map(restaurants.map(r => [r.id, ratingSummary(r.id).avg]));

  // posição real no ranking: sempre pela média, com empate na mesma posição
  const byScore = restaurants.filter(r => avgOf.get(r.id) !== null)
    .sort((a, b) => avgOf.get(b.id) - avgOf.get(a.id));
  const position = new Map();
  byScore.forEach((r, i) => {
    const prev = byScore[i - 1];
    position.set(r.id, prev && avgOf.get(prev.id) === avgOf.get(r.id) ? position.get(prev.id) : i + 1);
  });

  const byDateDesc = (a, b) => (b.visit_date || "").localeCompare(a.visit_date || "");
  const sorted = [...restaurants].sort((a, b) => {
    if (mode === "recent") return byDateDesc(a, b);
    if (mode === "oldest") return -byDateDesc(a, b);
    if (mode === "name") return a.name.localeCompare(b.name, "pt-BR");
    return ((avgOf.get(b.id) ?? -1) - (avgOf.get(a.id) ?? -1)) || byDateDesc(a, b);
  });

  const query = $("search-input").value.trim().toLocaleLowerCase("pt-BR");
  const filtered = sorted.filter(r => `${r.name} ${r.city || ""}`.toLocaleLowerCase("pt-BR").includes(query));

  $("stat-count").textContent = restaurants.length;
  const best = byScore[0];
  $("stat-best").textContent = best ? scoreText(avgOf.get(best.id)) : "—";
  $("stat-best-name").textContent = best ? best.name : "Aguardando avaliações";
  const avg = byScore.length ? byScore.reduce((a, r) => a + avgOf.get(r.id), 0) / byScore.length : null;
  $("stat-average").textContent = avg === null ? "—" : scoreText(avg);

  $("empty-state").classList.toggle("hidden", restaurants.length > 0);
  $("ranking-list").classList.toggle("hidden", restaurants.length === 0);
  $("no-results").classList.toggle("hidden", !(restaurants.length > 0 && filtered.length === 0));

  $("ranking-list").innerHTML = filtered.map(r => {
    const s = ratingSummary(r.id), pos = position.get(r.id);
    const photo = r.photo_path
      ? `<img class="rank-photo" src="${esc(photoUrl(r.photo_path))}" alt="Foto de ${esc(r.name)}" loading="lazy">`
      : `<div class="rank-photo placeholder">G&amp;B</div>`;
    const label = s.people === 2 ? "NOTA DO CASAL" : s.people === 1 ? "NOTA PARCIAL" : "SEM NOTAS";
    return `<article class="rank-card" data-id="${esc(r.id)}" tabindex="0" role="button" aria-label="Ver ${esc(r.name)}">
      <div class="rank-number ${pos && pos <= 3 ? "top" : ""}">${pos ? String(pos).padStart(2, "0") : "—"}</div>${photo}
      <div class="rank-info"><h3>${esc(r.name)}</h3><p>${esc(r.city || "Uma experiência do casal")}</p><div class="rank-meta">${prettyDate(r.visit_date)} · ${s.count} ${s.count === 1 ? "avaliação" : "avaliações"}</div></div>
      <div class="rank-score"><strong>${scoreText(s.avg)}</strong><small>${label}</small></div><div class="rank-arrow">↗</div>
    </article>`;
  }).join("");

  $("ranking-list").querySelectorAll(".rank-card").forEach(card => {
    card.addEventListener("click", () => openDetail(card.dataset.id));
    card.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(card.dataset.id); }
    });
  });
  $("ranking-list").querySelectorAll("img.rank-photo").forEach(img => img.addEventListener("click", e => {
    e.stopPropagation();
    openGallery(img.closest(".rank-card").dataset.id, 0);
  }));
}

/* ---------- adicionar ---------- */
function clearPhotoUI() {
  selectedPhotos = [];
  $("restaurant-photo").value = "";
  $("photo-preview").removeAttribute("src");
  $("photo-preview").classList.add("hidden");
  $("photo-label").innerHTML = "<strong>Escolher fotos</strong><small>Pode escolher várias · JPG, PNG ou WEBP</small>";
}
function openAdd() {
  if (!sb) toast(libOk ? "Falta configurar o Supabase no config.js. Dá para preencher, mas só salva depois disso." : "Não consegui carregar a biblioteca do Supabase. Confira a internet.");
  $("restaurant-form").reset();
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
function openDetail(id) {
  const r = restaurants.find(x => x.id === id);
  if (!r) return;
  const s = ratingSummary(id), pics = photosOf(r), img = photoUrl(r.photo_path || (pics[0] && pics[0].path));
  const box = name => {
    const p = personStats(s.items, name);
    return `<div class="rating-box"><span>${name.toUpperCase()}</span><strong>${scoreText(p.avg)}</strong><p>${p.count ? p.count + (p.count === 1 ? " avaliação" : " avaliações") + (p.count > 1 ? " (média)" : "") : "Ainda sem avaliação."}</p></div>`;
  };
  const history = s.items.map(it => `
    <div class="history-item">
      <div class="history-head"><span>${esc(it.person_name.toUpperCase())} · ${esc(prettyDate(it.visit_date))}</span><strong>${scoreText(it.score)}</strong></div>
      ${it.note ? `<p>${esc(it.note)}</p>` : ""}
      <div class="history-actions"><button type="button" class="link-btn" data-edit="${esc(it.id)}">Editar</button><button type="button" class="link-btn" data-del="${esc(it.id)}">Excluir</button></div>
    </div>`).join("");
  $("detail-content").innerHTML = `
    <div class="detail-cover${img ? " has-photo" : ""}">${pics.length > 1 ? `<span class="photo-count">${pics.length} fotos</span>` : ""}${img ? `<img src="${esc(img)}" alt="Foto de ${esc(r.name)}">` : ""}<div class="detail-cover-title"><div class="modal-kicker">NOSSO REGISTRO · ${esc(prettyDate(r.visit_date).toUpperCase())}</div><h2 id="detail-name">${esc(r.name)}</h2></div></div>
    <div class="detail-body">
      <div class="detail-topline"><span>${esc(r.city || "Cidade não informada")}</span><span>MÉDIA <strong class="detail-average">${scoreText(s.avg)}</strong> / 10</span></div>
      <div class="detail-rating-grid">${box("Guilherme")}${box("Bianca")}</div>
      <div class="history"><h4>HISTÓRICO DE AVALIAÇÕES</h4>${history || '<p class="muted">Nenhuma avaliação ainda.</p>'}</div>
      <div class="detail-general">${r.general_note ? `<strong>LEMBRETE DA VISITA</strong><br>${esc(r.general_note)}` : "<span>Sem observação geral para esta visita.</span>"}</div>
      <div class="detail-actions">
        <button type="button" class="btn btn-gold" id="add-rating">＋ Nova avaliação de ${esc(person)}</button>
        <button type="button" class="btn btn-quiet" id="edit-restaurant">Editar restaurante</button>
        <button type="button" class="btn btn-quiet" id="delete-restaurant">Excluir</button>
      </div>
      <div id="inline-rating" class="inline-rating hidden"></div>
    </div>`;
  openModal("detail-modal");
  if (img) document.querySelector(".detail-cover").onclick = () => openGallery(r.id, 0);
  $("add-rating").onclick = () => showRatingEditor(r, null);
  $("edit-restaurant").onclick = () => showRestaurantEditor(r);
  $("delete-restaurant").onclick = () => deleteRestaurant(r);
  document.querySelectorAll("[data-edit]").forEach(b => b.onclick = () => showRatingEditor(r, ratings.find(x => x.id === b.dataset.edit)));
  document.querySelectorAll("[data-del]").forEach(b => b.onclick = () => deleteRating(r, b.dataset.del));
}

function showRatingEditor(r, existing) {
  const who = existing ? existing.person_name : person;
  const box = $("inline-rating");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="field"><label for="edit-date">DATA DA VISITA</label><input id="edit-date" type="date" value="${esc(existing?.visit_date || localDate())}"></div>
    <div class="field" style="margin-top:12px"><label for="edit-score">NOTA DE ${esc(who.toUpperCase())} (0 A 10)</label><input id="edit-score" type="number" min="0" max="10" step="0.1" inputmode="decimal" value="${existing ? esc(existing.score) : ""}" placeholder="Ex.: 8,5"></div>
    <div class="field" style="margin-top:12px"><label for="edit-note">OBSERVAÇÃO DE ${esc(who.toUpperCase())}</label><textarea id="edit-note" rows="3" maxlength="1500" placeholder="Sua opinião...">${existing ? esc(existing.note || "") : ""}</textarea></div>
    <button type="button" class="btn btn-gold" id="save-rating" style="margin-top:13px">${existing ? "Salvar alterações" : "Salvar avaliação de " + esc(who)}</button>`;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
  $("save-rating").onclick = async () => {
    const raw = $("edit-score").value;
    const score = Number(raw);
    if (raw === "" || !Number.isFinite(score) || score < 0 || score > 10) { toast("Informe uma nota entre 0 e 10."); return; }
    const row = { score, note: $("edit-note").value.trim() || null, visit_date: $("edit-date").value || localDate() };
    const btn = $("save-rating");
    btn.disabled = true;
    const { error } = existing
      ? await sb.from("gb_ratings").update(row).eq("id", existing.id)
      : await sb.from("gb_ratings").insert({ ...row, restaurant_id: r.id, person_name: who });
    if (error) { btn.disabled = false; toast("Erro ao salvar a nota: " + error.message); return; }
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
    }
  });
  if (r.photo_path) {
    $("photo-preview").src = photoUrl(r.photo_path);
    $("photo-preview").classList.remove("hidden");
    $("photo-label").innerHTML = "<strong>Adicionar mais fotos</strong><small>As fotos atuais continuam na galeria</small>";
  }
  $("modal-title").innerHTML = "Editar <em>restaurante.</em>";
  $("save-restaurant").textContent = "Salvar alterações";
  $("restaurant-form").dataset.editId = r.id;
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
  $("gallery-img").alt = "Foto " + (gal.i + 1);
  $("gallery-count").textContent = `${gal.i + 1} / ${gal.list.length}`;
  $("gallery-date").textContent = "Foto de " + prettyDate(p.date);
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
    if (raw === "") {
      if (note !== "") throw new Error(`Informe a nota de ${name} para salvar a observação.`);
      return { person_name: name, score: null, note };
    }
    const score = Number(raw);
    if (!Number.isFinite(score) || score < 0 || score > 10) throw new Error(`A nota de ${name} deve estar entre 0 e 10.`);
    return { person_name: name, score, note };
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
    const payload = {
      name: $("restaurant-name").value.trim(),
      visit_date: $("visit-date").value,
      city: $("restaurant-city").value.trim() || null,
      general_note: $("general-note").value.trim() || null,
      updated_at: new Date().toISOString()
    };
    if (!payload.name || !payload.visit_date) throw new Error("Preencha o nome e a data da visita.");
    const evals = readEvaluations().filter(ev => ev.score !== null);

    // mesmo restaurante de novo: soma uma avaliação nova em vez de duplicar
    let existing = null;
    if (!editId) {
      existing = restaurants.find(x => norm(x.name) === norm(payload.name)) || null;
      if (existing) {
        if (!evals.length) throw new Error(`"${existing.name}" já está no ranking. Informe pelo menos uma nota para somar uma nova avaliação.`);
        if (!confirm(`"${existing.name}" já está no ranking.\n\nSomar essas notas como uma nova avaliação nele? (OK = sim, Cancelar = voltar)`)) return;
      }
    }

    for (const f of selectedPhotos) newPaths.push(await uploadPhoto(f));

    let restaurantId = editId;
    if (editId) {
      const cur = restaurants.find(x => x.id === editId);
      if (newPaths.length && !(cur && cur.photo_path)) payload.photo_path = newPaths[0];
      const { error } = await sb.from("gb_restaurants").update(payload).eq("id", editId);
      if (error) throw error;
    } else if (existing) {
      restaurantId = existing.id;
      if (newPaths.length && !existing.photo_path) {
        const { error } = await sb.from("gb_restaurants").update({ photo_path: newPaths[0] }).eq("id", restaurantId);
        if (error) throw error;
      }
    } else {
      if (newPaths.length) payload.photo_path = newPaths[0];
      payload.created_by = person;
      const { data, error } = await sb.from("gb_restaurants").insert(payload).select().single();
      if (error) throw error;
      restaurantId = createdId = data.id;
    }

    if (editId) {
      for (const ev of evals) {
        const rid = editingRatingIds[ev.person_name];
        const res = rid
          ? await sb.from("gb_ratings").update({ score: ev.score, note: ev.note || null }).eq("id", rid)
          : await sb.from("gb_ratings").insert({ restaurant_id: editId, person_name: ev.person_name, score: ev.score, note: ev.note || null, visit_date: payload.visit_date });
        if (res.error) throw res.error;
      }
    } else if (evals.length) {
      const rows = evals.map(ev => ({
        restaurant_id: restaurantId, person_name: ev.person_name, score: ev.score,
        note: ev.note || null, visit_date: payload.visit_date
      }));
      const { error } = await sb.from("gb_ratings").insert(rows);
      if (error) {
        if (createdId) { await sb.from("gb_restaurants").delete().eq("id", createdId); newPaths.forEach(removePhoto); }
        throw error;
      }
    }

    let photoWarn = false;
    if (newPaths.length) {
      const { error } = await sb.from("gb_photos").insert(newPaths.map(p => ({ restaurant_id: restaurantId, photo_path: p, taken_at: payload.visit_date })));
      if (error) { console.error(error); photoWarn = true; }
    }
    closeModal("restaurant-modal");
    toast(photoWarn ? "Salvo, mas a galeria precisa do migracao-fotos.sql no Supabase." : editId ? "Restaurante atualizado!" : existing ? "Nova avaliação somada à média!" : "Experiência registrada!");
    await loadData();
  } catch (err) {
    console.error(err);
    errorEl.textContent = err.message || "Ocorreu um erro ao salvar.";
  } finally {
    btn.disabled = false;
    btn.textContent = form.dataset.editId ? "Salvar alterações" : "Salvar experiência";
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
  $("person-select").addEventListener("change", e => {
    person = e.target.value;
    localStorage.setItem("gb-person", person);
    toast(`Agora você está avaliando como ${person}.`);
  });
  ["hero-add", "section-add", "empty-add", "nav-add"].forEach(id => $(id).addEventListener("click", openAdd));
  $("nav-ranking").addEventListener("click", () => $("ranking-section").scrollIntoView({ behavior: "smooth" }));
  $("restaurant-form").addEventListener("submit", saveRestaurant);
  $("restaurant-photo").addEventListener("change", e => {
    selectedPhotos = Array.from(e.target.files || []);
    if (selectedPhotos.length) {
      const n = selectedPhotos.length;
      $("photo-label").innerHTML = `<strong>${n === 1 ? esc(selectedPhotos[0].name) : n + " fotos selecionadas"}</strong><small>${n === 1 ? "Foto selecionada" : "Todas entram na galeria"}</small>`;
      $("photo-preview").src = URL.createObjectURL(selectedPhotos[0]);
      $("photo-preview").classList.remove("hidden");
    }
  });
  $("sort-select").addEventListener("change", render);
  $("search-input").addEventListener("input", render);
  document.querySelectorAll("[data-close='true']").forEach(el =>
    el.addEventListener("click", () => closeModal(el.closest(".modal").id)));
  $("gallery-prev").addEventListener("click", () => galleryStep(-1));
  $("gallery-next").addEventListener("click", () => galleryStep(1));
  $("gallery-del").addEventListener("click", deleteGalleryPhoto);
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
      document.querySelectorAll(".modal:not(.hidden)").forEach(m => closeModal(m.id));
    }
  });
}

bind();
syncPersonUI();
if (!sb) {
  toast(libOk ? "Configure a URL e a chave pública do Supabase no arquivo config.js." : "Não consegui carregar a biblioteca do Supabase. Confira a internet.");
  $("ranking-list").innerHTML = '<div class="empty-state"><h3>Falta conectar o banco de dados.</h3><p>Abra o arquivo LEIA-ME.txt e siga as etapas do Supabase.</p></div>';
} else {
  $("ranking-list").innerHTML = '<div class="empty-state"><p>Carregando o ranking...</p></div>';
  loadData();
  subscribeRealtime();
}

})();