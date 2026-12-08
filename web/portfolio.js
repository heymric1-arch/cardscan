/* =====================================================================
   Portfolio : graphique d'évolution, top des cartes, inventaires, scellé
   ===================================================================== */

/* ---------- Inventaires ---------- */
function getInvs(){
  let l = [];
  try { l = JSON.parse(localStorage.getItem("cardInvs") || "[]"); } catch (e) {}
  if (!l.includes("Principal")) l.unshift("Principal");
  return l;
}
function saveInvs(l){ try { localStorage.setItem("cardInvs", JSON.stringify(l)); } catch (e) {} }
let vInv = "Tous";
try { vInv = localStorage.getItem("cardInvSel") || "Tous"; } catch (e) {}
const invOf = x => x.inv || "Principal";
function invOptions(sel){ return getInvs().map(n => `<option ${n === sel ? "selected" : ""}>${esc(n)}</option>`).join(""); }
function fillInvSelects(){
  const def = vInv !== "Tous" ? vInv : "Principal";
  for (const id of ["invSel", "sheetInv", "sealInv"]) { const el = $(id); if (el) el.innerHTML = invOptions(def); }
}
function setInv(n){ vInv = n; try { localStorage.setItem("cardInvSel", n); } catch (e) {} renderVault(); }
function newInv(){
  const n = (prompt("Nom du nouvel inventaire (ex : À vendre, Binder, Mastersets…)") || "").trim();
  if (!n) return;
  const l = getInvs(); if (!l.includes(n)) { l.push(n); saveInvs(l); }
  setInv(n); fillInvSelects();
}
async function manageInv(){
  if (vInv === "Tous" || vInv === "Principal") { toast("Sélectionne d'abord un inventaire (autre que Principal)"); return; }
  const n = prompt(`Renommer « ${vInv} » (laisse vide pour le supprimer ; ses cartes iront dans Principal)`, vInv);
  if (n === null) return;
  const name = n.trim(), l = getInvs().filter(x => x !== vInv);
  if (name) l.push(name);
  saveInvs(l);
  for (const x of await all("vault")) if (invOf(x) === vInv) { x.inv = name || "Principal"; await put("vault", x); }
  setInv(name || "Principal"); fillInvSelects();
}
async function moveInv(id, n){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.inv = n; await put("vault", x); toast("Déplacée vers " + n); renderVault();
}
function invChips(v){
  const counts = {}; for (const x of v) counts[invOf(x)] = (counts[invOf(x)] || 0) + (x.qty || 1);
  return ["Tous", ...getInvs()].map(n => `<button class="chip ${n === vInv ? "on" : ""}" style="--gc:#f59e0b" onclick="setInv(${esc(JSON.stringify(n))})">📁 ${esc(n)} <span style="opacity:.6">${n === "Tous" ? v.reduce((s, x) => s + (x.qty || 1), 0) : (counts[n] || 0)}</span></button>`).join("")
    + `<button class="chip" onclick="newInv()">＋</button>` + (vInv !== "Tous" && vInv !== "Principal" ? `<button class="chip" onclick="manageInv()">✎</button>` : "");
}

/* ---------- Graphique ---------- */
let chartRange = "1M", chartMode = "value";
try { chartRange = localStorage.getItem("cardRange") || "1M"; } catch (e) {}
const RANGES = { "7J": 7, "1M": 30, "3M": 91, "6M": 182, "1A": 365, "MAX": 1e5 };
function setRange(r){ chartRange = r; try { localStorage.setItem("cardRange", r); } catch (e) {} renderChart(); }
function setMode(m){ chartMode = m; renderChart(); }
function dayStr(d){ return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }

