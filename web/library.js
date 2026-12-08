/* =====================================================================
   Bibliothèque & Mastersets
   - Pokémon : TCGdex (séries → extensions → cartes, FR / EN / JP, prix Cardmarket)
   - One Piece : optcgapi (extensions → cartes, prix TCGplayer)
   La progression d'un set = cartes du Vault reliées à la base (ref).
   ===================================================================== */
const lib = { game: "Pokemon", lang: "fr", stack: [], filter: "all", mineOnly: false, cards: [], set: null };
const LIB_LANGS = [["fr", "🇫🇷 FR"], ["en", "🇬🇧 EN"], ["ja", "🇯🇵 JP"]];

async function ownedIndex(){
  const idx = new Map();                       // clé de carte -> quantité
  for (const x of await all("vault")) {
    if (!x.ref) continue;
    const k = x.ref.src === "tcgdex" ? "pk:" + x.ref.id : "op:" + x.ref.code + "|" + (x.ref.imgId || "");
    idx.set(k, (idx.get(k) || 0) + (x.qty || 1));
  }
  return idx;
}
const pkKey = id => "pk:" + id;
const opKey = (code, imgId) => "op:" + code + "|" + (imgId || "");

function libHeader(title, sub){
  const back = lib.stack.length > 1 ? `<button class="ghost tiny" onclick="libBack()">← Retour</button>` : "";
  return `<div class="libHead">${back}<div><div class="title">${esc(title)}</div>${sub ? `<div class="mut">${sub}</div>` : ""}</div></div>`;
}
function libControls(){
  const kinds = `<div class="seg full" style="margin:0 0 10px">${[["cards", "🃏 Cartes"], ["sealed", "📦 Scellé"]].map(([k, l]) =>
    `<button class="${(lib.kind || "cards") === k ? "on" : ""}" onclick="libKind('${k}')">${l}</button>`).join("")}</div>`;
  if (lib.kind === "sealed") {
    const g = [["pokemon", "Pokémon EN"], ["pokemon-jp", "Pokémon JP"], ["onepiece", "One Piece"], ["riftbound", "Riftbound"]].map(([k, l]) =>
      `<button class="chip ${lib.sgame === k ? "on" : ""}" style="--gc:#f59e0b" onclick="libSGame('${k}')">${l}</button>`).join("");
    return kinds + `<div class="chips" style="margin-bottom:6px">${g}</div>
      <div class="mut" style="font-size:12px;margin:0 2px 4px">Catalogue TCGplayer (versions EN / JP), prix du marché US convertis en €. Pas de catalogue FR gratuit : pour le FR, ces prix servent de repère.</div>`;
  }
  const games = [["Pokemon", "Pokémon"], ["OnePiece", "One Piece"]].map(([g, l]) =>
    `<button class="chip ${lib.game === g ? "on" : ""}" onclick="libGame('${g}')">${l}</button>`).join("");
  const langs = lib.game === "Pokemon" ? LIB_LANGS.map(([l, t]) =>
    `<button class="chip ${lib.lang === l ? "on" : ""}" style="--gc:#3d6bff" onclick="libLang('${l}')">${t}</button>`).join("") : "";
  return kinds + `<div class="chips" style="margin-bottom:6px">${games}${langs}</div>
    <label class="switch"><input type="checkbox" ${lib.mineOnly ? "checked" : ""} onchange="lib.mineOnly=this.checked; libRender()"> Seulement les sets que je collectionne</label>`;
}
function libGame(g){ lib.game = g; lib.stack = []; libOpen(); }
function libLang(l){ lib.lang = l; lib.stack = []; libOpen(); }
function libBack(){ lib.stack.pop(); libRender(); }
function libTop(){ return lib.stack[lib.stack.length - 1]; }       // vue affichée : une réponse lente d'une ancienne vue est ignorée
function libLoading(t){ $("libBody").innerHTML = `<div class="card mut"><span class="spin"></span>${esc(t)}</div>`; }
function libErrorShow(e){ $("libBody").innerHTML = `<div class="card err">Chargement impossible : ${esc(e.message || e)}<br><button class="ghost tiny" style="margin-top:8px" onclick="libRender()">Réessayer</button></div>`; }

