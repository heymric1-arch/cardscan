const $ = id => document.getElementById(id);
function esc(s){ return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
function toast(t){ const el = $("toast"); el.textContent = t; el.style.display = "block"; clearTimeout(el._t); el._t = setTimeout(() => el.style.display = "none", 2400); }
function enable(a, url){ a.href = url; a.classList.remove("off"); }
function disable(a){ a.removeAttribute("href"); a.classList.add("off"); }

/* ---------- Gradations ---------- */
const NUM = ["10","9.5","9","8.5","8","7.5","7","6.5","6","5.5","5","4.5","4","3.5","3","2.5","2","1.5","1"];
const CONDITIONS = [["MT","Mint"],["NM","Near Mint"],["EX","Excellent"],["GD","Good"],["LP","Light Played"],["PL","Played"],["PO","Poor"]];
const google = (g, c) => "https://www.google.com/search?q=" + encodeURIComponent(g + " vérification certificat " + c);
const GRADERS = {
  PSA:   { color:"#e2232e", grades:NUM, lookup:c => "https://www.psacard.com/cert/" + c + "/psa", direct:true },
  CGC:   { color:"#2f6fe4", grades:["10 Perfect","10 Pristine", ...NUM], lookup:c => "https://www.cgccards.com/certlookup/" + c + "/", direct:true },
  BGS:   { color:"#a8a9ad", grades:["10 Black Label","10 Pristine", ...NUM], lookup:c => google("Beckett BGS", c) },
  PCA:   { color:"#1d4ed8", grades:["10+", ...NUM], lookup:c => google("PCA grading", c) },
  Aura:  { label:"Collect Aura", color:"#8b5cf6", grades:NUM, lookup:c => google("Collect Aura", c) },
  CCC:   { color:"#0ea5a4", grades:NUM, lookup:c => google("CCC grading", c) },
  SGC:   { color:"#111827", grades:NUM, lookup:c => google("SGC", c) },
  TAG:   { color:"#f59e0b", grades:NUM, lookup:c => google("TAG grading", c) },
  Autre: { color:"#64748b", grades:NUM, lookup:c => google("carte gradée", c) },
  Loose: { color:"#3b82f6", grades:CONDITIONS.map(c => c[0]), loose:true },
  Sealed: { label:"Scellé", color:"#f59e0b", grades:["Booster","Blister","Tripack","ETB","Display","Demi-display","Coffret","Bundle","Tin","Autre"], sealed:true, hidden:true }
};
const gLabel = g => (GRADERS[g] && GRADERS[g].label) || g;
const isLoose = g => !!(GRADERS[g] && GRADERS[g].loose);
function condName(code){ const c = CONDITIONS.find(x => x[0] === code); return c ? c[1] : code; }
const isSealed = g => !!(GRADERS[g] && GRADERS[g].sealed);
function gradeText(x){ return isLoose(x.grader) || isSealed(x.grader) ? x.grade : gLabel(x.grader) + " " + x.grade; }

let grader = "PSA";
try { grader = localStorage.getItem("cardGrader") || "PSA"; } catch (e) {}
if (!GRADERS[grader]) grader = "PSA";

function renderChips(){
  $("graderChips").innerHTML = Object.keys(GRADERS).filter(g => !GRADERS[g].hidden).map(g =>
    `<button class="chip ${g === grader ? "on" : ""}" style="--gc:${GRADERS[g].color}" onclick="pickGrader('${g}')">${esc(gLabel(g))}</button>`).join("");
}
function fillGrades(g, keep){
  const G = GRADERS[g];
  $("grade").innerHTML = G.grades.map(v => `<option value="${esc(v)}">${esc(G.loose ? v + " · " + condName(v) : v)}</option>`).join("");
  $("gradeLbl").textContent = G.loose ? "État" : "Note " + gLabel(g);
  if (keep && G.grades.includes(keep)) $("grade").value = keep;
  else $("grade").value = G.loose ? "NM" : "10";
}
function applyGraderUI(){
  const G = GRADERS[grader];
  document.documentElement.style.setProperty("--gc", G.color);
  $("slabInput").classList.toggle("hide", !!G.loose);
  $("looseInput").classList.toggle("hide", !G.loose);
  $("certCard").classList.toggle("hide", !!G.loose);
  updateRecoUI();
  $("salesN").textContent = G.loose ? "1" : "2";
  $("slab").classList.toggle("loose", !!G.loose);
  $("slabLabel").classList.toggle("loose", !!G.loose);
  renderChips();
}
function pickGrader(g){
  if (scanning) stopScan();
  grader = g;
  try { localStorage.setItem("cardGrader", g); } catch (e) {}
  if (cur && !cur.saved) {             // carte en cours pas encore liée à une autre gradation
    cur.grader = g; fillGrades(g, cur.grade); cur.grade = $("grade").value;
    if (isLoose(g)) cur.cert = "";
  } else { cur = null; fillGrades(g); }
  applyGraderUI(); fillForm(); $("msg").innerHTML = "";
}

/* ---------- Base de données locale (IndexedDB) ---------- */
let db;
function openDB(){
  return new Promise((res, rej) => {
    const r = indexedDB.open("psaScanner", 3);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains("history")) d.createObjectStore("history", { keyPath: "id" });
      if (!d.objectStoreNames.contains("vault")) d.createObjectStore("vault", { keyPath: "id" });
      if (!d.objectStoreNames.contains("snapshots")) d.createObjectStore("snapshots", { keyPath: "day" });
      if (!d.objectStoreNames.contains("sales")) d.createObjectStore("sales", { keyPath: "id" });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(store, mode, fn){
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}
function markChange(store){
  if (store !== "vault" && store !== "sales") return;
  try { localStorage.setItem("bkChanges", String((+localStorage.getItem("bkChanges") || 0) + 1)); } catch (e) {}
}
const put = (store, obj) => { markChange(store); return tx(store, "readwrite", s => s.put(obj)); };
const putSilent = (store, obj) => tx(store, "readwrite", s => s.put(obj));      // mise à jour de prix : pas une « modification »
const del = (store, id) => { markChange(store); return tx(store, "readwrite", s => s.delete(id)); };
const clearStore = store => tx(store, "readwrite", s => s.clear());
function norm(x){ if (!x.grader) x.grader = "PSA"; if (x.game === undefined) x.game = "Pokemon"; return x; }
const all = async store => { const r = await tx(store, "readonly", s => s.getAll()); return store === "snapshots" || store === "sales" ? r : r.map(norm); };

/* ---------- Carte en cours ---------- */
let cur = null;   // { id, grader, cert, name, grade, lang, game, photo, ts }

function newCurrent(cert){
  const G = GRADERS[grader];
  cur = { id: cert ? "c" + grader + cert : "h" + Date.now(), grader, cert: cert || "", name: "",
          grade: G.loose ? "NM" : "10", lang: "", game: $("game").value, photo: "", ts: Date.now() };
}

async function setCert(cert, photo){
  cert = String(cert || "").replace(/\D/g, "");
  const prev = (await all("history")).find(h => h.cert && h.cert === cert && h.grader === grader);
  if (prev) { cur = prev; cur.ts = Date.now(); if (photo) cur.photo = photo; }
  else { newCurrent(cert); if (photo) cur.photo = photo; }
  cur.saved = true;
  fillForm(); await saveHist();
  $("msg").innerHTML = cert ? `<div class="card mut">${esc(gLabel(grader))} #${esc(cert)} ${prev ? "(déjà scanné)" : ""} : ouvre la fiche officielle, puis tape le nom.</div>` : "";
}
function manualCert(){ const c = $("cert").value.replace(/\D/g, ""); if (c) setCert(c); }

function newLoose(){
  newCurrent(""); cur.saved = false; fillForm();
  $("cands").innerHTML = ""; $("numIn").value = ""; $("nameIn").value = "";
  recoStatus("Prends une photo de la carte : l'app lit son numéro et la retrouve.");
  $("msg").innerHTML = '<div class="card mut">Prends la carte en photo, puis tape son nom et son état.</div>';
  openCam();
}

function fillForm(){
  const c = cur || { grader, cert:"", name:"", grade: GRADERS[grader].loose ? "NM" : "10", lang:"", game: $("game").value };
  if (cur && cur.grader !== grader) { grader = cur.grader; applyGraderUI(); }
  fillGrades(c.grader, c.grade);
  $("cert").value = c.cert || "";
  $("name").value = c.name || "";
  $("lang").value = c.lang || "";
  $("game").value = c.game ?? "Pokemon";
  $("price").value = "";
  const G = GRADERS[c.grader];
  if (!G.loose && c.cert && c.cert.length >= 5) {
    enable($("certLink"), G.lookup(c.cert));
    $("certLink").textContent = "🔎 Fiche " + gLabel(c.grader) + " #" + c.cert;
    $("certHint").textContent = G.direct ? "" : "Pas de lien direct pour " + gLabel(c.grader) + " : le numéro est copié, colle-le sur leur site si besoin.";
  } else { disable($("certLink")); $("certLink").textContent = "🔎 Ouvrir la fiche officielle"; $("certHint").textContent = ""; }
  renderPhoto(); updateLinks(); renderValue();
  $("addZone").classList.toggle("hide", !cur);
}

function renderPhoto(){
  const cam = `<button class="camBtn" onclick="openCam()">📸 ${cur && cur.photo ? "Changer" : "Photo"}</button>`;
  $("photoWrap").innerHTML = (cur && cur.photo
    ? `<img src="${cur.photo}" onclick="viewPhoto(cur.photo)">`
    : '<div class="empty"><div>🃏</div>Pas encore de photo</div>') + cam;
}
function gradeClass(x){
  if (isSealed(x.grader)) return "sealedB";
  if (isLoose(x.grader)) return "loose";
  const n = parseFloat(x.grade); return n >= 10 ? "g10" : n >= 9 ? "g9" : n >= 8 ? "g8" : "";
}
function badge(x){ return `<span class="badge ${gradeClass(x)}">${esc(gradeText(x))}</span>`; }
function renderSlab(){
  const g = cur ? cur.grader : grader, loose = isLoose(g);
  $("slabName").textContent = (cur && cur.name) || (cur ? "Carte à identifier" : "Aucune carte");
  $("slabMeta").textContent = cur
    ? (loose ? condName(cur.grade) + (cur.set ? " · " + cur.set : "") : "Cert #" + (cur.cert || "—")) + (cur.lang ? " · " + cur.lang : "")
    : (loose ? "Appuie sur « Nouvelle carte loose »" : "Scanne une étiquette pour commencer");
  $("slabGrader").textContent = loose ? "LOOSE" : gLabel(g).toUpperCase();
  $("slabGrade").textContent = cur ? cur.grade : "–";
}

let editTimer;
function onEdit(){
  if (!cur) newCurrent(isLoose(grader) ? "" : $("cert").value.replace(/\D/g, ""));
  cur.name = $("name").value.trim(); cur.grade = $("grade").value; cur.lang = $("lang").value; cur.game = $("game").value;
  updateLinks(); updateRecoUI();
  $("addZone").classList.remove("hide");
  clearTimeout(editTimer); editTimer = setTimeout(saveHist, 600);
}

const GAME_WORD = { Pokemon:"Pokemon", OnePiece:"One Piece", Riftbound:"Riftbound", "":"" };
function salesQuery(c){
  const parts = [GAME_WORD[c.game] ?? "", String(c.name || "").replace(/([A-Za-zÀ-ÿ])-([A-Za-zÀ-ÿ])/g, "$1 $2"), c.lang];
  if (isLoose(c.grader)) parts.push("-PSA -CGC -PCA -BGS -gradée -graded");
  else parts.push(gLabel(c.grader) === "Collect Aura" ? "Collect Aura " + c.grade : c.grader + " " + c.grade);
  return parts.filter(Boolean).join(" ");
}
function ebayUrl(c, dom){
  return "https://www.ebay." + dom + "/sch/i.html?_nkw=" + encodeURIComponent(salesQuery(c)) + "&LH_Sold=1&LH_Complete=1&_sop=13";
}
function cmUrl(c){
  if (c.game !== "Pokemon" && c.game !== "OnePiece") return "";
  return "https://www.cardmarket.com/fr/" + c.game + "/Products/Search?searchString=" + encodeURIComponent(c.name);
}
function updateLinks(){
  renderSlab(); if (typeof checkSellMatch === "function") checkSellMatch();
  if (!cur || !cur.name) { disable($("ebayFr")); disable($("ebayCom")); disable($("cmLink")); $("q").textContent = ""; return; }
  enable($("ebayFr"), ebayUrl(cur, "fr")); enable($("ebayCom"), ebayUrl(cur, "com"));
  const cm = cmUrl(cur); cm ? enable($("cmLink"), cm) : disable($("cmLink"));
  $("q").textContent = "Recherche eBay : « " + salesQuery(cur) + " »";
}
$("certLink").addEventListener("click", () => {
  if (cur && cur.cert && !GRADERS[cur.grader].direct && navigator.clipboard) navigator.clipboard.writeText(cur.cert).catch(() => {});
});

/* ---------- Reconnaissance (OCR Tesseract + base TCGdex) ---------- */
let ocrWorker = null, setsCache = {};
function recoStatus(html){ $("recoStatus").innerHTML = html; }
function loadScript(src){
  return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("chargement impossible")); document.head.appendChild(s); });
}
async function getWorker(){
  if (!window.Tesseract) await loadScript("https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js");
  if (!ocrWorker) ocrWorker = await Tesseract.createWorker("fra");
  return ocrWorker;
}
function prep(img, sx, sy, sw, sh, outW){
  const r = outW / sw, c = document.createElement("canvas");
  c.width = Math.round(sw * r); c.height = Math.round(sh * r);
  const x = c.getContext("2d");
  x.filter = "grayscale(1) contrast(1.6)";
  x.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
function matchNum(text){
  const re = /(\d{1,3})\s*[\/|]\s*(\d{2,3})/g; let m;
  while ((m = re.exec(text))) {
    const n = parseInt(m[1], 10), t = parseInt(m[2], 10);
    if (n > 0 && t >= 10 && n <= t * 2) return { n, t };
  }
  return null;
}
const STOP = new Set(["base","niveau","pokemon","pokémon","evolution","évolution","stade","basic","stage","talent","dresseur","objet","supporter","trainer"]);
function normTxt(s){ return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
function nameTokens(text){
  return normTxt(text).replace(/[^a-z\s-]/g, " ").split(/\s+/).filter(w => w.length >= 3 && !STOP.has(w) && w !== "pv" && w !== "hp");
}
async function tcg(path){
  const r = await fetch("/api/tcgdex/" + path);
  if (!r.ok) throw new Error("TCGdex " + r.status);
  return r.json();
}
async function getSets(lang){
  if (!setsCache[lang]) {
    const list = await tcg(lang + "/sets");
    setsCache[lang] = Object.fromEntries(list.map(s => [s.id, s]));
  }
  return setsCache[lang];
}

const isOP = () => (cur ? cur.game : $("game").value) === "OnePiece";
function updateRecoUI(){
  const op = isOP();
  $("numIn").placeholder = op ? "Code ex : OP05-119" : "N° ex : 199/165";
  $("nameIn").placeholder = op ? "…ou un nom : Luffy" : "…ou un nom : Dracaufeu";
  $("recoCard").classList.toggle("hide", !(isLoose(cur ? cur.grader : grader) && (aiOn || ["Pokemon", "OnePiece"].includes(cur ? cur.game : $("game").value))));
  $("recoMode").innerHTML = aiOn ? '<span class="aiTag">✨ IA Claude</span>' : '<span class="mut">mode gratuit · Pokémon & One Piece</span>';
  $("aiRetry").classList.toggle("hide", !(aiOn && lastImg));
}

async function recognizeCard(img){
  $("cands").innerHTML = "";
  updateRecoUI();
  recoStatus('<span class="spin"></span>Lecture de la carte… <span class="mut">(la 1re fois, téléchargement du lecteur ~5 Mo)</span>');
  try {
    const w = await getWorker();
    const W = img.naturalWidth, H = img.naturalHeight;
    if (isOP()) {
      await w.setParameters({ tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789- " });
      let code = null;
      for (const [x0, y0, ww, h] of [[0.5, 0.85, 0.5, 0.15], [0, 0.8, 1, 0.2], [0, 0, 1, 1]]) {
        const { data } = await w.recognize(prep(img, W * x0, H * y0, W * ww, H * h, 1800));
        code = matchOPCode(data.text); if (code) break;
      }
      await w.setParameters({ tessedit_char_whitelist: "" });
      if (code) { $("numIn").value = code; await searchOPCode(code); }
      else recoStatus("Je n'ai pas réussi à lire le code 😕 Tape-le (ex : OP05-119, en bas à droite de la carte) ou le nom.");
      return;
    }
    await w.setParameters({ tessedit_char_whitelist: "0123456789/ " });
    let num = null;
    for (const [y0, h] of [[0.85, 0.15], [0.75, 0.25], [0, 1]]) {
      const { data } = await w.recognize(prep(img, 0, H * y0, W, H * h, 1800));
      num = matchNum(data.text); if (num) break;
    }
    await w.setParameters({ tessedit_char_whitelist: "" });
    const { data: top } = await w.recognize(prep(img, 0, 0, W, H * 0.15, 1600));
    const toks = nameTokens(top.text);
    if (num) { $("numIn").value = num.n + "/" + num.t; await searchByNumber(num, toks); }
    else if (toks.length) { $("nameIn").value = toks[0]; await searchByName(toks[0], toks); }
    else recoStatus("Je n'ai pas réussi à lire la carte 😕 Tape le numéro (ex : 199/165) ou le nom ci-dessous.");
  } catch (e) {
    recoStatus('<span class="err">Reconnaissance impossible : ' + esc(e.message) + '</span> Tape le numéro ou le nom ci-dessous.');
  } finally { }
}

function scoreName(name, toks){ const n = normTxt(name); return toks.reduce((s, t) => s + (n.includes(t) ? 2 : (n.includes(t.slice(0, 4)) ? 1 : 0)), 0); }

/* --- Pokémon (TCGdex) --- */
function pkCand(c, lang, s){
  const official = (s.cardCount || {}).official;
  return { name: c.name, setName: s.name || c.id, lang, ref: { src: "tcgdex", lang, id: c.id },
           numTxt: c.localId + (official ? "/" + String(official).padStart(String(c.localId).length, "0") : ""),
           img: c.image ? c.image + "/low.webp" : "" };
}
async function searchByNumber(num, toks = []){
  recoStatus('<span class="spin"></span>Recherche de la carte n° ' + num.n + "/" + num.t + "…");
  const ids = [...new Set([String(num.n), String(num.n).padStart(3, "0"), String(num.n).padStart(2, "0")])];
  let found = [];
  for (const lang of ["fr", "en"]) {
    let cards = [];
    try { cards = await tcg(lang + "/cards?localId=" + encodeURIComponent("eq:" + ids.join("|"))); } catch (e) {}
    if (!cards.length) continue;
    const sets = await getSets(lang);
    found = cards.map(c => {
      const sid = c.id.slice(0, c.id.length - c.localId.length - 1), s = sets[sid] || {}, cc = s.cardCount || {};
      return { ...pkCand(c, lang, s), match: cc.official === num.t || cc.total === num.t };
    });
    if (found.some(c => c.match)) found = found.filter(c => c.match);
    break;
  }
  showCands(found, toks, `n° ${num.n}/${num.t}`);
}
async function searchByName(name, toks){
  if (isOP()) return searchOPName(name);
  recoStatus('<span class="spin"></span>Recherche « ' + esc(name) + " »…");
  let cards = [];
  try { cards = await tcg("fr/cards?name=" + encodeURIComponent(name)); } catch (e) {}
  const sets = cards.length ? await getSets("fr") : {};
  const found = cards.slice(-60).reverse().map(c => {
    const sid = c.id.slice(0, c.id.length - c.localId.length - 1);
    return pkCand(c, "fr", sets[sid] || {});
  });
  showCands(found, toks || nameTokens(name), "« " + name + " »");
}

/* --- One Piece (optcgapi.com) --- */
function matchOPCode(text){
  const t = String(text).toUpperCase().replace(/[–—_]/g, "-");
  const fix = s => s.replace(/[OQD]/g, "0").replace(/[IL|]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2");
  let m = t.match(/\b(OP|0P|ST|5T|EB|E8|PRB|PR8)\s*-?\s*([0-9OQDILSBZ]{2})\s*-\s*([0-9OQDILSBZ]{3})\b/);
  if (m) {
    const pre = { "0P": "OP", "5T": "ST", "E8": "EB", "PR8": "PRB" }[m[1]] || m[1];
    return pre + fix(m[2]) + "-" + fix(m[3]);
  }
  m = t.match(/\bP\s*-\s*([0-9OQDILSBZ]{3})\b/);
  return m ? "P-" + fix(m[1]) : null;
}
const pick = (o, keys) => { for (const k of keys) if (o && o[k] != null && o[k] !== "") return o[k]; return ""; };
function opCand(c, fallbackCode, kind = "sets"){
  const code = String(pick(c, ["card_set_id", "card_id", "id", "code"]) || fallbackCode).toUpperCase();
  const img = pick(c, ["card_image", "image_url", "image"]) || ("https://en.onepiece-cardgame.com/images/cardlist/card/" + code + ".png");
  const variant = String(pick(c, ["card_image_id"]) || "");
  return { name: pick(c, ["card_name", "name"]) || code, setName: pick(c, ["set_name", "set"]) || code.split("-")[0],
           rarity: pick(c, ["rarity"]), numTxt: code, img, lang: "", alt: /_p\d|parallel|alt/i.test(variant + " " + pick(c, ["card_name"])),
           ref: { src: "optcg", kind, code, imgId: variant } };
}
async function opFetch(path){
  const r = await fetch("/api/optcg/" + path);
  if (!r.ok) throw new Error("optcgapi " + r.status);
  const d = await r.json();
  return Array.isArray(d) ? d : (d && typeof d === "object" && !d.error ? [d] : []);
}
async function searchOPCode(code){
  code = code.toUpperCase().trim();
  recoStatus('<span class="spin"></span>Recherche de ' + esc(code) + "…");
  const order = code.startsWith("ST") ? ["decks", "sets", "promos"] : code.startsWith("P-") ? ["promos", "sets", "decks"] : ["sets", "decks", "promos"];
  let found = [];
  for (const kind of order) {
    try { found = (await opFetch(kind + "/card/" + encodeURIComponent(code) + "/")).map(c => opCand(c, code, kind)); } catch (e) {}
    if (found.length) break;
  }
  showCands(found, [], code);
}
async function searchOPName(name){
  recoStatus('<span class="spin"></span>Recherche « ' + esc(name) + " »… <span class=\"mut\">(1re fois : chargement de la base)</span>");
  let all = [];
  for (const [p, kind] of [["allSetCards/", "sets"], ["allSTCards/", "decks"]]) { try { all = all.concat((await opFetch(p)).map(c => opCand(c, "", kind))); } catch (e) {} }
  const toks = nameTokens(name);
  const found = all.filter(c => scoreName(c.name, toks) >= 2 * toks.length);
  showCands(found.slice(0, 60), toks, "« " + name + " »");
}

function manualNum(){
  if (isOP()) { const c = matchOPCode($("numIn").value); if (!c) { toast("Format : OP05-119"); return; } return searchOPCode(c); }
  const m = matchNum($("numIn").value);
  if (!m) { toast("Format : 199/165"); return; }
  searchByNumber(m, nameTokens($("nameIn").value));
}
function manualName(){ const n = $("nameIn").value.trim(); if (n) searchByName(n, nameTokens(n)); }

let candList = [];
function showCands(list, toks, label){
  candList = list.map(c => ({ ...c, score: scoreName(c.name, toks) })).sort((a, b) => b.score - a.score).slice(0, 18);
  if (!candList.length) { $("cands").innerHTML = ""; recoStatus("Aucune carte trouvée pour " + esc(label) + ". Vérifie le numéro ou essaie avec le nom."); return; }
  recoStatus(candList.length === 1 ? "Carte trouvée 👇 Touche-la pour remplir." : candList.length + " cartes possibles pour " + esc(label) + " : touche la bonne 👇");
  $("cands").innerHTML = candList.map((c, i) => `
    <div class="cand ${i === 0 && (c.score > 0 || candList.length === 1) ? "best" : ""}" onclick="pickCand(${i})">
      ${c.img ? `<img loading="lazy" src="${esc(c.img)}" onerror="this.style.visibility='hidden'">` : '<div class="thumb" style="width:100%;height:auto;aspect-ratio:63/88">🃏</div>'}
      <div class="cn">${esc(c.name)}</div>
      <div class="cs">${esc(c.setName)} · ${esc(c.numTxt)}${c.rarity ? " · " + esc(c.rarity) : ""}</div>
      <div class="cp" id="cp${i}">${c.ref ? '<span class="mut">…</span>' : ""}</div>
    </div>`).join("");
  const list0 = candList;
  list0.slice(0, 12).forEach(async (c, i) => {
    if (!c.ref) return;
    try {
      const p = await fetchPrice(c.ref);
      if (candList !== list0) return;
      c.price = p;
      const el = $("cp" + i); if (el) el.innerHTML = p && p.eur != null ? fmtEUR(p.eur) : '<span class="mut">pas de prix</span>';
    } catch (e) { const el = $("cp" + i); if (el) el.innerHTML = ""; }
  });
}
async function pickCand(i){
  const c = candList[i]; if (!c) return;
  if (!cur) newCurrent("");
  cur.ref = c.ref || null; cur.priceKind = "normal";
  cur.value = c.price && c.price.eur != null ? c.price.eur : null; cur.valueSrc = c.price ? c.price.src : ""; cur.valueAt = Date.now();
  const base = String(c.name).replace(/\s*\((parallel|alternate art|alt art)\)\s*/i, " ").trim();
  $("name").value = base + " " + c.numTxt + (c.alt ? " Parallel" : "");
  cur.set = c.setName;
  if (!$("lang").value && c.lang === "fr") $("lang").value = "FR";
  onEdit(); saveHist();
  $("cands").innerHTML = "";
  recoStatus("✅ " + esc(c.name) + " · " + esc(c.setName) + " · " + esc(c.numTxt));
  toast("Carte remplie ✅");
  if (cur.ref && !c.price) {
    try { const p = await fetchPrice(cur.ref); cur.value = p && p.eur != null ? p.eur : null; cur.valueSrc = p ? p.src : ""; } catch (e) {}
  }
  renderValue(); saveHist();
}

/* ---------- Prix (Cardmarket via TCGdex, TCGplayer via optcgapi) ---------- */
let fxUSD = null, fxApprox = false;
function fmtEUR(v){ return v == null ? "—" : Number(v).toLocaleString("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: v < 10 ? 2 : 0 }); }
async function getFx(){
  if (fxUSD) return fxUSD;
  try { const d = await (await fetch("/api/fx")).json(); if (d.USD_EUR) { fxUSD = d.USD_EUR; return fxUSD; } } catch (e) {}
  fxApprox = true; return 0.9;
}
function cmValue(cm, kind){
  if (!cm) return null;
  const sfx = kind === "holo" ? "-holo" : "";
  for (const k of ["trend", "avg30", "avg7", "avg"]) { const v = cm[k + sfx]; if (typeof v === "number" && v > 0) return v; }
  return null;
}
async function fetchPrice(ref, kind = "normal"){
  if (!ref) return null;
  if (ref.src === "tcgdex") {
    const d = await tcg(ref.lang + "/cards/" + encodeURIComponent(ref.id));
    const cm = d.pricing && d.pricing.cardmarket, hasHolo = cmValue(cm, "holo") != null;
    let v = cmValue(cm, kind);
    if (v == null && kind === "normal" && hasHolo) v = cmValue(cm, "holo");
    if (v != null) return { eur: v, src: "Cardmarket", hasHolo };
    const tp = d.pricing && d.pricing.tcgplayer;
    const o = tp && Object.values(tp).find(x => x && typeof x === "object" && x.marketPrice);
    if (o) return { eur: o.marketPrice * await getFx(), src: "TCGplayer", hasHolo };
    return { eur: null, src: "", hasHolo };
  }
  if (ref.src === "tcgcsv") {
    const r = await fetch(`/api/sealed/${ref.cat}/${ref.group}`); if (!r.ok) return null;
    const it = (await r.json()).find(p => String(p.id) === String(ref.pid));
    return it && it.usd ? { eur: it.usd * await getFx(), src: "TCGplayer" } : { eur: null, src: "" };
  }
  if (ref.src === "optcg") {
    const list = await opFetch(ref.kind + "/card/" + encodeURIComponent(ref.code) + "/");
    const it = list.find(x => String(pick(x, ["card_image_id"])) === ref.imgId) || list[0];
    const usd = parseFloat(pick(it, ["market_price", "inventory_price"]));
    return usd ? { eur: usd * await getFx(), src: "TCGplayer" } : { eur: null, src: "" };
  }
  return null;
}
function renderValue(){
  const box = $("valueBox"); if (!box) return;
  if (!cur) { box.classList.add("hide"); return; }
  box.classList.remove("hide");
  if (cur.value != null) box.innerHTML = `💶 Valeur marché : <b>${fmtEUR(cur.value)}</b> <span class="mut">· ${esc(cur.valueSrc || "")}${fxApprox && cur.valueSrc === "TCGplayer" ? " (≈ taux $)" : ""}</span>`;
  else if (cur.ref) box.innerHTML = '<span class="mut">💶 Pas de prix marché pour cette carte : tu pourras saisir une valeur dans le Vault.</span>';
  else if (!isLoose(cur.grader)) box.innerHTML = '<span class="mut">💶 Carte gradée : saisis sa valeur estimée dans le Vault.</span>';
  else box.innerHTML = '<span class="mut">💶 Choisis la version de la carte (reconnaissance) pour obtenir son prix.</span>';
}

/* ---------- IA Claude ---------- */
let aiOn = false, lastImg = null, aiBusy = false;
async function loadConfig(){
  try { aiOn = !!(await (await fetch("/api/config")).json()).ai; } catch (e) { aiOn = false; }
  $("aiState").innerHTML = aiOn ? "✅ Activée : les cartes loose sont reconnues par l'IA (quelques centimes pour des centaines de cartes)."
                                : "Non configurée. Colle ta clé API pour une reconnaissance bien plus fiable (toutes les cartes, même holo/full art).";
  $("keyDel").classList.toggle("hide", !aiOn);
  $("slabPhotoBtn").classList.toggle("off-soft", !aiOn);
  updateRecoUI();
}
async function saveKey(remove){
  const key = remove ? "" : $("keyIn").value.trim();
  if (!remove && !key) return;
  try {
    const r = await fetch("/api/key", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
    const d = await r.json();
    if (!r.ok) { toast(d.error || "Erreur"); return; }
    $("keyIn").value = ""; toast(remove ? "Clé retirée" : "Clé enregistrée ✅");
  } catch (e) { toast("Serveur injoignable"); }
  loadConfig();
}
function toDataURL(img, max = 1568, q = 0.9){
  const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
const GAME_MAP = { Pokemon: "Pokemon", OnePiece: "OnePiece", Riftbound: "Riftbound", Other: "" };
async function identifyAI(img){
  if (aiBusy) return; aiBusy = true;
  $("cands").innerHTML = ""; updateRecoUI();
  recoStatus('<span class="spin"></span>L\'IA analyse la carte…');
  try {
    const r = await fetch("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image: toDataURL(img) }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || ("Erreur " + r.status));
    if (!cur) newCurrent("");
    const game = GAME_MAP[d.game] ?? "";
    $("game").value = game;
    if (["FR", "EN", "JP"].includes(d.language)) $("lang").value = d.language;
    const variant = d.variant && !/^(none|normal|aucun)$/i.test(d.variant) ? " " + d.variant : "";
    const name = [d.name, d.number].filter(Boolean).join(" ") + variant;
    $("name").value = name.trim();
    cur.set = d.set || "";
    $("numIn").value = d.number || "";
    onEdit(); await saveHist();
    const conf = typeof d.confidence === "number" ? d.confidence : 1;
    const aiMsg = "✨ " + esc(name) + (d.set ? " · " + esc(d.set) : "") + (d.rarity ? " · " + esc(d.rarity) : "") +
      (conf < 0.6 ? '<br><span class="err">⚠️ Pas sûr à 100 % : vérifie le nom.</span>' : "");
    recoStatus(aiMsg);
    toast("Carte reconnue ✨");
    // recherche des versions dans la base pour avoir le prix
    const pk = game === "Pokemon" ? matchNum(d.number || "") : null, op = game === "OnePiece" ? matchOPCode(d.number || "") : null;
    if (pk) await searchByNumber(pk, nameTokens(d.name || ""));
    else if (op) await searchOPCode(op);
    if (pk || op) {
      if (candList.length === 1) { await pickCand(0); recoStatus(aiMsg + "<br>✅ Trouvée dans la base" + (cur.value != null ? " : " + fmtEUR(cur.value) : "")); }
      else if (candList.length > 1) recoStatus(aiMsg + "<br><b>Choisis la version exacte</b> pour avoir son prix 👇");
      else recoStatus(aiMsg + '<br><span class="mut">Pas trouvée dans la base : pas de prix auto, tu peux en saisir un dans le Vault.</span>');
    } else recoStatus(aiMsg + '<br><span class="mut">Corrige si besoin dans « Nom de la carte ».</span>');
  } catch (e) {
    recoStatus('<span class="err">IA : ' + esc(e.message) + '</span>');
    if (["Pokemon", "OnePiece"].includes(cur && cur.game) && lastImg) { recognizeCard(lastImg); }
  } finally { aiBusy = false; updateRecoUI(); }
}

/* --- dalle gradée depuis la galerie : code-barres (gratuit) puis IA --- */
function pickSlabFromGallery(){ camMode = "slab"; $("photoInput").click(); }
async function barcodeFromImage(img){
  if (!("BarcodeDetector" in window)) return "";
  const det = new BarcodeDetector();
  const W = img.naturalWidth, H = img.naturalHeight;
  const tries = [img];
  for (const [y0, h] of [[0, 0.4], [0, 0.25], [0.6, 0.4]]) {       // étiquette en haut (ou en bas si photo retournée)
    const c = document.createElement("canvas"), sw = W, sh = H * h, sc = Math.min(2, 2000 / sw);
    c.width = sw * sc; c.height = sh * sc; c.getContext("2d").drawImage(img, 0, H * y0, sw, sh, 0, 0, c.width, c.height);
    tries.push(c);
  }
  for (const src of tries) {
    try {
      for (const code of await det.detect(src)) {
        const raw = code.rawValue || "", m = raw.match(/(\d{6,})\D*$/), d = m ? m[1] : raw.replace(/\D/g, "");
        if (d.length >= 6) return d;
      }
    } catch (e) {}
  }
  return "";
}
async function slabFromImage(img){
  $("msg").innerHTML = '<div class="card mut"><span class="spin"></span>Lecture du code-barres…</div>';
  const code = await barcodeFromImage(img);
  if (aiOn) return identifySlab(img, code);
  if (code) { await setCert(code, cur && cur.photo); toast("Code-barres lu ✅"); return; }
  $("msg").innerHTML = '<div class="card">Pas de code-barres lisible sur cette photo.<br><span class="mut">Tape le n° de cert, ou active l\'IA (Vault → ⚙️) pour lire l\'étiquette.</span></div>';
}

/* --- dalle gradée : lecture de l'étiquette par l'IA --- */
function graderKey(g){
  const t = normTxt(g).replace(/[^a-z]/g, "");
  if (!t) return grader;
  if (t.includes("psa")) return "PSA";
  if (t.includes("cgc")) return "CGC";
  if (t.includes("bgs") || t.includes("beckett")) return "BGS";
  if (t.includes("pca")) return "PCA";
  if (t.includes("aura")) return "Aura";
  if (t.includes("ccc")) return "CCC";
  if (t.includes("sgc")) return "SGC";
  if (t.includes("tag")) return "TAG";
  return "Autre";
}
function matchGrade(g, raw, label){
  const opts = GRADERS[g].grades, txt = (String(raw || "") + " " + String(label || "")).toLowerCase();
  const n = (String(raw || "").match(/\d+(\.\d)?/) || [""])[0];
  if (g === "PCA" && /10\s*\+/.test(raw)) return "10+";
  if (n === "10") {
    if (g === "BGS" && /black/.test(txt)) return "10 Black Label";
    if ((g === "BGS" || g === "CGC") && /pristine/.test(txt)) return "10 Pristine";
    if (g === "CGC" && /perfect/.test(txt)) return "10 Perfect";
  }
  if (opts.includes(n)) return n;
  return opts.includes(String(raw).trim()) ? String(raw).trim() : (n || opts[0]);
}
async function identifySlab(img, barcode = ""){
  $("msg").innerHTML = '<div class="card mut"><span class="spin"></span>L\'IA lit l\'étiquette de la dalle…</div>';
  try {
    const r = await fetch("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: toDataURL(img), mode: "slab" }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || ("Erreur " + r.status));
    const g = graderKey(d.grader);
    if (g !== grader) { grader = g; try { localStorage.setItem("cardGrader", g); } catch (e) {} applyGraderUI(); }
    const aiCert = String(d.cert || "").replace(/\D/g, "");
    const cert = barcode || aiCert;                          // le code-barres fait foi s'il a été lu
    const photo = cur && cur.photo;
    const prev = cert ? (await all("history")).find(h => h.cert === cert && h.grader === g) : null;
    if (prev) { cur = prev; cur.ts = Date.now(); } else newCurrent(cert);
    if (photo) cur.photo = photo;
    cur.grader = g; cur.cert = cert; cur.saved = true;
    cur.grade = matchGrade(g, d.grade, d.grade_label);
    const variant = d.variant && !/^(none|normal|aucun)$/i.test(d.variant) ? " " + d.variant : "";
    cur.name = ([d.name, d.number].filter(Boolean).join(" ") + variant).trim() || cur.name;
    if (["FR", "EN", "JP"].includes(d.language)) cur.lang = d.language;
    cur.game = GAME_MAP[d.game] ?? cur.game;
    cur.set = [d.set, d.year].filter(Boolean).join(" ");
    fillForm(); await saveHist();
    const conf = typeof d.confidence === "number" ? d.confidence : 1;
    $("msg").innerHTML = `<div class="card">✨ <b>${esc(gLabel(g))} ${esc(cur.grade)}</b>${d.grade_label ? " · " + esc(d.grade_label) : ""}
      ${cert ? " · cert #" + esc(cert) + (barcode ? ' <span class="mut">(code-barres)</span>' : "") : ' · <span class="err">cert illisible</span>'}<br>${esc(cur.name || "")}${cur.set ? ' <span class="mut">· ' + esc(cur.set) + "</span>" : ""}
      ${conf < 0.6 ? '<br><span class="err">⚠️ Lecture incertaine : vérifie la note et le n° de cert.</span>' : ""}
      <br><span class="mut">Vérifie la note et le cert avant d'ajouter au Vault.</span>
      <button class="ghost tiny" style="margin-top:8px" onclick="lastImg && identifySlab(lastImg, '${esc(barcode)}')">🔄 Relire</button></div>`;
    toast("Étiquette lue ✨");
  } catch (e) {
    $("msg").innerHTML = '<div class="card err">IA : ' + esc(e.message) + '</div>';
  }
}

/* ---------- Photos ---------- */
function shrink(source, w, h, max = 1100, q = 0.86){
  const r = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * r); c.height = Math.round(h * r);
  const x = c.getContext("2d");
  x.imageSmoothingEnabled = true; x.imageSmoothingQuality = "high";
  x.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", q);
}
/* caméra intégrée (évite qu'Android recharge la page en ouvrant l'appareil photo) */
let camStream = null;
let camMode = "card";
function openSlabCam(){
  if (!aiOn) { toast("Ajoute d'abord ta clé IA (Vault → ⚙️ IA Claude)"); return; }
  camMode = "slab"; openCam(true);
}
async function openCam(keepMode){
  if (keepMode !== true) camMode = "card";
  $("camBox").classList.toggle("slab", camMode === "slab");
  $("camBox").classList.toggle("sealed", camMode === "sealed");
  $("camHint").textContent = camMode === "sealed" ? "Cadre tous les produits scellés · bien éclairés, de face"
                         : camMode === "slab" ? "Cadre toute la dalle, étiquette en haut · évite les reflets"
                                               : "Cadre la carte entière, sans reflet · touche l'écran pour la mise au point";
  if (scanning) stopScan();
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: {
      facingMode: "environment", width: { ideal: 3840 }, height: { ideal: 2160 } } });
  } catch (e) {
    toast("Caméra indisponible : choisis une photo");
    $("photoInput").click(); return;
  }
  const v = $("camVideo"); v.srcObject = camStream;
  $("camBox").classList.remove("hide"); await v.play();
  $("camBox").scrollIntoView({ behavior: "smooth", block: "center" });
  const track = camStream.getVideoTracks()[0];
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  try { if ((caps.focusMode || []).includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}
  $("torchBtn").classList.toggle("hide", !caps.torch); $("torchBtn").classList.remove("on");
}
let torchOn = false;
async function toggleTorch(){
  const track = camStream && camStream.getVideoTracks()[0]; if (!track) return;
  torchOn = !torchOn;
  try { await track.applyConstraints({ advanced: [{ torch: torchOn }] }); $("torchBtn").classList.toggle("on", torchOn); }
  catch (e) { torchOn = false; toast("Flash indisponible"); }
}
$("camVideo").addEventListener("click", async () => {      // touche = mise au point
  const track = camStream && camStream.getVideoTracks()[0]; if (!track) return;
  const caps = track.getCapabilities ? track.getCapabilities() : {};
  try {
    if ((caps.focusMode || []).includes("single-shot")) {
      await track.applyConstraints({ advanced: [{ focusMode: "single-shot" }] });
      $("camHint").textContent = "Mise au point…";
      setTimeout(async () => {
        try { if ((caps.focusMode || []).includes("continuous")) await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}
        $("camHint").textContent = "Cadre la carte entière, sans reflet · touche l'écran pour la mise au point";
      }, 1200);
    }
  } catch (e) {}
});
function closeCam(){
  if (camStream) camStream.getTracks().forEach(t => t.stop());
  camStream = null; torchOn = false; $("camBox").classList.add("hide");
}
function frameRect(){
  // zone du cadre, en fraction de l'image vidéo (prend en compte le recadrage "cover" de l'aperçu) + marge
  const v = $("camVideo"), vr = v.getBoundingClientRect(), fr = document.querySelector("#camBox .frame").getBoundingClientRect();
  const vw = v.videoWidth, vh = v.videoHeight, sc = Math.max(vr.width / vw, vr.height / vh);
  const ox = (vr.width - vw * sc) / 2, oy = (vr.height - vh * sc) / 2, m = 0.07;
  let x0 = (fr.left - vr.left - ox) / sc / vw, y0 = (fr.top - vr.top - oy) / sc / vh;
  let x1 = (fr.right - vr.left - ox) / sc / vw, y1 = (fr.bottom - vr.top - oy) / sc / vh;
  const dx = (x1 - x0) * m, dy = (y1 - y0) * m;
  return { x0: Math.max(0, x0 - dx), y0: Math.max(0, y0 - dy), x1: Math.min(1, x1 + dx), y1: Math.min(1, y1 + dy) };
}
function cropFrac(src, w, h, r){
  const sx = r.x0 * w, sy = r.y0 * h, sw = (r.x1 - r.x0) * w, sh = (r.y1 - r.y0) * h;
  const c = document.createElement("canvas"); c.width = Math.round(sw); c.height = Math.round(sh);
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high";
  x.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
function rotate90(bmp){
  const c = document.createElement("canvas"); c.width = bmp.height; c.height = bmp.width;
  const x = c.getContext("2d"); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(bmp, 0, 0);
  return c;
}
let capturing = false;
async function captureCam(){
  const v = $("camVideo"); if (!v.videoWidth || capturing) return;
  capturing = true; $("camHint").textContent = "📸 Capture en haute qualité… ne bouge pas";
  const vw = v.videoWidth, vh = v.videoHeight, r = camMode === "sealed" ? { x0: 0, y0: 0, x1: 1, y1: 1 } : frameRect();
  const preview = cropFrac(v, vw, vh, r);          // secours immédiat
  let canvas = null;
  try {
    if ("ImageCapture" in window) {
      const ic = new ImageCapture(camStream.getVideoTracks()[0]);
      let opts = {};
      try { const pc = await ic.getPhotoCapabilities(); if (pc.imageWidth) opts.imageWidth = pc.imageWidth.max; if (torchOn) opts.fillLightMode = "flash"; } catch (e) {}
      const blob = await Promise.race([ic.takePhoto(opts), new Promise((_, rj) => setTimeout(() => rj(new Error("timeout")), 7000))]);
      let src = await createImageBitmap(blob, { imageOrientation: "from-image" });
      let w = src.width, h = src.height;
      if ((w > h) !== (vw > vh)) { src = rotate90(src); w = src.width; h = src.height; }   // capteur tourné
      if (Math.abs(w / h - vw / vh) < 0.04 && w > vw) canvas = cropFrac(src, w, h, r);    // même cadrage, plus de pixels
    }
  } catch (e) {}
  if (!canvas) canvas = preview;
  closeCam(); capturing = false;
  if (navigator.vibrate) navigator.vibrate(60);
  const img = new Image();
  img.onload = () => handleImage(img);
  img.src = canvas.toDataURL("image/jpeg", 0.95);
}
function viewPhoto(src){ if (!src) return; $("viewerImg").src = src; $("viewer").classList.remove("hide"); }
function photoFromFile(input){
  const f = input.files && input.files[0]; if (!f) return;
  const img = new Image();
  img.onload = () => handleImage(img);
  img.onerror = () => toast("Image illisible");
  img.src = URL.createObjectURL(f);
  input.value = "";
}
function handleImage(img){
  if (camMode === "sealed") { camMode = "card"; identifySealed(img); return; }
  (async () => {
    if (!cur) newCurrent(isLoose(grader) ? "" : $("cert").value.replace(/\D/g, ""));
    cur.photo = shrink(img, img.naturalWidth, img.naturalHeight);
    renderPhoto(); await saveHist();
    $("addZone").classList.remove("hide");
    toast("Photo enregistrée");
    lastImg = img;
    if (camMode === "slab") { camMode = "card"; slabFromImage(img); }
    else if (isLoose(cur.grader) && aiOn) identifyAI(img);
    else if (isLoose(cur.grader) && ["Pokemon", "OnePiece", undefined].includes(cur.game)) recognizeCard(img);
  })().catch(e => toast("Erreur photo : " + e.message));
}

/* ---------- Scan ---------- */
let stream = null, scanning = false;
async function toggleScan(){
  if (scanning) return stopScan();
  if (!("BarcodeDetector" in window)) { $("msg").innerHTML = '<div class="card err">Scan non supporté ici : utilise Chrome, ou tape le numéro.</div>'; return; }
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } } }); }
  catch (e) { $("msg").innerHTML = '<div class="card err">Accès caméra refusé : ' + esc(e.message) + '</div>'; return; }
  const v = $("video"); v.srcObject = stream; v.style.display = "block"; await v.play();
  scanning = true; $("scanBtn").textContent = "✖ Arrêter";
  const det = new BarcodeDetector();
  const loop = async () => {
    if (!scanning) return;
    try {
      for (const c of await det.detect(v)) {
        let raw = c.rawValue || "";
        const m = raw.match(/(\d{6,})\D*$/);               // QR code avec URL : on garde le dernier long nombre
        const d = m ? m[1] : raw.replace(/\D/g, "");
        if (d.length >= 6) {
          const snap = v.videoWidth ? shrink(v, v.videoWidth, v.videoHeight) : "";
          stopScan(); if (navigator.vibrate) navigator.vibrate(80);
          await setCert(d, snap); return;
        }
      }
    } catch (e) {}
    requestAnimationFrame(loop);
  };
  loop();
}
function stopScan(){
  scanning = false;
  if (stream) stream.getTracks().forEach(t => t.stop());
  stream = null; $("video").style.display = "none";
  $("scanBtn").textContent = "▥ Code-barres";
}

/* ---------- Historique ---------- */
async function saveHist(){
  if (!cur || (!cur.cert && !cur.name && !cur.photo)) return;
  cur.saved = true;
  const { saved, ...rec } = cur;
  await put("history", rec);
  const h = (await all("history")).sort((a, b) => b.ts - a.ts);
  for (const old of h.slice(60)) await del("history", old.id);
  renderHist();
}
function thumb(x){ return x.photo ? `<img class="thumb" src="${x.photo}">` : '<div class="thumb">🃏</div>'; }
function ownedKey(x){ return x.cert ? x.grader + ":" + x.cert : ""; }
async function renderHist(){
  const h = (await all("history")).sort((a, b) => b.ts - a.ts);
  const owned = new Set((await all("vault")).map(ownedKey).filter(Boolean));
  $("hist").innerHTML = h.length ? h.map(x => `
    <div class="item">
      ${thumb(x)}
      <div class="info" onclick="openHist('${esc(x.id)}')">
        <div class="t">${esc(x.name || "(sans nom)")}</div>
        <div class="m">${badge(x)} ${x.lang ? esc(x.lang) + " ·" : ""} ${x.cert ? "#" + esc(x.cert) : ""} ${owned.has(ownedKey(x)) ? '<span class="own">● Vault</span>' : ""}</div>
      </div>
      <button class="del" onclick="delHist('${esc(x.id)}')">✕</button>
    </div>`).join("") : '<div class="mut" style="padding:10px 0">Tes scans apparaîtront ici</div>';
}
async function openHist(id){
  const x = (await all("history")).find(h => h.id === id); if (!x) return;
  cur = x; cur.saved = true; fillForm(); $("msg").innerHTML = ""; window.scrollTo(0, 0);
}
async function delHist(id){ await del("history", id); renderHist(); }
async function clearHist(){ if (confirm("Vider tout l'historique ? (le Vault n'est pas touché)")) { await clearStore("history"); renderHist(); } }

/* ---------- Vault ---------- */
let vFilter = "Tous";
async function addToVault(){
  if (!cur) return;
  onEdit();
  if (!cur.name && !cur.cert) { toast("Ajoute au moins le nom de la carte"); return; }
  const vault = await all("vault");
  if (cur.cert && vault.some(v => ownedKey(v) === ownedKey(cur))) { toast("Déjà dans ton Vault ✅"); return; }
  const price = parseFloat(($("price").value || "").replace(",", "."));
  await put("vault", {
    id: "v" + Date.now(), grader: cur.grader, cert: cur.cert, name: cur.name, grade: cur.grade, lang: cur.lang, game: cur.game, set: cur.set || "",
    photo: cur.photo, price: isNaN(price) ? null : price, added: Date.now(),
    ref: cur.ref || null, priceKind: cur.priceKind || "normal", value: cur.value ?? null, valueSrc: cur.valueSrc || "", valueAt: cur.valueAt || Date.now(),
    manualValue: null, qty: 1, inv: ($("invSel") && $("invSel").value) || "Principal"
  });
  snapshot();
  await saveHist();
  $("price").value = "";
  toast("Ajouté au Vault ✅");
  renderVault(); renderHist(); checkSellMatch();
}
function setVFilter(f){ vFilter = f; renderVault(); }
async function renderVault(){
  const q = ($("vSearch").value || "").toLowerCase();
  const vAll = (await all("vault")).sort((a, b) => b.added - a.added);
  if (vInv !== "Tous" && !getInvs().includes(vInv)) vInv = "Tous";
  $("invChips").innerHTML = invChips(vAll);
  const v = vInv === "Tous" ? vAll : vAll.filter(x => invOf(x) === vInv);
  renderTop(v); renderChart(); fillInvSelects();
  $("vCount").textContent = v.reduce((s, x) => s + (x.qty || 1), 0);
  const paid = v.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0);
  const worth = v.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0);
  const gainBase = v.filter(x => x.price != null && valueOf(x) != null);
  const gain = gainBase.reduce((s, x) => s + (valueOf(x) - x.price) * (x.qty || 1), 0);
  $("vTotal").textContent = fmtEUR(paid);
  $("vValue").textContent = fmtEUR(worth);
  $("vGain").textContent = gainBase.length ? (gain >= 0 ? "+" : "−") + fmtEUR(Math.abs(gain)) : "—";
  $("vGain").className = gainBase.length ? (gain >= 0 ? "pos" : "neg") : "";
  const oldest = v.filter(x => x.ref).reduce((m, x) => Math.min(m, x.valueAt || 0), Infinity);
  $("vUpdated").textContent = oldest === Infinity ? "" : "Prix du " + new Date(oldest).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const present = Object.keys(GRADERS).filter(g => v.some(x => x.grader === g));
  if (vFilter !== "Tous" && !present.includes(vFilter)) vFilter = "Tous";
  $("vaultChips").innerHTML = present.length > 1 ? ["Tous", ...present].map(g =>
    `<button class="chip ${g === vFilter ? "on" : ""}" style="--gc:${g === "Tous" ? "var(--red)" : GRADERS[g].color}" onclick="setVFilter('${g}')">${esc(g === "Tous" ? "Tous" : gLabel(g))} <span style="opacity:.6">${g === "Tous" ? v.length : v.filter(x => x.grader === g).length}</span></button>`).join("") : "";
  const shown = v.filter(x => (vFilter === "Tous" || x.grader === vFilter) &&
    (!q || (x.name + " " + x.cert + " " + x.lang + " " + (x.set || "") + " " + gLabel(x.grader)).toLowerCase().includes(q)));
  $("vault").innerHTML = shown.length ? shown.map(x => `
    <div class="vcard">
      ${x.photo ? `<img class="pic" src="${x.photo}" onclick="viewPhoto(this.src)">` : '<div class="pic">🃏</div>'}
      ${badge(x)}
      <div class="b">
        <div class="t">${esc(x.name || "(sans nom)")}</div>
        <div class="m">${isSealed(x.grader) ? "📦 Scellé" : isLoose(x.grader) ? (x.set ? esc(x.set) : "Loose") + " · " + esc(condName(x.grade)) : (x.cert ? "#" + esc(x.cert) : esc(gLabel(x.grader)))}${x.lang ? " · " + esc(x.lang) : ""}</div>
        ${valueLine(x)}
        <label class="mini">Payé</label>
        <input inputmode="decimal" placeholder="Prix payé €" value="${x.price ?? ""}" onchange="setPrice('${esc(x.id)}', this.value)">
        ${x.ref ? (x.hasHolo ? `<select class="kind" onchange="setKind('${esc(x.id)}', this.value)"><option value="normal" ${x.priceKind !== "holo" ? "selected" : ""}>Version normale</option><option value="holo" ${x.priceKind === "holo" ? "selected" : ""}>Holo / Reverse</option></select>` : "")
                : `<label class="mini">Valeur estimée</label><input inputmode="decimal" placeholder="Valeur €" value="${x.manualValue ?? ""}" onchange="setManual('${esc(x.id)}', this.value)">`}
        ${isSealed(x.grader) ? `<label class="mini">Quantité</label><input inputmode="numeric" value="${x.qty || 1}" onchange="setQty('${esc(x.id)}', this.value)">` : ""}
        <select class="kind" onchange="moveInv('${esc(x.id)}', this.value)">${invOptions(invOf(x))}</select>
        <label class="mini">Acheté le</label>
        <input type="date" class="dateIn" value="${dateVal(x.buyDate || x.added)}" onchange="setBuyDate('${esc(x.id)}', this.value)">
        <div class="added">Ajoutée le ${new Date(x.added || Date.now()).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" })}</div>
        <div class="acts">
          ${isSealed(x.grader) ? sealedVaultLinks(x) : `<button class="blue" onclick="openVault('${esc(x.id)}')">Voir</button>`}
          <button class="sq sellSq" onclick="openSale('${esc(x.id)}')">💰</button>
          <button class="sq" onclick="delVault('${esc(x.id)}')">🗑</button>
        </div>
      </div>
    </div>`).join("") : (v.length ? '<div class="emptyV">Aucun résultat</div>'
      : '<div class="emptyV"><div>🗃</div>Ton Vault est vide.<br>Scanne une carte puis appuie sur « ＋ Ajouter ».</div>');
  updatePill(vAll.length);
}
function valueOf(x){ return x.manualValue != null ? x.manualValue : (x.value != null ? x.value : null); }
function valueLine(x){
  const v = valueOf(x);
  if (v == null) return `<div class="val mut">${x.ref ? "Pas de prix marché" : "Valeur : —"}</div>`;
  let g = "";
  if (x.price != null) { const d = v - x.price; g = ` <span class="${d >= 0 ? "pos" : "neg"}">${d >= 0 ? "+" : "−"}${fmtEUR(Math.abs(d))}</span>`; }
  const sus = x.priceSuspect ? `<div class="mut" style="font-size:11px">⚠️ nouveau prix suspect (${fmtEUR(x.priceSuspect)}) ignoré</div>` : "";
  return `<div class="val">${fmtEUR(v)}${g}</div>${sus}`;
}
async function setManual(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  const p = parseFloat(String(val).replace(",", "."));
  x.manualValue = isNaN(p) ? null : p; await put("vault", x); snapshot(); renderVault();
}
async function setKind(id, kind){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.priceKind = kind; await put("vault", x);
  await refreshOne(x); renderVault();
}
async function refreshOne(x){
  // Protection : un prix connu n'est JAMAIS effacé par une source en panne ou qui a changé de format.
  // Si aucun nouveau prix valide n'arrive, on garde l'ancien (sa date montre qu'il n'est plus frais).
  try {
    const p = await fetchPrice(x.ref, x.priceKind || "normal");
    const ok = p && typeof p.eur === "number" && isFinite(p.eur) && p.eur > 0 && p.eur < 1e6;
    if (ok) {
      // garde-fou : une variation x20 d'un coup est suspecte (bug de source), on ne l'applique pas
      if (x.value && (p.eur > x.value * 20 || p.eur < x.value / 20)) { x.priceSuspect = p.eur; await putSilent("vault", x); return; }
      x.value = p.eur; x.valueSrc = p.src; x.hasHolo = !!p.hasHolo; x.valueAt = Date.now(); delete x.priceSuspect;
      await putSilent("vault", x);
    } else if (x.value == null && p) {
      x.hasHolo = !!p.hasHolo; await putSilent("vault", x);
    }
  } catch (e) {}
}
let refreshing = false;
async function refreshPrices(force){
  if (refreshing) return; refreshing = true;
  const items = (await all("vault")).filter(x => x.ref && (force || !x.valueAt || Date.now() - x.valueAt > 12 * 3600e3 || x.hasHolo === undefined));
  if (!items.length) { refreshing = false; if (force) toast("Prix déjà à jour"); snapshot(); return; }
  $("refreshBtn").innerHTML = '<span class="spin"></span>' + items.length;
  let i = 0;
  const worker = async () => { while (i < items.length) { const x = items[i++]; await refreshOne(x); } };
  await Promise.all([worker(), worker(), worker()]);
  refreshing = false; $("refreshBtn").textContent = "🔄 Prix";
  toast(items.length + " prix mis à jour"); await snapshot(); renderVault();
}
async function snapshot(){
  try {
    const v = await all("vault");
    const n = new Date(), day = n.getFullYear() + "-" + String(n.getMonth() + 1).padStart(2, "0") + "-" + String(n.getDate()).padStart(2, "0");
    await put("snapshots", { day, value: v.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0),
      paid: v.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0), count: v.length, ts: Date.now() });
  } catch (e) {}
}
function dateVal(t){ const d = new Date(t || Date.now()); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
async function setBuyDate(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x || !val) return;
  const [y, m, d] = val.split("-").map(Number); x.buyDate = new Date(y, m - 1, d, 12).getTime();
  await put("vault", x); toast("Date d'achat enregistrée");
}
function updatePill(n){ $("vaultPill").textContent = "🗃 " + n + (n > 1 ? " cartes" : " carte"); }
async function setPrice(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  const p = parseFloat(String(val).replace(",", "."));
  x.price = isNaN(p) ? null : p; await put("vault", x); snapshot(); renderVault();
}
async function openVault(id){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  cur = { id: x.cert ? "c" + x.grader + x.cert : "h" + Date.now(), grader: x.grader, cert: x.cert, name: x.name, grade: x.grade,
          lang: x.lang, game: x.game, set: x.set || "", photo: x.photo, ts: Date.now(), saved: true,
          ref: x.ref || null, priceKind: x.priceKind || "normal", value: valueOf(x), valueSrc: x.manualValue != null ? "ta valeur" : (x.valueSrc || ""), valueAt: x.valueAt };
  tab("Scan"); fillForm(); $("msg").innerHTML = ""; window.scrollTo(0, 0);
}
async function delVault(id){
  if (!confirm("Retirer cette carte du Vault ?")) return;
  await del("vault", id); snapshot(); renderVault(); renderHist();
}

