/* Card Scan · recognition.js — Reconnaissance : lecture gratuite (Tesseract + bases), IA Claude (cartes, dalles) */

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
    logError("lecture gratuite", e);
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
    try { cards = await tcg(lang + "/cards?localId=" + encodeURIComponent("eq:" + ids.join("|"))); } catch (e) { logError("recherche n° " + lang, e); }
    if (!cards.length) continue;
    const sets = await getSets(lang);
    found = cards.map(c => {
      const sid = c.id.slice(0, c.id.length - c.localId.length - 1), s = sets[sid] || {}, cc = s.cardCount || {};
      return { ...pkCand(c, lang, s), match: cc.official === num.t || cc.total === num.t };
    });
    if (found.some(c => c.match)) found = found.filter(c => c.match);
    break;
  }
  if (!found.some(c => c.match)) {                  // plan B : séries de cette taille, puis leurs cartes
    for (const lang of ["fr", "en"]) {
      let sets = {};
      try { sets = await getSets(lang); } catch (e) { logError("recherche n°", e); continue; }
      const same = Object.values(sets).filter(s => { const cc = s.cardCount || {}; return cc.official === num.t || cc.total === num.t; });
      const out = [];
      for (const s of same.slice(0, 10)) {
        try {
          const full = await tcg(lang + "/sets/" + encodeURIComponent(s.id));
          for (const c of full.cards || []) if (ids.includes(String(c.localId))) out.push({ ...pkCand(c, lang, s), match: true });
        } catch (e) {}
      }
      if (out.length) { found = out; break; }
    }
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
      const el = $("cp" + i); if (el) el.innerHTML = p && p.eur != null ? (p.doubtful ? "≈ " + fmtEUR(p.eur) + ' <span title="Chiffres Cardmarket incohérents : vérifie sur Cardmarket">⚠️</span>' : fmtEUR(p.eur)) : '<span class="mut">pas de prix</span>';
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

/* ---------- IA Claude ---------- */
let aiOn = false, lastImg = null, aiBusy = false;
let hosted = false;
async function loadConfig(){
  try { const d = await (await fetch("/api/config")).json(); aiOn = !!d.ai; hosted = !!d.hosted; } catch (e) { aiOn = false; }
  $("keyIn").parentElement.classList.toggle("hide", hosted);
  $("logoutBtn").classList.toggle("hide", !hosted);
  $("aiState").innerHTML = aiOn ? "✅ Activée : les cartes loose sont reconnues par l'IA (quelques centimes pour des centaines de cartes)."
                         : hosted ? "Non configurée : ajoute le secret ANTHROPIC_API_KEY dans Cloudflare (voir le guide)."
                                  : "Non configurée. Colle ta clé API pour une reconnaissance bien plus fiable (toutes les cartes, même holo/full art).";
  $("keyDel").classList.toggle("hide", !aiOn || hosted);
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
    logError("IA carte", e);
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
    if (g === "PSA" && cert) loadPSA();
  } catch (e) {
    logError("IA dalle", e);
    $("msg").innerHTML = '<div class="card err">IA : ' + esc(e.message) + '</div>';
  }
}