async function renderChart(){
  const box = $("chartBox"); if (!box) return;
  const snaps = (await all("snapshots")).sort((a, b) => a.day.localeCompare(b.day));
  const items = await all("vault");
  const liveV = items.reduce((s, x) => s + (valueOf(x) || 0) * (x.qty || 1), 0), liveP = items.reduce((s, x) => s + (x.price || 0) * (x.qty || 1), 0);
  const today = dayStr(new Date()), t = snaps.find(s => s.day === today);
  if (t) { t.value = liveV; t.paid = liveP; } else snaps.push({ day: today, value: liveV, paid: liveP });
  const liveY = chartMode === "value" ? liveV : liveV - liveP;
  $("chartValue").innerHTML = chartMode === "value" ? fmtEUR(liveV) : `<span class="${liveY >= 0 ? "pos" : "neg"}">${liveY >= 0 ? "+" : "−"}${fmtEUR(Math.abs(liveY))}</span>`;
  const since = dayStr(new Date(Date.now() - RANGES[chartRange] * 864e5));
  let pts = snaps.filter(s => s.day >= since).map(s => ({ day: s.day, y: chartMode === "value" ? s.value : s.value - s.paid }));
  $("rangeChips").innerHTML = Object.keys(RANGES).map(r => `<button class="${r === chartRange ? "on" : ""}" onclick="setRange('${r}')">${r}</button>`).join("");
  $("modeChips").innerHTML = [["value", "Valeur"], ["perf", "Performance"]].map(([m, l]) => `<button class="${m === chartMode ? "on" : ""}" onclick="setMode('${m}')">${l}</button>`).join("");
  if (pts.length < 2) {
    box.innerHTML = `<div class="chartEmpty">📈 La courbe se remplit jour après jour.<br><span class="mut">${snaps.length} jour${snaps.length > 1 ? "s" : ""} enregistré${snaps.length > 1 ? "s" : ""} pour l'instant : reviens demain !</span></div>`;
    $("chartDelta").innerHTML = ""; return;
  }
  const W = 340, H = 150, P = 6;
  const ys = pts.map(p => p.y), min = Math.min(...ys), max = Math.max(...ys), span = max - min || Math.max(1, Math.abs(max) * 0.1);
  const lo = min - span * 0.15, hi = max + span * 0.15;
  const X = i => P + i * (W - 2 * P) / (pts.length - 1), Y = v => H - P - (v - lo) / (hi - lo) * (H - 2 * P);
  const line = pts.map((p, i) => `${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const first = pts[0].y, last = pts[pts.length - 1].y, d = last - first, up = d >= 0;
  const col = up ? "var(--ok)" : "#ff6b6b";
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" class="chart">
      <defs><linearGradient id="cg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? "#20c08a" : "#ff6b6b"}" stop-opacity=".35"/><stop offset="1" stop-color="${up ? "#20c08a" : "#ff6b6b"}" stop-opacity="0"/></linearGradient></defs>
      <polygon points="${X(0)},${H} ${line} ${X(pts.length - 1)},${H}" fill="url(#cg)"/>
      <polyline points="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${X(pts.length - 1)}" cy="${Y(last)}" r="4" fill="${col}"/>
    </svg>
    <div class="chartAxis"><span>${fmtDay(pts[0].day)}</span><span>${fmtDay(pts[pts.length - 1].day)}</span></div>`;
  const pct = first ? d / Math.abs(first) * 100 : 0;
  $("chartDelta").innerHTML = `<span class="${up ? "pos" : "neg"}">${up ? "▲ +" : "▼ −"}${fmtEUR(Math.abs(d))}${first ? ` (${up ? "+" : "−"}${Math.abs(pct).toFixed(1)} %)` : ""}</span> <span class="mut">sur ${chartRange === "MAX" ? "toute la période" : chartRange}</span>`;
}
function fmtDay(s){ const [y, m, d] = s.split("-"); return new Date(+y, m - 1, +d).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }); }

/* ---------- Top des cartes ---------- */
function renderTop(v){
  const top = v.filter(x => valueOf(x) != null).sort((a, b) => valueOf(b) * (b.qty || 1) - valueOf(a) * (a.qty || 1)).slice(0, 6);
  $("topCards").innerHTML = top.length ? top.map(x => `
    <div class="topItem" onclick="openVault('${esc(x.id)}')">
      ${x.photo ? `<img src="${x.photo}">` : '<div class="ph">🃏</div>'}
      <div class="tn">${esc(x.name || "")}</div><div class="tv">${fmtEUR(valueOf(x))}${(x.qty || 1) > 1 ? " ×" + x.qty : ""}</div>
    </div>`).join("") : '<div class="mut" style="padding:6px 2px">Tes cartes les plus chères apparaîtront ici.</div>';
}