/* ---------- Sauvegarde ---------- */
async function backupFile(){
  const data = { app: "cardScan", version: 6, date: new Date().toISOString(), vault: await all("vault"), history: await all("history"), snapshots: await all("snapshots"), sales: await all("sales") };
  const n = new Date(), stamp = dateVal(n) + "_" + String(n.getHours()).padStart(2, "0") + "h" + String(n.getMinutes()).padStart(2, "0");
  return new File([JSON.stringify(data)], "cardscan_sauvegarde_" + stamp + ".json", { type: "application/json" });
}
function backupDone(){
  try { localStorage.setItem("bkLast", String(Date.now())); localStorage.setItem("bkChanges", "0"); localStorage.removeItem("bkSnooze"); } catch (e) {}
  checkBackup(); renderBackupInfo();
}
async function exportData(){
  const f = await backupFile();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(f); a.download = f.name;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  backupDone(); toast("💾 Sauvegarde enregistrée dans Téléchargements");
}
async function shareBackup(){
  const f = await backupFile();
  if (navigator.canShare && navigator.canShare({ files: [f] })) {
    try { await navigator.share({ files: [f], title: "Sauvegarde Card Scan" }); backupDone(); toast("💾 Sauvegarde envoyée"); }
    catch (e) { if (e.name !== "AbortError") toast("Partage impossible : utilise Exporter"); }
  } else { toast("Partage non disponible ici : fichier enregistré à la place"); exportData(); }
}
/* --- rappel de sauvegarde --- */
function bkState(){
  const g = k => { try { return +localStorage.getItem(k) || 0; } catch (e) { return 0; } };
  return { last: g("bkLast"), changes: g("bkChanges"), snooze: g("bkSnooze"), every: g("bkEvery") || 7 };
}
function checkBackup(){
  const b = $("backupBanner"); if (!b) return;
  const s = bkState(), now = Date.now(), days = s.last ? Math.floor((now - s.last) / 864e5) : null;
  const due = s.changes > 0 && (!s.last || now - s.last > s.every * 864e5 || s.changes >= 25) && now > s.snooze;
  b.classList.toggle("hide", !due);
  if (due) $("backupMsg").innerHTML = s.last
    ? `💾 <b>Sauvegarde conseillée</b><br><span>Dernière il y a ${days} jour${days > 1 ? "s" : ""} · ${s.changes} modification${s.changes > 1 ? "s" : ""} depuis</span>`
    : `💾 <b>Tu n'as jamais sauvegardé</b><br><span>${s.changes} modification${s.changes > 1 ? "s" : ""} uniquement dans Chrome</span>`;
}
function snoozeBackup(){ try { localStorage.setItem("bkSnooze", String(Date.now() + 864e5)); } catch (e) {} checkBackup(); }
function setBackupEvery(v){ try { localStorage.setItem("bkEvery", v); } catch (e) {} checkBackup(); renderBackupInfo(); }
function renderBackupInfo(){
  const el = $("backupInfo"); if (!el) return;
  const s = bkState();
  el.innerHTML = s.last ? `Dernière sauvegarde : <b>${new Date(s.last).toLocaleDateString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b>${s.changes ? ` · ${s.changes} modif. depuis` : " · à jour ✅"}`
                        : '<span class="err">Aucune sauvegarde pour l\'instant</span>';
  const sel = $("bkEvery"); if (sel) sel.value = String(s.every);
}
function importData(input){
  const f = input.files && input.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      const d = JSON.parse(r.result);
      for (const x of d.vault || []) await put("vault", norm(x));
      for (const x of d.history || []) await put("history", norm(x));
      for (const x of d.snapshots || []) await put("snapshots", x);
      for (const x of d.sales || []) await put("sales", x);
      toast("Sauvegarde importée ✅"); renderVault(); renderHist();
    } catch (e) { toast("Fichier invalide"); }
  };
  r.readAsText(f); input.value = "";
}