function libKind(k){ lib.kind = k; lib.stack = []; libOpen(); }
function libSGame(g){ lib.sgame = g; lib.stack = []; libOpen(); }
async function libOpen(){
  if (!lib.stack.length) lib.stack.push(lib.kind === "sealed" ? { v: "sgroups" } : lib.game === "Pokemon" ? { v: "series" } : { v: "opsets" });
  libRender();
}
async function libRender(){
  $("libControls").innerHTML = libControls();
  const top = lib.stack[lib.stack.length - 1];
  const libError = e => { if (libTop() === top) libErrorShow(e); };
  try {
    if (top.v === "series") return await libSeries();
    if (top.v === "sets") return await libSets(top.id, top.name);
    if (top.v === "set") return await libSet(top.id);
    if (top.v === "opsets") return await libOPSets();
    if (top.v === "opset") return await libOPSet(top.id, top.name);
    if (top.v === "sgroups") return await libSGroups();
    if (top.v === "sgroup") return await libSGroup(top.cat, top.id, top.name);
  } catch (e) { libError(e); }
}
function progressRow(owned, total, value, onclick, logo, name, sub){
  const pct = total ? Math.round(owned / total * 100) : 0;
  return `<div class="setRow" onclick="${onclick}">
    <div class="setLogo">${logo ? `<img loading="lazy" src="${esc(logo)}" onerror="this.remove()">` : ""}</div>
    <div class="setInfo">
      <div class="setTop"><b>${esc(name)}</b><span class="mut">${total ? `${owned}/${total} · ${pct}%` : (owned ? `<span class="pos">${owned} possédée${owned > 1 ? "s" : ""}</span>` : "")}${value ? ` · <span class="pos">${fmtEUR(value)}</span>` : ""}</span></div>
      ${sub ? `<div class="mut" style="font-size:12px">${esc(sub)}</div>` : ""}
      ${total ? `<div class="bar"><i style="width:${pct}%"></i></div>` : ""}
    </div><span class="chev">›</span></div>`;
}

/* ---------- Pokémon ---------- */
async function libSeries(){
  const me = libTop();
  libLoading("Chargement des séries…");
  const series = await tcg(lib.lang + "/series");
  const owned = await ownedIndex();
  const mineSets = new Set([...owned.keys()].filter(k => k.startsWith("pk:")).map(k => k.slice(3).replace(/-[^-]+$/, "")));
  const list = series.slice().reverse();
  if (libTop() !== me) return;
  $("libBody").innerHTML = libHeader("Pokémon · séries", "Touche une série pour voir ses extensions") +
    `<div class="card">${list.map(s => `
      <div class="setRow" onclick="lib.stack.push({v:'sets', id:'${esc(s.id)}', name:${esc(JSON.stringify(s.name))}}); libRender()">
        <div class="setLogo">${s.logo ? `<img loading="lazy" src="${esc(s.logo)}.png" onerror="this.remove()">` : ""}</div>
        <div class="setInfo"><b>${esc(s.name)}</b></div><span class="chev">›</span></div>`).join("")}</div>`;
  if (lib.mineOnly) {          // vue « mes mastersets » : directement les sets possédés, toutes séries confondues
    const sets = await getSets(lib.lang);
    const mine = [...mineSets].map(id => sets[id]).filter(Boolean);
    if (libTop() !== me) return;
    $("libBody").innerHTML = libHeader("Mes mastersets", mine.length + " set(s) commencé(s)") +
      (mine.length ? `<div class="card">${mine.map(s => {
        const n = [...owned.keys()].filter(k => k.startsWith("pk:" + s.id + "-")).length;
        return progressRow(n, (s.cardCount || {}).total, 0, `lib.stack.push({v:'set', id:'${esc(s.id)}'}); libRender()`, s.logo ? s.logo + ".png" : "", s.name);
      }).join("")}</div>` : '<div class="card mut">Aucun set commencé : ajoute des cartes reconnues (avec leur version) à ton Vault.</div>');
  }
}
async function libSets(id, name){
  const me = libTop();
  libLoading("Chargement des extensions…");
  const serie = await tcg(lib.lang + "/series/" + encodeURIComponent(id));
  const owned = await ownedIndex();
  let sets = (serie.sets || []).slice().reverse();
  const count = s => [...owned.keys()].filter(k => k.startsWith("pk:" + s.id + "-")).length;
  if (lib.mineOnly) sets = sets.filter(s => count(s) > 0);
  if (libTop() !== me) return;
  $("libBody").innerHTML = libHeader(name || serie.name, (serie.sets || []).length + " extensions") +
    (sets.length ? `<div class="card">${sets.map(s => progressRow(count(s), (s.cardCount || {}).total || (s.cardCount || {}).official, 0,
      `lib.stack.push({v:'set', id:'${esc(s.id)}'}); libRender()`, s.logo ? s.logo + ".png" : "", s.name)).join("")}</div>`
      : '<div class="card mut">Aucune extension commencée dans cette série.</div>');
}
async function libSet(id){
  const me = libTop();
  libLoading("Chargement des cartes…");
  const set = await tcg(lib.lang + "/sets/" + encodeURIComponent(id));
  const owned = await ownedIndex();
  const total = (set.cardCount || {}).total || (set.cards || []).length, official = (set.cardCount || {}).official;
  lib.set = { ...set, official, lang: lib.lang };
  lib.cards = (set.cards || []).map(c => ({ name: c.name, num: c.localId, img: c.image ? c.image + "/low.webp" : "",
    big: c.image ? c.image + "/high.webp" : "", ref: { src: "tcgdex", lang: lib.lang, id: c.id }, qty: owned.get(pkKey(c.id)) || 0,
    numTxt: c.localId + (official ? "/" + String(official).padStart(String(c.localId).length, "0") : ""), setName: set.name, game: "Pokemon" }));
  if (libTop() !== me) return;
  renderSetGrid(set.name, total);
}

