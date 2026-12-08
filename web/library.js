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
  const games = [["Pokemon", "Pokémon"], ["OnePiece", "One Piece"]].map(([g, l]) =>
    `<button class="chip ${lib.game === g ? "on" : ""}" onclick="libGame('${g}')">${l}</button>`).join("");
  const langs = lib.game === "Pokemon" ? LIB_LANGS.map(([l, t]) =>
    `<button class="chip ${lib.lang === l ? "on" : ""}" style="--gc:#3d6bff" onclick="libLang('${l}')">${t}</button>`).join("") : "";
  return `<div class="chips" style="margin-bottom:6px">${games}${langs}</div>
    <label class="switch"><input type="checkbox" ${lib.mineOnly ? "checked" : ""} onchange="lib.mineOnly=this.checked; libRender()"> Seulement les sets que je collectionne</label>`;
}
function libGame(g){ lib.game = g; lib.stack = []; libOpen(); }
function libLang(l){ lib.lang = l; lib.stack = []; libOpen(); }
function libBack(){ lib.stack.pop(); libRender(); }
function libLoading(t){ $("libBody").innerHTML = `<div class="card mut"><span class="spin"></span>${esc(t)}</div>`; }
function libError(e){ $("libBody").innerHTML = `<div class="card err">Chargement impossible : ${esc(e.message || e)}<br><button class="ghost tiny" style="margin-top:8px" onclick="libRender()">Réessayer</button></div>`; }

async function libOpen(){
  if (!lib.stack.length) lib.stack.push(lib.game === "Pokemon" ? { v: "series" } : { v: "opsets" });
  libRender();
}
async function libRender(){
  $("libControls").innerHTML = libControls();
  const top = lib.stack[lib.stack.length - 1];
  try {
    if (top.v === "series") return await libSeries();
    if (top.v === "sets") return await libSets(top.id, top.name);
    if (top.v === "set") return await libSet(top.id);
    if (top.v === "opsets") return await libOPSets();
    if (top.v === "opset") return await libOPSet(top.id, top.name);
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
  libLoading("Chargement des séries…");
  const series = await tcg(lib.lang + "/series");
  const owned = await ownedIndex();
  const mineSets = new Set([...owned.keys()].filter(k => k.startsWith("pk:")).map(k => k.slice(3).replace(/-[^-]+$/, "")));
  const list = series.slice().reverse();
  $("libBody").innerHTML = libHeader("Pokémon · séries", "Touche une série pour voir ses extensions") +
    `<div class="card">${list.map(s => `
      <div class="setRow" onclick="lib.stack.push({v:'sets', id:'${esc(s.id)}', name:${esc(JSON.stringify(s.name))}}); libRender()">
        <div class="setLogo">${s.logo ? `<img loading="lazy" src="${esc(s.logo)}.png" onerror="this.remove()">` : ""}</div>
        <div class="setInfo"><b>${esc(s.name)}</b></div><span class="chev">›</span></div>`).join("")}</div>`;
  if (lib.mineOnly) {          // vue « mes mastersets » : directement les sets possédés, toutes séries confondues
    const sets = await getSets(lib.lang);
    const mine = [...mineSets].map(id => sets[id]).filter(Boolean);
    $("libBody").innerHTML = libHeader("Mes mastersets", mine.length + " set(s) commencé(s)") +
      (mine.length ? `<div class="card">${mine.map(s => {
        const n = [...owned.keys()].filter(k => k.startsWith("pk:" + s.id + "-")).length;
        return progressRow(n, (s.cardCount || {}).total, 0, `lib.stack.push({v:'set', id:'${esc(s.id)}'}); libRender()`, s.logo ? s.logo + ".png" : "", s.name);
      }).join("")}</div>` : '<div class="card mut">Aucun set commencé : ajoute des cartes reconnues (avec leur version) à ton Vault.</div>');
  }
}
async function libSets(id, name){
  libLoading("Chargement des extensions…");
  const serie = await tcg(lib.lang + "/series/" + encodeURIComponent(id));
  const owned = await ownedIndex();
  let sets = (serie.sets || []).slice().reverse();
  const count = s => [...owned.keys()].filter(k => k.startsWith("pk:" + s.id + "-")).length;
  if (lib.mineOnly) sets = sets.filter(s => count(s) > 0);
  $("libBody").innerHTML = libHeader(name || serie.name, (serie.sets || []).length + " extensions") +
    (sets.length ? `<div class="card">${sets.map(s => progressRow(count(s), (s.cardCount || {}).total || (s.cardCount || {}).official, 0,
      `lib.stack.push({v:'set', id:'${esc(s.id)}'}); libRender()`, s.logo ? s.logo + ".png" : "", s.name)).join("")}</div>`
      : '<div class="card mut">Aucune extension commencée dans cette série.</div>');
}
async function libSet(id){
  libLoading("Chargement des cartes…");
  const set = await tcg(lib.lang + "/sets/" + encodeURIComponent(id));
  const owned = await ownedIndex();
  const total = (set.cardCount || {}).total || (set.cards || []).length, official = (set.cardCount || {}).official;
  lib.set = { ...set, official, lang: lib.lang };
  lib.cards = (set.cards || []).map(c => ({ name: c.name, num: c.localId, img: c.image ? c.image + "/low.webp" : "",
    big: c.image ? c.image + "/high.webp" : "", ref: { src: "tcgdex", lang: lib.lang, id: c.id }, qty: owned.get(pkKey(c.id)) || 0,
    numTxt: c.localId + (official ? "/" + String(official).padStart(String(c.localId).length, "0") : ""), setName: set.name, game: "Pokemon" }));
  renderSetGrid(set.name, total);
}

/* ---------- One Piece ---------- */
async function libOPSets(){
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
  $("libBody").innerHTML = libHeader("One Piece · extensions", list.length + " extensions / decks") +
    `<div class="card">${list.map(s => progressRow(count(s), 0, 0,
      `lib.stack.push({v:'opset', id:'${esc(s.id)}', name:${esc(JSON.stringify(s.name))}, kind:'${s.kind}'}); libRender()`, "", s.name, s.id)).join("")}</div>`;
}
async function libOPSet(id, name){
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
