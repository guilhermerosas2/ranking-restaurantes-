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
let selectedPhoto = null, editingPhotoPath = null, realtimeChannel = null;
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
function myRating(restaurantId) {
  return ratings.find(r => r.restaurant_id === restaurantId && r.person_name === person);
}
function ratingSummary(id) {
  const items = ratings.filter(r => r.restaurant_id === id);
  const avg = items.length ? items.reduce((a, r) => a + Number(r.score), 0) / items.length : null;
  return { avg, count: items.length, items };
}
function photoUrl(path) {
  if (!path || !sb) return "";
  return sb.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
}
function removePhoto(path) {
  if (!path || !sb) return;
  sb.storage.from(BUCKET).remove([path]).catch(() => {});
}

function setAppHeight() {
  const h = (window.visualViewport ? window.visualViewport.height : window.innerHeight);
  document.documentElement.style.setProperty("--app-h", h + "px");
}
setAppHeight();
window.addEventListener("resize", setAppHeight);
if (window.visualViewport) window.visualViewport.addEventListener("resize", setAppHeight);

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

/* ---------- modais ---------- */
function openModal(id) {
  $(id).classList.remove("hidden");
  $(id).setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";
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
  if (document.querySelectorAll(".modal:not(.hidden)").length === 0) document.body.style.overflow = "";
}
function syncPersonUI() {
  $("person-select").value = person;
}

/* ---------- dados ---------- */
async function loadData() {
  if (!sb) return;
  const [restRes, rateRes] = await Promise.all([
    sb.from("gb_restaurants").select("*").order("visit_date", { ascending: false }),
    sb.from("gb_ratings").select("*")
  ]);
  if (restRes.error || rateRes.error) {
    console.error(restRes.error, rateRes.error);
    toast("Não foi possível carregar. Confira o config.js e se o schema.sql foi executado.");
    return;
  }
  restaurants = restRes.data || [];
  ratings = rateRes.data || [];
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
    const label = s.count === 2 ? "NOTA DO CASAL" : s.count === 1 ? "NOTA PARCIAL" : "SEM NOTAS";
    return `<article class="rank-card" data-id="${esc(r.id)}" tabindex="0" role="button" aria-label="Ver ${esc(r.name)}">
      <div class="rank-number ${pos && pos <= 3 ? "top" : ""}">${pos ? String(pos).padStart(2, "0") : "—"}</div>${photo}
      <div class="rank-info"><h3>${esc(r.name)}</h3><p>${esc(r.city || "Uma experiência do casal")}</p><div class="rank-meta">${prettyDate(r.visit_date)} · ${s.count}/2 avaliações</div></div>
      <div class="rank-score"><strong>${scoreText(s.avg)}</strong><small>${label}</small></div><div class="rank-arrow">↗</div>
    </article>`;
  }).join("");

  $("ranking-list").querySelectorAll(".rank-card").forEach(card => {
    card.addEventListener("click", () => openDetail(card.dataset.id));
    card.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDetail(card.dataset.id); }
    });
  });
}

/* ---------- adicionar ---------- */
function clearPhotoUI() {
  selectedPhoto = null;
  editingPhotoPath = null;
  $("restaurant-photo").value = "";
  $("photo-preview").removeAttribute("src");
  $("photo-preview").classList.add("hidden");
  $("photo-label").innerHTML = "<strong>Escolher uma foto</strong><small>JPG, PNG ou WEBP</small>";
}
function openAdd() {
  if (!sb) toast(libOk ? "Falta configurar o Supabase no config.js. Dá para preencher, mas só salva depois disso." : "Não consegui carregar a biblioteca do Supabase. Confira a internet.");
  $("restaurant-form").reset();
  resetRestaurantForm();
  $("restaurant-error").textContent = "";
  $("visit-date").value = localDate();
  clearPhotoUI();
  openModal("restaurant-modal");
  $("restaurant-name").focus();
}

/* ---------- detalhe ---------- */
function openDetail(id) {
  const r = restaurants.find(x => x.id === id);
  if (!r) return;
  const s = ratingSummary(id), mine = myRating(id), img = photoUrl(r.photo_path);
  const g = s.items.find(x => x.person_name === "Guilherme");
  const b = s.items.find(x => x.person_name === "Bianca");
  $("detail-content").innerHTML = `
    <div class="detail-cover">${img ? `<img src="${esc(img)}" alt="Foto de ${esc(r.name)}">` : ""}<div class="detail-cover-title"><div class="modal-kicker">NOSSO REGISTRO · ${esc(prettyDate(r.visit_date).toUpperCase())}</div><h2 id="detail-name">${esc(r.name)}</h2></div></div>
    <div class="detail-body">
      <div class="detail-topline"><span>${esc(r.city || "Cidade não informada")}</span><span>MÉDIA <strong class="detail-average">${scoreText(s.avg)}</strong> / 10</span></div>
      <div class="detail-rating-grid">
        <div class="rating-box"><span>GUILHERME</span><strong>${scoreText(g?.score)}</strong><p>${esc(g?.note || "Ainda sem avaliação.")}</p></div>
        <div class="rating-box"><span>BIANCA</span><strong>${scoreText(b?.score)}</strong><p>${esc(b?.note || "Ainda sem avaliação.")}</p></div>
      </div>
      <div class="detail-general">${r.general_note ? `<strong>LEMBRETE DA VISITA</strong><br>${esc(r.general_note)}` : "<span>Sem observação geral para esta visita.</span>"}</div>
      <div class="detail-actions">
        <button type="button" class="btn btn-gold" id="edit-my-rating">${mine ? "Editar avaliação de " + esc(person) : "＋ Nota de " + esc(person)}</button>
        <button type="button" class="btn btn-quiet" id="edit-restaurant">Editar restaurante</button>
        <button type="button" class="btn btn-quiet" id="delete-restaurant">Excluir</button>
      </div>
      <div id="inline-rating" class="inline-rating hidden"></div>
    </div>`;
  openModal("detail-modal");
  $("edit-my-rating").onclick = () => showRatingEditor(r, mine);
  $("edit-restaurant").onclick = () => showRestaurantEditor(r);
  $("delete-restaurant").onclick = () => deleteRestaurant(r);
}