/* ---------- One Piece ---------- */
async function libOPSets(){
  const me = libTop();
  libLoading("Chargement des extensions One Piece…");
  let sets = [];
  for (const [p, kind] of [["allSets/", "sets"], ["allDecks/", "decks"]]) {
    try { sets = sets.concat((await opFetch(p)).map(s => ({ id: pick(s, ["set_id", "deck_id", "id"]), name: pick(s, ["set_name", "deck_name", "name"]), kind }))); } catch (e) {}
  }
  if (!sets.length) throw new Error("base One Piece injoignable");
  const owned = await ownedIndex();
  const count = s => [...owned.keys()].filter(k => k.startsWith("op:" + String(s.id).replace(/-/g, "") + "-")).length;
  let list = sets.filter(s => s.id);
  if (lib.mineOnly) list = list.filter(s => count(s) > 0);
  if (libTop() !== me) return;
  $("libBody").innerHTML = libHeader("One Piece · extensions", list.length + " extensions / decks") +
    `<div class="card">${list.map(s => progressRow(count(s), 0, 0,
      `lib.stack.push({v:'opset', id:'${esc(s.id)}', name:${esc(JSON.stringify(s.name))}, kind:'${s.kind}'}); libRender()`, "", s.name, s.id)).join("")}</div>`;
}
async function libOPSet(id, name){
  const me = libTop();
  libLoading("Chargement des cartes…");
  const top = lib.stack[lib.stack.length - 1];
  const kind = top.kind || "sets";
  const raw = await opFetch(kind + "/" + encodeURIComponent(id) + "/");
  const owned = await ownedIndex();
  lib.set = { name, lang: "", official: 0 };
  lib.cards = raw.map(c => { const o = opCand(c, "", kind);
    return { name: String(o.name).replace(/\s*\((parallel|alternate art|alt art)\)\s*/i, " ").trim(), num: o.numTxt, img: o.img, big: o.img, ref: o.ref, qty: owned.get(opKey(o.ref.code, o.ref.imgId)) || 0,
             numTxt: o.numTxt, setName: name, game: "OnePiece", rarity: o.rarity, alt: o.alt }; })
    .sort((a, b) => a.num.localeCompare(b.num) || (a.alt - b.alt));
  if (libTop() !== me) return;
  renderSetGrid(name, lib.cards.length);
}