/* ---------- Onglets ---------- */
function tab(t){
  for (const n of ["Scan", "Lib", "Vault", "Sales"]) {
    $("tab" + n).classList.toggle("hide", n !== t);
    $("nav" + n).classList.toggle("on", n === t);
  }
  if (t === "Vault") { renderVault().then(() => refreshPrices(false)); autoHealth(); }
  if (t === "Scan") fillInvSelects();
  if (t === "Sales") renderSales();
  checkBackup(); if (t === "Vault") renderBackupInfo();
  if (t !== "Scan" && typeof sellMode !== "undefined" && sellMode) cancelSellMode();
  if (t === "Lib") { if (!lib.stack.length) libOpen(); else libRender(); }
  window.scrollTo(0, 0);
  if (scanning && t !== "Scan") stopScan();
  if (camStream && t !== "Scan") closeCam();
}

$("cert").addEventListener("keydown", e => { if (e.key === "Enter") manualCert(); });

(async () => {
  fillGrades(grader); applyGraderUI();
  try { db = await openDB(); }
  catch (e) { $("msg").innerHTML = '<div class="card err">Stockage indisponible : ' + esc(e.message) + '</div>'; return; }
  try {
    const old = JSON.parse(localStorage.getItem("psaHist2") || "[]");
    for (const [i, x] of old.entries()) await put("history", { id: x.cert ? "c" + x.cert : "h" + i, grader:"PSA", cert: x.cert || "", name: x.name || "", grade: x.grade || "10", lang: x.lang || "", game:"Pokemon", photo: "", ts: Date.now() - i });
    if (old.length) localStorage.removeItem("psaHist2");
  } catch (e) {}
  fillForm(); renderHist();
  updatePill((await all("vault")).length);
  loadConfig(); fillInvSelects(); snapshot(); checkBackup(); renderBackupInfo();
})();