function showRatingEditor(r, mine) {
  const box = $("inline-rating");
  box.classList.remove("hidden");
  box.innerHTML = `
    <div class="field"><label for="edit-score">NOTA DE ${esc(person.toUpperCase())} (0 A 10)</label><input id="edit-score" type="number" min="0" max="10" step="0.1" inputmode="decimal" value="${mine ? esc(mine.score) : ""}" placeholder="Ex.: 8,5"></div>
    <div class="field" style="margin-top:12px"><label for="edit-note">OBSERVAÇÃO DE ${esc(person.toUpperCase())}</label><textarea id="edit-note" rows="3" maxlength="1500" placeholder="Sua opinião...">${mine ? esc(mine.note || "") : ""}</textarea></div>
    <button type="button" class="btn btn-gold" id="save-rating" style="margin-top:13px">Salvar avaliação de ${esc(person)}</button>`;
  $("edit-score").focus();
  $("save-rating").onclick = async () => {
    const raw = $("edit-score").value;
    const score = Number(raw);
    if (raw === "" || !Number.isFinite(score) || score < 0 || score > 10) { toast("Informe uma nota entre 0 e 10."); return; }
    const btn = $("save-rating");
    btn.disabled = true;
    const { error } = await sb.from("gb_ratings").upsert(
      { restaurant_id: r.id, person_name: person, score, note: $("edit-note").value.trim() },
      { onConflict: "restaurant_id,person_name" }
    );
    if (error) { btn.disabled = false; toast("Erro ao salvar a nota: " + error.message); return; }
    toast("Avaliação salva!");
    await loadData();
    openDetail(r.id);
  };
}

function showRestaurantEditor(r) {
  $("restaurant-form").reset();
  $("restaurant-error").textContent = "";
  clearPhotoUI();
  $("restaurant-name").value = r.name;
  $("visit-date").value = r.visit_date;
  $("restaurant-city").value = r.city || "";
  $("general-note").value = r.general_note || "";
  const g = ratings.find(x => x.restaurant_id === r.id && x.person_name === "Guilherme");
  const b = ratings.find(x => x.restaurant_id === r.id && x.person_name === "Bianca");
  $("guilherme-score").value = g ? g.score : "";
  $("guilherme-note").value = g ? g.note || "" : "";
  $("bianca-score").value = b ? b.score : "";
  $("bianca-note").value = b ? b.note || "" : "";
  if (r.photo_path) {
    editingPhotoPath = r.photo_path;
    $("photo-preview").src = photoUrl(r.photo_path);
    $("photo-preview").classList.remove("hidden");
    $("photo-label").innerHTML = "<strong>Trocar a foto</strong><small>Deixe como está para manter a atual</small>";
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
  removePhoto(r.photo_path);
  closeModal("detail-modal");
  toast("Restaurante excluído.");
  await loadData();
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
  let newPhoto = null;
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
    const evaluations = readEvaluations();   // valida tudo antes de gravar qualquer coisa

    if (selectedPhoto) { newPhoto = await uploadPhoto(selectedPhoto); payload.photo_path = newPhoto; }

    let restaurantId = editId;
    if (editId) {
      const { error } = await sb.from("gb_restaurants").update(payload).eq("id", editId);
      if (error) throw error;
      if (newPhoto) removePhoto(editingPhotoPath);
    } else {
      payload.created_by = person;
      const { data, error } = await sb.from("gb_restaurants").insert(payload).select().single();
      if (error) throw error;
      restaurantId = data.id;
      // se algo falhar daqui pra frente, um novo clique atualiza em vez de duplicar
      form.dataset.editId = restaurantId;
      editingPhotoPath = newPhoto;
      selectedPhoto = null;
    }

    for (const ev of evaluations) {
      if (ev.score === null) {
        if (editId) {
          const { error } = await sb.from("gb_ratings").delete()
            .eq("restaurant_id", restaurantId).eq("person_name", ev.person_name);
          if (error) throw error;
        }
        continue;
      }
      const { error } = await sb.from("gb_ratings").upsert({
        restaurant_id: restaurantId, person_name: ev.person_name,
        score: ev.score, note: ev.note || null, updated_at: new Date().toISOString()
      }, { onConflict: "restaurant_id,person_name" });
      if (error) throw error;
    }

    closeModal("restaurant-modal");
    toast(editId ? "Restaurante atualizado!" : "Experiência registrada!");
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
    selectedPhoto = e.target.files[0] || null;
    if (selectedPhoto) {
      $("photo-label").innerHTML = `<strong>${esc(selectedPhoto.name)}</strong><small>Foto selecionada</small>`;
      $("photo-preview").src = URL.createObjectURL(selectedPhoto);
      $("photo-preview").classList.remove("hidden");
    }
  });
  $("sort-select").addEventListener("change", render);
  $("search-input").addEventListener("input", render);
  document.querySelectorAll("[data-close='true']").forEach(el =>
    el.addEventListener("click", () => closeModal(el.closest(".modal").id)));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") document.querySelectorAll(".modal:not(.hidden)").forEach(m => closeModal(m.id));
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