/* ---------- grille d'un set ---------- */
function setFilter(f){ lib.filter = f; renderSetGrid(); }
function renderSetGrid(title, total){
  if (title) { lib.title = title; lib.total = total; }
  const own = lib.cards.filter(c => c.qty > 0).length;
  const shown = lib.cards.filter(c => lib.filter === "all" || (lib.filter === "own" ? c.qty > 0 : c.qty === 0));
  const pct = lib.total ? Math.round(own / lib.total * 100) : 0;
  $("libBody").innerHTML = libHeader(lib.title, `${own}/${lib.total} cartes · ${pct}%`) +
    `<div class="bar big"><i style="width:${pct}%"></i></div>
    <div class="chips" style="margin-top:10px">${[["all", "Toutes"], ["own", "Possédées"], ["miss", "Manquantes"]].map(([f, l]) =>
      `<button class="chip ${lib.filter === f ? "on" : ""}" onclick="setFilter('${f}')">${l}</button>`).join("")}</div>
    <div class="libGrid">${shown.map(c => { const i = lib.cards.indexOf(c); return `
      <div class="lc ${c.qty ? "own" : ""}" onclick="libCard(${i})">
        ${c.img ? `<img loading="lazy" src="${esc(c.img)}" onerror="this.style.visibility='hidden'">` : '<div class="ph">🃏</div>'}
        ${c.qty ? `<span class="qty">${c.qty > 1 ? "×" + c.qty : "✓"}</span>` : ""}
        <div class="ln">${esc(c.num)}${c.alt ? " ★" : ""}</div>
      </div>`; }).join("") || '<div class="mut" style="grid-column:1/-1;padding:20px;text-align:center">Rien ici</div>'}</div>`;
}

/* ---------- fiche carte ---------- */
let libCur = null;
async function libCard(i){
  const c = lib.cards[i]; if (!c) return;
  libCur = c;
  const cond = CONDITIONS.map(([k, n]) => `<option value="${k}" ${k === "NM" ? "selected" : ""}>${k} · ${n}</option>`).join("");
  const q = encodeURIComponent((c.game === "OnePiece" ? "One Piece " : "Pokemon ") + c.name.replace(/([A-Za-zÀ-ÿ])-([A-Za-zÀ-ÿ])/g, "$1 $2") + " " + c.numTxt);
  $("sheetBody").innerHTML = `
    ${c.big ? `<img class="sheetImg" src="${esc(c.big)}" onerror="this.src='${esc(c.img)}'">` : ""}
    <div class="title" style="margin-top:10px">${esc(c.name)}${c.alt ? " (Parallel)" : ""}</div>
    <div class="mut">${esc(c.setName)} · ${esc(c.numTxt)}${c.rarity ? " · " + esc(c.rarity) : ""}${c.qty ? ` · <span class="pos">${c.qty} dans ton Vault</span>` : ""}</div>
    <div id="sheetPrice" class="valueBox"><span class="spin"></span>Prix…</div>
    <div class="links two">
      <a class="btn primary" target="_blank" href="https://www.ebay.fr/sch/i.html?_nkw=${q}&LH_Sold=1&LH_Complete=1&_sop=13">eBay vendues</a>
      <a class="btn cm" target="_blank" href="https://www.cardmarket.com/fr/${c.game}/Products/Search?searchString=${encodeURIComponent(c.name)}">Cardmarket</a>
    </div>
    <div class="row" style="margin-top:12px">
      <div><label>État</label><select id="sheetCond">${cond}</select></div>
      <div><label>Prix payé</label><input id="sheetPaid" inputmode="decimal" placeholder="€"></div>
    </div>
    <label>Inventaire</label><select id="sheetInv"></select>
    <button class="ok full" style="margin-top:12px;padding:15px" onclick="libAdd()">＋ Ajouter au Vault</button>`;
  fillInvSelects();
  $("sheet").classList.remove("hide");
  try {
    const p = await fetchPrice(c.ref); c.price = p;
    $("sheetPrice").innerHTML = p && p.eur != null ? `💶 Valeur marché : <b>${fmtEUR(p.eur)}</b> <span class="mut">· ${esc(p.src)}</span>` : '<span class="mut">Pas de prix marché pour cette carte.</span>';
  } catch (e) { $("sheetPrice").innerHTML = '<span class="mut">Prix indisponible.</span>'; }
}
function closeSheet(){ $("sheet").classList.add("hide"); }
async function libAdd(){
  const c = libCur; if (!c) return;
  const paid = parseFloat(($("sheetPaid").value || "").replace(",", "."));
  const langMap = { fr: "FR", en: "EN", ja: "JP" };
  await put("vault", {
    id: "v" + Date.now(), grader: "Loose", cert: "", name: c.name + " " + c.numTxt + (c.alt ? " Parallel" : ""), grade: $("sheetCond").value,
    lang: langMap[c.ref.lang] || "", game: c.game, set: c.setName, photo: c.img, price: isNaN(paid) ? null : paid, added: Date.now(),
    ref: c.ref, priceKind: "normal", value: c.price ? c.price.eur : null, valueSrc: c.price ? c.price.src : "", valueAt: Date.now(), manualValue: null, qty: 1, inv: $("sheetInv").value || "Principal"
  });
  c.qty++; snapshot(); closeSheet(); renderSetGrid(); updatePill((await all("vault")).length);
  toast("Ajouté au Vault ✅");
}