/* ---------- Scellé ---------- */
const SEALED_TYPES = ["Booster", "Blister", "Tripack", "ETB", "Display", "Demi-display", "Coffret", "Bundle", "Tin", "Autre"];
let sealPhoto = "";
function openSealed(){
  sealPhoto = "";
  $("sheetBody").innerHTML = `
    <div class="title">📦 Ajouter du scellé</div>
    <div class="mut">Booster, display, ETB, coffret… (valeur saisie à la main)</div>
    <label>Nom</label><input id="sealName" placeholder="ex : Display Règne Delta">
    <div class="row">
      <div><label>Type</label><select id="sealType">${SEALED_TYPES.map(t => `<option>${t}</option>`).join("")}</select></div>
      <div><label>Jeu</label><select id="sealGame"><option value="Pokemon">Pokémon</option><option value="OnePiece">One Piece</option><option value="Riftbound">Riftbound</option><option value="">Autre</option></select></div>
    </div>
    <div class="row">
      <div><label>Langue</label><select id="sealLang"><option>FR</option><option>EN</option><option>JP</option><option value="">—</option></select></div>
      <div><label>Quantité</label><input id="sealQty" inputmode="numeric" value="1"></div>
    </div>
    <div class="row">
      <div><label>Prix payé (unité)</label><input id="sealPaid" inputmode="decimal" placeholder="€"></div>
      <div><label>Valeur (unité)</label><input id="sealVal" inputmode="decimal" placeholder="€"></div>
    </div>
    <label>Inventaire</label><select id="sealInv"></select>
    <div class="row" style="margin-top:12px;align-items:center">
      <div id="sealPh" class="thumb" style="width:64px;height:64px">📦</div>
      <button onclick="$('sealFile').click()">📸 Photo (optionnel)</button>
      <input id="sealFile" type="file" accept="image/*" class="hide" onchange="sealFromFile(this)">
    </div>
    <div class="links two">
      <a class="btn primary" id="sealEbay" target="_blank" onclick="this.href=sealEbayUrl()">eBay vendues</a>
      <a class="btn cm" target="_blank" onclick="this.href='https://www.cardmarket.com/fr/'+($('sealGame').value||'Pokemon')+'/Products/Search?searchString='+encodeURIComponent($('sealName').value)">Cardmarket</a>
    </div>
    <button class="ok full" style="margin-top:12px;padding:15px" onclick="addSealed()">＋ Ajouter au Vault</button>`;
  fillInvSelects();
  $("sheet").classList.remove("hide");
}
function sealEbayUrl(){
  const g = { Pokemon: "Pokemon", OnePiece: "One Piece", Riftbound: "Riftbound" }[$("sealGame").value] || "";
  return "https://www.ebay.fr/sch/i.html?_nkw=" + encodeURIComponent([g, $("sealName").value, $("sealLang").value, "scellé"].filter(Boolean).join(" ")) + "&LH_Sold=1&LH_Complete=1&_sop=13";
}
function sealFromFile(input){
  const f = input.files && input.files[0]; if (!f) return;
  const img = new Image();
  img.onload = () => { sealPhoto = shrink(img, img.naturalWidth, img.naturalHeight); $("sealPh").outerHTML = `<img id="sealPh" class="thumb" style="width:64px;height:64px" src="${sealPhoto}">`; URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(f); input.value = "";
}
async function addSealed(){
  const name = $("sealName").value.trim(); if (!name) { toast("Donne un nom au produit"); return; }
  const num = id => { const p = parseFloat(($(id).value || "").replace(",", ".")); return isNaN(p) ? null : p; };
  await put("vault", {
    id: "v" + Date.now(), grader: "Sealed", cert: "", name, grade: $("sealType").value, lang: $("sealLang").value, game: $("sealGame").value,
    set: "", photo: sealPhoto, price: num("sealPaid"), added: Date.now(), ref: null, value: null, valueSrc: "", valueAt: Date.now(),
    manualValue: num("sealVal"), qty: Math.max(1, parseInt($("sealQty").value, 10) || 1), inv: $("sealInv").value
  });
  closeSheet(); snapshot(); renderVault(); toast("Scellé ajouté ✅");
}
async function setQty(id, val){
  const x = (await all("vault")).find(v => v.id === id); if (!x) return;
  x.qty = Math.max(1, parseInt(val, 10) || 1); await put("vault", x); snapshot(); renderVault();
}

/* ---------- Scellé : reconnaissance IA de plusieurs produits sur une photo ---------- */
function openSealedScan(){
  if (!aiOn) { toast("Ajoute d'abord ta clé IA (Vault → ⚙️ IA Claude)"); return; }
  $("sheetBody").innerHTML = `
    <div class="title">✨ Scanner du scellé</div>
    <div class="mut">Prends en photo un ou plusieurs produits (displays, ETB, boosters…) : l'IA les repère et compte les exemplaires.</div>
    <div class="links two" style="margin-top:14px">
      <button class="ai" onclick="sealedCam()">📷 Prendre une photo</button>
      <button onclick="sealedGallery()">🖼 Galerie</button>
    </div>
    <button class="ghost tiny" style="margin-top:12px" onclick="openSealed()">✎ Ajouter à la main plutôt</button>`;
  $("sheet").classList.remove("hide");
}
function sealedCam(){ closeSheet(); tab("Scan"); camMode = "sealed"; openCam(true); }
function sealedGallery(){ closeSheet(); camMode = "sealed"; $("photoInput").click(); }
let sealedFound = [], sealedImg = "";
async function identifySealed(img){
  sealedImg = shrink(img, img.naturalWidth, img.naturalHeight);
  tab("Vault");
  $("sheetBody").innerHTML = `<div class="title">✨ Analyse du scellé</div><div class="card mut"><span class="spin"></span>L'IA repère les produits…</div>`;
  $("sheet").classList.remove("hide");
  try {
    const r = await fetch("/api/identify", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: toDataURL(img), mode: "sealed" }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || ("Erreur " + r.status));
    sealedFound = (d.items || []).map(x => ({ ...x, quantity: Math.max(1, parseInt(x.quantity, 10) || 1), on: true,
      search: cleanQuery(x.search || [TYPE_FR[x.type] || x.type, x.set, x.language === "Other" ? "" : x.language].filter(Boolean).join(" ")),
      cmSearch: cleanQuery([x.set_en || x.set, TYPE_EN[x.type] || ""].filter(Boolean).join(" ")) }));
    renderSealedFound();
  } catch (e) {
    logError("IA scellé", e);
    $("sheetBody").innerHTML = `<div class="title">✨ Analyse du scellé</div><div class="card err">IA : ${esc(e.message)}</div>
      <button class="ghost tiny" onclick="openSealedScan()">Réessayer</button>`;
  }
}
const GAME_TXT = { Pokemon: "Pokémon", OnePiece: "One Piece", Riftbound: "Riftbound" };
function renderSealedFound(){
  if (!sealedFound.length) {
    $("sheetBody").innerHTML = `<div class="title">✨ Analyse du scellé</div><div class="card mut">Aucun produit reconnu sur cette photo. Essaie de plus près, bien éclairé, de face.</div>
      <button class="ghost tiny" onclick="openSealedScan()">Réessayer</button> <button class="ghost tiny" onclick="openSealed()">Ajouter à la main</button>`;
    return;
  }
  const types = GRADERS.Sealed.grades;
  $("sheetBody").innerHTML = `
    <div class="title">✨ ${sealedFound.length} produit${sealedFound.length > 1 ? "s" : ""} repéré${sealedFound.length > 1 ? "s" : ""}</div>
    <div class="mut">Vérifie, corrige, indique les prix, puis ajoute.</div>
    ${sealedImg ? `<img src="${sealedImg}" class="sealedShot" onclick="viewPhoto(this.src)">` : ""}
    ${sealedFound.map((x, i) => `
      <div class="sealItem ${x.on ? "" : "offItem"}">
        <label class="chk"><input type="checkbox" ${x.on ? "checked" : ""} onchange="sealedFound[${i}].on=this.checked; this.closest('.sealItem').classList.toggle('offItem', !this.checked); sealedCount()"> 
          <span class="mut">${esc(GAME_TXT[x.game] || "")}${x.language && x.language !== "Other" ? " · " + esc(x.language) : ""}${x.confidence < 0.6 ? ' · <span class="err">à vérifier</span>' : ""}</span></label>
        <input value="${esc(x.name || "")}" oninput="sealedFound[${i}].name=this.value" placeholder="Nom du produit">
        <div class="row">
          <div><select onchange="sealedFound[${i}].type=this.value">${types.map(t => `<option ${t === x.type ? "selected" : ""}>${t}</option>`).join("")}</select></div>
          <div style="flex:.6"><input inputmode="numeric" value="${x.quantity}" oninput="sealedFound[${i}].quantity=Math.max(1, parseInt(this.value,10)||1)" placeholder="Qté"></div>
        </div>
        <div class="row">
          <div><input inputmode="decimal" placeholder="Payé / unité €" oninput="sealedFound[${i}].paid=this.value"></div>
          <div><input inputmode="decimal" placeholder="Valeur / unité €" oninput="sealedFound[${i}].val=this.value"></div>
        </div>
        <label class="mini">Recherche eBay</label>
        <input value="${esc(x.search)}" oninput="sealedFound[${i}].search=this.value">
        <label class="mini">Recherche Cardmarket (en anglais)</label>
        <input value="${esc(x.cmSearch)}" oninput="sealedFound[${i}].cmSearch=this.value">
        <div class="links two" style="margin-top:6px">
          <a class="btn primary tinyBtn" target="_blank" onclick="this.href=sealedEbay(${i})">eBay vendues</a>
          <a class="btn cm tinyBtn" target="_blank" onclick="this.href=sealedCM(${i})">Cardmarket</a>
        </div>
      </div>`).join("")}
    <label>Inventaire</label><select id="sealInv"></select>
    <button id="sealAddAll" class="ok full" style="margin-top:12px;padding:15px" onclick="addSealedFound()"></button>`;
  fillInvSelects(); sealedCount();
}
function sealedCount(){
  const n = sealedFound.filter(x => x.on).reduce((s, x) => s + x.quantity, 0);
  const b = $("sealAddAll"); if (b) { b.textContent = n ? `＋ Ajouter ${n} produit${n > 1 ? "s" : ""} au Vault` : "Rien de sélectionné"; b.disabled = !n; }
}
// mots-clés courts : eBay cherche tous les mots, Cardmarket nomme le scellé en anglais
const TYPE_FR = { ETB: "ETB", "Demi-display": "Demi display" };
const TYPE_EN = { Display: "Booster Box", ETB: "Elite Trainer Box", Booster: "Booster", Bundle: "Booster Bundle", Tin: "Tin" };
function cleanQuery(q){ return String(q || "").replace(/[–—:;,()"«»|/]+/g, " ").replace(/\s+/g, " ").trim(); }
function sealedEbay(i){
  const x = sealedFound[i], game = GAME_TXT[x.game] || "";
  let q = cleanQuery(x.search || x.name);
  if (game && !normTxt(q).includes(normTxt(game).split(" ")[0])) q = game + " " + q;
  return "https://www.ebay.fr/sch/i.html?_nkw=" + encodeURIComponent(q) + "&LH_Sold=1&LH_Complete=1&_sop=13";
}
function sealedCM(i){
  const x = sealedFound[i];
  return "https://www.cardmarket.com/fr/" + (x.game === "OnePiece" ? "OnePiece" : x.game === "Riftbound" ? "Riftbound" : "Pokemon") +
    "/Products/Search?searchString=" + encodeURIComponent(cleanQuery(x.cmSearch || x.set_en || x.name));
}
async function addSealedFound(){
  const num = v => { const p = parseFloat(String(v || "").replace(",", ".")); return isNaN(p) ? null : p; };
  const inv = $("sealInv").value || "Principal";
  let n = 0, t = Date.now();
  for (const x of sealedFound.filter(x => x.on && (x.name || "").trim())) {
    await put("vault", {
      id: "v" + (t++), grader: "Sealed", cert: "", name: x.name.trim(), grade: x.type || "Autre",
      lang: ["FR", "EN", "JP"].includes(x.language) ? x.language : "", game: GAME_MAP[x.game] ?? "", set: x.set || "",
      search: x.search || "", cmSearch: x.cmSearch || "",
      photo: sealedImg, price: num(x.paid), added: Date.now(), ref: null, value: null, valueSrc: "", valueAt: Date.now(),
      manualValue: num(x.val), qty: x.quantity, inv
    });
    n += x.quantity;
  }
  closeSheet(); snapshot(); renderVault(); toast(n + " produit" + (n > 1 ? "s" : "") + " ajouté" + (n > 1 ? "s" : "") + " ✅");
}

function sealedVaultLinks(x){
  const game = GAME_TXT[x.game] || "";
  let q = cleanQuery(x.search || [x.grade, x.name, x.lang].filter(Boolean).join(" "));
  if (game && !normTxt(q).includes(normTxt(game).split(" ")[0])) q = game + " " + q;
  const cmGame = x.game === "OnePiece" ? "OnePiece" : x.game === "Riftbound" ? "Riftbound" : "Pokemon";
  return `<a class="btn primary tinyBtn" target="_blank" href="https://www.ebay.fr/sch/i.html?_nkw=${encodeURIComponent(q)}&LH_Sold=1&LH_Complete=1&_sop=13">eBay</a>
          <a class="btn cm tinyBtn" target="_blank" href="https://www.cardmarket.com/fr/${cmGame}/Products/Search?searchString=${encodeURIComponent(cleanQuery(x.cmSearch || x.name))}">CM</a>`;
}

/* ---------- État des sources externes ---------- */
const ST_ICON = { ok: "✅", warn: "⚠️", err: "❌", off: "⚪" };
async function runHealth(silent){
  if (!silent) $("healthBox").innerHTML = '<div class="mut"><span class="spin"></span>Test des sources en cours…</div>';
  try {
    const d = await (await fetch("/api/health")).json();
    try { localStorage.setItem("healthLast", JSON.stringify(d)); } catch (e) {}
    renderHealth(d);
    return d;
  } catch (e) {
    if (!silent) $("healthBox").innerHTML = '<div class="err">Serveur injoignable : relance l\'app dans Termux.</div>';
  }
}
function renderHealth(d){
  if (!d || !$("healthBox")) return;
  const bad = d.checks.filter(c => c.status === "err" || c.status === "warn");
  $("healthBox").innerHTML = d.checks.map(c => `
    <div class="hrow"><span>${ST_ICON[c.status] || "•"}</span><b>${esc(c.name)}</b><span class="mut">${esc(c.msg)}</span></div>`).join("") +
    (Object.keys(d.stale || {}).length ? `<div class="mut" style="font-size:12px;margin-top:8px">🛟 Copies de secours utilisées : ${Object.entries(d.stale).map(([k, v]) => esc(k) + " (" + esc(v) + ")").join(", ")}</div>` : "") +
    `<div class="mut" style="font-size:12px;margin-top:8px">Vérifié le ${new Date(d.at).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</div>`;
  const w = $("healthWarn");
  if (w) {
    w.classList.toggle("hide", !bad.length);
    w.innerHTML = bad.length ? `⚠️ ${bad.map(c => esc(c.name)).join(", ")} : ${bad.length > 1 ? "problèmes détectés" : esc(bad[0].msg)}.<br><span class="mut">Tes prix déjà connus sont conservés. Envoie-moi ce message si ça dure.</span>` : "";
  }
}
async function autoHealth(){
  let last = null;
  try { last = JSON.parse(localStorage.getItem("healthLast") || "null"); } catch (e) {}
  if (last) renderHealth(last);
  if (!last || Date.now() - last.at > 24 * 3600e3) runHealth(true);     // test automatique une fois par jour
}