/* ---------- Scellé (catalogue TCGplayer via tcgcsv) ---------- */
lib.kind = "cards"; lib.sgame = "pokemon"; lib.sq = "";
async function apiJSON(url){ const r = await fetch(url); const d = await r.json(); if (!r.ok) throw new Error(d.error || ("Erreur " + r.status)); return d; }
async function libSGroups(){
  const me = libTop();
  libLoading("Chargement des extensions…");
  const d = await apiJSON("/api/sealed/groups/" + lib.sgame);
  lib.sgroups = d.groups; lib.scat = d.cat;
  if (libTop() !== me) return;
  renderSGroups();
}
function renderSGroups(){
  const q = normTxt(lib.sq);
  const list = (lib.sgroups || []).filter(g => !q || normTxt(g.name + " " + g.abbr).includes(q));
  $("libBody").innerHTML = libHeader("Scellé · extensions", list.length + " extensions") +
    `<div class="search" style="margin-bottom:10px"><input placeholder="🔍 Extension (ex : Prismatic, 151, OP-09)" value="${esc(lib.sq)}" oninput="lib.sq=this.value; renderSGroupsList()"></div>
     <div class="card" id="sgList"></div>`;
  renderSGroupsList();
}
function renderSGroupsList(){
  const q = normTxt(lib.sq);
  const list = (lib.sgroups || []).filter(g => !q || normTxt(g.name + " " + g.abbr).includes(q)).slice(0, 150);
  $("sgList").innerHTML = list.map(g => `<div class="setRow" onclick="lib.stack.push({v:'sgroup', cat:${lib.scat}, id:${g.id}, name:${esc(JSON.stringify(g.name))}}); libRender()">
      <div class="setInfo"><b>${esc(g.name)}</b><div class="mut" style="font-size:12px">${esc(g.abbr)}${g.date ? " · " + esc(g.date.slice(0, 4)) : ""}</div></div><span class="chev">›</span></div>`).join("")
    || '<div class="mut">Aucune extension trouvée.</div>';
}
async function libSGroup(cat, id, name){
  const me = libTop();
  libLoading("Chargement des produits scellés…");
  const items = await apiJSON(`/api/sealed/${cat}/${id}`);
  const fx = await getFx();
  const owned = new Set((await all("vault")).filter(x => x.ref && x.ref.src === "tcgcsv").map(x => String(x.ref.pid)));
  lib.sitems = items.map(p => ({ ...p, eur: p.usd ? p.usd * fx : null, cat, group: id, setName: name, own: owned.has(String(p.id)) }));
  if (libTop() !== me) return;
  $("libBody").innerHTML = libHeader(name, items.length + " produit" + (items.length > 1 ? "s" : "") + " scellé" + (items.length > 1 ? "s" : "")) +
    (items.length ? `<div class="sGrid">${lib.sitems.map((p, i) => `
      <div class="sc ${p.own ? "own" : ""}" onclick="libSealedSheet(${i})">
        <div class="sImg">${p.img ? `<img loading="lazy" src="${esc(p.img)}" onerror="this.remove()">` : "📦"}</div>
        ${p.own ? '<span class="qty">✓</span>' : ""}
        <div class="sn">${esc(p.name)}</div>
        <div class="sp">${p.eur != null ? fmtEUR(p.eur) : '<span class="mut">—</span>'}</div>
      </div>`).join("")}</div>` : '<div class="card mut">Aucun produit scellé dans cette extension.</div>');
}
function guessType(name){
  const n = name.toLowerCase();
  if (/elite trainer|etb/.test(n)) return "ETB";
  if (/half booster box|half box/.test(n)) return "Demi-display";
  if (/booster box|booster display|display/.test(n)) return "Display";
  if (/bundle/.test(n)) return "Bundle";
  if (/blister|3 pack|three pack|checklane/.test(n)) return /3 pack|three/.test(n) ? "Tripack" : "Blister";
  if (/tin/.test(n)) return "Tin";
  if (/collection|box/.test(n)) return "Coffret";
  if (/booster pack|booster$|pack$/.test(n)) return "Booster";
  return "Autre";
}
let libSCur = null;
function libSealedSheet(i){
  const p = lib.sitems[i]; if (!p) return;
  libSCur = p;
  const gameKey = lib.sgame.startsWith("pokemon") ? "Pokemon" : lib.sgame === "onepiece" ? "OnePiece" : "Riftbound";
  const lang = lib.sgame === "pokemon-jp" ? "JP" : "EN";
  const cm = "https://www.cardmarket.com/fr/" + gameKey + "/Products/Search?searchString=" + encodeURIComponent(p.name.replace(/[–—:()]/g, " "));
  const eb = "https://www.ebay.fr/sch/i.html?_nkw=" + encodeURIComponent((GAME_TXT[gameKey] || "") + " " + p.name.replace(/[–—:()]/g, " ")) + "&LH_Sold=1&LH_Complete=1&_sop=13";
  $("sheetBody").innerHTML = `
    ${p.img ? `<img class="sheetImg sealedSheetImg" src="${esc(p.img.replace("_400w", "_in_1000x1000"))}" onerror="this.src='${esc(p.img)}'">` : ""}
    <div class="title" style="margin-top:10px">${esc(p.name)}</div>
    <div class="mut">${esc(p.setName)}</div>
    <div class="valueBox">${p.eur != null ? `💶 Marché TCGplayer : <b>${fmtEUR(p.eur)}</b> <span class="mut">(${p.usd.toFixed(2)} $)</span>` : '<span class="mut">Pas de prix marché pour ce produit.</span>'}</div>
    <div class="links two">
      <a class="btn primary" target="_blank" href="${eb}">eBay vendues</a>
      <a class="btn cm" target="_blank" href="${cm}">Cardmarket</a>
    </div>
    <div class="row" style="margin-top:12px">
      <div><label>Type</label><select id="lsType">${GRADERS.Sealed.grades.map(t => `<option ${t === guessType(p.name) ? "selected" : ""}>${t}</option>`).join("")}</select></div>
      <div><label>Langue</label><select id="lsLang"><option ${lang === "FR" ? "selected" : ""}>FR</option><option ${lang === "EN" ? "selected" : ""}>EN</option><option ${lang === "JP" ? "selected" : ""}>JP</option></select></div>
    </div>
    <div class="row">
      <div><label>Quantité</label><input id="lsQty" inputmode="numeric" value="1"></div>
      <div><label>Payé / unité</label><input id="lsPaid" inputmode="decimal" placeholder="€"></div>
    </div>
    <label>Inventaire</label><select id="sealInv"></select>
    <div class="mut" style="font-size:12px;margin-top:8px">En FR, la valeur affichée reste celle de la version ${lang} : tu pourras saisir ta propre valeur dans le Vault.</div>
    <button class="ok full" style="margin-top:12px;padding:15px" onclick="libAddSealed()">＋ Ajouter au Vault</button>`;
  fillInvSelects();
  $("sheet").classList.remove("hide");
}
async function libAddSealed(){
  const p = libSCur; if (!p) return;
  const gameKey = lib.sgame.startsWith("pokemon") ? "Pokemon" : lib.sgame === "onepiece" ? "OnePiece" : "Riftbound";
  const paid = parseFloat(($("lsPaid").value || "").replace(",", "."));
  const lang = $("lsLang").value, native = lib.sgame === "pokemon-jp" ? "JP" : "EN";
  await put("vault", {
    id: "v" + Date.now(), grader: "Sealed", cert: "", name: p.name, grade: $("lsType").value, lang, game: gameKey, set: p.setName,
    photo: p.img, price: isNaN(paid) ? null : paid, added: Date.now(),
    ref: lang === native ? { src: "tcgcsv", cat: p.cat, group: p.group, pid: p.id } : null,      // prix auto seulement pour la même version
    value: lang === native ? p.eur : null, valueSrc: lang === native ? "TCGplayer" : "", valueAt: Date.now(),
    manualValue: null, qty: Math.max(1, parseInt($("lsQty").value, 10) || 1), inv: $("sealInv").value || "Principal",
    search: "", cmSearch: p.name
  });
  p.own = true; closeSheet(); snapshot(); toast("Ajouté au Vault ✅");
  libRender();
}
